const manifest = require("./manifest.json");
const { detectGame } = require("./detect");
const NwjsLauncher = require("../shared/web/runtime/nwjs-launcher");
const NwjsPatchedLauncher = require("../shared/web/runtime/nwjs-patched-launcher");
const NwjsRuntimeManager = require("../shared/web/runtime/nwjs-manager");
const ElectronRuntimeManager = require("../shared/web/runtime/electron-manager");
// A web game whose release holds an Electron app can also run that app, in
// every module of web games (RPG Maker MV and MZ, Wolf RPG, TyranoScript and
// the others).
const ElectronApp = require("../shared/web/runtime/electron-app-provider");
const { withGreenworksDetection } = require("../shared/web/runtime/greenworks-detection");

async function launchRuntime(runtimeId, entry, context) {
  if (runtimeId === "nwjs") {
    const runtimeSettings =
      context?.runtimeSettings && typeof context.runtimeSettings === "object"
        ? context.runtimeSettings
        : null;
    return NwjsLauncher.launchRuntime({
      entry,
      moduleId: manifest.id,
      userDataDir: context.userDataDir,
      settings: context.settings,
      context,
      toolsButtonVisible: context.toolsButtonVisible,
      runtimeSettings,
      cheatsFilePath: context.cheatsFilePath,
      supportsCheats: false,
      logger: context.logger,
      onRuntimeStateChange: context.onRuntimeStateChange
    });
  }

  if (runtimeId === "nwjs-patched") {
    const runtimeSettings =
      context?.runtimeSettings && typeof context.runtimeSettings === "object"
        ? context.runtimeSettings
        : null;
    return NwjsPatchedLauncher.launchRuntime({
      entry,
      moduleId: manifest.id,
      userDataDir: context.userDataDir,
      settings: context.settings,
      context,
      toolsButtonVisible: context.toolsButtonVisible,
      runtimeSettings,
      cheatsFilePath: context.cheatsFilePath,
      supportsCheats: false,
      patchConfig: null,
      logger: context.logger,
      onRuntimeStateChange: context.onRuntimeStateChange
    });
  }

  return null;
}

module.exports = {
  ...require("../shared/web/metadata"),
  id: manifest.id,
  manifest,
  detectGame: withGreenworksDetection(detectGame),
  getRuntimeRequirements: NwjsPatchedLauncher.getRuntimeRequirements,
  launchRuntime,
  runtimeManagers: [NwjsRuntimeManager, ElectronRuntimeManager],
  runtimeProviders: [ElectronApp.provider]
};
