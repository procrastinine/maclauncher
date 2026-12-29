const fs = require("node:fs");
const path = require("node:path");
const { SILICON32 } = require("../../shared/runtime/feature-requirements");
const { resolveLocalRuntime } = require("../../shared/runtime/local-native");
const { readMachOLoadCommands } = require("../../shared/runtime/macho-load-commands");
const { createPinnedNativeManager } = require("../../shared/runtime/pinned-native-manager");
const { locatePackaged, macDownloads } = require("../../shared/runtime/release-files");
const Upstream = require("../../shared/runtime/upstream");

function recognize(release) {
  const version = /^v?(\d+(?:\.\d+)+)$/.exec(release.tag_name || "")?.[1];
  if (!version) return null;
  const downloads = macDownloads(release.assets, { preferred: "32Silicon.app.zip", platformWord: false });
  return downloads.length ? downloads.map(({ asset, architecture }) => ({
    version, architecture: architecture || "universal", assets: [asset], details: { minimumMacOS: SILICON32.minimumMacOS }
  })) : { version, installReason: "This release has no macOS download." };
}

// Contents/MacOS holds the publisher's GUI. Play needs the command-line
// translator and the libraries it loads relative to its own executable.
function resolveExecutable(root) {
  const app = /\.app$/i.test(root) ? root : locatePackaged(root, [/^32silicon.*\.app$/i, /\.app$/i]);
  const directory = app ? path.join(app, "Contents", "Resources") : root;
  const file = locatePackaged(directory, ["Runtime/32silicon", /^32silicon$/i], { files: true });
  if (!file || !fs.realpathSync(file).startsWith(fs.realpathSync(root) + path.sep))
    throw new Error("Choose a 32Silicon app or a folder containing its runtime.");
  return file;
}

function inspectRuntime(options) {
  let file = options.runtimePath;
  // Custom app selection supplies the bundle's main executable.
  if (/\.app$/i.test(file)) file = resolveExecutable(file);
  else if (/\.app\/Contents\/MacOS\/[^/]+$/i.test(file))
    file = resolveExecutable(path.resolve(file, "../../.."));
  if (options.runtimeRoot && !fs.realpathSync(file).startsWith(fs.realpathSync(options.runtimeRoot) + path.sep))
    throw new Error("The 32Silicon executable is outside its installation.");
  const native = resolveLocalRuntime({ ...options, runtimePath: file });
  const root = fs.realpathSync(path.dirname(native.executablePath));
  function hasLibrary(name, architecture, types) {
    const library = path.join(root, "i386", name);
    return fs.existsSync(library) && fs.realpathSync(library).startsWith(root + path.sep) &&
      readMachOLoadCommands(library).slices.some(slice => slice.architecture === architecture && types.includes(slice.fileType));
  }
  if (!hasLibrary("libs32.dylib", "i386", [6]) ||
      native.architectures.includes("arm64") && !hasLibrary("libs32host.dylib", "arm64", [6, 8]))
    throw new Error("32Silicon requires the matching runtime libraries beside its executable.");
  return native;
}

function createManager(dependencies = {}) {
  return createPinnedNativeManager({
    id: "32silicon", label: "32Silicon", sourceUrl: "https://github.com/JacksonDam/32Silicon/releases",
    upstream: Upstream.github({ repository: "JacksonDam/32Silicon", allArchitectures: true, recognize }),
    versionCompatibility: () => true,
    resolveExecutable, inspectRuntime, dependencies
  });
}

module.exports = createManager();
module.exports.createManager = createManager;
module.exports.resolveExecutable = resolveExecutable;
