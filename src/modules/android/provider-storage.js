const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { fileHash, copyOriginal } = require("./package-files");
const { inputProfile } = require("./native-abi");
const Writable = require("../shared/writable-input");
const Package = require("./package-set");
const { applicationRoot, withStorageLock } = require("./storage");
const PROVIDERS = new Set(["macapk", "aim"]);

function storagePaths(userDataDir, gameId, provider = "macapk") {
  if (!PROVIDERS.has(provider))
    throw new Error("Android storage requires a saved game and runtime selection.");
  const gameRoot = applicationRoot(userDataDir, gameId), root = path.join(gameRoot, "providers", provider);
  const home = path.join(root, "home"), cacheRoot = path.join(root, "cache"), androidRoot = path.join(root, "android");
  return { gameRoot, root, providerRoot: root, provider, androidRoot, dataRoot: androidRoot, home,
    filesRoot: path.join(home, "Downloads"), cacheRoot, temporary: path.join(cacheRoot, "tmp"),
    runtimeRoot: path.join(root, "runtime"), packagesRoot: path.join(gameRoot, "packages"),
    legacyDataRoot: path.join(gameRoot, "data"), logFile: path.join(root, "runtime.log") };
}

async function prepareStorage(entry, userDataDir, { provider = "macapk", signal } = {}) {
  signal?.throwIfAborted();
  const paths = storagePaths(userDataDir, entry?.gameId, provider);
  // A concurrent MacLauncher Android import publishes the whole game folder.
  if (!fs.existsSync(paths.gameRoot)) {
    await withStorageLock(userDataDir, entry.gameId,
      () => Writable.assertOwnDirectory(userDataDir, paths.gameRoot));
    signal?.throwIfAborted();
  }
  for (const directory of [paths.root, paths.androidRoot, paths.home, paths.filesRoot, paths.cacheRoot, paths.temporary, paths.runtimeRoot, paths.packagesRoot])
    Writable.assertOwnDirectory(userDataDir, directory);
  for (const name of ["Documents", "Pictures", "Movies", "Music", "Desktop", "Library/Caches", "Library/Application Support"])
    Writable.assertOwnDirectory(paths.root, path.join(paths.home, name));
  return paths;
}

async function identity(file) {
  const stat = await fs.promises.lstat(file, { bigint: true });
  if (stat.isSymbolicLink() || !stat.isFile() && !stat.isDirectory()) throw new Error("Android inputs must be regular files or folders.");
  return [file, ...["dev", "ino", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key]))];
}
async function packageInputs(input) {
  const values = [await identity(input)];
  const files = Package.ARCHIVES.test(input) ? [] : Package.directFiles(input);
  for (const file of files) values.push(await identity(file));
  return { files, key: crypto.createHash("sha256").update(JSON.stringify(values)).digest("hex") };
}
async function inputIdentity(input) { return (await packageInputs(input)).key; }

async function preparePackages(entry, context, storage) {
  const input = entry.gamePath, signal = context.signal;
  if (!path.isAbsolute(input || "")) throw new Error("The Android package path is missing.");
  const { key, files: direct } = await packageInputs(input);
  const destination = path.join(storage.packagesRoot, key), marker = path.join(destination, "packages.json");
  Writable.assertOwnDirectory(context.userDataDir, storage.packagesRoot);
  async function readRecord() {
    Writable.assertOwnDirectory(storage.packagesRoot, destination, { create: false });
    const stat = await fs.promises.lstat(marker);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 131072) throw new Error("The installed Android package record is invalid.");
    const record = JSON.parse(await fs.promises.readFile(marker, "utf8"));
    if (record.schemaVersion !== 1 || record.key !== key || !Array.isArray(record.files) || !record.files.length || record.files.length > 64)
      throw new Error("The installed Android package record is invalid.");
    return record;
  }
  async function readPrepared() {
    const record = await readRecord();
    const files = [];
    for (const item of record.files) {
      if (typeof item.name !== "string" || path.basename(item.name) !== item.name || !/^(?:base|split_[^/]+)\.apk$/.test(item.name))
        throw new Error("The installed Android package path is invalid.");
      const file = path.join(destination, item.name), current = await fs.promises.lstat(file);
      if (!current.isFile() || current.isSymbolicLink() || current.size !== item.bytes) throw new Error("An installed Android package is unavailable.");
      files.push(file);
    }
    return { ...Package.inspectFiles(files, { profile: inputProfile }), root: destination, key, apks: files };
  }
  try { return await readPrepared(); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const staging = await fs.promises.mkdtemp(path.join(storage.packagesRoot, ".import-"));
  try {
    const archive = Package.ARCHIVES.test(input), unpacked = path.join(staging, "unpacked");
    if (archive) await fs.promises.mkdir(unpacked, { mode: 0o700 });
    const files = archive ? (await Package.unpack(input, unpacked, signal)).map(item => item.file) : direct;
    const selected = Package.inspectFiles(files, { profile: inputProfile }), records = [];
    for (const item of selected.selected) {
      signal?.throwIfAborted();
      const name = Package.installedName(item.metadata.split);
      records.push({ name, ...await copyOriginal(item.file, path.join(staging, name), null, signal, { mode: 0o400 }) });
    }
    if (await inputIdentity(input) !== key) throw new Error("Android packages changed during preparation.");
    await fs.promises.rm(unpacked, { recursive: true, force: true });
    const record = { schemaVersion: 1, key, files: records };
    const stagedMarker = path.join(staging, "packages.json");
    Writable.atomicWrite(stagedMarker, JSON.stringify(record) + "\n", { root: staging });
    try { await fs.promises.rename(staging, destination); }
    catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
      // Another importer may have published the set, or a cleanup may have
      // removed individual files. Fill holes without replacing live inputs.
      const checkRecord = async () => {
        if (!require("node:util").isDeepStrictEqual(await readRecord(), record))
          throw new Error("The installed Android package record does not match the selected APKs.");
      };
      try { await checkRecord(); } catch (failure) { if (failure.code !== "ENOENT") throw failure; }
      for (const { name, sha256 } of records) {
        signal?.throwIfAborted();
        const target = path.join(destination, name);
        try { await fs.promises.link(path.join(staging, name), target); }
        catch (failure) {
          if (failure.code !== "EEXIST") throw failure;
          if (await fileHash(target, signal) !== sha256)
            throw new Error("An installed Android package differs from its original.");
        }
      }
      signal?.throwIfAborted();
      try { await fs.promises.link(stagedMarker, marker); }
      catch (failure) { if (failure.code !== "EEXIST") throw failure; await checkRecord(); }
    }
    return await readPrepared();
  } finally { await fs.promises.rm(staging, { recursive: true, force: true }); }
}

module.exports = { storagePaths, prepareStorage, preparePackages, inputIdentity };
