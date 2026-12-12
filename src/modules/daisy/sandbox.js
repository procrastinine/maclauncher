const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual, promisify } = require("node:util");
const execute = promisify(require("node:child_process").execFile);
const { readPlistFile } = require("../shared/runtime/app-bundle");
const { assertOwnDirectory, atomicWrite } = require("../shared/writable-input");
const { resolveGameDir } = require("../shared/game-data");

// sandbox-exec around an App Sandbox executable traps inside libsecinit.
// Keep the app sandbox that DAISY generated. Apply the network choice and
// graphics file grants to that same sandbox, on the owned conversion only.
function entitlements(original, { networkAllowed, read, write, home = os.userInfo().homedir }) {
  const result = structuredClone(original);
  if (!networkAllowed) {
    delete result["com.apple.security.network.client"];
    delete result["com.apple.security.network.server"];
  }
  for (const [access, paths] of [["read-only", read], ["read-write", write]]) {
    for (const file of paths) {
      const relative = file.startsWith(home + "/");
      const key = "com.apple.security.temporary-exception.files." + (relative ? "home-relative-path." : "absolute-path.") + access;
      const value = relative ? file.slice(home.length) : file;
      result[key] = [...new Set([...(result[key] || []), value])].sort();
    }
  }
  return result;
}

function graphicsPaths(entry, context, graphics) {
  if (!graphics?.DYLD_INSERT_LIBRARIES) return { read: [], write: [] };
  const effects = path.join(resolveGameDir(context.userDataDir, entry.gameId), "effects", "reshade");
  assertOwnDirectory(context.userDataDir, effects);
  const write = [fs.realpathSync(effects) + "/"];
  const read = [];
  const add = (file, directory = false) => {
    if (!file || !path.isAbsolute(file) || !fs.existsSync(file)) return;
    const real = fs.realpathSync(file);
    if (!write.some(root => real.startsWith(root))) read.push(real + (directory ? "/" : ""));
  };
  // The shared processor loads its providers lazily. Its included files,
  // selected temporal providers and the managed model stores are read-only.
  const core = require("../shared/reshade").runtimeRoot();
  for (const file of graphics.DYLD_INSERT_LIBRARIES.split(path.delimiter)) {
    if (file === path.join(core, "libreshade-macos.dylib")) add(core, true);
    else add(file);
  }
  for (const binding of require("../shared/reshade/temporal/providers").bindings(graphics))
    add(binding.path, binding.type === "directory");
  for (const name of ["lossless-models", "graphics-neural-models"]) {
    const dir = path.join(context.userDataDir, "runtimes", name);
    assertOwnDirectory(context.userDataDir, dir, { create: false });
    read.push(path.join(fs.realpathSync(context.userDataDir), "runtimes", name) + "/");
  }
  add(graphics.RESHADE_NEURAL_ROOT, true);
  return { read, write };
}

async function signatureFor(settings, file, options) {
  fs.writeFileSync(file, JSON.stringify(settings));
  await execute("/usr/bin/plutil", ["-convert", "xml1", file], options);
  return ["--entitlements", file];
}

// DAISY can sign its shader tools with the entire game's entitlement set.
// These are child executables. Starting another app sandbox in the child
// aborts before it can compile a shader. Inherit the game's sandbox instead.
async function prepareShaderTools(app, file, options) {
  const helpers = path.join(app, "Contents", "Helpers");
  assertOwnDirectory(app, helpers, { create: false });
  const inherit = { "com.apple.security.app-sandbox": true, "com.apple.security.inherit": true };
  let changed = false;
  for (const name of ["shtool", "hlslc", "conv12"]) {
    const tool = path.join(helpers, name);
    const stat = fs.lstatSync(tool, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("Invalid DAISY shader helper.");
    const { stdout } = await execute("/usr/bin/codesign", ["-d", "--entitlements", "-", "--xml", tool], options);
    if (!stdout.trim()) continue;
    fs.writeFileSync(file, stdout);
    const current = readPlistFile(file);
    if (!current?.["com.apple.security.app-sandbox"] || isDeepStrictEqual(current, inherit)) continue;
    const signature = await signatureFor(inherit, file, options);
    await execute("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", ...signature, tool], options);
    changed = true;
  }
  return changed;
}

async function prepareSandbox(entry, context, { app, executablePath, lowResolution }) {
  const output = path.dirname(path.dirname(app));
  const options = { timeout: 30000, signal: context.signal, maxBuffer: 1024 * 1024 };
  const { stdout } = await execute("/usr/bin/codesign", ["-d", "--entitlements", "-", "--xml", executablePath], options);
  const temporary = fs.mkdtempSync(path.join(output, ".sign-"));
  try {
    const file = path.join(temporary, "app.plist");
    let current = {};
    if (stdout.trim()) {
      fs.writeFileSync(file, stdout);
      current = readPlistFile(file);
      if (!current) throw new Error("Cannot read the converted app's sandbox settings.");
    }

    // Keep the publisher's grant set so toggling network or graphics can also
    // remove temporary permissions from an earlier launch of this app.
    const sandboxed = current["com.apple.security.app-sandbox"] === true;
    let signature = stdout.trim() ? ["--preserve-metadata=entitlements"] : [];
    let changed = false;
    if (sandboxed) {
      const original = path.join(output, "daisy.plist");
      const saved = fs.lstatSync(original, { throwIfNoEntry: false });
      if (!saved) atomicWrite(original, stdout);
      else if (!saved.isFile() || saved.size > options.maxBuffer) throw new Error("Invalid DAISY sandbox settings file.");
      const base = readPlistFile(original);
      if (base?.["com.apple.security.app-sandbox"] !== true) throw new Error("DAISY's app sandbox settings are missing.");
      const graphics = await context.getGameEffectsEnvironment?.();
      const desired = entitlements(base, { networkAllowed: context.networkAllowed === true,
        ...graphicsPaths(entry, context, graphics) });
      changed = await prepareShaderTools(app, file, options) || !isDeepStrictEqual(current, desired);
      if (changed) signature = await signatureFor(desired, file, options);
    }

    // DAISY marks some generated apps as low-resolution. This halves the
    // backing extent on Retina displays, even with a native presentation layer.
    if (lowResolution) await execute("/usr/bin/plutil", ["-replace", "NSHighResolutionCapable", "-bool", "YES",
      path.join(app, "Contents", "Info.plist")], options);
    if (lowResolution || changed)
      await execute("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", ...signature, app], options);
    if (sandboxed || lowResolution) await execute("/usr/bin/codesign", ["--verify", app], options);
    // DAISY also produces unsandboxed apps, including some Steam games.
    // The launcher's ordinary network isolation applies to those processes.
    return sandboxed;
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}

module.exports = { entitlements, prepareSandbox };
