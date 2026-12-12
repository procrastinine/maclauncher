const fs = require("node:fs");
const path = require("node:path");
const { resolveAppBundleExecutablePath } = require("../../shared/runtime/app-bundle");
const { resolveLocalRuntime } = require("../../shared/runtime/local-native");
const { createPinnedNativeManager } = require("../../shared/runtime/pinned-native-manager");
const { locatePackaged, macDownloads } = require("../../shared/runtime/release-files");
const Upstream = require("../../shared/runtime/upstream");

// DAISY is a Mac app. Its universal archive can have just the product name.
function recognize(release) {
  const version = /^v?(\d+(?:\.\d+)+)$/.exec(release.tag_name || "")?.[1];
  if (!version) return null;
  const downloads = macDownloads(release.assets, { preferred: "DAISY.zip", platformWord: false });
  return downloads.length ? downloads.map(({ asset, architecture }) => ({ version, architecture, assets: [asset] }))
    : { version, installReason: "This release has no macOS download." };
}

function inspectRuntime(options) {
  const native = resolveLocalRuntime(options);
  const contents = path.dirname(path.dirname(native.executablePath));
  const converter = locatePackaged(path.join(contents, "Resources"), "convert.sh", { files: true });
  if (!converter || !fs.realpathSync(converter).startsWith(fs.realpathSync(contents) + path.sep))
    throw new Error("Choose a DAISY app with its conversion tools.");
  // Without an output selector the converter would install in Applications.
  if (!fs.readFileSync(converter, "utf8").includes("DAISY_APPS"))
    throw new Error("This DAISY release cannot save apps in MacLauncher. Choose a newer release.");
  return { ...native, converter };
}

function resolveExecutable(root) {
  const app = locatePackaged(root, [/^daisy.*\.app$/i, /\.app$/i]);
  return app && resolveAppBundleExecutablePath(app);
}

function createManager(dependencies = {}) {
  return createPinnedNativeManager({
    id: "daisy", label: "DAISY", sourceUrl: "https://github.com/nullmoth/daisy/releases",
    upstream: Upstream.github({ repository: "nullmoth/daisy", allArchitectures: true, recognize }),
    versionCompatibility: () => true,
    resolveExecutable, inspectRuntime, dependencies
  });
}

module.exports = createManager();
module.exports.createManager = createManager;
module.exports.resolveExecutable = resolveExecutable;
