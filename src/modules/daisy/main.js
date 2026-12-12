const path = require("node:path");
const manifest = require("./manifest.json");
const manager = require("./runtime/manager");
const { detectGame, decorateEntry, inputFor } = require("./detect");
const Conversion = require("./conversion");
const { prepareSandbox } = require("./sandbox");
const { spawnForegroundNativeGame } = require("../shared/runtime/native-focus");
const { bindNativeAppStop } = require("../shared/runtime/native-app-stop");
const { getUiServices } = require("../shared/ui-services");
const { withRuntimeMutation, withRuntimeUse } = require("../../core/coordinated-runtime-managers");
const { confirmToolInstall } = require("../shared/runtime/tool-install");

async function reveal(directory, context) {
  const { shell } = getUiServices(context);
  if (shell.openPath) {
    const problem = await shell.openPath(directory);
    if (problem) throw new Error(problem);
  } else await shell.showItemInFolder(directory);
  return { directory };
}

async function convertPlugin(entry, _payload, context) {
  if (!inputFor(entry)?.plugin) throw new Error("Choose a DAISY audio plug-in.");
  const select = () => manager.resolveSelection(entry, context.settings, context.userDataDir);
  let selection = select();
  if (!selection.ready) {
    if (!selection.version && !selection.discoveryRequired) throw new Error(selection.reason);
    await confirmToolInstall(context, { manager, version: selection.version, detail: "DAISY is required to convert this plug-in." });
    await withRuntimeMutation({ managerId: manager.id, version: selection.version }, () =>
      manager.installRuntime({ ...context, version: selection.version, architecture: selection.architecture,
        automatic: true, entry }), context);
    context.onRuntimeStateChange?.({ managerId: manager.id });
    selection = select();
  }
  if (!selection.ready) throw new Error(selection.reason);
  const { install, version } = selection;
  const output = await withRuntimeUse({ managerId: manager.id, version, sectionId: "default",
    sourcePath: install.installDir || install.executablePath }, async use => {
    const current = select();
    if (!current.ready || current.install.converter !== install.converter || current.version !== version)
      throw new Error("DAISY changed. Try Convert again.");
    return Conversion.prepare(entry, context, current, child => use.bind(child.pid));
  }, context);
  return reveal(output.directory, context);
}

async function launchRuntime(id, entry, context) {
  if (id !== "daisy" || inputFor(entry)?.plugin) return null;
  const selected = manager.resolveSelection(entry, context.settings, context.userDataDir);
  if (!selected.ready) throw new Error(selected.reason);
  await context.useRuntime?.({ managerId: manager.id, version: selected.version, sectionId: "default",
    sourcePath: selected.install.installDir || selected.install.executablePath });
  await context.flushRuntimeUses?.();
  const converted = await Conversion.prepare(entry, context, selected);
  const { executablePath, argumentsHint } = converted;
  const networkIsolationApplied = await prepareSandbox(entry, context, converted);
  // Only the converted program participates in foreground activation, graphics,
  // network isolation and Stop. Its own home and save paths stay unchanged.
  const originalSpawn = context.onProcessSpawn;
  context.onProcessSpawn = async child => {
    bindNativeAppStop(child, { executablePath: context.launchedPath?.(executablePath) || executablePath,
      platform: context.platform || process.platform, logger: context.logger });
    await originalSpawn?.(child);
  };
  try {
    const env = { ...process.env };
    if (argumentsHint) env.W64_ARGS = argumentsHint;
    return await spawnForegroundNativeGame({ context, executablePath, args: context.gameArguments || [],
      options: { cwd: path.dirname(executablePath), env, networkIsolationApplied } });
  } finally { context.onProcessSpawn = originalSpawn; }
}

const runtimeProvider = {
  runtimeId: "daisy", managerId: manager.id, runtime: manifest.runtime.entries.daisy,
  supports: { ...manifest.supports, saveLocationOverride: false },
  decorateEntry,
  supportsEntry: entry => Boolean(inputFor(entry)),
  canLaunchRuntime(id, entry) {
    const input = inputFor(entry);
    return id === "daisy" && process.platform === "darwin" && Boolean(input && !input.plugin);
  },
  graphicsLayer: entry => !inputFor(entry)?.plugin,
  resolveSaveLocations: () => ({ primaryDirectory: null, directories: [] }),
  resolveGraphicsInputs: entry => inputFor(entry)?.plugin ? null : { architecture: Conversion.targetArchitecture() },
  launchRuntime,
  actions: {
    revealWindowsFiles: (entry, _payload, context) => reveal(Conversion.gameDirectory(entry, context), context)
  }
};

module.exports = {
  id: manifest.id, manifest, detectGame, runtimeManagers: [manager], runtimeProvider,
  actions: {
    convertPlugin,
    revealPlugins: (entry, _payload, context) => reveal(Conversion.pluginDirectory(entry, context), context)
  }
};
