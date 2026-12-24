const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { copyFileExclusive } = require("../shared/copy-file");
const { hasFineChangeTime } = require("../shared/file-time");
const Digests = require("./preparation-digests");

// Memory reuse complements the launcher-owned persistent index. Both use the
// same fine-precision file identity, never a time-based freshness window.
const fileHashes = new Map(), FILE_HASH_CACHE_LIMIT = 8192;
const fileIdentity = Digests.identity;

async function readHash(input, signal) {
  signal?.throwIfAborted();
  const digest = crypto.createHash("sha256");
  for await (const chunk of input.createReadStream({ start: 0, autoClose: false, signal })) digest.update(chunk);
  return digest.digest("hex");
}

async function fileHash(file, signal, digests) {
  signal?.throwIfAborted();
  const key=path.resolve(file),current=fs.lstatSync(file,{bigint:true});
  if(!current.isFile())throw new Error("Android preparation inputs must be regular files.");
  const cached=fileHashes.get(key) || digests?.get(key);
  if(Digests.reusable(current,cached)){
    fileHashes.delete(key);fileHashes.set(key,cached);digests?.set(key,cached);
    if(fileHashes.size>FILE_HASH_CACHE_LIMIT)fileHashes.delete(fileHashes.keys().next().value);
    return cached.sha256;
  }
  const input=await fs.promises.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try {
    const before=await input.stat({bigint:true});
    if(!before.isFile())throw new Error("Android preparation inputs must be regular files.");
    const identity=fileIdentity(before);
    signal?.throwIfAborted();
    fileHashes.delete(key);
    const sha256=await readHash(input,signal);
    // Whole-second change times cannot prove stability during a read either.
    // Re-read the same descriptor from byte zero, without buffering the file.
    const consistent=hasFineChangeTime(before) || await readHash(input,signal)===sha256;
    const descriptorAfter=fileIdentity(await input.stat({bigint:true})),pathAfter=fileIdentity(fs.lstatSync(file,{bigint:true}));
    if(!consistent || descriptorAfter!==identity || pathAfter!==identity)
      throw Object.assign(new Error("An Android preparation file changed while being read."),{
        code:"ANDROID_PREPARATION_INPUT_CHANGED",path:key,identityBefore:identity,identityDescriptorAfter:descriptorAfter,identityPathAfter:pathAfter
      });
    signal?.throwIfAborted();
    if(fileHashes.size>=FILE_HASH_CACHE_LIMIT)fileHashes.delete(fileHashes.keys().next().value);
    const value={identity,sha256};fileHashes.set(key,value);digests?.set(key,value);return sha256;
  } catch(error) {fileHashes.delete(key);throw error;}
  finally {await input.close();}
}

// Native copy-on-write copies avoid duplicate storage where supported while
// imports and installed resources retain separate writable file identities.
async function copyOriginal(input, output, expected, signal, { mode = 0o600, bytes } = {}) {
  signal?.throwIfAborted();
  const source = await fs.promises.open(input, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = await source.stat({ bigint: true });
    if (!before.isFile() || fileIdentity(fs.lstatSync(input, { bigint: true })) !== fileIdentity(before))
      throw new Error("Android preparation inputs must be regular files.");
    if (bytes !== undefined && BigInt(bytes) !== before.size)
      throw new Error("An Android package changed during preparation. Try Play again.");
    const sha256 = expected ?? await fileHash(input, signal);
    await copyFileExclusive(input, output, { signal, mode, validate: async staged => {
      const digest = await fileHash(staged, signal);
      // A clone may still contain the original bytes after its source changed.
      // Coarse source metadata therefore needs its own current byte validation.
      const sourceMatches = hasFineChangeTime(before) || await fileHash(input, signal) === sha256;
      if (fileIdentity(await source.stat({ bigint: true })) !== fileIdentity(before) ||
          fileIdentity(fs.lstatSync(input, { bigint: true })) !== fileIdentity(before) || !sourceMatches || digest !== sha256)
        throw new Error("An Android package changed during preparation. Try Play again.");
    } });
    return { sha256, bytes: Number(before.size) };
  } finally { await source.close(); }
}

module.exports = { fileHash, copyOriginal };
