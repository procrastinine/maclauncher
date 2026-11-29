const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, shell, session, nativeImage, nativeTheme, screen, systemPreferences, safeStorage } = require("electron");

const Modules = require("../modules/registry");
const GameData = require("../modules/shared/game-data");
const GameStore = require("./game-store");
const NetworkAccess = require("../core/network-access");
const SteamClientStart = require("../modules/shared/runtime/steamworks/client-start");
const CleanupUtils = require("./cleanup-utils");
const LibraryState = require("./library-state");
const { sanitizeFileName, writeGameCommand } = require("./game-command");
const { gameImports, configureLauncherData } = require("./file-open");
const LibraryMaintenance = require("../core/library-maintenance");
const GameAvailability = require("../core/game-availability");
const GameRelocation = require("../core/game-relocation");
const { createAvailabilityMonitor } = require("./game-availability-monitor");
const { createLauncher, resolveModuleId, resolveHostedRuntimeInfo,
  resolveNativeLaunchPath, resolveModuleSettings, resolveRuntimeSupportForEntry, mergeSettingsChanges } = require("../core/launcher");
const { withoutClearedDefaults } = require("../core/settings-merge");
const { entryModuleLabels } = require("../core/entry-labels");
const { createElectronHostLaunch } = require("../core/electron-binary");
const { launchHostedProcess } = require("../core/hosted-process");
const { stopProcessTree } = require("../core/process-stop");
const { requestProcessStop, afterProcessStop } = require("../core/process-lifecycle");
const { observeGameProcess } = require("../core/game-process-events");
const { readJsonObject, readJsonDocument, onUnreadablePreserved, writeJsonAtomic } = require("../core/json-files");
const { coordinatorFor } = require("../core/runtime-coordinator");
const { createSettingsSnapshots } = require("../core/settings-snapshots");
const { applySaveIdentity } = require("../core/save-identity");
const { ORIGINAL_GAME_MIRRORS_MIGRATION, CURRENT_SETTINGS_MIGRATION, TRANSLATOR_ENVIRONMENT_MIGRATION, KOSMICKRISP_RENAME_MIGRATION, VULKAN_SETTING_MIGRATION } = require("../core/data-migration-ids");
const { createUtilityWindowController } = require("./utility-windows");
const { runRuntimeManagerAction } = require("../core/runtime-manager-service");
const { createBackendService } = require("../core/backend-worker-client");
const { createModuleActionRequests } = require("./module-action-requests");
const { loadLocalView } = require("../core/view-loading");
const { hydrateGameSaveLocations, selectKnownSaveLocation, saveDirectoryForEntry, canOverrideSaveLocation } = require("../core/save-locations");
const { watchFileChanges } = require("../core/watch-files");
const { resolveRuntimeSettingsSchema, buildRuntimeSettingsDefaults, normalizeRuntimeSettings,
  mergeRuntimeSettingsMap } = require("../core/runtime-settings");
const { createElectronGameHost } = require("../modules/shared/web/runtime/electron-host");
const { mergeDetectedEntry } = require("./launch-utils");
const { DownloadManager } = require("../modules/shared/runtime/download-manager");
const { createAppUpdater } = require("./app-update");
const { isAbortError } = require("../modules/shared/runtime/download-utils");
const { unavailableReason } = require("../modules/shared/runtime/host-settings");
const ReShade = require("../modules/shared/reshade");
const ReShadeFilters = require("../modules/shared/reshade/filter-library");
const GraphicsImports = require("../modules/shared/reshade/imports");
const EffectsPlan = require("../modules/shared/effects/plan");
const StoredPlan = require("../modules/shared/effects/stored-plan");
const EffectsRuntime = require("../modules/shared/effects/runtime");

const APP_NAME = "MacLauncher";

configureLauncherData(app, process.argv);
const userDataDir = app.getPath("userData");
// Shader metadata analyses and prepared live rows persist in this profile's
// graphics data.
require("../modules/shared/reshade/shader-traits").configure({userDataDir});
require("../modules/shared/effects/prepared-rows").configure({userDataDir});
const settingsCoordinator = coordinatorFor(userDataDir).client();
const settingsSnapshots = createSettingsSnapshots({
  readSettings: () => readSettingsDocument(),
  normalize: normalizeSettings,
  commitSettings: (before, next) => settingsCoordinator.applySettings(before, next)
});

const isDebug = process.env.MACLAUNCHER_DEBUG === "1";
const devtoolsEnv = process.env.MACLAUNCHER_DEVTOOLS;
const devtoolsEnabled = devtoolsEnv === "1" || (devtoolsEnv == null && (isDebug || !app.isPackaged));
const devtoolsAuto = devtoolsEnabled && process.env.MACLAUNCHER_DEVTOOLS_AUTO === "1";
const isSmoke = process.argv.includes("--maclauncher-smoke");
// Child game instances avoid launcher state writes to prevent cross-process races.
const isChildGame = process.argv.includes("--maclauncher-game-child");
const backgroundStartup = process.argv.includes("--background");

const DEFAULT_LAUNCHER_SETTINGS = {
  appearance: "system",
  showIcons: true,
  networkAccess: false,
  startSteamClient: "ask",
  showNonDefaultTags: true,
  checkForUpdatesAtLaunch: false,
  library: LibraryState.DEFAULT_LIBRARY_STATE
};

const GAME_SCHEMA_VERSION = GameStore.CURRENT_RECORD_SCHEMA_VERSION;

const ICON_EXTRACTION_ENABLED = process.env.MACLAUNCHER_ICON_EXTRACT !== "0";

const ICON_SOURCES = {
  MODULE: "module",
  APP: "app",
  EXE: "exe",
  MODULE_DEFAULT: "module-default"
};

const NWJS_VERSION_TOKEN = "{nwjsVersion}";

if (isDebug || isSmoke) {
  app.commandLine.appendSwitch("enable-logging");
  app.commandLine.appendSwitch("enable-crash-reporter");
}

function getArgValue(prefix) {
  const hit = process.argv.find(a => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function resolveAppBundlePath(execPath) {
  if (!execPath) return null;
  const marker = `${path.sep}Contents${path.sep}MacOS${path.sep}`;
  const idx = execPath.indexOf(marker);
  if (idx < 0) return null;
  return execPath.slice(0, idx);
}

function resolveAppBundleFromPath(value) {
  if (!value) return null;
  const resolved = path.resolve(value);
  const parts = resolved.split(path.sep);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    if (!part || !part.toLowerCase().endsWith(".app")) continue;
    const candidate = parts.slice(0, i + 1).join(path.sep);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {}
  }
  return null;
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function shallowEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    const av = a[key];
    const bv = b[key];
    if (Array.isArray(av) || Array.isArray(bv)) {
      if (!Array.isArray(av) || !Array.isArray(bv)) return false;
      if (av.length !== bv.length) return false;
      for (let i = 0; i < av.length; i++) {
        if (av[i] !== bv[i]) return false;
      }
      continue;
    }
    if (av !== bv) return false;
  }
  return true;
}

function createLogger() {
  const logDir = path.join(app.getPath("userData"), "logs");
  ensureDir(logDir);
  const logPath = path.join(logDir, "main.log");
  const sink = require("../core/buffered-log").createBufferedLog(logPath);

  function write(level, ...args) {
    const ts = new Date().toISOString();
    const message = require("node:util").formatWithOptions({ depth: 3, maxArrayLength: 30, maxStringLength: 4096 }, ...args).slice(0, 8192);
    sink.write(`[${ts}] [${level}] ${message}\n`);
    if (isDebug || level !== "debug") {
      // eslint-disable-next-line no-console
      console[level === "debug" ? "log" : level]?.(message);
    }
  }

  return {
    path: logPath,
    flush: sink.flush,
    hasPending: sink.hasPending,
    debug: (...a) => write("debug", ...a),
    info: (...a) => write("info", ...a),
    warn: (...a) => write("warn", ...a),
    error: (...a) => write("error", ...a)
  };
}

const logger = createLogger();
const gamePreparations = new Map();
const runtimeSettingsWindows = new Map();
// Tools button patches in progress for each game: the latest request and the
// last choice whose patch succeeded.
const toolsButtonPatches = new Map();
const gameRemovals = new Map();
const importProgress = new Map();
const graphicsImportControllers = new Map();
const graphicsLaunchWarnings = new Map();
// Non-blocking notices from a game's latest Play, such as a Steam start that
// timed out. They are replaced by the next Play.
const gameLaunchNotices = new Map();
let graphicsImportsClosing = false;
const runtimeStateSnapshots = {};
const { sanitizeRuntimeErrors } = require("../core/runtime-errors.mjs");
const TranslatorEnvironment = require("../modules/shared/runtime/translator-environment.mjs");
let runtimeInventoryRevision = 0;
const moduleStateSnapshots = {};
let snapshotSaveTimer;
let snapshotWrite = Promise.resolve();
const snapshotFile = path.join(userDataDir, "ui-state-cache.json");
// Cache identity follows the launcher CPU because its default runtime catalogs differ under Rosetta.
// Format 2 holds runtime states as backend lanes send them: encoded and limited to runnable builds.
const SNAPSHOT_FORMAT = 2;
try {
  const stat = fs.lstatSync(snapshotFile);
  if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 8 * 1024 ** 2) {
    const cached = sanitizeRuntimeErrors(JSON.parse(fs.readFileSync(snapshotFile, "utf8")));
    if (cached.format === SNAPSHOT_FORMAT && cached.platform === process.platform && cached.arch === process.arch && cached.version === app.getVersion()) {
      Object.assign(runtimeStateSnapshots, cached.runtimeManagers || {});
      Object.assign(moduleStateSnapshots, cached.moduleStates || {});
    }
  }
} catch {}
function saveStateSnapshotsSoon() {
  clearTimeout(snapshotSaveTimer);
  snapshotSaveTimer = setTimeout(() => {
    const value = JSON.stringify(sanitizeRuntimeErrors({ format: SNAPSHOT_FORMAT, platform: process.platform, arch: process.arch, version: app.getVersion(),
      runtimeManagers: runtimeStateSnapshots, moduleStates: moduleStateSnapshots }));
    snapshotWrite = snapshotWrite.catch(() => {}).then(async () => {
      const temporary = snapshotFile + ".tmp";
      await fs.promises.mkdir(userDataDir, { recursive: true });
      try { await fs.promises.writeFile(temporary, value, { mode: 0o600 }); await fs.promises.rename(temporary, snapshotFile); }
      finally { await fs.promises.rm(temporary, { force: true }); }
    }).catch(error => logger.debug("[state] cache write failed", error.message));
  }, 250);
  snapshotSaveTimer.unref();
}
function refreshRuntimeSnapshots(ids) {
  return backendService.request("state", "runtimeStates", loadSettings(), ids)
    .catch(error => logger.warn("[runtime] background inventory failed", error.message));
}
// A complete inventory read; returning to the app starts none while one runs.
let runtimeInventoryReading = null;
function readRuntimeInventory() {
  runtimeInventoryReading ||= refreshRuntimeSnapshots().finally(() => { runtimeInventoryReading = null; });
  return runtimeInventoryReading;
}
function refreshModuleSnapshots() {
  return backendService.request("state", "moduleStates", loadSettings())
    .catch(error => logger.warn("[modules] background state failed", error.message));
}
// Running sessions' own events, such as a list a session supplies to a picker.
const sessionEvents = require("./module-app-actions").createSessionEvents();
function followProcessActivation(request, options) {
  return require('./launch-activation').followProcessActivation(request, options, { systemPreferences, logger,
    native: () => require(path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'src/resources'), 'launch-activation.node')) });
}
const backendService = createBackendService({ userDataDir,
  appInfo: { appPath: app.getAppPath(), isPackaged: app.isPackaged, version: app.getVersion(),
    bootstrapPath: path.resolve(__dirname, "bootstrap.js"),
    execPath: process.execPath, resourcesPath: process.resourcesPath,
    paths: Object.fromEntries(["home", "appData", "desktop", "documents", "downloads", "temp"].map(name => [name, app.getPath(name)])) },
  callbacks: {
    followProcessActivation,
    openLiveVariableEditor: options => createLiveVariableEditorWindow(options),
    confirmRuntimeInstall: (plan, entry, options) => confirmRuntimeInstallation(plan, entry, options),
    ...Object.fromEntries(["showOpenDialog", "showSaveDialog", "showMessageBox"].map(method => [`dialog.${method}`, (...args) => {
      const options = args.at(-1);
      const owner = getLauncherDialogOwner();
      return owner ? dialog[method](owner, options) : dialog[method](options);
    }])),
    ...Object.fromEntries(["showItemInFolder", "openPath", "openExternal", "trashItem"].map(method => [`shell.${method}`, (...args) => shell[method](...args)])),
    chooseImportPath: async descriptor => {
      const options = { title: descriptor.label, buttonLabel: descriptor.buttonLabel || "Import",
        properties: [ ...(descriptor.kinds.includes("file") ? ["openFile"] : []), ...(descriptor.kinds.includes("directory") ? ["openDirectory"] : []) ],
        ...(descriptor.extensions?.length ? { filters: [{ name: "Runtime", extensions: descriptor.extensions }] } : {}),
        ...(typeof descriptor.message === "string" ? { message: descriptor.message } : {}),
        ...(typeof descriptor.defaultPath === "string" && path.isAbsolute(descriptor.defaultPath) ? { defaultPath: descriptor.defaultPath } : {}) };
      const owner = getLauncherDialogOwner();
      const selected = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      return selected.canceled ? null : selected.filePaths[0] || null;
    },
    chooseInstalledActionInput: async descriptor => {
      const options = { title: descriptor.label, buttonLabel: "Import", properties: ["openFile"],
        ...(descriptor.extensions?.length ? { filters: [{ name: descriptor.label, extensions: descriptor.extensions }] } : {}) };
      const owner = getLauncherDialogOwner();
      const selected = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      return selected.canceled || !selected.filePaths.length ? null : { filePaths: selected.filePaths, archivePath: selected.filePaths[0] };
    },
    storageUpkeepBusy: () => !storageUpkeepQuiet()
  },
  onEvent: (event, payload, lane) => {
    if (event === "sessionEvent") { sessionEvents.dispatch(payload);return; }
    if (event === "toolLaunch" || event === "gameProcess") { registerProcessRun(payload.gamePath, payload.child, payload.runtimeId); return; }
    if (event === "unreadablePreserved") { noticeUnreadable(payload); return; }
    if (event === "toolProcess") { logRuntimeToolSpawn(payload.process, payload, payload); return; }
    if (event === "log") { logger[payload.level]?.(...payload.args); return; }
    if (event === "runtimeState" || event === "moduleState") {
      const snapshots = event === "runtimeState" ? runtimeStateSnapshots : moduleStateSnapshots;
      const state = sanitizeRuntimeErrors(payload.state);
      if (JSON.stringify(snapshots[payload.id]) === JSON.stringify(state)) return;
      if (event === "runtimeState") {
        const inventory = state => [state?.installed, state?.sections?.map(section => [section.id, section.installed])];
        if (JSON.stringify(inventory(snapshots[payload.id])) !== JSON.stringify(inventory(state))) runtimeInventoryRevision += 1;
      }
      snapshots[payload.id] = state;
      saveStateSnapshotsSoon(); scheduleStateRebuild(); return;
    }
    if (event === "preparation") {
      if (payload.phase === "done") gamePreparations.delete(payload.gamePath);
      else gamePreparations.set(payload.gamePath, payload);
      broadcastActivity(); return;
    }
    if (event === "importProgress") {
      // The detected title and game type stay with the import's later phases.
      const known = importProgress.get(payload.inputPath);
      if (payload.phase === "done") importProgress.delete(payload.inputPath);
      else importProgress.set(payload.inputPath, { ...(known?.name ? { name: known.name, moduleId: known.moduleId } : {}), ...payload });
      broadcastActivity(); return;
    }
    if (event === "entryChanged") {
      const record = GameStore.readGameRecord(userDataDir, payload.gameId);
      if (record && gameRecordsCache) {
        const index = gameRecordsCache.findIndex(entry => entry.gameId === payload.gameId);
        if (index >= 0) gameRecordsCache[index] = record;
      }
      // A running session's targets are listed in the File and Dock menus.
      if (record && EphemeralEntries.isEphemeral(userDataDir, record)) setupAppMenu();
      scheduleStateRebuild(); return;
    }
    if (event === "runtimeChanged") {
      const entry = lane.startsWith("game:") && loadGamesHydrated({ persist: false }).find(game => `game:${game.gameId || game.gamePath}` === lane);
      const mod = entry && Modules.getModule(resolveModuleId(entry));
      const ids = payload.managerId ? [payload.managerId] : (mod?.runtimeManagers || []).map(manager => manager.id);
      void refreshRuntimeSnapshots(ids.length ? ids : undefined); return;
    }
    if (event === "settingsChanged") { scheduleStateRebuild(); return; }
    if (event === "downloads") {
      broadcastActivity();
      for (const progress of graphicsModelProgress) try { progress(); } catch {}
    }
  }
});
async function confirmRuntimeInstallation(plan, entry, {signal} = {}) {
  // `signal` closes the dialog as cancelled when its request is superseded.
  if (signal?.aborted) return false;
  if (plan?.kind === "licence") return require("./licence-sheet").show(plan, { parent: getLauncherDialogOwner(), signal });
  const versionLabel = [plan.label, plan.versionLabel || plan.version].filter(Boolean).join(" ");
  // A Play that needs several downloads asks once: one line per download with
  // its version and size, then their total.
  const companions = Array.isArray(plan.companions) ? plan.companions : [];
  const items = [{ ...plan, versionLabel: plan.versionLabel || plan.version }, ...companions];
  const size = bytes => `${Math.max(0.1, bytes / 1048576).toFixed(1)} MB`;
  const lines = [...items.map(item => [item.label, item.versionLabel].filter(Boolean).join(" ") + (item.bytes > 0 ? ` (${size(item.bytes)})` : "")),
    ...(items.every(item => item.bytes > 0) ? [`Total: ${size(items.reduce((sum, item) => sum + item.bytes, 0))}`] : [])];
  // One optional companion can be a checkbox, checked by default, so it can be
  // declined without cancelling the other downloads.
  const optional = companions.find(item => typeof item.checkboxLabel === "string" && item.checkboxLabel);
  if (optional?.fallbackLabel) lines.push(`Clearing "${optional.checkboxLabel}" uses ${optional.fallbackLabel} instead.`);
  // A download listed with others keeps its licence: the dialog names each one
  // and its first button agrees to them.
  const licences = companions.length ? items.filter(item => item.licenseRequired === true || typeof item.licenseUrl === "string") : [];
  if (licences.length) lines.push("", ...licences.map(item => typeof item.licenseUrl === "string" ? `${item.label} license: ${item.licenseUrl}` : `${item.label}: ${item.detail || "License terms apply."}`));
  const name = entry && (entry.name || path.basename(entry.gamePath || ""));
  const options = { type: "question", buttons: companions.length ? [licences.length ? "Agree, Download and Play" : "Download and Play", plan.optional ? "Play Without Downloading" : "Cancel"] : [plan.confirmLabel || "Download and Play", plan.cancelLabel || "Cancel"],
    defaultId: 0, cancelId: 1, ...(signal ? {signal} : {}),
    message: companions.length ? `Download what ${name || "this game"} needs?` : plan.message || `${plan.kind === "prerequisite" ? "Install" : "Download"} ${versionLabel}?`,
    detail: companions.length ? lines.join("\n") : [plan.detail || (entry ? `Required to run ${name}.` : "Required by this runtime."),
      ...(plan.fallbackLabel ? [`"${plan.cancelLabel || "Cancel"}" downloads ${plan.fallbackLabel}.`] : [])].join("\n\n"),
    ...(optional ? { checkboxLabel: optional.checkboxLabel, checkboxChecked: true } : {}) };
  const owner = getLauncherDialogOwner();
  const choice = owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options);
  if (choice.response !== 0) return false;
  const approval = plan.licenseRequired || licences.length ? { approved: true, licenseAccepted: true } : true;
  return optional && !choice.checkboxChecked ? { ...(approval === true ? { approved: true } : approval), companionsDeclined: true } : approval;
}
function logRuntimeToolSpawn(child, metadata, identity) {
  try {
    const pid = child?.pid, owner = metadata?.ownerName;
    const validId = value => typeof value === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(value);
    if (!Number.isSafeInteger(pid) || pid <= 0 || typeof owner !== "string" || !/^[a-zA-Z0-9._-]{1,128}$/.test(owner) ||
        !validId(identity?.gameId) || !validId(identity?.moduleId) || !Modules.getModule(identity.moduleId)) return;
    logger.info("[runtime-tool] %s", JSON.stringify({ event: "spawn", pid, owner, gameId: identity.gameId,
      moduleId: identity.moduleId, ...(validId(identity.runtimeId) ? { runtimeId: identity.runtimeId } : {}) }));
  } catch { /* Logging cannot change tool launch or process ownership. */ }
}
const launcherService = createLauncher({
  userDataDir, logger, app, ui: { shell, dialog, nativeImage, systemPreferences, followProcessActivation }, writeCheatsFile,
  getRuntimeManagerState: id => runtimeStateSnapshots[id] || { installed: [] },
  downloads: () => downloadManager,
  confirmRuntimeInstall: confirmRuntimeInstallation,
  onToolProcessSpawn: logRuntimeToolSpawn,
  onPreparationChange: preparation => {
    if (preparation.phase === "done") gamePreparations.delete(preparation.gamePath);
    else gamePreparations.set(preparation.gamePath, preparation);
    broadcastActivity();
  },
  isGameRunning: entry => Boolean(runningGameSessions.get(entry.gamePath)?.size),
  launchHosted: (entry, runtimeId, context) => launchHostedRuntimeChild(entry, runtimeId, context),
  onEntryChange: (entry, patch) => {
    const games = loadGamesHydrated({ persist: false });
    const stored = games.find(game => game.gameId === entry.gameId);
    if (!stored) return;
    for (const key of ["contentRootDir", "defaultSaveDir", "moduleData", "runtimeData"]) {
      if (Object.hasOwn(patch || {}, key)) stored[key] = patch[key];
    }
    saveGameRecords(games);
    cachedState = buildState(loadSettings(), games);
    broadcastState();
  },
  onRuntimeStateChange: () => scheduleStateRebuild()
});

function getModuleCheats(moduleId) {
  const moduleInfo = Modules.getModuleInfo(moduleId);
  if (!moduleInfo?.supports?.cheats) return null;
  const mod = Modules.getModule(moduleId);
  const cheats = mod?.cheats;
  if (!cheats || typeof cheats.normalize !== "function") return null;
  if (!cheats.defaults || typeof cheats.defaults !== "object") return null;
  return cheats;
}

function getCheatsPatcherIfSupported(moduleId) {
  const moduleInfo = Modules.getModuleInfo(moduleId);
  if (!moduleInfo?.supports?.cheatsPatcher) return null;
  if (!getModuleCheats(moduleId)) return null;
  const mod = Modules.getModule(moduleId);
  return mod?.cheats?.patcher || null;
}

function normalizeCheatsForModule(moduleId, input) {
  const cheats = getModuleCheats(moduleId);
  if (!cheats) return null;
  return cheats.normalize(input);
}

function cheatsEqualForModule(moduleId, a, b) {
  const cheats = getModuleCheats(moduleId);
  if (!cheats) return true;
  if (typeof cheats.equals === "function") return cheats.equals(a, b);
  const aa = cheats.normalize(a);
  const bb = cheats.normalize(b);
  for (const key of Object.keys(cheats.defaults || {})) {
    if (aa[key] !== bb[key]) return false;
  }
  return true;
}

function attachWebContentsLogging(wc, label) {
  wc.on("console-message", event => {
    const level = event?.level ?? event?.severity;
    const message = event?.message ?? event?.text;
    const line = event?.line ?? event?.lineNumber;
    const sourceId = event?.sourceId ?? event?.sourceURL ?? event?.source;

    const msg = String(message ?? "");
    if (/Electron Security Warning \(Insecure Content-Security-Policy\)/.test(msg)) return;
    if (/Canvas2D: .*willReadFrequently/i.test(msg)) return;
    if (/CanvasTextAlign/i.test(msg) && /not a valid enum value/i.test(msg)) return;

    logger.info(`[${label}] console(${level}) ${message} (${sourceId}:${line})`);
  });
  wc.on("render-process-gone", (_event, details) => {
    logger.error(`[${label}] render-process-gone`, details);
  });
  wc.on("unresponsive", () => {
    logger.warn(`[${label}] unresponsive`);
  });
}

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

// An unreadable settings document is kept byte for byte beside it before any
// save, and one notice names the copy. Its readable top-level settings remain.
function readSettingsDocument() {
  let document = readJsonDocument(settingsPath());
  if (document?.dataMigrations?.[CURRENT_SETTINGS_MIGRATION]?.complete !== true)
    document = require("../core/backcompat/settings-conversions").migrateLegacySettings(document, { userDataDir, registry: Modules, logger,
      commitSettings: (before, next) => settingsCoordinator.applySettings(before, next) });
  // Wine environment variable lists move into the translator environment
  // before normalization drops their retired field.
  const environment = document?.dataMigrations?.[TRANSLATOR_ENVIRONMENT_MIGRATION];
  if (environment?.complete !== true && environment?.settings !== true)
    document = require("../core/backcompat/translator-environment").migrateSettings(document, { userDataDir, registry: Modules, logger,
      commitSettings: (before, next) => settingsCoordinator.applySettings(before, next) });
  // MacLauncher KosmicKrisp settings and choices saved under its former ID
  // move to the current ID.
  const rename = document?.dataMigrations?.[KOSMICKRISP_RENAME_MIGRATION];
  if (rename?.complete !== true && rename?.settings !== true)
    document = require("../core/backcompat/kosmickrisp-rename").migrateSettings(document, { userDataDir, logger,
      commitSettings: (before, next) => settingsCoordinator.applySettings(before, next) });
  // Move the Vulkan role before normalization or any default/record cache read.
  if (document?.dataMigrations?.[VULKAN_SETTING_MIGRATION]?.complete !== true)
    document = require("../core/backcompat/vulkan-setting").migrateSettings(document || {}, { userDataDir,
      commitSettings: (before, next) => settingsCoordinator.applySettings(before, next) });
  return document;
}

// One notice names each new copy of an unreadable stored document, whether
// this process or a backend worker made it. Copies made together share one.
const unreadableNotices = [];
function noticeUnreadable({file, copy} = {}) {
  if (typeof file !== "string" || typeof copy !== "string") return;
  logger.warn(`[storage] ${file} could not be read; it was kept as ${copy}.`);
  if (unreadableNotices.push({file, copy}) > 1) return;
  void app.whenReady().then(() => {
    const notices = unreadableNotices.splice(0), owner = getLauncherDialogOwner();
    const options = {type: "warning", message: notices.length === 1 ? `${path.basename(notices[0].file)} could not be read.` : "Stored files could not be read.",
      detail: `${notices.map(notice => `${notice.file} was kept as ${path.basename(notice.copy)}.`).join("\n")}\n\nThe parts that could be read are kept.`};
    return owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options);
  }).catch(failure => logger.warn("[storage] The unreadable file notice could not be shown.", failure?.message));
}
onUnreadablePreserved(noticeUnreadable);

function buildDefaultModuleSettings() {
  const out = {};
  for (const mod of Modules.listModules()) {
    const defaults =
      mod && typeof mod === "object" && mod.settingsDefaults && typeof mod.settingsDefaults === "object"
        ? mod.settingsDefaults
        : {};
    out[mod.id] = { ...defaults };
  }
  return out;
}

function normalizeModuleSettings(settings) {
  const defaults = buildDefaultModuleSettings();
  const moduleSettings = settings.modules && typeof settings.modules === "object" ? settings.modules : {};
  const merged = {};

  for (const [id, base] of Object.entries(defaults)) {
    const incoming = moduleSettings[id] && typeof moduleSettings[id] === "object" ? moduleSettings[id] : {};
    merged[id] = { ...base, ...incoming };
  }

  for (const [id, incoming] of Object.entries(moduleSettings)) {
    if (merged[id]) continue;
    merged[id] = incoming && typeof incoming === "object" ? { ...incoming } : {};
  }

  settings.modules = merged;
}

function normalizeLauncherSettings(settings) {
  const current = settings.launcher && typeof settings.launcher === "object" ? settings.launcher : {};
  const library = LibraryState.normalizeLibraryState(current.library);
  settings.launcher = { ...DEFAULT_LAUNCHER_SETTINGS, ...current, networkAccess: current.networkAccess === true,
    checkForUpdatesAtLaunch: current.checkForUpdatesAtLaunch === true, startSteamClient: SteamClientStart.startPreference(current.startSteamClient),
    appearance: ["system", "light", "dark"].includes(current.appearance) ? current.appearance : "system", library };
  // Global translator environment values are read leniently: malformed entries are left out.
  if (current.translatorEnvironment !== undefined) {
    const store = TranslatorEnvironment.readStore(current.translatorEnvironment);
    if (Object.keys(store).length) settings.launcher.translatorEnvironment = store;
    else delete settings.launcher.translatorEnvironment;
  }
  // Graphics shortcuts keep only assignments that pass the native-shortcut rules.
  if (current.graphicsShortcuts !== undefined) settings.launcher.graphicsShortcuts = require("../modules/shared/graphics-shortcuts.mjs").normalize(current.graphicsShortcuts);
  if (current.graphicsScreenshotFolder !== undefined && !(typeof current.graphicsScreenshotFolder === "string" && path.isAbsolute(current.graphicsScreenshotFolder)))
    delete settings.launcher.graphicsScreenshotFolder;
}

function pruneRuntimeSettingsDefaults(settings) {
  let changed = false;
  const modules = settings?.modules && typeof settings.modules === "object" ? settings.modules : {};
  for (const [moduleId, moduleSettings] of Object.entries(modules)) {
    if (!moduleSettings || typeof moduleSettings !== "object") continue;
    const moduleInfo = Modules.getModuleInfo(moduleId);
    const runtimeSettings =
      moduleSettings.runtimeSettings && typeof moduleSettings.runtimeSettings === "object"
        ? moduleSettings.runtimeSettings
        : null;
    if (!runtimeSettings) continue;
    for (const [runtimeId, runtimeOverride] of Object.entries(runtimeSettings)) {
      const schema = resolveRuntimeSettingsSchema(moduleInfo, runtimeId);
      if (!schema) {
        delete runtimeSettings[runtimeId];
        changed = true;
        continue;
      }
      const globalDefaults = readRuntimeDefaults(runtimeId, moduleInfo) || buildRuntimeSettingsDefaults(schema);
      const normalized = normalizeRuntimeSettings(schema, runtimeOverride, globalDefaults);
      if (shallowEqual(normalized, globalDefaults)) {
        delete runtimeSettings[runtimeId];
        changed = true;
        continue;
      }
      if (!shallowEqual(normalized, runtimeOverride)) {
        runtimeSettings[runtimeId] = normalized;
        changed = true;
      }
    }
    if (Object.keys(runtimeSettings).length === 0) {
      delete moduleSettings.runtimeSettings;
      changed = true;
    }
  }

  return changed;
}

function resolveDefaultRuntimeForModule(moduleInfo, moduleSettings) {
  const hostedId = resolveHostedRuntimeInfo(moduleInfo)?.id;
  const fallback = moduleInfo?.runtime?.default || hostedId || "";
  const value = typeof moduleSettings?.defaultRuntime === "string" ? moduleSettings.defaultRuntime : "";
  const normalized = value.trim().toLowerCase();
  return normalized || fallback;
}

function resolveToolsButtonVisible(entry, settings) {
  const moduleId = resolveModuleId(entry);
  const moduleInfo = Modules.getModuleInfo(moduleId);
  if (!getModuleCheats(moduleId)) return false;

  const moduleSettings = resolveModuleSettings(settings, moduleId);
  const moduleData = entry?.moduleData && typeof entry.moduleData === "object" ? entry.moduleData : {};

  if (typeof moduleData.toolsButtonVisibleOverride === "boolean") {
    return moduleData.toolsButtonVisibleOverride;
  }
  if (typeof moduleSettings.toolsButtonVisible === "boolean") {
    return moduleSettings.toolsButtonVisible;
  }
  return true;
}

function listRuntimeManagers() {
  const seen = new Map();
  for (const id of Modules.listModuleIds()) {
    const mod = Modules.getModule(id);
    const managers = Array.isArray(mod?.runtimeManagers) ? mod.runtimeManagers : [];
    for (const manager of managers) {
      if (!manager || !manager.id) continue;
      if (!seen.has(manager.id)) seen.set(manager.id, manager);
    }
  }
  for (const manager of Modules.listSharedRuntimeManagers()) {
    if (!manager || !manager.id) continue;
    if (!seen.has(manager.id)) seen.set(manager.id, manager);
  }
  return Array.from(seen.values());
}

function getRuntimeManager(managerId) {
  return listRuntimeManagers().find(manager => manager.id === managerId) || null;
}

function resolvePreferredNwjsVersion(settings, userDataDir) {
  const manager = getRuntimeManager("nwjs");
  return manager?.resolveRuntimeConfig?.({ userDataDir, managerSettings: settings?.runtimes?.nwjs })?.version || null;
}

function resolveUserAgentSuffix(rawSuffix, { settings, userDataDir, nwjsVersion } = {}) {
  const suffix = typeof rawSuffix === "string" ? rawSuffix.trim() : "";
  if (!suffix) return "";
  if (!suffix.includes(NWJS_VERSION_TOKEN)) return suffix;
  const resolvedVersion = nwjsVersion || resolvePreferredNwjsVersion(settings, userDataDir);
  if (!resolvedVersion) return "";
  return suffix.split(NWJS_VERSION_TOKEN).join(resolvedVersion);
}

function resolveRuntimeLabel(runtimeId, moduleInfo) {
  const entryLabel = resolveRuntimeEntry(moduleInfo, runtimeId)?.label;
  if (entryLabel) return entryLabel;
  const moduleLabel = moduleInfo?.runtime?.labels?.[runtimeId];
  if (moduleLabel) return moduleLabel;
  if (runtimeId === "native") return "Native app";
  const manager = getRuntimeManager(runtimeId);
  if (manager?.label) return manager.label;
  if (typeof runtimeId === "string" && runtimeId) {
    return runtimeId.charAt(0).toUpperCase() + runtimeId.slice(1);
  }
  return "Runtime";
}

function resolveRuntimeName(runtimeId, moduleInfo) {
  const label = resolveRuntimeLabel(runtimeId, moduleInfo);
  if (!label) return "Runtime";
  return label.toLowerCase().includes("runtime") ? label : `${label} runtime`;
}

function resolveRuntimeEntry(moduleInfo, runtimeId) {
  const entries = moduleInfo?.runtime?.entries;
  if (!entries || typeof entries !== "object") return null;
  const entry = entries[runtimeId];
  return entry && typeof entry === "object" ? entry : null;
}

function readRuntimeDefaults(runtimeId, moduleInfo) {
  return launcherService.runtimeSettingsStore.readDefaults(runtimeId, moduleInfo);
}

function resolveModuleRuntimeSettings(settings, moduleId, moduleInfo, runtimeId) {
  return launcherService.runtimeSettingsStore.resolveForModule(settings, moduleId, moduleInfo, runtimeId);
}

function resolveRuntimeSettingsForEntry(entry, settings, moduleInfo, runtimeId) {
  return launcherService.runtimeSettingsStore.resolveForEntry(entry, settings, moduleInfo, runtimeId);
}

// A module can confirm a settings change that needs a system permission. A
// declined permission keeps the module's replacement value.
function reviewRuntimeSettings(moduleId, runtimeId, next, previous) {
  const review = Modules.getModule(moduleId)?.reviewRuntimeSettings;
  if (typeof review !== "function") return next;
  try { return review(runtimeId, next, previous, { systemPreferences }) || next; }
  catch (error) { logger.warn("[runtime] Settings review failed:", error.message); return next; }
}

function loadSettings() {
  return settingsSnapshots.load();
}

function normalizeSettings(settings) {
  if (!settings.modules || typeof settings.modules !== "object") settings.modules = {};
  if (!settings.runtimes || typeof settings.runtimes !== "object") settings.runtimes = {};
  if (!settings.launcher || typeof settings.launcher !== "object") settings.launcher = {};

  normalizeModuleSettings(settings);
  normalizeLauncherSettings(settings);
  settings.runtimes = withoutClearedDefaults(settings.runtimes);
  lastRuntimeSettingsMigration = pruneRuntimeSettingsDefaults(settings);

  const keep = new Set(["modules", "runtimes", "launcher", "dataMigrations"]);
  for (const key of Object.keys(settings)) {
    if (!keep.has(key)) delete settings[key];
  }
  return settings;
}

function loadSettingsHydrated({ persist = true } = {}) {
  const settings = loadSettings();
  if (lastRuntimeSettingsMigration && persist) saveSettings(settings);
  return settings;
}

function saveSettings(next) {
  return settingsSnapshots.save(next);
}

function serializeGameEntry(entry) {
  if (!entry || typeof entry !== "object") throw new Error("Missing game entry.");
  const gameId = entry.gameId;
  if (!gameId) throw new Error("Missing gameId.");
  return {
    schemaVersion: GAME_SCHEMA_VERSION,
    gameId,
    order: Number.isFinite(entry.order) ? entry.order : null,
    createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : null,
    updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : null,
    gamePath: entry.gamePath || null,
    importPath: entry.importPath || null,
    name: entry.name || null,
    notes: typeof entry.notes === "string" ? entry.notes : "",
    launchArguments: typeof entry.launchArguments === "string" ? entry.launchArguments : "",
    ...(entry.translatorEnvironment && typeof entry.translatorEnvironment === "object" && !Array.isArray(entry.translatorEnvironment)
      ? { translatorEnvironment: entry.translatorEnvironment } : {}),
    networkAccess: typeof entry.networkAccess === "boolean" ? entry.networkAccess :
      NetworkAccess.preferenceForEntry(entry, loadSettings(), entry.runtimeId),
    ...(entry.startSteamClient !== undefined ? {startSteamClient: SteamClientStart.startPreference(entry.startSteamClient)} : {}),
    // A valid plan is kept as is and an invalid one byte-equivalent.
    effects: StoredPlan.serialize(entry.effects),
    ...(graphicsNotices(entry.effectsNotices) ? {effectsNotices: graphicsNotices(entry.effectsNotices)} : {}),
    moduleId: entry.moduleId || null,
    gameType: entry.gameType ?? null,
    indexDir: entry.indexDir || null,
    indexHtml: entry.indexHtml || null,
    contentRootDir: entry.contentRootDir || null,
    defaultSaveDir: entry.defaultSaveDir || null,
    saveLocations: Array.isArray(entry.saveLocations) ? entry.saveLocations : [],
    saveDirOverride: entry.saveDirOverride ?? null,
    nativeAppPath: entry.nativeAppPath || null,
    runtimeId: entry.runtimeId || null,
    runtimeData: entry.runtimeData && typeof entry.runtimeData === "object" ? entry.runtimeData : {},
    runtimeSettings:
      entry.runtimeSettings && typeof entry.runtimeSettings === "object" ? entry.runtimeSettings : {},
    moduleData: entry.moduleData && typeof entry.moduleData === "object" ? entry.moduleData : {},
    cheats: entry.cheats ?? null,
    iconPath: entry.iconPath || null,
    iconSource: entry.iconSource || null,
    lastPlayedAt: entry.lastPlayedAt ?? null,
    lastBuiltAt: entry.lastBuiltAt ?? null,
    // A session entry keeps its kind for the library view; its directory's
    // marker decides removal.
    ...(entry.ephemeral === true ? { ephemeral: true } : {})
  };
}

// Notices from the one-time graphics upgrade, kept until they are resolved.
function graphicsNotices(value) {
  if (!Array.isArray(value)) return null;
  const notices = value.filter(notice => notice && typeof notice.message === "string" && (notice.rowId === undefined || typeof notice.rowId === "string"))
    .slice(0, 64).map(notice => ({...(notice.rowId !== undefined ? {rowId: notice.rowId.slice(0, 128)} : {}), message: notice.message.slice(0, 1024)}));
  return notices.length ? notices : null;
}

function isGameRemoving(entry) {
  return gameRemovals.has(entry?.gamePath) || [...gameRemovals.values()].some(item => item.gameId === entry?.gameId);
}

function assertGameNotRemoving(entry) {
  if (isGameRemoving(entry)) throw Object.assign(new Error("Game removal is in progress. Try again when it finishes."), { code: "GAME_IN_USE" });
}

function saveGameRecord(entry, { baseline } = {}) {
  assertGameNotRemoving(entry);
  const requested = serializeGameEntry(entry);
  const index = gameRecordsCache?.findIndex(game => game.gameId === requested.gameId) ?? -1;
  const current = GameStore.readGameRecord(app.getPath("userData"), requested.gameId);
  const previous = baseline || (index >= 0 ? serializeGameEntry(gameRecordsCache[index]) : current && serializeGameEntry(current));
  // Apply this operation's delta to disk, including worker changes that have
  // not reached the main-process cache through entryChanged yet.
  const record = current ? mergeSettingsChanges(previous, requested, current) : requested;
  if (!current || JSON.stringify(current) !== JSON.stringify(record)) GameStore.writeGameRecord(app.getPath("userData"), record);
  if (gameRecordsCache) {
    if (index >= 0) gameRecordsCache[index] = record;
    else gameRecordsCache.push(record);
  }
  return record;
}

function saveGameRecords(entries) {
  gameRecordsCache = (entries || []).map(entry => isGameRemoving(entry) ? serializeGameEntry(entry) : saveGameRecord(entry));
}

// `changed` names the one record an import added or updated. Only that record
// is written then; the others keep their cached records, which entryChanged
// events keep current, and are not read again from disk.
function persistGames(entries, changed = null) {
  if (changed) {
    const record = saveGameRecord(changed);
    const cached = new Map((gameRecordsCache || []).map(game => [game.gameId, game]));
    gameRecordsCache = entries.map(game => game.gameId === record.gameId ? record : cached.get(game.gameId) || serializeGameEntry(game));
  } else saveGameRecords(entries);
  syncCheatsFiles(entries);
}

let gameRecordsCache = null;
// `clone: false` returns the cached records themselves, for a caller that only
// reads them.
function loadGamesHydrated({ persist = true, clone = true } = {}) {
  if (gameRecordsCache) return clone ? structuredClone(gameRecordsCache) : gameRecordsCache;
  const games = GameStore.loadGames(app.getPath("userData"));
  let changed = false;
  try {
    if (hydrateCheatsFromFiles(games)) changed = true;
  } catch {}
  if (changed && persist) saveGameRecords(games);
  gameRecordsCache = games;
  return clone ? structuredClone(games) : games;
}

// One library record for a request about one game, without copying the
// whole library.
function loadGameHydrated(gamePath) {
  if (!gameRecordsCache) loadGamesHydrated({ persist: false });
  const entry = findGameByPath(gameRecordsCache, gamePath);
  return entry ? structuredClone(entry) : null;
}

function orderGames(games, library) {
  return LibraryState.buildOrderedGames(games, library).ordered;
}

function assignGameOrder(games) {
  return LibraryState.applyOrderToEntries(games);
}

function findGameByPath(games, gamePath) {
  const target = typeof gamePath === "string" ? gamePath : "";
  if (!target) return null;
  return (games || []).find(entry => entry?.gamePath === target) || null;
}

function cheatsFilePathForGame(gameId) {
  if (!gameId) return null;
  if ([...gameRemovals.values()].some(item => item.gameId === gameId)) return null;
  const dir = GameData.resolveGameDir(app.getPath("userData"), gameId);
  if (!dir) return null;
  ensureDir(dir);
  return GameData.resolveGameCheatsPath(app.getPath("userData"), gameId);
}

const cheatsFileLastWritten = new Map();
const cheatsFileWatchers = new Map();
const cheatsFileDebounceTimers = new Map();
const cheatsFileToGameId = new Map();
const cheatsFileToModuleId = new Map();

function writeCheatsFile(gameId, moduleId, cheats) {
  const normalized = normalizeCheatsForModule(moduleId, cheats);
  if (!normalized) return null;
  const p = cheatsFilePathForGame(gameId);
  if (!p) return null;
  const json = JSON.stringify(normalized, null, 2);
  if (cheatsFileLastWritten.get(p) === json) return p;
  try {
    // A damaged cheats file is kept beside it; a file that cannot be read now
    // is not replaced. A file that already holds these cheats stays as it is.
    if (JSON.stringify(readJsonDocument(p), null, 2) !== json) writeJsonAtomic(p, normalized);
    cheatsFileLastWritten.set(p, json);
  } catch (error) {
    logger.error("[cheats] write failed", String(error?.message || error));
    throw error;
  }
  return p;
}

function readCheatsFile(gameId, moduleId) {
  const p = cheatsFilePathForGame(gameId);
  if (!p) return null;
  if (!fs.existsSync(p)) return null;
  try {
    const raw = fs.readFileSync(p, "utf8");
    const parsed = JSON.parse(raw);
    return normalizeCheatsForModule(moduleId, parsed);
  } catch {
    return null;
  }
}

function hydrateCheatsFromFiles(games) {
  const recents = Array.isArray(games) ? games : [];
  let changed = false;
  for (const entry of recents) {
    if (!entry || !entry.gameId) continue;
    const moduleId = resolveModuleId(entry);
    if (!getModuleCheats(moduleId)) continue;
    const fromFile = readCheatsFile(entry.gameId, moduleId);
    if (!fromFile) continue;
    if (cheatsEqualForModule(moduleId, entry.cheats, fromFile)) continue;
    entry.cheats = fromFile;
    changed = true;
  }
  return changed;
}

function scheduleCheatsFileRead(filePath) {
  const existing = cheatsFileDebounceTimers.get(filePath);
  if (existing) clearTimeout(existing);
  const t = setTimeout(() => {
    cheatsFileDebounceTimers.delete(filePath);
    applyCheatsFileUpdate(filePath);
  }, 75);
  cheatsFileDebounceTimers.set(filePath, t);
}

function applyCheatsFileUpdate(filePath) {
  const gameId = cheatsFileToGameId.get(filePath);
  const moduleId = cheatsFileToModuleId.get(filePath);
  if (!gameId) return;
  if (!moduleId) return;

  let raw = null;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return;
  }

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }

  const nextCheats = normalizeCheatsForModule(moduleId, parsed);
  if (!nextCheats) return;

  const games = loadGamesHydrated({ persist: false });
  const entry = games.find(r => r.gameId === gameId);
  if (!entry || isGameRemoving(entry)) return;

  if (cheatsEqualForModule(moduleId, entry.cheats, nextCheats)) return;
  entry.cheats = nextCheats;
  entry.updatedAt = Date.now();
  saveGameRecord(entry);
  cachedState = buildState(loadSettings(), games);
  broadcastState();
}

function syncCheatsFiles(games) {
  const recents = Array.isArray(games) ? games : [];
  const wanted = new Map();

  for (const entry of recents) {
    if (!entry || !entry.gameId || isGameRemoving(entry)) continue;
    const moduleId = resolveModuleId(entry);
    if (!getModuleCheats(moduleId)) continue;
    const gameId = entry.gameId;
    const p = cheatsFilePathForGame(gameId);
    if (!p) continue;
    wanted.set(p, gameId);
    cheatsFileToGameId.set(p, gameId);
    cheatsFileToModuleId.set(p, moduleId);
    writeCheatsFile(gameId, moduleId, entry.cheats);

    if (!cheatsFileWatchers.has(p)) {
      try {
        const watcher = watchFileChanges(p, () => scheduleCheatsFileRead(p));
        cheatsFileWatchers.set(p, watcher);
      } catch {}
    }
  }

  for (const p of cheatsFileToGameId.keys()) {
    if (wanted.has(p)) continue;
    try {
      cheatsFileWatchers.get(p)?.close();
    } catch {}
    cheatsFileWatchers.delete(p);
    clearTimeout(cheatsFileDebounceTimers.get(p));
    cheatsFileDebounceTimers.delete(p);
    cheatsFileToGameId.delete(p);
    cheatsFileToModuleId.delete(p);
    cheatsFileLastWritten.delete(p);
  }
}

function resolveModuleNativeLaunchPath(entry, mod) {
  return launcherService.resolveModuleNativeLaunchPath(entry, mod);
}

function resolveRuntimeForEntry(requestedRuntime, mod, moduleInfo, entry, moduleSettings, settings) {
  return launcherService.resolveRuntimeForEntry(requestedRuntime, mod, moduleInfo, entry, moduleSettings, settings);
}

function normalizeIconPath(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    if (!fs.existsSync(trimmed)) return null;
    if (!fs.statSync(trimmed).isFile()) return null;
  } catch {
    return null;
  }
  return trimmed;
}

function resolveImportPath(entry) {
  const raw = typeof entry?.importPath === "string" ? entry.importPath.trim() : "";
  if (raw) return raw;
  const gamePath = typeof entry?.gamePath === "string" ? entry.gamePath.trim() : "";
  if (gamePath && gamePath.toLowerCase().endsWith(".app")) return gamePath;
  return null;
}

function resolveDetectPath(entry) {
  const importPath = resolveImportPath(entry);
  if (importPath) {
    try {
      if (fs.existsSync(importPath)) return importPath;
    } catch {}
  }
  return typeof entry?.gamePath === "string" ? entry.gamePath : "";
}

async function resolveModuleIconPath(mod, entry) {
  if (typeof mod?.resolveGameIcon !== "function") return null;
  try {
    return normalizeIconPath(await backendService.request("icons", "resolveModuleIcon", entry));
  } catch {
    return null;
  }
}

function resolveModuleDefaultIconPath(moduleId) {
  const moduleDir = Modules.getModuleDir(moduleId);
  if (!moduleDir) return null;
  return normalizeIconPath(path.join(moduleDir, "resources", "icon.png"));
}

// Decoded previews persist across launches in their own file, so the first
// library paint after a start shows every icon whose file has not changed.
const ICON_PREVIEW_FORMAT = 1;
const iconPreviewFile = path.join(userDataDir, "icon-previews.json");
function readIconPreviews(file, version) {
  const previews = new Map();
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 ** 2) return previews;
    const cached = JSON.parse(fs.readFileSync(file, "utf8"));
    if (cached?.format !== ICON_PREVIEW_FORMAT || cached.version !== version || !Array.isArray(cached.previews)) return previews;
    for (const [iconPath, value] of cached.previews) {
      if (typeof iconPath !== "string" || !value || ![value.mtimeMs, value.ctimeMs, value.size].every(Number.isFinite)) continue;
      if (value.url !== null && !(typeof value.url === "string" && value.url.startsWith("data:image/"))) continue;
      previews.set(iconPath, { mtimeMs: value.mtimeMs, ctimeMs: value.ctimeMs, size: value.size, url: value.url });
    }
  } catch {}
  return previews;
}
const iconDataUrlCache = readIconPreviews(iconPreviewFile, app.getVersion());
let iconPreviewSaveTimer, iconPreviewWrite = Promise.resolve();
function saveIconPreviewsSoon() {
  clearTimeout(iconPreviewSaveTimer);
  iconPreviewSaveTimer = setTimeout(() => {
    const value = JSON.stringify({ format: ICON_PREVIEW_FORMAT, version: app.getVersion(), previews: [...iconDataUrlCache] });
    iconPreviewWrite = iconPreviewWrite.catch(() => {}).then(async () => {
      const temporary = iconPreviewFile + ".tmp";
      await fs.promises.mkdir(userDataDir, { recursive: true });
      try { await fs.promises.writeFile(temporary, value, { mode: 0o600 }); await fs.promises.rename(temporary, iconPreviewFile); }
      finally { await fs.promises.rm(temporary, { force: true }); }
    }).catch(error => logger.debug("[icons] preview cache write failed", error.message));
  }, 250);
  iconPreviewSaveTimer.unref?.();
}
// Size and timestamps identify a file version. Inode numbers are not compared:
// Electron's ASAR file system reports a new inode on every stat of an archived
// file, such as a module's default icon inside a packaged app.
const sameIconFile = (cached, stat) => cached && cached.mtimeMs === stat.mtimeMs && cached.ctimeMs === stat.ctimeMs && cached.size === stat.size;

// A decoded preview, or null for a file that is not a readable image, is kept
// per file version so a state rebuild never decodes the same file again.
function decodeIcon(iconPath, stat) {
  let url = null;
  try {
    const img = nativeImage.createFromPath(iconPath);
    if (img && !img.isEmpty()) {
      const size = img.getSize();
      const longest = Math.max(size.width, size.height);
      const preview = longest > 128 ? img.resize({
        width: Math.max(1, Math.round(size.width * 128 / longest)),
        height: Math.max(1, Math.round(size.height * 128 / longest)),
        quality: "best"
      }) : img;
      const encoded = preview.toDataURL();
      if (encoded && typeof encoded === "string") url = encoded;
    }
  } catch {}
  iconDataUrlCache.set(iconPath, { mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, url });
  // Room for every library icon, so a state rebuild in a large library never
  // decodes and resizes all icons again.
  const limit = Math.max(256, 2 * (gameRecordsCache?.length || 0) + 64);
  while (iconDataUrlCache.size > limit) iconDataUrlCache.delete(iconDataUrlCache.keys().next().value);
  return url;
}

function iconFile(iconPath) {
  if (!iconPath) return null;
  try {
    const stat = fs.statSync(iconPath);
    return stat.isFile() ? stat : null;
  } catch { return null; }
}

function iconUrlForPath(iconPath) {
  const stat = iconFile(iconPath);
  if (!stat) { iconDataUrlCache.delete(iconPath); return null; }
  const cached = iconDataUrlCache.get(iconPath);
  if (sameIconFile(cached, stat)) {
    iconDataUrlCache.delete(iconPath); iconDataUrlCache.set(iconPath, cached);
    return cached.url;
  }
  return decodeIcon(iconPath, stat);
}

function canRenderIconPath(iconPath) {
  return Boolean(iconUrlForPath(iconPath));
}

// Library rows never wait for icon decoding. An icon file not decoded yet is
// shown as pending, and a changed file keeps its previous preview; short
// decoding slices follow, then one state rebuild carries the images, or the
// module icon where a file is not a readable image. A round whose results all
// match what the rows show rebuilds nothing, so no file can keep a row pending
// or start decoding rounds without end.
const ICON_DECODE_SLICE_MS = 8;
// Each queued path maps to the preview its rows show: undefined while pending.
const pendingIcons = new Map();
let iconGeneration = 0, iconPendingReads = 0, iconDecoding = false, iconsChanged = false;
function libraryIcon(iconPath) {
  const stat = iconFile(iconPath);
  if (!stat) return null;
  const cached = iconDataUrlCache.get(iconPath);
  const shown = cached ? (cached.url ? { url: cached.url } : null) : { pending: true };
  if (sameIconFile(cached, stat)) return shown;
  iconPendingReads += 1;
  const shownUrl = cached ? cached.url : undefined;
  pendingIcons.set(iconPath, !pendingIcons.has(iconPath) || pendingIcons.get(iconPath) === shownUrl ? shownUrl : undefined);
  if (!iconDecoding) { iconDecoding = true; setImmediate(decodePendingIcons); }
  return shown;
}
function decodePendingIcons() {
  const started = performance.now();
  for (const [iconPath, shownUrl] of pendingIcons) {
    pendingIcons.delete(iconPath);
    const stat = iconFile(iconPath), cached = stat && iconDataUrlCache.get(iconPath);
    const url = !stat ? null : sameIconFile(cached, stat) ? cached.url : decodeIcon(iconPath, stat);
    if (url !== shownUrl) iconsChanged = true;
    if (performance.now() - started >= ICON_DECODE_SLICE_MS) break;
  }
  if (pendingIcons.size) { setImmediate(decodePendingIcons); return; }
  iconDecoding = false;
  if (!iconsChanged) return;
  iconsChanged = false;
  iconGeneration += 1;
  saveIconPreviewsSoon();
  scheduleStateRebuild();
}

function normalizeGameEntry(entry, settings, precomputed = null) {
  const renders = candidate => precomputed?.libraryIcons ? Boolean(libraryIcon(candidate)) : canRenderIconPath(candidate);
  const moduleId = resolveModuleId(entry);
  const mod = Modules.getModule(moduleId);
  const moduleInfo = Modules.getModuleInfo(moduleId);
  const labels = entryModuleLabels(moduleInfo, entry);
  const moduleData =
    entry.moduleData && typeof entry.moduleData === "object" ? { ...entry.moduleData } : {};
  const runtimeData =
    entry.runtimeData && typeof entry.runtimeData === "object" ? { ...entry.runtimeData } : {};
  const runtimeSettings =
    entry.runtimeSettings && typeof entry.runtimeSettings === "object"
      ? mergeRuntimeSettingsMap({}, entry.runtimeSettings)
      : {};

  // Module hooks receive the cached result and keep recorded facts instead of
  // looking at the paths of a game whose files are not on disk. Library rows
  // pass the checks a backend lane computed; until the current ones arrive,
  // the shown value is not saved with the game.
  const unavailable = gameAvailability.get(entry);
  const checks = precomputed?.checks ||
    launcherService.resolveEntryChecks(entry, settings, { availability: unavailable });
  const runtimeId = checks.runtimeId;
  if (typeof entry.networkAccess !== "boolean") {
    entry.networkAccess = NetworkAccess.preferenceForEntry(entry, settings, runtimeId);
    if (entry.gameId && !isChildGame && precomputed?.current !== false) {
      try {
        const stored = GameStore.readGameRecord(userDataDir, entry.gameId);
        if (typeof stored?.networkAccess === "boolean") entry.networkAccess = stored.networkAccess;
        else if (stored)
          GameStore.setGameNetworkAccess(userDataDir, entry.gameId, entry.networkAccess);
        const cached = gameRecordsCache?.find(game => game.gameId === entry.gameId);
        if (cached) cached.networkAccess = entry.networkAccess;
      } catch (error) { try { Promise.resolve(logger.warn("The game's network setting could not be saved.", error.message)).catch(() => {}); } catch {} }
    }
  }
  const runtimeSupports = mod?.getRuntimeProvider?.(runtimeId)?.supports || {};
  const supports = key => (runtimeSupports[key] ?? moduleInfo.supports?.[key]) === true;
  const saveLocationOverride = (runtimeSupports.saveLocationOverride ?? moduleInfo.supports?.saveLocationOverride) !== false;
  const resolvedNativeAppPath =
    typeof entry?.nativeAppPath === "string" && entry.nativeAppPath.trim()
      ? entry.nativeAppPath.trim()
      : (entry.gamePath?.toLowerCase().endsWith(".app") ? entry.gamePath : null);

  const defaultSaveDir =
    typeof entry.defaultSaveDir === "string" && entry.defaultSaveDir
      ? entry.defaultSaveDir
      : null;

  const cheats = getModuleCheats(moduleId)
    ? normalizeCheatsForModule(moduleId, entry.cheats)
    : null;

  const importPath = resolveImportPath(entry);
  const defaultCandidate = resolveModuleDefaultIconPath(moduleId);
  const moduleDefaultIconPath = defaultCandidate && renders(defaultCandidate) ? defaultCandidate : null;
  const iconWaits = GameAvailability.insideRoot(entry, entry.iconPath, { userDataDir }) && !gameAvailability.known(entry);
  const rawCandidate = iconWaits || GameAvailability.affectsPath(unavailable, entry.iconPath) ? null : normalizeIconPath(entry.iconPath);
  const rawIconPath = rawCandidate && renders(rawCandidate) ? rawCandidate : null;
  let iconPath = rawIconPath;
  let iconSource =
    typeof entry.iconSource === "string" && entry.iconSource.trim()
      ? entry.iconSource.trim()
      : null;
  if (moduleDefaultIconPath && iconPath === moduleDefaultIconPath) {
    iconSource = ICON_SOURCES.MODULE_DEFAULT;
  }
  if (!iconPath && moduleDefaultIconPath) {
    iconPath = moduleDefaultIconPath;
    iconSource = ICON_SOURCES.MODULE_DEFAULT;
  }
  if (!iconPath) iconSource = null;

  return {
    gameId: entry.gameId || null,
    order: Number.isFinite(entry.order) ? entry.order : null,
    createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : null,
    updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : null,
    schemaVersion: Number.isFinite(entry.schemaVersion) ? entry.schemaVersion : GAME_SCHEMA_VERSION,
    gamePath: entry.gamePath,
    importPath,
    name: entry.name || path.basename(entry.gamePath || ""),
    notes: typeof entry.notes === "string" ? entry.notes : "",
    launchArguments: typeof entry.launchArguments === "string" ? entry.launchArguments : "",
    ...(entry.translatorEnvironment && typeof entry.translatorEnvironment === "object" && !Array.isArray(entry.translatorEnvironment)
      ? { translatorEnvironment: entry.translatorEnvironment } : {}),
    networkAccess: entry.networkAccess,
    steamClientEligible: SteamClientStart.clientEligible(entry),
    ...(entry.startSteamClient !== undefined ? {startSteamClient: SteamClientStart.startPreference(entry.startSteamClient)} : {}),
    // The saved document as stored; renderers receive graphicsView instead.
    effects: entry.effects ?? null,
    ...(entry.effectsNotices?.length ? {effectsNotices: entry.effectsNotices} : {}),
    moduleId,
    gameType: entry.gameType ?? moduleInfo.gameType ?? null,
    indexDir: entry.indexDir,
    indexHtml: entry.indexHtml,
    contentRootDir: entry.contentRootDir ?? entry.gamePath,
    defaultSaveDir,
    managedSaveDir: checks.managedSaveDir,
    saveLocations: entry.saveLocations || [],
    saveDirOverride: saveLocationOverride ? entry.saveDirOverride ?? null : null,
    nativeAppPath: resolvedNativeAppPath ?? null,
    lastBuiltAt: entry.lastBuiltAt ?? null,
    runtimeId,
    runtimeData,
    runtimeSettings,
    moduleData,
    cheats,
    iconPath,
    iconSource,
    lastPlayedAt: entry.lastPlayedAt ?? null,
    // A session entry that exists only while it runs, with the windows,
    // apps or displays it serves.
    ...(entry.ephemeral === true ? { ephemeral: true, ...sessionTargetsView(entry) } : {}),
    moduleFamily: moduleInfo.family,
    moduleLabel: labels.label,
    moduleShortLabel: labels.shortLabel,
    moduleRuntimeSupport: checks.runtimeSupport,
    ...(checks.graphicsLayer === false ? { graphicsLayer: false } : {}),
    moduleSupports: {
      launch: checks.launch,
      launchRequirement: checks.launchRequirement || null,
      cheats: supports("cheats"),
      cheatsPatcher: supports("cheatsPatcher"),
      saveEditing: supports("saveEditing"),
      saveLocation: supports("saveLocation"),
      saveLocationOverride
    }
  };
}

function buildModuleLaunchContext(entry, settings, options = {}) {
  return launcherService.getLaunchContext(entry, settings, options);
}

function updateEntryModuleData(entry, patch) {
  const current = entry?.moduleData && typeof entry.moduleData === "object" ? entry.moduleData : {};
  const next = { ...current };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  entry.moduleData = next;
}

function updateEntryRuntimeData(entry, runtimeId, patch) {
  const runtimeData =
    entry?.runtimeData && typeof entry.runtimeData === "object" ? entry.runtimeData : {};
  const existing = runtimeData[runtimeId] && typeof runtimeData[runtimeId] === "object"
    ? runtimeData[runtimeId]
    : {};
  if (patch === null) {
    delete runtimeData[runtimeId];
    entry.runtimeData = { ...runtimeData };
    return;
  }
  runtimeData[runtimeId] = { ...existing, ...(patch || {}) };
  entry.runtimeData = { ...runtimeData };
}

function setEntryRuntimeSettings(entry, runtimeId, settings) {
  const runtimeSettings =
    entry?.runtimeSettings && typeof entry.runtimeSettings === "object"
      ? entry.runtimeSettings
      : {};
  if (settings === null) {
    delete runtimeSettings[runtimeId];
    entry.runtimeSettings = { ...runtimeSettings };
    return;
  }
  runtimeSettings[runtimeId] = settings && typeof settings === "object" ? { ...settings } : {};
  entry.runtimeSettings = { ...runtimeSettings };
}

function resolveModuleLibSelections(entry, mod) {
  if (!mod?.libs?.catalog || typeof mod.libs.catalog.listDependencies !== "function") return null;
  const overrides =
    entry?.moduleData && typeof entry.moduleData === "object" && entry.moduleData.libVersions
      ? entry.moduleData.libVersions
      : {};
  const deps = mod.libs.catalog.listDependencies();
  const selections = {};
  const moduleId = mod.manifest?.id;

  for (const dep of deps) {
    if (dep.engine && moduleId && dep.engine !== moduleId) continue;
    const override = overrides[dep.id];
    if (override && mod.libs.catalog.getVersion(dep.id, override)) {
      selections[dep.id] = override;
      continue;
    }
    if (Array.isArray(dep.versions) && dep.versions.length > 0) {
      selections[dep.id] = dep.versions[0].id;
    }
  }

  return selections;
}

const recentDecorationCache = new Map();
// The editor's view of a saved plan: its salvaged rows with a notice for each
// part left out, or the error of an unreadable plan (effects: null). The saved
// document itself changes only when the user edits it.
function graphicsView(entry) {
  const stored = StoredPlan.read(entry, {userDataDir});
  const notices = [...(Array.isArray(entry.effectsNotices) ? graphicsNotices(entry.effectsNotices) || [] : []), ...StoredPlan.notices(stored)];
  return {...(stored.source === "invalid" ? {effects: null, graphicsPlanError: stored.error} : {effects: stored.plan}),
    ...(notices.length ? {effectsNotices: notices} : {})};
}
// Library rows never run the module checks that read game files in this
// process. A backend lane checks each game (its effective runtime, the
// runtimes that apply, whether it can launch and whether its saves are
// launcher storage), and a game's row updates when its own result arrives.
// Until then the row keeps its previous result, or values read from the
// record, so a slow or unresponsive drive never holds up the library.
const entryCheckResults = new Map();
const entryCheckRequests = new Map();
const libraryWork = require("./library-work-queue").createLibraryWorkQueue({ run: runLibraryWork });
function entryCheckInputs(entry, settings, unavailable = gameAvailability.get(entry)) {
  if (unavailable?.available) unavailable = null;
  const availability = unavailable && { available: false, reason: unavailable.reason, message: unavailable.message };
  return JSON.stringify([entry, settings?.modules?.[resolveModuleId(entry)], settings?.runtimes, availability]);
}
function provisionalEntryChecks(entry, settings) {
  const moduleId = resolveModuleId(entry), mod = Modules.getModule(moduleId), info = Modules.getModuleInfo(moduleId) || {};
  const stored = typeof entry.runtimeId === "string" && entry.runtimeId.trim() ? entry.runtimeId : "";
  const runtimeId = String((stored && typeof mod?.normalizeRuntimeId === "function" ? mod.normalizeRuntimeId(stored) : stored) ||
    settings?.modules?.[moduleId]?.defaultRuntime || info.runtime?.default || "").trim().toLowerCase() || null;
  const saveDir = entry.saveDirOverride || entry.defaultSaveDir;
  const relative = typeof saveDir === "string" && path.isAbsolute(saveDir) ? path.relative(userDataDir, saveDir) : null;
  const launchRequirement = require("../core/launch-capability").hostRequirement(mod)?.message || null;
  return { runtimeId, runtimeSupport: Array.isArray(info.runtime?.supported) ? info.runtime.supported.slice() : [],
    launch: !launchRequirement && (info.supports?.launch !== false || info.runtime?.entries?.[runtimeId]?.runtimeProvider === true),
    launchRequirement,
    managedSaveDir: relative !== null && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep) };
}
async function runLibraryWork(request, lane) {
  const { id, refreshMetadata } = request;
  const entry = gameRecordsCache?.find(game => (game.gameId || game.gamePath) === id);
  if (!entry) return;
  try {
    const availability = await gameAvailability.ensure(entry);
    if (!availability) throw new Error("The game's availability could not be checked.");
    const settings = loadSettings(), revision = runtimeInventoryRevision;
    const key = `${revision}:${entryCheckInputs(entry, settings)}`;
    entryCheckRequests.set(id, key);
    if (!refreshMetadata && entryCheckResults.get(id)?.key === key) return;
    const result = await backendService.request(lane, "libraryEntry", entry, settings, { availability, refreshMetadata });
    const current = gameRecordsCache?.find(game => (game.gameId || game.gamePath) === id);
    if (!result || !current) return;
    if (result.metadataError) logger.warn(`[library] metadata unavailable for ${entry.name || entry.gamePath}`, result.metadataError);
    const merged = refreshMetadata ? mergeSettingsChanges(entry, result.entry, current) : current;
    if (refreshMetadata && JSON.stringify(current) !== JSON.stringify(serializeGameEntry(merged))) saveGameRecord(merged);
    // Metadata may change a record, but settings or inventory changes made
    // during the worker job still need their own check.
    const resultKey = `${revision}:${entryCheckInputs(result.entry, settings, availability)}`;
    if (entryCheckRequests.get(id) === key) entryCheckRequests.set(id, resultKey);
    receiveEntryChecks({ id, key: resultKey, checks: result.checks });
    scheduleStateRebuild();
  } catch (error) {
    logger.warn(`[library] checks unavailable for ${entry.name || entry.gamePath}`, error.message);
  }
}
function queueLibraryWork(entry, settings, { refreshMetadata = false, priority = false } = {}) {
  const id = entry.gameId || entry.gamePath, key = `${runtimeInventoryRevision}:${entryCheckInputs(entry, settings)}`;
  entryCheckRequests.set(id, key);
  return libraryWork.enqueue({ id, key, refreshMetadata }, { priority });
}
function prioritizeLibraryEntry(entry) {
  if (!entry) return;
  const settings = loadSettings(), id = entry.gameId || entry.gamePath;
  const key = `${runtimeInventoryRevision}:${entryCheckInputs(entry, settings)}`;
  if (entryCheckResults.get(id)?.key !== key) void queueLibraryWork(entry, settings, { priority: true });
  else libraryWork.prioritize(id);
}
function entryChecksFor(entry, settings, inputs) {
  const id = entry.gameId || entry.gamePath, key = `${runtimeInventoryRevision}:${inputs}`;
  const result = entryCheckResults.get(id);
  if (result?.key === key) return { checks: result.checks, current: true };
  if (entryCheckRequests.get(id) !== key) {
    void queueLibraryWork(entry, settings);
  }
  return { checks: result?.checks || provisionalEntryChecks(entry, settings), current: false };
}
// A result for an outdated request is kept only while the game has none.
function receiveEntryChecks({ id, key, checks } = {}) {
  if (!id || entryCheckRequests.get(id) !== key && entryCheckResults.has(id)) return false;
  entryCheckResults.set(id, { key, checks });
  return true;
}
function decorateRecentEntry(entry, settings) {
  const graphicsWarnings = graphicsLaunchWarnings.get(entry.gamePath), launchNotices = gameLaunchNotices.get(entry.gamePath);
  const unavailable = gameAvailability.get(entry);
  const availability = unavailable && { available: false, reason: unavailable.reason, message: unavailable.message };
  const inputs = entryCheckInputs(entry, settings);
  const checks = entryChecksFor(entry, settings, inputs);
  // The first availability result releases icons waiting in normalization,
  // even while the game's backend checks are still running.
  const availabilityKnown = gameAvailability.known(entry);
  // Whether the checks are current matters only to an unsaved network setting.
  const key = JSON.stringify([graphicsWarnings, launchNotices, checks.checks, typeof entry.networkAccess !== "boolean" && checks.current, availabilityKnown]) + inputs;
  const previous = recentDecorationCache.get(entry.gameId || entry.gamePath);
  // A row decorated while an icon was pending is decorated again once that decoding round ends.
  if (previous?.key === key && (previous.iconGeneration === undefined || previous.iconGeneration === iconGeneration)) return previous.value;
  const pendingBefore = iconPendingReads;
  const {effectsNotices: _notices, ...normalized} = normalizeGameEntry(entry, settings, { ...checks, libraryIcons: true });
  const icon = libraryIcon(normalized.iconPath);
  // An icon inside the game's own files is not read until they are known to be
  // reachable. Until then the row shows that icon's preview from an earlier
  // launch, when there is one, instead of the module's icon.
  const held = !availabilityKnown && typeof entry.iconPath === "string" &&
    GameAvailability.insideRoot(entry, entry.iconPath, { userDataDir }) ? iconDataUrlCache.get(entry.iconPath.trim())?.url : null;
  const heldSource = typeof entry.iconSource === "string" && entry.iconSource.trim() || null;
  const value = { ...normalized, ...graphicsView(entry), iconUrl: held || icon?.url || null,
    ...(held ? {iconSource: heldSource} : icon?.pending ? {iconPending: true} : {}),
    ...(graphicsWarnings?.length ? {graphicsWarnings} : {}), ...(launchNotices?.length ? {launchNotices} : {}), ...(availability ? {availability} : {}) };
  recentDecorationCache.set(entry.gameId || entry.gamePath, { key, value, ...(iconPendingReads !== pendingBefore ? { iconGeneration } : {}) });
  return value;
}

function resolveSaveContext(gamePath) {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");

  const detected = entry;
  const saveDir = saveDirectoryForEntry(entry, Modules);
  if (!saveDir) {
    const info = Modules.getModuleInfo(resolveModuleId(detected));
    throw new Error(`Save directory is not available for ${info.label}.`);
  }
  return { entry, detected, saveDir, settings };
}


function getCheatsPatcherForModule(moduleId) {
  const patcher = getCheatsPatcherIfSupported(moduleId);
  if (patcher) return patcher;
  const info = Modules.getModuleInfo(moduleId);
  throw new Error(`Cheats patching is not supported for ${info.label}.`);
}




function listKnownSaveExtensions() {
  const out = new Set();
  for (const mod of Modules.listModuleIds()) {
    const entry = Modules.getModule(mod);
    const exts = Array.isArray(entry?.save?.extensions) ? entry.save.extensions : [];
    for (const ext of exts) {
      if (ext) out.add(String(ext));
    }
  }
  return Array.from(out);
}

function sanitizeFileSegment(input) {
  return String(input || "game")
    .trim()
    .replace(/[^a-zA-Z0-9._ -]+/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, 80)
    .trim();
}

function timestampForPath() {
  const d = new Date();
  const pad2 = n => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `_${pad2(d.getHours())}-${pad2(d.getMinutes())}-${pad2(d.getSeconds())}`
  );
}


function stablePartitionId(gameId, mode = "protected") {
  const id = String(gameId || "").replace(/[^0-9A-Za-z_-]+/g, "");
  const suffix = mode === "unrestricted" ? "unrestricted-" : "";
  return `persist:maclauncher-game-${suffix}${id || "unknown"}`;
}


function iconCacheDir(gameId) {
  if (!gameId) return null;
  const dir = GameData.resolveGameIconsDir(app.getPath("userData"), gameId);
  ensureDir(dir);
  return dir;
}

function iconCachePath(gameId, source) {
  const dir = iconCacheDir(gameId);
  if (!dir) return null;
  const safeSource = String(source || "icon").replace(/[^a-z0-9-]+/gi, "");
  const fileName = safeSource ? `icon-${safeSource}.png` : "icon.png";
  return path.join(dir, fileName);
}

function writePngToCache(cachePath, pngBuffer) {
  if (!cachePath || !pngBuffer || pngBuffer.length === 0) return null;
  try {
    ensureDir(path.dirname(cachePath));
    try { if (fs.lstatSync(cachePath).isSymbolicLink()) return null; } catch (error) { if (error.code !== "ENOENT") return null; }
    fs.writeFileSync(cachePath, pngBuffer);
    return cachePath;
  } catch {
    return null;
  }
}

async function extractIconToCache(sourcePath, source, cachePath) {
  let extracted;
  try { extracted = await backendService.request("icons", "extractIcon", sourcePath, source); }
  catch { return null; }
  if (extracted?.png) return writePngToCache(cachePath, extracted.png);
  if (!extracted?.fallbackPath) return null;
  try {
    const img = nativeImage.createFromPath(extracted.fallbackPath);
    if (img && !img.isEmpty()) {
      return writePngToCache(cachePath, img.toPNG());
    }
  } catch {}

  return null;
}

const iconExtractionFailures = new Map();

async function ensureCachedIcon(entry, sourcePath, source) {
  if (!ICON_EXTRACTION_ENABLED) return null;
  if (!entry?.gameId || !sourcePath || !source) return null;
  try {
    if (!fs.existsSync(sourcePath)) return null;
  } catch {
    return null;
  }

  const cachePath = iconCachePath(entry.gameId, source);
  if (!cachePath) return null;
  const fingerprint = require("../core/game-icons").sourceFingerprint({ path: sourcePath, source });
  if (!fingerprint || iconExtractionFailures.has(fingerprint)) return null;
  const recordPath = cachePath + ".source.json";
  try {
    for (const file of [cachePath, recordPath]) {
      try { if (fs.lstatSync(file).isSymbolicLink()) return null; } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  } catch { return null; }
  try {
    if (fs.existsSync(cachePath)) {
      const stat = fs.statSync(cachePath);
      let record;
      try { record = JSON.parse(fs.readFileSync(recordPath, "utf8")); } catch {}
      if (stat.isFile() && stat.size > 0 && record?.fingerprint === fingerprint && canRenderIconPath(cachePath)) return cachePath;
      fs.rmSync(cachePath, { force: true });
    }
  } catch {}

  let result;
  if (source === ICON_SOURCES.APP) {
    const appPath = resolveAppBundleFromPath(sourcePath) || sourcePath;
    result = await extractIconToCache(appPath, source, cachePath);
  } else if (source === ICON_SOURCES.EXE) result = await extractIconToCache(sourcePath, source, cachePath);
  if (result && canRenderIconPath(result)) {
    try { fs.writeFileSync(recordPath, JSON.stringify({ fingerprint }) + "\n"); return result; } catch { return null; }
  }
  iconExtractionFailures.set(fingerprint, true);
  while (iconExtractionFailures.size > 512) iconExtractionFailures.delete(iconExtractionFailures.keys().next().value);
  return null;
}

function applyIconFields(entry, iconPath, iconSource) {
  const nextPath = iconPath || null;
  const nextSource = nextPath ? iconSource || null : null;
  const prevPath = entry.iconPath || null;
  const prevSource = entry.iconSource || null;
  if (prevPath === nextPath && prevSource === nextSource) return false;
  entry.iconPath = nextPath;
  entry.iconSource = nextSource;
  return true;
}

async function ensureIconForEntry(entry) {
  if (!entry || typeof entry !== "object") return false;
  const moduleId = resolveModuleId(entry);
  const mod = Modules.getModule(moduleId);

  const selected = await require("../core/game-icons").selectIconForEntry({ entry,
    moduleIconPath: await resolveModuleIconPath(mod, entry), moduleDefaultIconPath: resolveModuleDefaultIconPath(moduleId),
    canRenderPath: canRenderIconPath,
    extractCandidate: candidate => ensureCachedIcon(entry, candidate.path, candidate.source) });
  return applyIconFields(entry, selected.path, selected.source);
}

let iconRefreshPromise = null;

async function ensureIconsForRecents(games, settings) {
  if (iconRefreshPromise) return iconRefreshPromise;
  iconRefreshPromise = (async () => {
    let changed = false;
    for (const entry of games || []) {
      // eslint-disable-next-line no-await-in-loop
      if (await ensureIconForEntry(entry)) {
        entry.updatedAt = Date.now();
        changed = true;
      }
    }
    if (changed) {
      saveGameRecords(games);
      cachedState = buildState(settings, games);
      broadcastState();
    }
  })();
  try {
    await iconRefreshPromise;
  } finally {
    iconRefreshPromise = null;
  }
}

// Games refresh in display order on a few backend lanes, so a slow game, such
// as one on a sleeping or unresponsive drive, delays only its own lane. Each
// game's row updates when its own refresh finishes.
async function refreshLibraryMetadata(games, settings) {
  await Promise.all(orderGames(games || [], settings?.launcher?.library)
    .map(entry => queueLibraryWork(entry, settings, { refreshMetadata: true })));
}

// The games found unavailable at the last check persist beside the library, so
// a row that was unavailable paints that way at the next start until its own
// check answers.
const availabilityFile = path.join(userDataDir, "library-availability.json");
function readRememberedAvailability() {
  try {
    const stat = fs.lstatSync(availabilityFile);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 ** 2) return [];
    const cached = JSON.parse(fs.readFileSync(availabilityFile, "utf8"));
    if (cached?.format !== 1 || !Array.isArray(cached.games)) return [];
    return cached.games.filter(([key, value]) => typeof key === "string" && typeof value?.root === "string" &&
      value.result?.available === false && ["reason", "message", "path"].every(field => typeof value.result[field] === "string"))
      .map(([key, value]) => [key, { root: value.root, result: Object.freeze({ available: false, reason: value.result.reason,
        path: value.result.path, message: value.result.message }) }]);
  } catch { return []; }
}
let availabilitySaveTimer, availabilityWrite = Promise.resolve();
function rememberAvailability(games) {
  clearTimeout(availabilitySaveTimer);
  availabilitySaveTimer = setTimeout(() => {
    const value = JSON.stringify({ format: 1, games });
    availabilityWrite = availabilityWrite.catch(() => {}).then(async () => {
      const temporary = availabilityFile + ".tmp";
      await fs.promises.mkdir(userDataDir, { recursive: true });
      try { await fs.promises.writeFile(temporary, value, { mode: 0o600 }); await fs.promises.rename(temporary, availabilityFile); }
      finally { await fs.promises.rm(temporary, { force: true }); }
    }).catch(error => logger.debug("[library] availability write failed", error.message));
  }, 250);
  availabilitySaveTimer.unref?.();
}
const gameAvailability = createAvailabilityMonitor({ userDataDir, logger,
  remembered: readRememberedAvailability(), onRemember: rememberAvailability,
  listGames: () => loadGamesHydrated({ persist: false }),
  onChange: () => { if (cachedState) scheduleStateRebuild(); },
  // Returning files are checked as at startup, without restarting or reimporting.
  onRestored: games => { void refreshLibraryMetadata(games, loadSettings()); } });

async function assertGameFilesAvailable(entry) {
  const [availability] = await gameAvailability.refresh(entry);
  if (availability && !availability.available) throw GameAvailability.unavailableError(availability);
}

async function applyGameDockIdentity(entry) {
  if (process.platform !== "darwin") return;
  if (!entry || typeof entry !== "object") return;
  const title = typeof entry.name === "string" ? entry.name.trim() : "";
  if (title) {
    try {
      app.setName(title);
    } catch {}
  }
  const iconPath = normalizeIconPath(entry.iconPath);
  if (iconPath) {
    try {
      const dockIcon = await require("../modules/shared/dock-icon").prepare(iconPath, GameData.resolveGameIconsDir(userDataDir, entry.gameId));
      const img = nativeImage.createFromPath(dockIcon);
      if (img && !img.isEmpty()) app.dock.setIcon(img);
    } catch {}
  }
}

const gamePoliciesByWebContentsId = new Map();
const runningGameSessions = new Map();
// Graphics shortcut hot keys; game actions are held only while a game runs.
const graphicsShortcuts = require("./graphics-shortcuts").create({globalShortcut, readAssignments: () => loadSettings().launcher?.graphicsShortcuts, logger});
const pendingGameCompletions = new Map();
let nextRunSessionId = 1;
const pendingRuntimeRecoveryPrompts = new Set();

function resolveLauncherDialogWindow() {
  if (mainWindow) return mainWindow;
  for (const win of launcherWindows) {
    if (win && !win.isDestroyed()) return win;
  }
  return null;
}

async function maybeOfferRuntimeRecoveryAfterCrash(gamePath, runtimeId, signal) {
  if (!signal || !gamePath || pendingRuntimeRecoveryPrompts.has(gamePath)) return;
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) return;
  const mod = Modules.getModule(resolveModuleId(entry));
  if (typeof mod?.onRuntimeCrash !== "function") return;
  pendingRuntimeRecoveryPrompts.add(gamePath);
  try {
    const changed = await mod.onRuntimeCrash(entry, { runtimeId, signal }, {
      ...buildModuleLaunchContext(entry, settings, { runtimeId }),
      dialogWindow: resolveLauncherDialogWindow()
    });
    if (!changed) return;
    entry.updatedAt = Date.now();
    saveGameRecord(entry);
    cachedState = buildState(settings, games);
    broadcastState();
  } catch (error) {
    logger.error("[runtime] recovery failed", String(error?.message || error));
  } finally {
    pendingRuntimeRecoveryPrompts.delete(gamePath);
  }
}

function buildRunningState() {
  const running = {};
  for (const [gamePath, runs] of runningGameSessions.entries()) {
    if (!runs || runs.size === 0) continue;
    running[gamePath] = runs.size;
  }
  return running;
}

function registerGameRun(gamePath, session) {
  pendingGameCompletions.delete(gamePath);
  const id = nextRunSessionId++;
  const runs = runningGameSessions.get(gamePath) || new Map();
  runs.set(id, { id, ...session });
  runningGameSessions.set(gamePath, runs);
  graphicsShortcuts.setActive(runningGameSessions.size > 0);
  broadcastActivity({ runningChanged: true });
  return id;
}

function unregisterGameRun(gamePath, runId) {
  const runs = runningGameSessions.get(gamePath);
  if (!runs) return;
  const graphicsRuntimeUse = runs.get(runId)?.graphicsRuntimeUse;
  runs.delete(runId);
  if (graphicsRuntimeUse) void graphicsRuntimeUse.release().catch(error => logger.warn("[graphics] Model release failed:", error.message));
  if (runs.size === 0) runningGameSessions.delete(gamePath);
  graphicsShortcuts.setActive(runningGameSessions.size > 0);
  broadcastActivity({ runningChanged: true });
  if (runs.size === 0) removeEphemeralEntry(gamePath);
}

function registerGameWindowRun(gamePath, win, runtimeId) {
  if (!win) return null;
  const runId = registerGameRun(gamePath, { kind: "window", runtimeId, win });
  win.once("closed", () => unregisterGameRun(gamePath, runId));
  return runId;
}

const observedProcessRuns = new WeakMap();
function registerProcessRun(gamePath, child, runtimeId) {
  if (!child || !child.pid) return null;
  if (observedProcessRuns.has(child)) return observedProcessRuns.get(child);
  const runId = child.exitCode != null || child.signalCode != null ? null
    : registerGameRun(gamePath, { kind: "process", pid: child.pid, runtimeId });
  observedProcessRuns.set(child, runId);
  const session = runningGameSessions.get(gamePath)?.get(runId);
  if (session) {
    const pid = child.pid;
    session.stopProcess = () => requestProcessStop(child, {isCurrent: () =>
      runningGameSessions.get(gamePath)?.get(runId) === session && session.pid === pid && child.pid === pid});
  }
  const observation = {};
  pendingGameCompletions.set(gamePath, observation);
  observeGameProcess(child, {
    isStopping: () => session?.stopRequested === true || child.stopRequested === true,
    onExit: () => { if (runId != null) void afterProcessStop(child, () => unregisterGameRun(gamePath, runId)); },
    onFailure: ({ code, signal, error, diagnostics }) => {
      const entry = findGameByPath(gameRecordsCache || [], gamePath);
      const name = entry?.name || path.basename(gamePath);
      const reason = error ? String(error.message || error) : signal || `exit ${code}`;
      const detail = diagnostics?.message ? `\n${diagnostics.message}` : "";
      logger.error(`[game] ${gamePath}: ${reason}${detail}`);
      // A replacement launch owns the current UI. Retain the old error in the
      // log without presenting it as a failure of the new run or recovering it.
      if (pendingGameCompletions.get(gamePath) !== observation) return;
      void (entry ? gameAvailability.refresh(entry) : Promise.resolve([])).then(([availability]) => {
        // A game whose drive was disconnected stops for that reason; it is
        // not a runtime fault, so no runtime recovery is offered.
        const lost = availability?.available === false;
        const message = lost ? `${name} stopped because its files became unavailable. ${availability.message}`
          : `${name} stopped unexpectedly (${reason}).${detail}`;
        for (const win of launcherWindows) {
          try { win.webContents.send("launcher:gameFailed", { gamePath, message }); } catch {}
        }
        if (signal && !lost) void maybeOfferRuntimeRecoveryAfterCrash(gamePath, runtimeId, signal);
      });
    },
    onComplete: () => {
      if (pendingGameCompletions.get(gamePath) === observation) pendingGameCompletions.delete(gamePath);
    }
  });
  return runId;
}

async function stopRunSession(session) {
  if (!session) return false;
  session.stopRequested = true;
  if (session.win && !session.win.isDestroyed()) {
    try {
      session.win.close();
      return true;
    } catch {
      return false;
    }
  }
  if (session.pid) {
    if (session.stopProcess) return session.stopProcess();
    return stopProcessTree(session.pid);
  }
  return false;
}

// Play's file check for each game, before the backend launch exists; Cancel
// during the check marks it stopped.
const playFileChecks = new Map();
async function stopGameRuns(gamePath) {
  const checking = playFileChecks.get(gamePath);
  if (checking) checking.stopped = true;
  const sessions = Array.from(runningGameSessions.get(gamePath)?.values() || []);
  // Mark stop intent before cancellation can deliver a process exit event.
  for (const session of sessions) session.stopRequested = true;
  cancelGraphicsEdits(gamePath);
  const entry = findGameByPath(gameRecordsCache || loadGamesHydrated({ persist: false }), gamePath);
  const cancelled = entry ? backendService.cancelLaunch(entry) : Promise.resolve(false);
  const results = await Promise.allSettled([cancelled, ...sessions.map(session => stopRunSession(session))]);
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
  return Boolean(checking) || Boolean(results[0].value) || sessions.length > 0;
}

// App-scope module actions (File and Dock menus) start ephemeral entries: a
// library row that exists while its session runs and is removed with its
// folder when the session ends.
const EphemeralEntries = require("../core/ephemeral-entries");
function chooseAppActionTarget(moduleId, actionId, target) {
  return startEphemeralSession(moduleId, actionId, target).catch(error => {
    logger.error("[session]", error.message);
    for (const win of launcherWindows) {
      try { win.webContents.send("launcher:gameFailed", { gamePath: null, message: `${target?.label || "The session"} could not start. ${error.message}` }); } catch {}
    }
  });
}
// A running session takes module actions in its game's lane, where its
// process runs, and sends its own events back through that lane.
const moduleAppActions = require("./module-app-actions").createModuleAppActions({ registry: Modules, logger,
  targetContext: () => ({ excludePid: process.pid }), choose: chooseAppActionTarget,
  openPicker: (moduleId, actionId) => openAppActionPicker(moduleId, actionId).catch(error => logger.error("[app actions]", error.message)),
  sessions: {
    running: moduleId => runningEphemeralEntries().find(entry => entry.moduleId === moduleId) || null,
    request: (entry, action, payload) => backendService.request("game:" + (entry.gameId || entry.gamePath), "moduleAction", entry, action, payload, loadSettings()),
    subscribe: (entry, listener) => sessionEvents.subscribe(entry.gameId, listener)
  } });
// Screen Recording belongs to MacLauncher, which asks for it once, while it
// is undetermined; module helpers only check it. Asking for screen sources
// shows the system prompt.
async function screenAccess() {
  if (process.platform !== "darwin") return "granted";
  if (systemPreferences.getMediaAccessStatus("screen") === "not-determined") {
    try { await require("electron").desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } }); }
    catch (error) { logger.warn("[app actions] Screen Recording could not be requested:", error.message); }
  }
  return systemPreferences.getMediaAccessStatus("screen");
}
// A picker action's window lists its live targets while it is open.
const appActionPicker = require("./app-action-picker").createAppActionPicker({ appActions: moduleAppActions, logger,
  targetContext: () => ({ excludePid: process.pid, logger, screenAccess }),
  iconFor: file => app.getFileIcon(file, { size: "normal" }).then(image => image.isEmpty() ? null : image.toDataURL()),
  send: (win, payload) => { if (!win.isDestroyed()) win.webContents.send("launcher:appActionPicker", payload); },
  choose: chooseAppActionTarget });
function startAppActionPicker(win, moduleId, actionId) {
  if (!win.__appActionPicker) {
    win.__appActionPicker = true;
    win.on("closed", () => appActionPicker.stop(win));
    win.on("focus", () => appActionPicker.focus(win));
  }
  appActionPicker.start(win, moduleId, actionId);
}
async function openAppActionPicker(moduleId, actionId) {
  const win = await utilityWindows.open({ view: "appAction", moduleId, actionId });
  if (!win || win.isDestroyed()) return;
  startAppActionPicker(win, moduleId, actionId);
}
function appActionPickerWindow(event) { return BrowserWindow.fromWebContents(event.sender); }
// A picker window whose page reloaded without a running picker starts it again.
ipcMain.handle("launcher:appActionPickerState", async event => {
  const win = appActionPickerWindow(event);
  if (!win || win.isDestroyed()) return null;
  const request = utilityWindows.stateForWindow(win, {})?.utilityWindow;
  if (request?.view === "appAction" && !await appActionPicker.state(win)) startAppActionPicker(win, request.moduleId, request.actionId);
  return appActionPicker.state(win);
});
ipcMain.handle("launcher:appActionPickerChoose", (event, targetId) => appActionPicker.choose(appActionPickerWindow(event), String(targetId || "")));
ipcMain.handle("launcher:appActionPickerLink", async event => {
  const url = appActionPicker.link(appActionPickerWindow(event));
  if (url) await shell.openExternal(url);
  return Boolean(url);
});

const appActionIcons = new Map();
function appActionIcon(target) {
  const file = target?.iconPath;
  if (typeof file !== "string" || !path.isAbsolute(file)) return null;
  if (appActionIcons.has(file)) return appActionIcons.get(file);
  appActionIcons.set(file, null);
  void app.getFileIcon(file, { size: "small" }).then(image => {
    if (image.isEmpty()) return;
    appActionIcons.set(file, image.resize({ width: 16, height: 16 }));
    if (appActionIcons.size > 128) appActionIcons.delete(appActionIcons.keys().next().value);
    setupAppMenu();
  }).catch(() => {});
  return null;
}
function refreshModuleAppActions() {
  if (isChildGame) return;
  void moduleAppActions.refresh().then(changed => { syncAppActionShortcuts();if (changed) setupAppMenu(); })
    .catch(error => logger.warn("[app actions]", error.message));
}
function runningEphemeralEntries() {
  const games = gameRecordsCache || [];
  return [...runningGameSessions.keys()].map(gamePath => findGameByPath(games, gamePath))
    .filter(entry => entry && EphemeralEntries.isEphemeral(userDataDir, entry));
}
function ephemeralStopItems() {
  return moduleAppActions.stopItems(runningEphemeralEntries(),
    entry => stopGameRuns(entry.gamePath).catch(error => logger.error("[session]", error.message)),
    (entry, id) => removeSessionTarget(entry, id).catch(error => logger.error("[session]", error.message)),
    { runSessionAction: (entry, action) => {
        const current = runningEphemeralEntries().find(row => row.gameId === entry.gameId && row.gamePath === entry.gamePath && row.moduleId === entry.moduleId);
        return current ? Promise.resolve(moduleAppActions.sessionAction(current, action)).catch(error => logger.error("[session]", error.message)) : false;
      },
      shortcutLabel: name => graphicsShortcuts.status().find(item => item.action === name)?.accelerator || null,
      // Graphics shortcuts are assigned in the Launcher section of Settings.
      openShortcutSettings: () => utilityWindows.open({ view: "settings", sectionId: "launcher" }).catch(error => logger.error("[settings]", error.message)) });
}
// Removes one target from a running session; the session ends with its last.
async function removeSessionTarget(entry, id) {
  await moduleAppActions.removeTarget(entry, id);
  setupAppMenu();
}
ipcMain.handle("launcher:removeSessionTarget", async (_event, gamePath, id) => {
  const entry = runningEphemeralEntries().find(row => row.gamePath === gamePath);
  if (!entry || typeof id !== "string") return false;
  await removeSessionTarget(entry, id);
  return true;
});
// The inspector's list of a session's targets, bounded.
function sessionTargetsView(entry) {
  let targets = null;
  try { targets = moduleAppActions.sessionTargets(entry); } catch { return {}; }
  if (!Array.isArray(targets)) return {};
  const text = value => typeof value === "string" && value ? value.slice(0, 256) : null;
  return { sessionTargets: targets.filter(target => text(target?.id) && text(target.label)).slice(0, 64).map(target => ({
    id: text(target.id), label: text(target.label), ...(text(target.detail) ? { detail: text(target.detail) } : {}) })) };
}
// An app action's shortcut is held only while the action is available, so
// Settings lists it only where it can act. It adds the frontmost app to the
// running session, or starts one, and removes an app the session already
// serves.
const appActionShortcuts = new Map();
function syncAppActionShortcuts() {
  // A session shortcut is listed while its action is available, and its hot
  // key is held while a session runs. A changed assignment rebuilds the
  // menus, whose Stop submenus name it.
  const declared = moduleAppActions.declared();
  const wanted = new Map(declared.map(({ action }) => action.shortcut).filter(name => moduleAppActions.forShortcut(name))
    .map(name => [name, { run: () => toggleAppActionSession(name), always: true }]));
  for (const name of declared.flatMap(({ sessionShortcuts }) => sessionShortcuts.map(item => item.shortcut)))
    if (!wanted.has(name) && moduleAppActions.sessionShortcut(name)) wanted.set(name, { run: () => runSessionShortcut(name), always: false });
  for (const [name, remove] of appActionShortcuts) if (!wanted.has(name)) { remove();appActionShortcuts.delete(name); }
  for (const [name, { run, always }] of wanted) {
    if (appActionShortcuts.has(name)) continue;
    try { appActionShortcuts.set(name, graphicsShortcuts.handle(name, run, { always })); }
    catch (error) { logger.warn("[app actions]", error.message); }
  }
  const assigned = JSON.stringify(graphicsShortcuts.status().filter(item => wanted.has(item.action)).map(item => [item.action, item.accelerator]));
  if (syncAppActionShortcuts.assigned !== undefined && syncAppActionShortcuts.assigned !== assigned) setupAppMenu();
  syncAppActionShortcuts.assigned = assigned;
}
// Runs a session shortcut's module action in each running session of its
// module that serves the frontmost app.
async function runSessionShortcut(name) {
  const pid = await GraphicsShortcuts.frontmostPid();
  const found = moduleAppActions.sessionShortcut(name);
  if (!pid || !found) return;
  for (const entry of runningEphemeralEntries().filter(row => row.moduleId === found.moduleId)) {
    if ((moduleAppActions.sessionTargets(entry) || []).some(target => target.pid === pid)) await moduleAppActions.sessionAction(entry, found.action);
  }
}
async function toggleAppActionSession(shortcut) {
  const pid = await GraphicsShortcuts.frontmostPid();
  if (!pid || pid === process.pid) return;
  await moduleAppActions.refresh();
  const found = moduleAppActions.forShortcut(shortcut);
  if (!found) return;
  const running = runningEphemeralEntries().filter(entry => entry.moduleId === found.moduleId);
  const served = running.flatMap(entry => (moduleAppActions.sessionTargets(entry) || (entry.moduleData?.pid ? [{ id: null, pid: entry.moduleData.pid }] : []))
    .filter(item => item.pid === pid).map(item => [entry, item.id]));
  if (served.length) {
    for (const [entry, id] of served) await (id ? removeSessionTarget(entry, id) : stopGameRuns(entry.gamePath));
    return;
  }
  const target = found.targets.find(item => item.target?.pid === pid);
  if (target) await startEphemeralSession(found.moduleId, found.action.id, target);
}
async function startEphemeralSession(moduleId, actionId, target, queued = false) {
  if (!queued) {
    const previous = startEphemeralSession.pending || Promise.resolve();
    const next = previous.catch(() => {}).then(() => startEphemeralSession(moduleId, actionId, target, true));
    startEphemeralSession.pending = next;
    try { return await next; } finally { if (startEphemeralSession.pending === next) startEphemeralSession.pending = null; }
  }
  const running = moduleAppActions.runningSession(moduleId, actionId);
  if (running) {
    if (!await moduleAppActions.addTarget(running, actionId, target, { userDataDir })) throw new Error("The graphics session is no longer available.");
    setupAppMenu();return;
  }
  // An open picker's processes end before the session's process starts, and
  // the picker starts again with the session as the source of its list.
  const resume = await appActionPicker.pause();
  try { await startNewEphemeralSession(moduleId, actionId, target); }
  finally { resume(); }
}
async function startNewEphemeralSession(moduleId, actionId, target) {
  const entry = moduleAppActions.createEntry(moduleId, actionId, target, { userDataDir });
  EphemeralEntries.mark(userDataDir, entry.gameId);
  let stored;
  try {
    const settings = loadSettings();
    const upserted = upsertGame(loadGamesHydrated({ persist: false }), entry, settings);
    stored = upserted.entry;
    saveGameRecord(stored);
    saveSettings(settings);
    cachedState = buildState(settings, upserted.games);
    broadcastState();
    if (!await runGameEntry(stored, stored.runtimeId)) removeEphemeralEntry(stored.gamePath);
    else if (runningGameSessions.get(stored.gamePath)?.size) {
      // The running session is selected in the library, where Stop and its
      // graphics are. With no effects, the target looks unchanged until some
      // are added, so the entry says so and its Graphics section opens.
      const empty = !ReShade.executionRequirements(stored).needed.processor;
      if (empty) {
        gameLaunchNotices.set(stored.gamePath, ["No effects were set when this session started. Effects added under Graphics apply while it runs."]);
        cachedState = buildState(loadSettings(), loadGamesHydrated({ persist: false }));
        broadcastState();
      }
      for (const win of launcherWindows) {
        try { win.webContents.send("launcher:gameImported", stored.gamePath, { graphics: empty }); } catch {}
      }
      // With a chain, the processed target stays in front.
      if (empty) void ensureLauncherWindow().catch(error => logger.warn("[session]", error.message));
    }
  } catch (error) {
    removeEphemeralEntry(stored?.gamePath || entry.gamePath, { gameId: entry.gameId });
    throw error;
  }
  setupAppMenu();
}
// Removes an ended session's entry. Ordinary entries are never touched.
function removeEphemeralEntry(gamePath, { gameId } = {}) {
  if (isChildGame || runningGameSessions.get(gamePath)?.size) return false;
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath) || (gameId ? { gameId, gamePath } : null);
  if (!entry || !EphemeralEntries.isEphemeral(userDataDir, entry)) return false;
  if (entry.moduleId) {
    try { moduleAppActions.endEntry(entry, { userDataDir, logger }); }
    catch (error) { logger.warn("[session] The ended session's settings could not be saved:", error.message); }
  }
  const settings = loadSettings();
  const { games: remaining } = removeGameByPath(games, gamePath, settings);
  try { EphemeralEntries.remove(userDataDir, entry.gameId); }
  catch (error) { logger.warn("[session] The ended session's folder could not be removed:", error.message); }
  gameRecordsCache = gameRecordsCache?.filter(game => game.gameId !== entry.gameId) ?? null;
  graphicsLaunchWarnings.delete(gamePath);gameLaunchNotices.delete(gamePath);
  saveSettings(settings);
  cachedState = buildState(settings, remaining);
  broadcastState();
  setupAppMenu();
  return true;
}

// Backend lanes send runtime states already encoded and limited to this Mac's
// runnable builds, so the library state carries them unchanged.
const LOADING_RUNTIME_STATE = { installed: [], catalog: { versions: [], loading: true } };
function buildRuntimeManagerState(settings) {
  const out = {};
  for (const manager of listRuntimeManagers()) {
    if (!manager || typeof manager.getState !== "function") continue;
    const state = runtimeStateSnapshots[manager.id] || LOADING_RUNTIME_STATE;
    const ui = Modules.getRuntimeManagerUi(manager.id) || state.ui || manager.ui || undefined;
    // A runtime this Mac can never run, such as an Apple-Silicon-only host on an Intel Mac, is not offered.
    if (unavailableReason(ui?.hostFeature)) continue;
    out[manager.id] = {
      label: manager.label || manager.id,
      ...state,
      id: manager.id,
      ui
    };
  }
  return out;
}

function buildRuntimeDefaultsState() {
  const out = {};
  for (const moduleInfo of Modules.listModules()) {
    const supported = Array.isArray(moduleInfo?.runtime?.supported)
      ? moduleInfo.runtime.supported
      : [];
    for (const runtimeId of supported) {
      if (out[runtimeId]) continue;
      const defaults = readRuntimeDefaults(runtimeId, moduleInfo);
      if (defaults) out[runtimeId] = defaults;
    }
  }
  return out;
}

function buildModuleState(settings) {
  const out = {};
  for (const id of Modules.listModuleIds()) {
    const mod = Modules.getModule(id);
    if (!mod) continue;
    const state = moduleStateSnapshots[id];
    const next = state && typeof state === "object" ? { ...state } : {};
    const cheats = getModuleCheats(id);
    if (!next.cheats && cheats?.schema) {
      next.cheats = {
        schema: cheats.schema,
        defaults:
          cheats.defaults && typeof cheats.defaults === "object"
            ? { ...cheats.defaults }
            : {}
      };
    }
    if (Object.keys(next).length > 0) out[id] = next;
  }
  return out;
}

let mainWindow = null;
let mainWindowOpening = null;
let cachedState = null;
let lastRuntimeSettingsMigration = false;
const launcherWindows = new Set();
const activityDelivery = require("./activity-delivery").createActivityDelivery((win, message) =>
  win.webContents.send("launcher:activity", message));
const saveEditorWindows = new Map();
const KEPT_UTILITY_VIEWS = ["settings", "runtimes", "credits"];
function utilityWindowSize(options) {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(options.width, Math.max(options.minWidth, workArea.width - 48)),
    height: Math.min(options.height, Math.max(options.minHeight, workArea.height - 48)) };
}
// The request revision each utility page last reported drawn, and who waits for one.
const utilityDrawn = new WeakMap();
ipcMain.on("launcher:utilityWindowDrawn", (event, revision, phase) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !Number.isSafeInteger(revision)) return;
  const entry = utilityDrawn.get(win) || { revision: 0, contentRevision: 0, waiters: [] };
  entry.revision = Math.max(entry.revision, revision);
  if (phase !== "shell") entry.contentRevision = Math.max(entry.contentRevision, revision);
  entry.waiters = entry.waiters.filter(waiter => (waiter.content ? entry.contentRevision : entry.revision) >= waiter.revision ? (waiter.resolve(true), false) : true);
  utilityDrawn.set(win, entry);
});
function utilityViewDrawn(win, revision, limitMs, content = false) {
  const entry = utilityDrawn.get(win) || { revision: 0, contentRevision: 0, waiters: [] };
  utilityDrawn.set(win, entry);
  if ((content ? entry.contentRevision : entry.revision) >= revision) return Promise.resolve(true);
  return new Promise(resolve => {
    const waiter = { revision, content, resolve };
    entry.waiters.push(waiter);
    setTimeout(() => { entry.waiters = entry.waiters.filter(item => item !== waiter); resolve(false); }, limitMs).unref?.();
  });
}
// All three views are mounted. A switch acknowledges its DOM change directly;
// navigation acknowledges after its React commit, without a hidden-frame wait.
function sendUtilityWindowRequest(win) {
  if (win.isDestroyed()) return;
  const request = utilityWindows.stateForWindow(win, {}).utilityWindow;
  if (request && KEPT_UTILITY_VIEWS.includes(request.view)) win.webContents.send("launcher:utilityViewSwitch", { ...request, prepared: utilityWindows.isHidden(win) });
  else sendState(win);
}
async function presentUtilityWindow(win, { view, revision, switched, navigation, activate }) {
  if (switched && !navigation && !win.isDestroyed()) win.webContents.send("launcher:utilityViewSwitch", { view, revision, prepared: false });
  if ((switched || navigation) && !await utilityViewDrawn(win, revision, 300)) throw new Error("Utility view did not acknowledge its content.");
  if (win.isDestroyed()) return;
  if (!activate) { win.showInactive(); return; }
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}
const utilityWindows = createUtilityWindowController({
  createWindow: (options, request) => {
    return new BrowserWindow({ ...options,
      ...(request?.view === "appAction" ? { title: moduleAppActions.title(request.moduleId, request.actionId) || options.title } : {}),
      ...utilityWindowSize(options),
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#111318" : "#f5f6f8",
      ...(KEPT_UTILITY_VIEWS.includes(request?.view) ? { paintWhenInitiallyHidden: true } : {}),
      webPreferences: { preload: path.resolve(__dirname, "../modules/shared/web/preload/launcher.js"),
        nodeIntegration: false, contextIsolation: true, sandbox: false, devTools: devtoolsEnabled,
        ...(KEPT_UTILITY_VIEWS.includes(request?.view) ? { backgroundThrottling: false } : {}) }
    });
  },
  loadView: async (win, request) => {
    const revision = utilityWindows.stateForWindow(win, {}).utilityWindow?.revision;
    const shellPainted = KEPT_UTILITY_VIEWS.includes(request.view) ? new Promise(resolve => {
      const cleanup = () => { win.removeListener("ready-to-show", ready); win.removeListener("closed", closed); };
      const ready = () => { cleanup(); resolve(true); };
      const closed = () => { cleanup(); resolve(false); };
      win.once("ready-to-show", ready); win.once("closed", closed);
    }) : null;
    await loadLauncherView(win, request);
    // The small HTML shell paints independently of the asynchronously loaded controls.
    if (shellPainted && !await shellPainted) throw new Error("Utility window closed during loading.");
    if (KEPT_UTILITY_VIEWS.includes(request.view) && revision && !await utilityViewDrawn(win, revision, 10000)) {
      throw new Error("Utility view did not become ready.");
    }
    // A cold window can show its shell now; refill construction waits for controls.
    return KEPT_UTILITY_VIEWS.includes(request.view) && revision
      ? { contentReady: utilityViewDrawn(win, revision, 10000, true) } : undefined;
  },
  registerWindow: (win, view,{activate=true}={}) => {
    win.__maclauncherWindowType = view;
    registerLauncherWindow(win);
    attachWebContentsLogging(win.webContents, view);
    attachDevToolsShortcut(win);
    if (activate) attachDevToolsAutoOpen(win, view);
  },
  onContextChange: sendUtilityWindowRequest,
  // Settings, Runtimes and Credits share one hidden window prepared after the
  // startup inventory; its replacement starts when taken. Closing one hides it.
  keptViews: KEPT_UTILITY_VIEWS,
  adaptWindow: (win, options, request) => {
    win.__maclauncherWindowType = request.view;
    win.setTitle(options.title);
    win.setMinimumSize(options.minWidth, options.minHeight);
    const { width, height } = utilityWindowSize(options);
    win.setSize(width, height);
  },
  beforeShow: sendUtilityWindowRequest,
  present: presentUtilityWindow,
  onHidden: win => { if (!utilityWindows.isRetiring(win)) sendUtilityWindowRequest(win); quitWithoutVisibleWindows(); },
  isQuitting: () => launcherQuitting
});
let launcherQuitting = false;
// The launcher quits when its last visible window closes, as it does when the
// last window is destroyed; prepared hidden utility windows do not keep it open.
function quitWithoutVisibleWindows() {
  if (launcherQuitting || isChildGame || isSmoke) return;
  const windows = BrowserWindow.getAllWindows().filter(win => !win.isDestroyed());
  if (windows.length && windows.every(win => utilityWindows.isHidden(win))) app.quit();
}
app.on("browser-window-created", (_event, win) => win.on("closed", () => setImmediate(quitWithoutVisibleWindows)));
const downloadManager = new DownloadManager({
  onChange: () => {
    if (!cachedState) return;
    broadcastActivity();
  }
});
// Check for Updates. GitHub is contacted only from the menu command, the
// Settings button or the opt-in launch check.
const appUpdater = createAppUpdater({
  userDataDir, currentVersion: app.getVersion(), packaged: app.isPackaged, appPath: resolveAppBundlePath(process.execPath),
  downloads: downloadManager, logger, dialogOwner: getLauncherDialogOwner,
  showMessage: (owner, options) => owner && !owner.isDestroyed() ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options),
  openExternal: url => shell.openExternal(url), trashItem: target => shell.trashItem(target),
  // The Dock tile shows the download's progress.
  setProgress: value => { for (const win of launcherWindows) if (!win.isDestroyed()) win.setProgressBar(value); },
  runningGames: () => Object.keys(buildRunningState()).length,
  quit: () => app.quit(), onChange: () => { if (cachedState) broadcastActivity(); }
});
const steamWindow = require("./steam-window-service").createSteamWindowService({
  userDataDir,
  confirmDuplicate: confirmDuplicateDownload,
  readGames: () => loadGamesHydrated({ persist: false }),
  importGame: (input, options) => gameImports.import(input, options),
  ...require("./steam-session").createSteamSessionStorage({ userDataDir, safeStorage }),
  onChange: state => {
    for (const win of launcherWindows) {
      if (win.isDestroyed() || win.__maclauncherWindowType !== "external") continue;
      try { win.webContents.send("launcher:steamState", state); } catch {}
    }
  }
});

function steamHandle(action, handler) {
  ipcMain.handle(`launcher:steam${action}`, (event, ...args) => {
    if (!launcherWindows.has(BrowserWindow.fromWebContents(event.sender)))
      throw new Error("Open External from the MacLauncher library.");
    return handler(...args);
  });
}
steamHandle("State", () => steamWindow.initialize());
steamHandle("Scan", () => steamWindow.scan());
steamHandle("Import", ids => steamWindow.importInstalled(ids));
steamHandle("ImportDownload", id => steamWindow.importDownload(id));
steamHandle("Connect", credentials => steamWindow.connect(credentials));
steamHandle("SelectAccount", id => steamWindow.selectAccount(id));
steamHandle("RemoveAccount", id => steamWindow.removeAccount(id));
steamHandle("Auth", response => steamWindow.submitAuth(response));
steamHandle("Disconnect", () => steamWindow.disconnect());
steamHandle("Library", refresh => steamWindow.loadLibrary(refresh));
steamHandle("Versions", (appId, refresh) => steamWindow.getVersions(appId, refresh));
steamHandle("PreviousVersions", (appId, depotIds, refresh) => steamWindow.previousVersions(appId, depotIds, refresh));
steamHandle("OpenHistory", (appId, depotId) => shell.openExternal(require("../core/steam-version-history").historyUrl(appId, depotId)));
steamHandle("Download", selection => steamWindow.download(selection));
steamHandle("Cancel", id => steamWindow.cancel(id));
steamHandle("ChooseDirectory", async () => {
  const options = { title: "Download location", properties: ["openDirectory", "createDirectory"] };
  const owner = getLauncherDialogOwner();
  const result = await dialog.showOpenDialog(...(owner ? [owner, options] : [options]));
  return result.canceled ? null : result.filePaths[0] || null;
});
const googlePlayAuth = require("../modules/android/store/google-play-auth").createGooglePlayAuth({
  userDataDir,
  createWindow: options => new BrowserWindow({ ...options, parent: getLauncherDialogOwner() || undefined }),
  getSession: partition => session.fromPartition(partition)
});
const googleAccountProcesses = new Set();
const googleAccountController = new AbortController();
const microgAccounts = require("../modules/android/store/microg-accounts").createMicrogAccounts({
  getContext: ({ signal } = {}) => ({
    userDataDir, settings: loadSettings(), logger, app, ui: { shell, dialog, nativeImage, systemPreferences },
    downloads: downloadManager, confirmRuntimeInstall: confirmRuntimeInstallation,
    signal: signal ? AbortSignal.any([signal, googleAccountController.signal]) : googleAccountController.signal,
    onRuntimeStateChange: () => { void refreshRuntimeSnapshots(); },
    onToolProcessSpawn: (child, options) => {
      if (options?.stopOnLauncherExit !== true || !child?.pid) return;
      googleAccountProcesses.add(child);
      child.once("close", () => googleAccountProcesses.delete(child));
    }
  })
});
const googleSessionVault = require("./steam-session").createSteamSessionStorage({ userDataDir, safeStorage, namespace: "external/google-play", cacheDecrypted: true });
const googleAccountManager = require("../modules/android/store/google-account-manager").createGoogleAccountManager({
  browserAuth: googlePlayAuth, microg: microgAccounts, vault: googleSessionVault,
  onChanged: () => externalStores.accounts("google-play", false),
  onRemoved: account => externalStores.accountRemoved("google-play", account)
});
const hostAccountActions = require("./module-host-account-actions").createModuleHostAccountActions({
  getModule: id => Modules.getModule(id), managers: { "google-play": googleAccountManager }
});
const externalStores = require("./external-store-service").createExternalStoreService({
  userDataDir, confirmDuplicate: confirmDuplicateDownload, importGame: job => steamWindow.importExternal(job), openExternal: url => shell.openExternal(url),
  helperContext: () => ({ settings: loadSettings(), confirmRuntimeInstall: confirmRuntimeInstallation,
    downloads: downloadManager, logger: console, runtimeCoordinator: settingsCoordinator }),
  browserLogin: options => googleAccountManager.browserLogin(options),
  focusLogin: accountId => googlePlayAuth.focus(accountId),
  clearBrowserAccount: accountId => googleAccountManager.clearBrowserAccount(accountId),
  microgLogin: ({ accountId, ...options }) => microgAccounts.getToken({ id: accountId, ...options }),
  listAccounts: options => microgAccounts.list(options),
  openAccounts: () => utilityWindows.open({ view: "settings", sectionId: "module:android" }).then(() => true),
  createStorage: store => {
    if (store === "google-play") return {
      loadSessionMetadata: async () => (await googleSessionVault.listAccounts()).find(account => account.accountName === "google-play") || null,
      loadSession: () => googleAccountManager.loadActiveSession(), saveSession: value => googleAccountManager.saveActiveSession(value)
    };
    const vault = require("./steam-session").createSteamSessionStorage({ userDataDir, safeStorage, namespace: `external/${store}` });
    return { loadSession: async () => (await vault.loadSession(store))?.session || null,
      saveSession: session => vault.saveSession(session ? { accountName: store, session } : null, store) };
  },
  onChange: payload => {
    if (!payload.state) return;
    for (const win of launcherWindows) {
      if (win.isDestroyed() || win.__maclauncherWindowType !== "external") continue;
      try { win.webContents.send("launcher:externalState", payload); } catch {}
    }
  }
});
function externalHandle(action, handler) {
  ipcMain.handle(`launcher:external${action}`, (event, ...args) => {
    if (!launcherWindows.has(BrowserWindow.fromWebContents(event.sender))) throw new Error("Open External from the MacLauncher library.");
    return handler(...args);
  });
}
externalHandle("State", store => externalStores.snapshot(store));
externalHandle("Connect", (store, credentials) => externalStores.connect(store, credentials));
externalHandle("Auth", (store, response) => externalStores.auth(store, response));
externalHandle("Disconnect", store => externalStores.disconnect(store));
externalHandle("Forget", store => externalStores.forget(store));
externalHandle("OpenLogin", store => externalStores.openLogin(store));
externalHandle("Accounts", (store, refresh) => externalStores.accounts(store, refresh));
externalHandle("OpenAccounts", store => externalStores.openAccounts(store));
externalHandle("Library", (store, refresh) => externalStores.library(store, refresh));
externalHandle("Search", (store, query, options) => externalStores.search(store, query, options));
externalHandle("AddToLibrary", (store, id, options) => externalStores.addToLibrary(store, id, options));
externalHandle("AddGame", (store, url) => externalStores.addGame(store, url));
externalHandle("Versions", (store, id, refresh, options) => externalStores.versions(store, id, refresh, options));
externalHandle("Download", (store, selection) => externalStores.download(store, selection));
externalHandle("Cancel", (store, id) => externalStores.cancel(store, id));
externalHandle("ImportDownload", (store, id) => externalStores.importDownload(store, id));
externalHandle("Downloaded", () => steamWindow.listDownloaded());
externalHandle("ImportCopies", ids => steamWindow.importCopies(ids));
externalHandle("OpenDownloads", async store => {
  if (store != null && !require("../core/external-store-providers").downloadStoreIds.includes(store)) throw new Error("Choose an external game store.");
  const directory = path.join(userDataDir, "external", "downloads", ...(store ? [store] : []));
  await fs.promises.mkdir(directory, { recursive: true });
  const error = await shell.openPath(directory);
  if (error) throw new Error("The download location could not be opened in Finder.");
  return true;
});

async function confirmDuplicateDownload(existing, { signal } = {}) {
  const options = { type: "question", title: "Version already downloaded", message: "This exact version is already downloaded.",
    detail: `${existing.name || "Game"}${existing.versionName || existing.version ? ` · ${existing.versionName || existing.version}` : ""}${existing.language ? ` · ${existing.language}` : ""}\n${existing.path}`,
    buttons: ["Use existing copy", "Download again", "Cancel"], defaultId: 0, cancelId: 2, noLink: true, ...(signal ? { signal } : {}) };
  const owner = getLauncherDialogOwner();
  const { response } = await dialog.showMessageBox(...(owner ? [owner, options] : [options]));
  return ["use-existing", "download-again", "cancel"][response] || "cancel";
}

function getLauncherActivity() {
  return {
    running: buildRunningState(),
    preparing: { ...Object.fromEntries(gamePreparations), ...Object.fromEntries(gameRemovals) },
    importing: gameImports.list().map(job => ({ ...job, ...importProgress.get(job.inputPath) })),
    downloads: [...downloadManager.list(), ...backendService.listDownloads()],
    appUpdate: appUpdater.snapshot()
  };
}

function getLauncherState() {
  return cachedState ? { ...cachedState, ...getLauncherActivity() } : cachedState;
}

function updateBackendRunning() {
  const running = buildRunningState();
  backendService.updateRunning({ games: running, saveRoots: (gameRecordsCache || []).filter(entry => running[entry.gamePath])
    .flatMap(entry => [...(runningGameSessions.get(entry.gamePath)?.values() || [])]
      .map(run => saveDirectoryForEntry(entry, Modules, run.runtimeId)))
    .filter(directory => typeof directory === "string" && path.isAbsolute(directory)) });
}

// Frequent progress must not serialize library records, runtime catalogs or
// inspector data through Electron and the context bridge on every update.
function broadcastActivity({ runningChanged = false } = {}) {
  if (runningChanged) {updateBackendRunning();graphicsRunsChanged();}
  if (!cachedState || launcherWindows.size === 0) return;
  const activity = getLauncherActivity();
  for (const win of launcherWindows) {
    activityDelivery.publish(win, activity);
  }
}

// The hidden utility window receives each state too, so it shows current data
// at once; one closed and waiting to be removed receives none.
function sendState(win, state = getLauncherState()) {
  if (!launcherWindows.has(win) || utilityWindows.isRetiring(win)) return;
  try {
    activityDelivery.supersede(win);
    win.webContents.send("launcher:state", utilityWindows.stateForWindow(win, state));
  } catch {}
}

function broadcastState() {
  if (launcherWindows.size === 0) return;
  updateBackendRunning();
  const state = getLauncherState();
  for (const win of launcherWindows) sendState(win, state);
  // Settings and runtime inventories reach open graphics views; no view, no build.
  graphicsCatalog.refresh();
}

// Backend inventories, per-game metadata refreshes and availability checks
// finish in bursts. Each burst rebuilds and sends the library state once, so
// per-game results never rebuild and resend the whole library once per game.
const STATE_REBUILD_DELAY_MS = 50;
let stateRebuildTimer = null;
function scheduleStateRebuild() {
  if (stateRebuildTimer) return;
  stateRebuildTimer = setTimeout(rebuildState, STATE_REBUILD_DELAY_MS);
}
function rebuildState() {
  clearTimeout(stateRebuildTimer);
  stateRebuildTimer = null;
  if (cachedState) cachedState = buildState(loadSettings(), loadGamesHydrated({ persist: false }));
  broadcastState();
}
// A rebuild still waiting is sent at once, so a result reaches the windows
// together with the rows its backend reported.
function flushStateRebuild() {
  if (stateRebuildTimer) rebuildState();
}

function registerLauncherWindow(win) {
  if (!win) return;
  launcherWindows.add(win);
  win.on("closed", () => { launcherWindows.delete(win); activityDelivery.close(win); });
}

function openDevToolsForWindow(win, source = "unknown") {
  if (!win || !win.webContents) {
    logger.warn(`[devtools] open ignored; missing window (${source})`);
    return false;
  }
  const wc = win.webContents;
  const winType = win.__maclauncherWindowType || "unknown";
  if (wc.isDevToolsOpened()) {
    try {
      wc.focusDevTools();
    } catch {}
    logger.info(`[devtools] already open (${source}) type=${winType} id=${wc.id}`);
    return true;
  }
  logger.info(`[devtools] open request (${source}) type=${winType} id=${wc.id}`);
  try {
    wc.openDevTools({ mode: "detach" });
  } catch (e) {
    logger.warn(`[devtools] open failed (${source}) ${String(e?.message || e)}`);
    return false;
  }
  setTimeout(() => {
    if (wc.isDevToolsOpened()) {
      logger.info(`[devtools] opened (${source}) type=${winType} id=${wc.id}`);
      return;
    }
    try {
      wc.openDevTools({ mode: "right" });
    } catch (e) {
      logger.warn(`[devtools] fallback open failed (${source}) ${String(e?.message || e)}`);
      return;
    }
    setTimeout(() => {
      logger.info(
        `[devtools] opened=${String(wc.isDevToolsOpened())} (${source}) type=${winType} id=${wc.id}`
      );
    }, 150);
  }, 150);
  return true;
}

function attachDevToolsShortcut(win) {
  if (!devtoolsEnabled || !win || !win.webContents) return;
  if (win.__maclauncherDevToolsShortcutInstalled) return;
  win.__maclauncherDevToolsShortcutInstalled = true;

  win.webContents.on("before-input-event", (event, input) => {
    if (input.type && input.type !== "keyDown") return;
    const key = String(input.key || "").toLowerCase();
    const wantsDevTools =
      (process.platform === "darwin" && input.meta && input.alt && key === "i") ||
      (process.platform !== "darwin" && input.control && input.shift && key === "i");
    if (!wantsDevTools) return;
    try {
      event.preventDefault();
    } catch {}
    openDevToolsForWindow(win, "before-input-event");
  });

  win.webContents.on("devtools-opened", () => {
    logger.info(
      `[devtools] event opened type=${win.__maclauncherWindowType || "unknown"} id=${win.webContents.id}`
    );
  });
  win.webContents.on("devtools-closed", () => {
    logger.info(
      `[devtools] event closed type=${win.__maclauncherWindowType || "unknown"} id=${win.webContents.id}`
    );
  });
}

function attachDevToolsAutoOpen(win, source) {
  if (!devtoolsAuto || !win || !win.webContents) return;
  if (win.__maclauncherDevToolsAutoInstalled) return;
  win.__maclauncherDevToolsAutoInstalled = true;
  let opened = false;
  const openOnce = reason => {
    if (opened) return;
    opened = true;
    openDevToolsForWindow(win, reason);
  };
  win.webContents.once("did-finish-load", () => openOnce(`${source}:did-finish-load`));
  win.webContents.once("did-fail-load", () => openOnce(`${source}:did-fail-load`));
}

async function loadLauncherView(win, query = null) {
  const startUrl = process.env.ELECTRON_START_URL;
  const utility = Boolean(query && KEPT_UTILITY_VIEWS.includes(query.view));
  const cleanedQuery = query
    ? Object.fromEntries(
        Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== "")
      )
    : null;
  if (startUrl) {
    const url = new URL(utility ? "./utility.html" : startUrl, startUrl);
    if (cleanedQuery) {
      for (const [key, value] of Object.entries(cleanedQuery)) {
        url.searchParams.set(key, String(value));
      }
    }
    await loadLocalView({ url: url.toString(), load: value => win.loadURL(value),
      isDestroyed: () => win.isDestroyed(), logger });
  } else {
    const indexPath = path.resolve(__dirname, "../../dist/renderer", utility ? "utility.html" : "index.html");
    if (cleanedQuery) {
      await win.loadFile(indexPath, { query: cleanedQuery });
    } else {
      await win.loadFile(indexPath);
    }
  }
}

async function createLauncherWindow({background=false}={}) {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const launcherIcon = app.isPackaged ? path.join(process.resourcesPath, "maclauncher.png")
    : path.resolve(__dirname, "../resources/maclauncher.png");
  if (process.platform === "darwin") {
    const image = nativeImage.createFromPath(launcherIcon);
    if (!image.isEmpty()) app.dock.setIcon(image);
  }
  const win = new BrowserWindow({
    show: !background,
    width: Math.min(1440, workArea.width - 48),
    title: APP_NAME,
    height: Math.min(900, workArea.height - 48),
    minWidth: 900,
    minHeight: 560,
    icon: launcherIcon,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111318" : "#f5f6f8",
    webPreferences: {
      preload: path.resolve(__dirname, "../modules/shared/web/preload/launcher.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      devTools: true
    }
  });
  win.__maclauncherWindowType = "launcher";
  registerLauncherWindow(win);

  attachWebContentsLogging(win.webContents, "launcher");
  attachDevToolsShortcut(win);
  if (!background) attachDevToolsAutoOpen(win, "launcher");

  if (isDebug && !background) openDevToolsForWindow(win, "debug");

  try {
    await loadLauncherView(win);
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }

  try {
    const hasBridge = await win.webContents.executeJavaScript(
      `Boolean(window.MacLauncher && window.MacLauncher.launcher)`,
      true
    );
    logger.info(`[launcher] preload bridge present: ${hasBridge}`);
  } catch (e) {
    logger.error("[launcher] preload bridge check failed", String(e?.stack || e));
  }

  return win;
}

async function ensureLauncherWindow({background=false}={}) {
  let win = mainWindow;
  if (!win || win.isDestroyed()) {
    if (!mainWindowOpening) {
      mainWindowOpening = Promise.resolve().then(()=>createLauncherWindow({background})).then(next => {
        if (next.isDestroyed()) return null;
        mainWindow = next;
        next.once("closed", () => { if (mainWindow === next) mainWindow = null; });
        return next;
      }).finally(() => { mainWindowOpening = null; });
    }
    win = await mainWindowOpening;
  }
  if (!win || win.isDestroyed()) return null;
  if (background) {win.showInactive();return win;}
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}

// One runtime settings window per game or module runtime; opening it again
// focuses that window instead of loading another.
async function createRuntimeSettingsWindow({ scope, moduleId, runtimeId, gamePath }) {
  const key = JSON.stringify([scope, moduleId, runtimeId, gamePath || ""]), existing = runtimeSettingsWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();existing.focus();
    return existing;
  }
  const win = new BrowserWindow({
    width: 560,
    height: 600,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0b0f17" : "#f5f6f8",
    title: "Runtime settings",
    webPreferences: {
      preload: path.resolve(__dirname, "../modules/shared/web/preload/launcher.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      devTools: true
    }
  });
  win.__maclauncherWindowType = "runtime-settings";
  runtimeSettingsWindows.set(key, win);
  win.on("closed", () => { if (runtimeSettingsWindows.get(key) === win) runtimeSettingsWindows.delete(key); });
  registerLauncherWindow(win);

  attachWebContentsLogging(win.webContents, "runtime-settings");
  attachDevToolsShortcut(win);
  attachDevToolsAutoOpen(win, "runtime-settings");

  if (isDebug) openDevToolsForWindow(win, "debug");

  await loadLauncherView(win, {
    view: "runtime-settings",
    scope,
    moduleId,
    runtimeId,
    ...(gamePath ? { gamePath } : {})
  });

  return win;
}

async function createSaveEditorWindow(entry) {
  const key = entry.gameId || entry.gamePath;
  const existing = saveEditorWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return existing;
  }
  const win = new BrowserWindow({
    width: 920, height: 720, minWidth: 700, minHeight: 480,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111318" : "#f5f6f8", title: `${entry.name || path.basename(entry.gamePath)} — Save editor`,
    webPreferences: { preload: path.resolve(__dirname, "../modules/shared/web/preload/launcher.js"),
      nodeIntegration: false, contextIsolation: true, sandbox: false, devTools: true }
  });
  win.__maclauncherWindowType = "save-editor";
  win.on("page-title-updated", event => event.preventDefault());
  saveEditorWindows.set(key, win);
  win.on("closed", () => { if (saveEditorWindows.get(key) === win) saveEditorWindows.delete(key); });
  registerLauncherWindow(win);
  attachWebContentsLogging(win.webContents, "save-editor");
  attachDevToolsShortcut(win);
  attachDevToolsAutoOpen(win, "save-editor");
  await loadLauncherView(win, { view: "save-editor", gamePath: entry.gamePath });
  return win;
}

const liveVariableEditorWindows = new Map();
async function createLiveVariableEditorWindow(options) {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), options?.gamePath);
  if (!entry || options.moduleId !== resolveModuleId(entry) ||
      typeof options.sessionId !== "string" || !options.sessionId || options.sessionId.includes("\0")) {
    throw new Error("Live-variable session is unavailable.");
  }
  const actions = options.actions;
  const mod = Modules.getModule(options.moduleId);
  for (const key of ["status", "list", "set", "pause", "resume", "close"]) {
    if (typeof actions?.[key] !== "string" || typeof mod?.actions?.[actions[key]] !== "function") {
      throw new Error("This module does not provide a live-variable editor.");
    }
  }
  const key = entry.gameId;
  const existing = liveVariableEditorWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    if (existing.__maclauncherLiveVariableSession === options.sessionId) { existing.show(); existing.focus(); return true; }
    existing.destroy();
  }
  const win = new BrowserWindow({
    width: 620, height: 640, minWidth: 480, minHeight: 400,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111318" : "#f5f6f8", title: (entry.name || "Game") + " — Live variables",
    webPreferences: { preload: path.resolve(__dirname, "../modules/shared/web/preload/launcher.js"),
      nodeIntegration: false, contextIsolation: true, sandbox: false, devTools: devtoolsEnabled }
  });
  win.__maclauncherWindowType = "live-variable-editor";
  win.__maclauncherLiveVariableSession = options.sessionId;
  win.on("page-title-updated", event => event.preventDefault());
  liveVariableEditorWindows.set(key, win);
  win.on("closed", () => {
    if (liveVariableEditorWindows.get(key) === win) liveVariableEditorWindows.delete(key);
    void backendService.request("game:" + (entry.gameId || entry.gamePath), "moduleAction", entry, actions.close,
      { sessionId: options.sessionId }, loadSettings()).catch(error => logger.debug("[live variables]", error.message));
  });
  registerLauncherWindow(win);
  attachWebContentsLogging(win.webContents, "live-variable-editor");
  attachDevToolsShortcut(win);
  try {
    await loadLauncherView(win, { view: "live-variables", gamePath: entry.gamePath,
      sessionId: options.sessionId, actions: JSON.stringify(actions) });
    return true;
  } catch (error) { win.destroy(); throw error; }
}

let electronGameHost;
async function createGameWindow(gameEntry, options = {}) {
  if (!electronGameHost) {
    electronGameHost = createElectronGameHost({
      electron: { app, BrowserWindow, dialog, ipcMain, Menu, shell, session, nativeImage },
      userDataDir, logger, policies: gamePoliciesByWebContentsId,
      loadSettings, resolveRuntimeSettingsForEntry, resolveModuleSettings,
      resolveRuntimeSupportForEntry: (mod, info, entry, moduleSettings) => resolveRuntimeSupportForEntry(mod, info, entry, moduleSettings,
        { app, userDataDir, settings: loadSettings(), getRuntimeManagerState: id => runtimeStateSnapshots[id] || { installed: [] } }),
      resolveToolsButtonVisible,
      normalizeCheatsForModule, writeCheatsFile, resolvePreferredNwjsVersion,
      resolveUserAgentSuffix, buildModuleLaunchContext,
      onProcessRun: (entry, child, runtimeId) => registerProcessRun(entry.gamePath, child, runtimeId),
      applyDockIdentity: entry => { if (!mainWindow) return applyGameDockIdentity(entry); },
      attachWebContentsLogging, attachDevToolsShortcut, attachDevToolsAutoOpen, openDevToolsForWindow,
      isDebug, isSmoke
    });
  }
  return electronGameHost.createGameWindow(gameEntry, {
    ...options,
    context: buildModuleLaunchContext(gameEntry, loadSettings(), options)
  });
}

async function launchHostedRuntimeChild(gameEntry, runtimeId, context) {
  const launch = createElectronHostLaunch({ executable: process.execPath,
    appPath: path.resolve(__dirname, "bootstrap.js"),
    gamePath: gameEntry.importPath || gameEntry.gamePath, runtimeId, userDataDir,
    gameArguments: context?.gameArguments,
    env: context ? await context.applyGameEnvironment(process.env) : process.env });
  logger.info(`[hosted] launch ${runtimeId} ${gameEntry.gamePath}`);
  return require("../modules/shared/web/runtime/isolated-host").launchIsolatedHost({ ...launch, logger }, gameEntry, context);
}

async function runGameEntry(gameEntry, runtimeId, options = {}) {
  assertGameNotRemoving(gameEntry);
  prioritizeLibraryEntry(gameEntry);
  // Play shows the game as starting at once. The file check, which can wait
  // on a slow or sleeping drive, and preparation follow.
  gamePreparations.set(gameEntry.gamePath, { phase: "check", label: "Starting game…" });
  broadcastActivity();
  let result, graphicsRequested, previousGraphicsLaunchId;
  const check = { stopped: false };
  playFileChecks.set(gameEntry.gamePath, check);
  try {
    // Explain unavailable files before preparation starts.
    try { await assertGameFilesAvailable(gameEntry); }
    finally { if (playFileChecks.get(gameEntry.gamePath) === check) playFileChecks.delete(gameEntry.gamePath); }
    // Cancel during the check ends Play before anything starts.
    if (check.stopped) return false;
    const hadLaunchNotices = gameLaunchNotices.delete(gameEntry.gamePath);
    if ((graphicsLaunchWarnings.delete(gameEntry.gamePath) || hadLaunchNotices) && cachedState) {
      cachedState = {...cachedState, recents: cachedState.recents.map(entry => {
        if (entry.gamePath !== gameEntry.gamePath) return entry;
        const {graphicsWarnings, launchNotices, ...rest} = entry;
        return rest;
      })};
      broadcastState();
    }
    graphicsRequested = ReShade.executionRequirements(gameEntry).needed.processor;
    previousGraphicsLaunchId = graphicsRequested
      ? require("../modules/shared/reshade/launch-binding").read(gameEntry, {userDataDir})?.launchId : null;
    pendingGameCompletions.delete(gameEntry.gamePath);
    result = await backendService.launchEntry(gameEntry, {
      ...options, runtimeId, settings: loadSettings()
    });
  } finally { gamePreparations.delete(gameEntry.gamePath); broadcastActivity(); }
  if (result.kind === "cancelled") return false;
  if (result.launchNotices?.length) gameLaunchNotices.set(gameEntry.gamePath, result.launchNotices);
  if (graphicsRequested) {
    const warnings = require("./graphics-launch-status").warningsForLaunch(gameEntry,
      {userDataDir, previousLaunchId: previousGraphicsLaunchId, pid: result.child?.pid,
        preparationWarnings: result.graphicsWarnings});
    if (warnings.length) graphicsLaunchWarnings.set(gameEntry.gamePath, warnings);
  } else {
    // An unreadable saved plan is bypassed at launch, never replaced. Parts a
    // salvaged plan left out are reported even when nothing else runs.
    const stored = StoredPlan.read(gameEntry, {userDataDir});
    const warnings = stored.source === "invalid" ? [`Graphics are off for this launch. ${stored.error.message}`] : StoredPlan.notices(stored).map(notice => notice.message);
    if (warnings.length) graphicsLaunchWarnings.set(gameEntry.gamePath, warnings);
  }
  if (result.kind === "window") registerGameWindowRun(gameEntry.gamePath, result.win, result.runtimeId);
  else registerProcessRun(gameEntry.gamePath, result.child, result.runtimeId);
  const games = loadGamesHydrated({ persist: false });
  const stored = findGameByPath(games, gameEntry.gamePath);
  if (stored) {
    stored.lastPlayedAt = Date.now();
    saveGameRecord(stored);
    cachedState = buildState(loadSettings(), games);
    broadcastState();
  }
  return true;
}

async function runGameByPath(gamePath, options = {}) {
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");
  return runGameEntry(entry, options.runtimeOverride ?? entry.runtimeId);
}

function buildState(settings, games) {
  const ordered = orderGames(games || [], settings?.launcher?.library);
  const present = new Set(ordered.map(entry => entry.gameId || entry.gamePath));
  for (const cache of [recentDecorationCache, entryCheckResults, entryCheckRequests])
    for (const key of cache.keys()) if (!present.has(key)) cache.delete(key);
  libraryWork.retain(present);
  return {
    recents: ordered.map(entry => decorateRecentEntry(entry, settings)),
    modules: Modules.listModules(),
    moduleSettings: launcherService.getResolvedModuleSettings(settings),
    moduleStates: buildModuleState(settings),
    runtimeManagers: buildRuntimeManagerState(settings),
    runtimeInventoryRevision,
    runtimeDefaults: buildRuntimeDefaultsState(),
    launcherSettings: settings.launcher || {},
    translatorEnvironments: Modules.listTranslatorEnvironments(),
    debug: isDebug,
    logPath: logger.path
  };
}

function isGameWindow(win) {
  return Boolean(win && win.__maclauncherWindowType === "game");
}

function isLauncherWindow(win) {
  return Boolean(win && win.__maclauncherWindowType === "launcher");
}

function getLauncherDialogOwner() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed() && launcherWindows.has(focused)) return focused;
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
}

function openUtilityFromMenu(view) {
  void utilityWindows.open({ view }).catch(error => logger.error(`[${view}]`, error.message));
}

function sendToolsMenuEvent(action) {
  const win = BrowserWindow.getFocusedWindow();
  if (!isGameWindow(win)) return;
  try {
    win.webContents.send(`maclauncher:tools:${action}`);
  } catch {}
}

// Native verb confirmations requested by the launcher views.
require("./confirm-action").registerConfirmAction({ ipcMain, dialog, BrowserWindow });

function setupAppMenu() {
  const toolsSubmenu = [
    {
      label: "Toggle Tools Panel",
      accelerator: "CmdOrCtrl+Shift+T",
      click: () => sendToolsMenuEvent("toggle")
    },
    {
      label: "Open Tools Panel",
      click: () => sendToolsMenuEvent("open")
    },
    {
      label: "Close Tools Panel",
      click: () => sendToolsMenuEvent("close")
    }
  ];

  const editSubmenu = [
    { role: "undo" },
    { role: "redo" },
    { type: "separator" },
    { role: "cut" },
    { role: "copy" },
    { role: "paste" }
  ];

  if (process.platform === "darwin") {
    editSubmenu.push({ role: "pasteAndMatchStyle" });
    editSubmenu.push({ role: "delete" });
    editSubmenu.push({ role: "selectAll" });
    editSubmenu.push({ type: "separator" });
    editSubmenu.push({ role: "speech" });
  } else {
    editSubmenu.push({ role: "delete" });
    editSubmenu.push({ type: "separator" });
    editSubmenu.push({ role: "selectAll" });
  }

  const viewSubmenu = [
    { label: "Library", click: () => void ensureLauncherWindow().catch(error => logger.error("[launcher]", error.message)) },
    { label: "External", click: () => openUtilityFromMenu("external") },
    { label: "Runtimes", click: () => openUtilityFromMenu("runtimes") },
    { type: "separator" },
    { role: "reload" },
    { role: "forceReload" },
    ...(devtoolsEnabled ? [{ role: "toggleDevTools" }] : []),
    { type: "separator" },
    { role: "resetZoom" },
    { role: "zoomIn" },
    { role: "zoomOut" },
    { type: "separator" },
    // macOS supplies the visible fullscreen command.
    // Preserve Control+Command+F without adding another visible item.
    process.platform === "darwin" ? {
      label: "Toggle Full Screen",
      accelerator: "Control+Command+F",
      visible: false,
      acceleratorWorksWhenHidden: true,
      click: (_item, win) => {
        if (win && !win.isDestroyed()) win.setFullScreen(!win.isFullScreen());
      }
    } : { role: "togglefullscreen" }
  ];

  const windowSubmenu = [
    { role: "minimize" },
    { role: "zoom" }
  ];

  if (process.platform === "darwin") {
    windowSubmenu.push({ type: "separator" });
    windowSubmenu.push({ role: "front" });
  } else {
    windowSubmenu.push({ type: "separator" });
    windowSubmenu.push({ role: "close" });
  }

  const template = [];

  if (process.platform === "darwin") {
    template.push({
      label: app.name,
      submenu: [
        { role: "about" },
        ...(isChildGame ? [] : [{ label: "Check for Updates…", click: (_item, win) => void appUpdater.choose(launcherWindows.has(win) ? win : undefined)
          .catch(error => logger.error("[update]", error.message)) }]),
        { label: "Credits", click: () => openUtilityFromMenu("credits") },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: "CmdOrCtrl+,",
          click: () => openUtilityFromMenu("settings")
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" }
      ]
    });
  }

  template.push(
    {
      label: "File",
      submenu: [
        { label: "Open…", accelerator: "CmdOrCtrl+O", click: () => void openGamesFromMenu() },
        ...(isChildGame ? [] : moduleAppActions.menuItems("file", { icon: appActionIcon })),
        ...(isChildGame ? [] : ephemeralStopItems()),
        { type: "separator" },
        ...(process.platform === "darwin" ? [{ role: "close" }] : [{ role: "quit" }])
      ]
    },
    { label: "Edit", submenu: editSubmenu },
    { label: "View", submenu: viewSubmenu },
    { label: "Tools", submenu: toolsSubmenu },
    { label: "Window", submenu: windowSubmenu },
    {
      role: "help",
      submenu: [
        // Reveals the main process log with the launcher's ordinary Finder action.
        { label: "Show Log in Finder", click: () => void shell.showItemInFolder(logger.path) }
      ]
    }
  );

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  if (process.platform === "darwin" && !isChildGame) app.dock?.setMenu(Menu.buildFromTemplate([
    ...moduleAppActions.menuItems("dock", { icon: appActionIcon }),
    ...ephemeralStopItems()
  ]));
}

function upsertGame(games, nextEntry, settings, checks = null) {
  const { ordered, library } = LibraryState.syncLibraryStateWithGames(
    settings?.launcher?.library,
    games
  );
  if (settings?.launcher) settings.launcher.library = library;
  const existingIndex = ordered.findIndex(r => r.gamePath === nextEntry.gamePath);
  const existing = existingIndex >= 0 ? ordered[existingIndex] : null;
  const now = Date.now();
  const gameId = existing?.gameId || nextEntry.gameId || GameData.createGameId();
  const merged = { ...(existing || {}), ...nextEntry, gameId };
  merged.networkAccess = NetworkAccess.preferenceForEntry(existing || nextEntry, settings, merged.runtimeId);
  merged.createdAt = Number.isFinite(merged.createdAt)
    ? merged.createdAt
    : Number.isFinite(existing?.createdAt)
      ? existing.createdAt
      : now;
  merged.updatedAt = now;

  let normalized = normalizeGameEntry(merged, settings, checks ? { checks, current: true } : null);
  normalized.gameId = gameId;
  normalized.createdAt = merged.createdAt;
  normalized.updatedAt = merged.updatedAt;
  normalized.schemaVersion = GAME_SCHEMA_VERSION;
  // Commit new imports against the current library, after asynchronous detection.
  if (!existing) normalized = applySaveIdentity(normalized, { games: ordered,
    describe: (game, context) => Modules.getModule(resolveModuleId(game))?.resolveSaveIdentity?.(game, context),
    context: { settings, userDataDir, logger } });

  const nextGames = LibraryState.upsertLibraryEntry(ordered, normalized);
  const nextOrder = nextGames.map(entry => entry?.gameId).filter(Boolean);
  if (settings?.launcher) {
    settings.launcher.library = LibraryState.setLibraryOrder(settings.launcher.library, nextOrder).library;
  }
  return { games: nextGames, entry: normalized };
}

function removeGameByPath(games, gamePath, settings) {
  const { ordered, library } = LibraryState.syncLibraryStateWithGames(
    settings?.launcher?.library,
    games
  );
  if (settings?.launcher) settings.launcher.library = library;
  const idx = ordered.findIndex(r => r.gamePath === gamePath);
  const removed = idx >= 0 ? ordered[idx] : null;
  if (idx >= 0) ordered.splice(idx, 1);
  const nextGames = assignGameOrder(ordered);
  const nextOrder = nextGames.map(entry => entry?.gameId).filter(Boolean);
  if (settings?.launcher) {
    let nextLibrary = settings.launcher.library;
    if (removed?.gameId) {
      nextLibrary = LibraryState.removeFromLibrary(nextLibrary, removed.gameId).library;
    }
    settings.launcher.library = LibraryState.setLibraryOrder(nextLibrary, nextOrder).library;
  }
  return { games: nextGames, removed };
}

function moveGame(games, gamePath, delta, settings) {
  const { ordered, library } = LibraryState.syncLibraryStateWithGames(
    settings?.launcher?.library,
    games
  );
  if (settings?.launcher) settings.launcher.library = library;
  const display = LibraryState.sortLibraryGames(ordered, { mode: "custom" }, library.favorites);
  const idx = display.findIndex(r => r.gamePath === gamePath);
  if (idx < 0) throw new Error("Game not found in library");
  const nextIdx = idx + delta;
  return reorderGame(ordered, gamePath, nextIdx, settings);
}

function reorderGame(games, gamePath, toIndex, settings) {
  const { library } = LibraryState.syncLibraryStateWithGames(
    settings?.launcher?.library,
    games
  );
  if (settings?.launcher) settings.launcher.library = library;
  const result = LibraryState.reorderLibraryEntry(games, library, gamePath, toIndex);
  if (settings?.launcher) settings.launcher.library = result.library;
  return result.ordered;
}

// Derived-data upkeep runs only while no game runs or prepares and nothing
// downloads; the backend asks again before every removal.
function storageUpkeepQuiet() {
  return !Object.keys(buildRunningState()).length && !gamePreparations.size &&
    ![...downloadManager.list(), ...backendService.listDownloads()].some(task => task.status === "downloading");
}

// A one-time data migration with work opens the launcher window first, which
// shows the migration's progress until the library state exists. The window
// cannot close meanwhile, because closing the last window quits the app.
let startupMigration = null;
function showStartupMigration(progress) {
  if (!startupMigration && !getArgValue("--maclauncher-game=")) {
    void ensureLauncherWindow({ background: backgroundStartup })
      .then(win => { if (startupMigration) win?.setClosable(false); })
      .catch(error => logger.warn("[launcher]", error.message));
  }
  startupMigration = progress;
  for (const win of launcherWindows) {
    try { win.webContents.send("launcher:startupMigration", progress); } catch {}
  }
  // Yield between games so the window can paint and receive progress.
  return new Promise(resolve => setImmediate(resolve));
}
function finishStartupMigration() {
  if (!startupMigration) return;
  startupMigration = null;
  mainWindow?.setClosable(true);
  broadcastState();
  // Activity requests made before the library state existed were not served.
  const activity = getLauncherActivity();
  for (const win of launcherWindows) activityDelivery.ready(win, activity);
}

async function init() {
  logger.info("MacLauncher starting");
  setupAppMenu();
  if (!isChildGame) {
    const removed = CleanupUtils.cleanupOrphanedPartitions({ userDataDir });
    if (removed > 0) {
      logger.info(`[cleanup] removed ${removed} orphaned partition links`);
    }
    // A Locate… interrupted by a crash is finished or undone before any
    // game's records are read.
    for (const gameId of GameRelocation.recoverInterruptedRelocations(userDataDir)) {
      logger.warn(`[library] An interrupted Locate… for game ${gameId} could not be undone; its backups are kept.`);
    }
    // Sessions end with the launcher process; their entries never outlive it.
    const ephemeral = EphemeralEntries.sweep(userDataDir);
    if (ephemeral.length) logger.info(`[library] removed ${ephemeral.length} ended session entries`);
  }

  const settings = loadSettingsHydrated({ persist: !isChildGame });
  const games = loadGamesHydrated({ persist: !isChildGame });
  if (!isChildGame && settings?.dataMigrations?.[TRANSLATOR_ENVIRONMENT_MIGRATION]?.complete !== true) {
    // A game's own Wine environment variable lines become its translator values once.
    const Migration = require("../core/backcompat/translator-environment"), declarations = Modules.listTranslatorEnvironments();
    try {
      for (const entry of games) {
        const next = Migration.migrateGameEntry(entry, declarations);
        if (!next) continue;
        const baseline = structuredClone(entry);
        Object.assign(entry, saveGameRecord(next, { baseline: serializeGameEntry(baseline) }));
      }
      settings.dataMigrations = { ...settings.dataMigrations,
        [TRANSLATOR_ENVIRONMENT_MIGRATION]: { ...settings.dataMigrations?.[TRANSLATOR_ENVIRONMENT_MIGRATION], complete: true } };
      saveSettings(settings);
    } catch (error) { logger.warn("[migration] Game environment variables remain pending:", error.message); }
  }
  if (!isChildGame && settings?.dataMigrations?.[KOSMICKRISP_RENAME_MIGRATION]?.complete !== true) {
    // A game's MacLauncher KosmicKrisp data and choices saved under the former ID move to the current ID once.
    const Migration = require("../core/backcompat/kosmickrisp-rename");
    try {
      for (const entry of games) {
        const next = Migration.migrateGameEntry(entry, { logger });
        if (!next) continue;
        const baseline = structuredClone(entry);
        Object.assign(entry, saveGameRecord(next, { baseline: serializeGameEntry(baseline) }));
      }
      settings.dataMigrations = { ...settings.dataMigrations,
        [KOSMICKRISP_RENAME_MIGRATION]: { ...settings.dataMigrations?.[KOSMICKRISP_RENAME_MIGRATION], complete: true } };
      saveSettings(settings);
    } catch (error) { logger.warn("[migration] MacLauncher KosmicKrisp game choices remain pending:", error.message); }
  }
  if (!isChildGame) {
    if (settings?.dataMigrations?.[ORIGINAL_GAME_MIRRORS_MIGRATION]?.complete !== true) await require("../core/backcompat/data-migrations").runDataMigrations({
      settings, games, registry: Modules, userDataDir, logger,
      onProgress: showStartupMigration,
      saveSettings: next => {
        // Persist through the loaded snapshot so unrelated concurrent edits merge.
        settings.dataMigrations = { ...settings.dataMigrations,
          [ORIGINAL_GAME_MIRRORS_MIGRATION]: next.dataMigrations[ORIGINAL_GAME_MIRRORS_MIGRATION] };
        saveSettings(settings);
      },
      saveEntry: (entry, baseline) => Object.assign(entry, saveGameRecord(entry, { baseline: serializeGameEntry(baseline) }))
    }).catch(error => logger.warn("[migration] Original game paths remain pending:", error.message));
    const synced = LibraryState.syncLibraryStateWithGames(settings?.launcher?.library, games);
    if (settings?.launcher) settings.launcher.library = synced.library;
    if (synced.changed) saveSettings(settings);
    cachedState = buildState(settings, games);
    finishStartupMigration();
    syncCheatsFiles(games);
    // The window paints stored records immediately. Backend inventories and
    // metadata validation never delay opening Electron or handle selection.
    // The inspector worker reads installed runtimes alongside the inventory,
    // starting with the modules and runtime providers of the most recently
    // played games, and a spare worker loads the modules the next game's
    // worker needs.
    const providers = new Map(Modules.listRuntimeProviderModules().flatMap(mod =>
      [mod.runtimeProvider, ...(mod.runtimeProviders || [])].filter(Boolean).map(provider => [provider.runtimeId, mod.id])));
    const recentModules = [...new Set(games.filter(game => game.lastPlayedAt).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
      .flatMap(game => [resolveModuleId(game), providers.get(game.runtimeId)]).filter(Boolean))];
    backendService.prepareInspectorLane(loadSettings(), recentModules);
    backendService.prepareSpareLane();
    void readRuntimeInventory().then(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !launcherQuitting) return utilityWindows.prepare();
    }).catch(error => logger.warn("[utility] prepare failed", error.message));
    void refreshModuleSnapshots();
    void refreshLibraryMetadata(games, settings);
    void moduleAppActions.maintain({ userDataDir, logger });
    require("./storage-maintenance").scheduleStorageMaintenance({ logger, isQuiet: storageUpkeepQuiet,
      request: () => backendService.request("maintenance", "maintainStorage") });
    refreshModuleAppActions();
  }

  const directGame = getArgValue("--maclauncher-game=");
  if (directGame) {
    const resolvedDirect = path.resolve(app.getAppPath(), directGame);
    const detected = isChildGame || isSmoke ? await Modules.detectGameAsync(resolvedDirect)
      : await backendService.request("library", "importEntry", resolvedDirect, settings);
    detected.importPath = resolvedDirect;
    const existing = findGameByPath(games, detected.gamePath);
    detected.gameId = existing?.gameId || GameData.createGameId();
    const moduleId = resolveModuleId(detected);
    const mod = Modules.getModule(moduleId);

    if (isSmoke) {
      const smokeSaveDir = path.join(
        os.tmpdir(),
        "maclauncher-smoke",
        stablePartitionId(detected.gameId).replace("persist:", ""),
        String(Date.now())
      );
      ensureDir(smokeSaveDir);
      detected.saveDirOverride = smokeSaveDir;
      const toolsButtonVisible = resolveToolsButtonVisible(detected, settings);
      const { win } = await createGameWindow(detected, { toolsButtonVisible });

      const smokeTimeoutMs = Number(getArgValue("--maclauncher-smoke-timeout-ms=") || "20000");

      const fail = async err => {
        logger.error("[smoke] FAIL", String(err?.stack || err));
        try {
          win.close();
        } catch {}
        setTimeout(() => app.exit(1), 250);
      };

      try {
        const start = Date.now();
        while (Date.now() - start < smokeTimeoutMs) {
          // eslint-disable-next-line no-await-in-loop
          const ready = await win.webContents.executeJavaScript(`
            Boolean(
              window.StorageManager &&
              window.StorageManager.__maclauncher_patched === true
            )
          `);
          if (ready) break;
          // eslint-disable-next-line no-await-in-loop
          await new Promise(r => setTimeout(r, 50));
        }

        const ready = await win.webContents.executeJavaScript(`
          Boolean(
            window.StorageManager &&
            window.StorageManager.__maclauncher_patched === true
          )
        `);
        if (!ready) {
          let diag = null;
          try {
            // eslint-disable-next-line no-await-in-loop
            diag = await win.webContents.executeJavaScript(`
              (() => {
                const SM = window.StorageManager;
                return {
                  hasMacLauncher: Boolean(window.MacLauncher),
                  macLauncherConfig: window.MacLauncher?.config || null,
                  hasStorageManager: Boolean(SM),
                  storagePatched: Boolean(SM && SM.__maclauncher_patched),
                  typeofStorageManager: typeof window.StorageManager,
                  typeofProcess: typeof process,
                  typeofRequire: typeof require,
                  processMainModuleFilename:
                    typeof process === "object" ? process?.mainModule?.filename ?? null : null
                };
              })()
            `);
          } catch (e) {
            diag = { error: String(e?.stack || e) };
          }
          logger.error("[smoke] patch diagnostics", diag);
          throw new Error("Timed out waiting for StorageManager save-dir patch");
        }

        const offline = await win.webContents.executeJavaScript(`
          Promise.race([
            fetch("https://example.com/", { cache: "no-store" })
              .then(() => "ALLOWED")
              .catch(() => "BLOCKED"),
            new Promise(r => setTimeout(() => r("TIMEOUT"), 2000))
          ])
        `);
        logger.info(`[smoke] offline fetch: ${offline}`);
        const asset = await win.webContents.executeJavaScript(`
          fetch("img/system/Window.png", { cache: "no-store" })
            .then(r => ({
              ok: r.ok,
              status: r.status,
              contentType: r.headers.get("content-type")
            }))
            .catch(e => ({ ok: false, error: String(e?.message || e) }))
        `);
        logger.info("[smoke] asset fetch", asset);
        if (!asset?.ok) {
          throw new Error(
            "Asset fetch failed at img/system/Window.png; check server root and offline rules"
          );
        }

        const smoke = mod?.smokeTest;
        if (!smoke || typeof smoke.script !== "string" || !Array.isArray(smoke.expectedFiles)) {
          throw new Error("Smoke test is not available for this module.");
        }
        await win.webContents.executeJavaScript(smoke.script);
        for (const relPath of smoke.expectedFiles) {
          const p = path.join(smokeSaveDir, relPath);
          if (!fs.existsSync(p)) throw new Error(`Expected save file missing: ${p}`);
          logger.info(`[smoke] save wrote: ${p}`);
        }

        logger.info("[smoke] PASS");
        try {
          win.close();
        } catch {}
        setTimeout(() => app.exit(0), 250);
      } catch (e) {
        await fail(e);
      }
      return;
    }

    const merged = mergeDetectedEntry(existing, detected, { now: existing?.lastPlayedAt || 0 });
    const normalized = normalizeGameEntry(merged, settings);

    if (!isChildGame) {
      const upserted = upsertGame(games, normalized, settings);
      persistGames(upserted.games);
      saveSettings(settings);
      cachedState = buildState(settings, upserted.games);
      broadcastState();
    }

    const toolsButtonVisible = resolveToolsButtonVisible(normalized, settings);
    if (isChildGame) {
      await createGameWindow(normalized, { toolsButtonVisible });
      return;
    }

    const normalizedModuleId = resolveModuleId(normalized);
    const normalizedMod = Modules.getModule(normalizedModuleId);
    const moduleInfo = Modules.getModuleInfo(normalizedModuleId);
    const moduleSettings = resolveModuleSettings(settings, normalizedModuleId);
    const runtimeId = resolveRuntimeForEntry(
      normalized.runtimeId,
      normalizedMod,
      moduleInfo,
      normalized,
      moduleSettings,
      settings
    );
    await runGameEntry(normalized, runtimeId, { toolsButtonVisible });
    return;
  }

  // The first library state and the window's native creation run as separate
  // tasks, so input and timers are handled between them.
  await new Promise(resolve => setTimeout(resolve, 0));
  await ensureLauncherWindow({background:backgroundStartup});
  gameImports.setImporter(GraphicsImports.createImporter({ userDataDir, importGame: importGameIntoLibrary,
    importModel: importNeuralModelFile, onGraphicsImported: async () => {
      publishReShadeFilters(); await ensureLauncherWindow();
    } }), { onChange: () => broadcastActivity(), cancelImporter: inputPath => {
      const controller = graphicsImportControllers.get(inputPath);
      if (controller) { controller.abort(); return true; }
      return backendService.request(importLanes.get(inputPath) || "library", "cancelImport", inputPath);
    } });
  void appUpdater.launch(settings.launcher).catch(error => logger.warn("[update]", error.message));
}

ipcMain.handle("launcher:getState", event =>
  utilityWindows.stateForWindow(BrowserWindow.fromWebContents(event.sender), getLauncherState()));
// The lightweight utility shell reads only its window request before painting.
// Other dedicated routes retain their synchronous first-state snapshot.
ipcMain.on("launcher:utilityWindowRequest", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const request = launcherWindows.has(win) ? utilityWindows.stateForWindow(win, {}).utilityWindow : null;
  event.returnValue = request ? { ...request, prepared: utilityWindows.isHidden(win) } : null;
});
ipcMain.on("launcher:initialState", event => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const state = cachedState && launcherWindows.has(win) ? utilityWindows.stateForWindow(win, getLauncherState()) : null;
    event.returnValue = state?.utilityWindow ? state : null;
  } catch { event.returnValue = null; }
});
ipcMain.handle("launcher:getStartupMigration", () => startupMigration);
ipcMain.handle("launcher:prioritizeGame", (_event, gamePath) => {
  prioritizeLibraryEntry(gameRecordsCache?.find(entry => entry.gamePath === gamePath));
  return true;
});
ipcMain.on("launcher:activityReady", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (launcherWindows.has(win) && cachedState) activityDelivery.ready(win, getLauncherActivity());
});
ipcMain.on("launcher:activityAck", (event, sequence) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (launcherWindows.has(win)) activityDelivery.acknowledge(win, sequence);
});
ipcMain.on("launcher:activityStopped", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (launcherWindows.has(win)) activityDelivery.close(win);
});
ipcMain.handle("launcher:openUtilityWindow", async (_event, request) => {
  if (request?.view === "appAction") await openAppActionPicker(request.moduleId, request.actionId);
  else await utilityWindows.open(request);
  return true;
});

// Choosing games to add starts a worker for each import lane while the user
// picks, so the imports that follow do not wait for workers to load modules.
function prepareImportLanes() {
  try { backendService.prepareImportLanes(gameImports.concurrency); } catch {}
}

async function showGameOpenDialog() {
  prepareImportLanes();
  const result = await dialog.showOpenDialog({
    title: "Open game",
    properties: ["openFile", "openDirectory", "multiSelections"],
    filters: [
      {
        name: "Games",
        extensions: Modules.listSupportedInputExtensions()
      },
      { name: "All Files", extensions: ["*"] }
    ]
  });
  return result.canceled ? [] : result.filePaths;
}

async function importGameIntoLibrary(resolved, options = {}) {
  const previous = loadGamesHydrated({ persist: false, clone: false }).find(entry => [entry.gamePath, entry.importPath].includes(resolved));
  if (previous) assertGameNotRemoving(previous);
  const lane = claimImportLane(resolved);
  let detected;
  try { detected = await backendService.request(lane, "importEntry", resolved, loadSettings()); }
  finally { if (importLanes.get(resolved) === lane) importLanes.delete(resolved); }
  // Runtime/settings actions can finish during detection. Merge into their latest
  // state rather than replacing it with the snapshot captured before the worker.
  const checkedSettings = loadSettings();
  const { checks } = await backendService.request(lane, "libraryEntry", detected, checkedSettings, { availability: { available: true } });
  const settings = loadSettings();
  detected.importPath ||= resolved;
  const games = loadGamesHydrated({ persist: false });
  const existing = findGameByPath(games, detected.gamePath);
  assertGameNotRemoving(existing || detected);
  detected.gameId = existing?.gameId || detected.gameId || GameData.createGameId();
  const upserted = upsertGame(games, detected, settings, checks);
  persistGames(upserted.games, upserted.entry);
  saveSettings(settings);
  cachedState = buildState(settings, upserted.games);
  broadcastState();
  if (!options.background) {
    await ensureLauncherWindow();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!isLauncherWindow(win) || win.isDestroyed()) continue;
      win.webContents.send("launcher:gameImported", upserted.entry.gamePath);
    }
  }
  return upserted.entry;
}

// Concurrent imports detect on separate backend lanes, so one import's probing
// never delays another. A finished import's lane is reused by the next one.
const importLanes = new Map();
function claimImportLane(inputPath) {
  const used = new Set(importLanes.values());
  let index = 0;
  while (used.has(`library-import:${index}`)) index++;
  importLanes.set(inputPath, `library-import:${index}`);
  return importLanes.get(inputPath);
}

async function importNeuralModelFile(runtimePath) {
  if (graphicsImportsClosing) { const error = new Error("Model import canceled."); error.name = "AbortError"; throw error; }
  const sourcePath = fs.realpathSync(runtimePath);
  const previous = [...graphicsImportControllers.values()].find(controller => controller.sourcePath === sourcePath);
  if (previous) {
    previous.inputPaths.add(runtimePath); graphicsImportControllers.set(runtimePath, previous);
    return previous.promise;
  }
  const managerId = "graphics-neural-models", manager = getRuntimeManager(managerId), controller = new AbortController();
  controller.sourcePath = sourcePath;
  controller.inputPaths = new Set([runtimePath, sourcePath]);
  for (const input of controller.inputPaths) graphicsImportControllers.set(input, controller);
  // Register the complete operation before import callbacks can request quit.
  controller.promise = Promise.resolve().then(async () => {
    try {
      controller.signal.throwIfAborted();
      const result = await runRuntimeManagerAction({ manager, action: "import", userDataDir, payload: { runtimePath: sourcePath },
        prerequisiteContext: { signal: controller.signal, onProgress: progress => {
          if (!graphicsImportsClosing) { importProgress.set(runtimePath, { ...progress, phase: "verifying" }); broadcastActivity(); }
        } },
        readSettings: () => loadSettings().runtimes?.[managerId],
        saveSettings: (next, previous) => settingsCoordinator.applySettings({ runtimes: { [managerId]: previous } }, { runtimes: { [managerId]: next } }) });
      controller.signal.throwIfAborted();
      // Shutdown closes the backend worker admission before draining imports.
      if (!graphicsImportsClosing) await refreshRuntimeSnapshots([managerId]);
      return result;
    } finally {
      for (const input of controller.inputPaths) {
        if (graphicsImportControllers.get(input) === controller) graphicsImportControllers.delete(input);
        importProgress.delete(input);
      }
    }
  });
  controller.finished = controller.promise.then(() => {}, () => {});
  return controller.promise;
}

async function openGamesFromMenu() {
  try {
    for (const filePath of await showGameOpenDialog()) {
      try { await gameImports.import(filePath); }
      catch (error) {
        if (isAbortError(error)) continue;
        const nested = Array.isArray(error?.nestedGames) ? error.nestedGames : [];
        if (!nested.length) { await dialog.showMessageBox({ type: "error", message: "Could not add game", detail: error.message }); continue; }
        // The games found inside the folder are offered by name. Add All adds
        // separate games; choices that select one game share its game path.
        const separate = new Set(nested.map(game => game.gamePath)).size === nested.length;
        const choices = nested.slice(0, 3), all = nested.length > 1 && separate ? ["Add All"] : [];
        const { response } = await dialog.showMessageBox({ type: "question", message: "Add a game from this folder?",
          detail: [error.message, "", ...nested.map(game => `${game.relativePath}${game.label ? ` (${game.label})` : ""}`)].join("\n"),
          buttons: [...choices.map(game => `Add ${path.basename(game.relativePath)}`), ...all, "Cancel"], cancelId: choices.length + all.length, defaultId: 0 });
        const selected = response < choices.length ? [choices[response]] : response === choices.length && all.length ? nested : [];
        for (const game of selected) {
          try { await gameImports.import(game.inputPath); }
          catch (failure) { if (!isAbortError(failure)) await dialog.showMessageBox({ type: "error", message: "Could not add game", detail: failure.message }); }
        }
      }
    }
  } catch (error) {
    logger.error("[open]", String(error?.stack || error));
  }
}

ipcMain.handle("launcher:openGameDialog", showGameOpenDialog);
ipcMain.on("launcher:prepareImport", prepareImportLanes);
// The result is a record: Electron keeps only the message of a thrown error, and
// the code decides which recovery actions an import failure offers.
ipcMain.handle("launcher:addRecent", async (_event, inputPath) => {
  try { return { entry: await gameImports.import(inputPath) }; }
  catch (error) {
    return { error: { message: String(error?.message || error), ...(typeof error?.code === "string" ? { code: error.code } : {}),
      ...(error?.name === "AbortError" ? { name: "AbortError" } : {}),
      ...(Array.isArray(error?.nestedGames) ? { nestedGames: error.nestedGames.map(game => ({ inputPath: game.inputPath, relativePath: game.relativePath,
        gamePath: game.gamePath, name: game.name, label: game.label })) } : {}) } };
  }
});
ipcMain.handle("launcher:cancelImport", (_event, inputPath) => gameImports.cancel(inputPath));

let quitCleanupPending = false, quitCleanupComplete = false;
app.on("before-quit", event => {
  launcherQuitting = true;
  if (quitCleanupComplete) return;
  if (quitCleanupPending) { event.preventDefault(); return; }
  require("../modules/shared/effects/prepared-rows").flush();
  const imports = gameImports.list();
  graphicsImportsClosing = true;
  const graphicsImports = [...new Set(graphicsImportControllers.values())];
  for (const controller of graphicsImports) controller.abort();
  const steamActive = externalStores.hasActive() || steamWindow.snapshot().downloads.some(job => ["queued", "preparing", "downloading"].includes(job.status));
  googleAccountController.abort();
  backendService.beginShutdown();
  if (!steamActive && !imports.length && !graphicsImports.length && !microgAccounts.hasPending() && !googleAccountProcesses.size && !backendService.hasTemporaryProcesses() && !backendService.hasPendingOperations() && !logger.hasPending()) {
    googlePlayAuth.dispose();
    void microgAccounts.dispose();
    void steamWindow.dispose();
    void externalStores.dispose();
    return;
  }
  event.preventDefault(); quitCleanupPending = true;
  // Cancellation waits for the owned helper to exit and its staging cleanup.
  void Promise.allSettled([
    Promise.resolve(googlePlayAuth.dispose()),
    microgAccounts.dispose(),
    steamWindow.dispose(),
    externalStores.dispose(),
    ...[...googleAccountProcesses].map(child => stopProcessTree(child.pid)),
    ...imports.map(job => gameImports.cancel(job.inputPath)),
    ...graphicsImports.map(controller => controller.finished),
    backendService.shutdownTemporaryProcesses()
  ]).finally(async () => {
    await logger.flush();
    quitCleanupPending = false; quitCleanupComplete = true;
    app.quit();
  });
});

ipcMain.handle("launcher:forgetGame", async (_event, gamePath) => {
  return removeLibraryEntry(gamePath);
});

ipcMain.handle("launcher:findMissingGames", async (_event, gamePaths) => {
  const entries = LibraryMaintenance.selectLibraryEntries(loadGamesHydrated({ persist: false }), gamePaths);
  const results = await gameAvailability.refresh(entries);
  return LibraryMaintenance.missingGamePaths(entries, results);
});

// Locate… gives a game whose files moved its new location. The backend asks
// for the location and accepts it only for the game's own type; the record
// keeps its game ID. Resolves to the new game path, or null when canceled.
ipcMain.handle("launcher:locateGame", async (_event, gamePath) => {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  assertGameRemovalAvailable(entry);
  if (graphicsEdits.has(gamePath)) throw Object.assign(new Error("Wait for the game's graphics update to finish."), { code: "GAME_IN_USE" });
  const result = await backendService.request(`game:${entry.gameId || gamePath}`, "relocateEntry", entry, loadSettings());
  if (!result?.relocated) return null;
  const record = GameStore.readGameRecord(userDataDir, entry.gameId) || result.entry;
  const index = gameRecordsCache?.findIndex(game => game.gameId === record.gameId) ?? -1;
  if (index >= 0) gameRecordsCache[index] = record;
  // Launcher state kept under the game's path follows it; graphics status is
  // read again for the new path.
  GameRelocation.moveKeys([graphicsLaunchWarnings, gameLaunchNotices], gamePath, record.gamePath);
  if (record.gamePath !== gamePath) graphicsStatus.forget(gamePath);
  await gameAvailability.refresh(record);
  cachedState = buildState(loadSettings(), loadGamesHydrated({ persist: false }));
  broadcastState();
  return record.gamePath;
});

function assertGameRemovalAvailable(entry, ownRemoval = false) {
  const inputs = new Set([entry.gamePath, entry.importPath].filter(Boolean));
  if (runningGameSessions.get(entry.gamePath)?.size || gamePreparations.has(entry.gamePath) ||
      !ownRemoval && gameRemovals.has(entry.gamePath) || gameImports.list().some(job => inputs.has(job.inputPath))) {
    throw Object.assign(new Error("Stop the game or wait for its current action to finish."), { code: "GAME_IN_USE" });
  }
}

async function confirmGameRemoval(entries, { owner, trash = false, confirmOriginal = false, ignoreMissingSource = false } = {}) {
  const Backcompat = require("../core/backcompat/game-removal");
  const settings = loadSettings();
  const retained = entries.map(entry => ({ entry, acknowledgment: Backcompat.retainedGameDataRemoval(entry, settings, userDataDir) }))
    .filter(item => item.acknowledgment);
  if (!retained.length && !confirmOriginal) return [];
  const ordinaryDetail = trash ? "Game files will be moved to the Trash and launcher data will be removed." : "The library entry and launcher game data will be removed. Original game files will stay in place.";
  const retainedDetail = retained.map(({ entry, acknowledgment }) => `${entry.name || path.basename(entry.gamePath)}\n` + acknowledgment.retained.map(item =>
    `${item.mirrorRoot || `Location was not recorded. Launcher game data: ${GameData.resolveGameDir(userDataDir, entry.gameId)}`}\n${item.reason}`).join("\n\n")).join("\n\n");
  const options = { type: "warning", buttons: retained.length ? ["Show in Finder", "Remove Anyway", "Cancel"] : ["Cancel", "Move to Trash"],
    defaultId: retained.length ? 2 : 0, cancelId: retained.length ? 2 : 0,
    message: retained.length ? "Remove game data containing retained files?" : entries.length === 1 ? "Move this game to the Trash?" : `Move ${entries.length} selected games to the Trash?`,
    detail: ordinaryDetail + (ignoreMissingSource ? " Missing files will be forgotten." : "") + "\n\n" +
      entries.map(entry => `${entry.name || path.basename(entry.gamePath)}\n${entry.gamePath}`).join("\n\n") +
      (retained.length ? "\n\nRecovery could not restore these files. Remove Anyway permanently deletes their launcher game data.\n\n" + retainedDetail : "") };
  while (true) {
    const result = owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options);
    if (retained.length && result.response === 0) {
      const first = retained[0];
      shell.showItemInFolder(first.acknowledgment.retained.find(item => item.mirrorRoot)?.mirrorRoot || GameData.resolveGameDir(userDataDir, first.entry.gameId));
      continue;
    }
    return result.response === 1 ? retained.map(item => item.acknowledgment) : null;
  }
}

async function removeLibraryEntry(gamePath, options = {}) {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  assertGameRemovalAvailable(entry);
  const acknowledgments = options.retainedGameDataAcknowledgments || await confirmGameRemoval([entry], { owner: getLauncherDialogOwner(), trash: options.trash });
  if (acknowledgments === null) return false;
  assertGameRemovalAvailable(entry);
  const { retainedGameDataAcknowledgments: _acknowledgments, ...removalOptions } = options;
  const acknowledgment = acknowledgments.find(item => item.gameId === entry.gameId);
  if (acknowledgment) removalOptions.retainedGameDataAcknowledgment = acknowledgment;
  gameRemovals.set(gamePath, { gamePath, gameId: entry.gameId, phase: "remove", label: "Removing" });
  broadcastState();
  try {
    await backendService.request(`game:${entry.gameId || gamePath}`, "removeGameData", entry, removalOptions);
    assertGameRemovalAvailable(entry, true);
    // Merge into current library/settings after cleanup, preserving unrelated
    // imports, notes and runtime changes that finished while the worker ran.
    const settings = loadSettings(), games = loadGamesHydrated({ persist: false });
    const result = removeGameByPath(games, gamePath, settings);
    persistGames(result.games); saveSettings(settings);
    cachedState = buildState(settings, result.games);
    return true;
  } finally { gameRemovals.delete(gamePath); broadcastState(); }
}

async function removeLibraryPaths(gamePaths, options) {
  const removedPaths = [], failures = [];
  for (const gamePath of gamePaths) {
    try { if (await removeLibraryEntry(gamePath, options)) removedPaths.push(gamePath); }
    catch (error) { failures.push({ gamePath, error: String(error?.message || error) }); }
  }
  return { removedPaths, failures };
}

ipcMain.handle("launcher:forgetGames", async (event, gamePaths) => {
  const entries = LibraryMaintenance.selectLibraryEntries(loadGamesHydrated({ persist: false }), gamePaths);
  const acknowledgments = await confirmGameRemoval(entries, { owner: BrowserWindow.fromWebContents(event.sender) });
  if (acknowledgments === null) return { removedPaths: [], failures: [] };
  return removeLibraryPaths(entries.map(entry => entry.gamePath), { retainedGameDataAcknowledgments: acknowledgments });
});

ipcMain.handle("launcher:deleteGames", async (event, gamePaths) => {
  const entries = LibraryMaintenance.selectLibraryEntries(loadGamesHydrated({ persist: false }), gamePaths);
  if (!entries.length) return { removedPaths: [], failures: [] };
  const acknowledgments = await confirmGameRemoval(entries, { owner: BrowserWindow.fromWebContents(event.sender), trash: true, confirmOriginal: true, ignoreMissingSource: true });
  if (acknowledgments === null) return { removedPaths: [], failures: [] };
  return removeLibraryPaths(entries.map(entry => entry.gamePath), { trash: true, ignoreMissingSource: true, retainedGameDataAcknowledgments: acknowledgments });
});

ipcMain.handle("launcher:setGameFavorite", async (_event, gamePath, favorite) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");
  settings.launcher.library = LibraryState.setLibraryFavorite(settings.launcher.library, entry.gameId, favorite === true);
  saveSettings(settings);
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:setGameNotes", async (_event, gamePath, notes) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library.");
  await launcherService.runAction(entry, "setGameNotes", { notes });
  const index = gameRecordsCache?.findIndex(game => game.gameId === entry.gameId) ?? -1;
  if (index >= 0) gameRecordsCache[index] = { ...gameRecordsCache[index], notes: entry.notes, updatedAt: entry.updatedAt };
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:setGameLaunchArguments", async (_event, gamePath, launchArguments) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library.");
  await launcherService.runAction(entry, "setGameLaunchArguments", { launchArguments });
  const index = gameRecordsCache?.findIndex(game => game.gameId === entry.gameId) ?? -1;
  if (index >= 0) gameRecordsCache[index] = { ...gameRecordsCache[index], launchArguments: entry.launchArguments, updatedAt: entry.updatedAt };
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:setGameTranslatorEnvironment", async (_event, gamePath, translatorId, values) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library.");
  await launcherService.runAction(entry, "setGameTranslatorEnvironment", { translatorId, values });
  const index = gameRecordsCache?.findIndex(game => game.gameId === entry.gameId) ?? -1;
  if (index >= 0) {
    const { translatorEnvironment: _previous, ...rest } = gameRecordsCache[index];
    gameRecordsCache[index] = { ...rest, ...(entry.translatorEnvironment ? { translatorEnvironment: entry.translatorEnvironment } : {}), updatedAt: entry.updatedAt };
  }
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:setGameSteamClientStart", async (_event, gamePath, startSteamClient) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library.");
  await launcherService.runAction(entry, "setGameSteamClientStart", { startSteamClient: startSteamClient ?? null });
  const index = gameRecordsCache?.findIndex(game => game.gameId === entry.gameId) ?? -1;
  if (index >= 0) {
    const { startSteamClient: _previous, ...rest } = gameRecordsCache[index];
    gameRecordsCache[index] = { ...rest, ...(entry.startSteamClient !== undefined ? { startSteamClient: SteamClientStart.startPreference(entry.startSteamClient) } : {}),
      updatedAt: entry.updatedAt };
  }
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:setGameNetworkAccess", async (_event, gamePath, networkAccess) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library.");
  await launcherService.runAction(entry, "setGameNetworkAccess", { networkAccess });
  const index = gameRecordsCache?.findIndex(game => game.gameId === entry.gameId) ?? -1;
  if (index >= 0) gameRecordsCache[index] = { ...gameRecordsCache[index], networkAccess: entry.networkAccess, updatedAt: entry.updatedAt };
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

const effectsPresets = require("../modules/shared/effects/presets-ipc").register({ ipcMain, userDataDir, app, loadSettings, pickFile: pickEffectFile,
  inventoryRevision: () => graphicsCatalog.revision(), inspector: (method, ...args) => backendService.request("inspector", method, ...args),
  changed: presets => {
    for (const win of launcherWindows) {
      try { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send("launcher:effectsPresetsChanged", presets); } catch {}
    }
  }
});
require("../modules/shared/effects/shader-options-ipc").register({ ipcMain, dialog, clipboard, owner: getLauncherDialogOwner });
const graphicsEdits = new Map();
const graphicsEditControllers = new Map();
function cancelGraphicsEdits(gamePath, reason) {
  for (const controller of graphicsEditControllers.get(gamePath) || []) controller.abort(reason);
}
// One FIFO per game serializes publication and restoration. A Reset cancels
// every earlier operation; a newer desired plan cancels earlier candidates.
function editGraphics(gamePath, edit, {reset = false, planCandidate = false} = {}) {
  if (reset) cancelGraphicsEdits(gamePath, Object.assign(new Error("The graphics update was replaced by a reset."),
    {name: "AbortError", code: "GRAPHICS_RESET_SUPERSEDED"}));
  const controller = new AbortController();
  const controllers = graphicsEditControllers.get(gamePath) || new Set();
  const operation = {planCandidate, abort(reason) {controller.abort(reason);}};
  controllers.add(operation);graphicsEditControllers.set(gamePath, controllers);
  const next = (graphicsEdits.get(gamePath) || Promise.resolve()).catch(() => {}).then(() => edit(controller.signal));
  graphicsEdits.set(gamePath, next);
  void next.finally(() => {
    controllers.delete(operation);
    if (!controllers.size && graphicsEditControllers.get(gamePath) === controllers) graphicsEditControllers.delete(gamePath);
    if (graphicsEdits.get(gamePath) === next) graphicsEdits.delete(gamePath);
  }).catch(() => {});
  return next;
}
function gameGraphicsLive(entry) {
  const runningPids = [...(runningGameSessions.get(entry.gamePath)?.values() || [])].map(session => session.pid).filter(pid => Number.isSafeInteger(pid) && pid > 0);
  const launch = require("../modules/shared/reshade/launch-binding").read(entry, {userDataDir, runningPids});
  return Boolean(launch && (launch.live || launch.effectPlanAPI === 1));
}
async function installNeuralModel({ method, sourceVersion, setupActionId, automatic }) {
  const Setup = require("../modules/shared/reshade/neural/setup");
  const source = Setup.sourcesFor(method, userDataDir).find(row => row.version === sourceVersion);
  if (!source) throw new Error("The selected neural model is no longer available. Refresh its versions in Runtimes.");
  const action = source.files ? "downloadModel:" + source.version : "downloadDlssMac";
  if (setupActionId !== action) throw new Error("The neural model setup action differs from its selected version.");
  const settings = loadSettings(), manager = getRuntimeManager("graphics-neural-models");
  return require("./runtime-setup-install").installSetup({ manager, userDataDir, settings, logger,
    plan: { ...Setup.downloadPlan(source), automatic: automatic === true && Setup.automaticSelection({ settings }, method),
      installOptions: { sectionId: "default", variant: require("../modules/shared/reshade/neural/models").variantFor(source) } },
    install: () => backendService.request("runtime:graphics-neural-models", "runtimeAction", "graphics-neural-models", "setup",
      { sectionId: "default", setupActionId: action }) });
}
async function gameEffectsOptions(entry, settings = loadSettings(), { readOnly = false } = {}) {
  const info = Modules.getModuleInfo(resolveModuleId(entry));
  const Binding = require("../modules/shared/reshade/launch-binding");
  const sessions = [...(runningGameSessions.get(entry.gamePath)?.values() || [])];
  const runningPids = sessions.map(session => session.pid).filter(pid => Number.isSafeInteger(pid) && pid > 0);
  const launch = Binding.read(entry, {userDataDir, runningPids});
  const launchBinding = launch || Binding.read(entry, {userDataDir});
  const graphicsPayload = launch ? await Binding.resolvePayload(entry, {userDataDir, runningPids, launchBinding: launch, app}) : undefined;
  const session = launch ? sessions.find(session => session.pid === launch.pid) : undefined;
  const isCurrent = () => {
    const current = runningGameSessions.get(entry.gamePath);
    return (session ? current?.get(session.id) === session && session.pid === launch.pid && session.stopRequested !== true
      : sessions.length === 0 && !current?.size) && Binding.isCurrent(entry, launchBinding, {userDataDir});
  };
  const Hardware = require("../modules/shared/reshade/hardware-support"), hardwareRoot = ReShade.runtimeRoot(app);
  // Device metadata does not hold the graph editor or any graphics edit open.
  // A newer included helper can query hardware for an older active processor.
  void Hardware.inspect(hardwareRoot).then(() => graphicsCatalog.refresh());
  // A launch binding records its graphics inputs. Otherwise the game's backend
  // lane resolves them, so game files and translator plans stay off this thread.
  const effective = launch?.runtimeId ? {...entry, runtimeId: launch.runtimeId} : entry;
  const recorded = launch && Object.hasOwn(launch, "graphicsInputs");
  const result = recorded ? null : await backendService.request(readOnly ? "inspector" : `game:${entry.gameId || entry.gamePath}`, "moduleAction", effective, "graphicsInputs", {}, settings);
  // Module graphics callbacks prepare game content, so they wait for the game's files.
  const callbacks = result?.filesUnavailable ? {} : launcherService.graphicsCallbacks(effective, settings);
  const graphicsHardware = Hardware.snapshot(hardwareRoot);
  const runtimeId = launch?.runtimeId || result?.runtimeId || callbacks.runtimeId;
  const graphicsInputs = recorded ? launch.graphicsInputs : result?.graphicsInputs || null;
  if (session && !session.graphicsRuntimeUse) session.graphicsRuntimeUse = require("./graphics-runtime-use").createGraphicsRuntimeUse({
    session, isCurrent,
    coordinator: settingsCoordinator, managers: listRuntimeManagers(), userDataDir, readSettings: loadSettings
  });
  const useRuntime = session ? identity => session.graphicsRuntimeUse.useRuntime(identity) : undefined;
  return { userDataDir, app, settings, downloads: downloadManager, confirmRuntimeInstall: confirmRuntimeInstallation,
    ensureNeuralModel: installNeuralModel,
    ...(graphicsPayload ? {root: graphicsPayload.root} : {}),
    graphicsHost: launch?.graphicsHost || info?.runtime?.entries?.[runtimeId]?.graphicsHost,
    graphicsArchitecture: launch?.graphicsArchitecture || graphicsInputs?.architecture || info?.runtime?.entries?.[runtimeId]?.graphicsArchitecture,
    running: sessions.length > 0, runningPids, launchBinding, graphicsPayload, isCurrent, useRuntime, graphicsRuntimeUse: session?.graphicsRuntimeUse,
    useModel: useRuntime ? version => useRuntime({managerId: "graphics-models", version}) : undefined,
    prepareEffectsEntry: callbacks.prepareEffectsEntry,
    withGraphicsUpdate: callbacks.withGraphicsUpdate,
    graphicsInputs, graphicsHardware, inventoryRevision: graphicsCatalog.revision() };
}
// Graphics state has one owner (src/main/graphics-status.js): desired,
// published and acknowledged revisions per game. Every window receives its
// events as launcher:graphicsStatus, with the running launch when one is bound.
const GraphicsStatus = require("./graphics-status");
const graphicsActiveLaunches = new Map(), graphicsBoundRuns = new Map(), graphicsReadOutcomes = new Map();
// Live model acquisition (S13). Consent uses the launcher dialog and fails
// closed; the download is the neural model manager's own setup action, shared
// with the Runtimes window; `resume` publishes the current desired plan again
// so preparation finds the installed model.
const graphicsModelProgress = new Set();
const graphicsModelTask = source => backendService.listDownloads()
  .find(task => task.managerId === "graphics-neural-models" && task.version === source.version && task.status === "downloading");
const graphicsModels = {
  installed: ({operation}) => require("../modules/shared/reshade/neural").listModels(userDataDir)
    .some(model => require("../modules/shared/reshade/neural/model-preparation").compatible(model, operation)),
  active: ({source}) => Boolean(graphicsModelTask(source)),
  async consent({operation, source, gamePaths = [], signal}) {
    const Setup = require("../modules/shared/reshade/neural/setup");
    const selected = Setup.sourcesFor(operation, userDataDir).find(row => row.version === source.version);
    if (!selected) return false;
    const games = gamePaths.map(gamePath => findGameByPath(gameRecordsCache || [], gamePath)?.name || path.basename(gamePath));
    const bytes = Number.isFinite(source.bytes) ? source.bytes : selected.bytes;
    return confirmRuntimeInstallation({...Setup.downloadPlan(selected), confirmLabel: "Download and Apply", message: `Download ${source.label || selected.label}?`,
      detail: [`Needed by the selected graphics effect in ${games.join(", ") || "the running game"}.`,
        Number.isFinite(bytes) ? `Download size: ${Math.ceil(bytes / 1e6)} MB.` : "", selected.description, selected.weightTerms].filter(Boolean).join(" ")},
    undefined, {signal});
  },
  async download({operation, source, signal, onProgress}) {
    const progress = () => {
      const task = graphicsModelTask(source);
      if (task) onProgress({downloaded: task.downloaded, ...(Number.isFinite(task.total) ? {total: task.total} : {})});
    };
    const cancel = () => {const task = graphicsModelTask(source);if (task) void backendService.cancelDownload(task.id);};
    graphicsModelProgress.add(progress);signal.addEventListener("abort", cancel, {once: true});
    try {
      await installNeuralModel({ method: operation, sourceVersion: source.version,
        setupActionId: source.setupActionId, automatic: source.automatic });
      signal.throwIfAborted();
      void refreshRuntimeSnapshots(["graphics-neural-models"]);
      return graphicsModels.installed({operation});
    } finally {graphicsModelProgress.delete(progress);signal.removeEventListener("abort", cancel);}
  }
};
// The current desired plan publishes again after its model was installed.
function resumeGraphics(gamePath) {
  const entry = findGameByPath(loadGamesHydrated({persist: false}), gamePath), status = graphicsStatus.status(gamePath);
  if (!entry || !status.running || !status.live) return;
  const stored = storedGraphicsPlan(entry);
  if (stored.source === "effects" && stored.revision === status.desiredRevision) publishGraphics(gamePath, status.desiredSeq, stored.revision, stored.plan);
}
const graphicsStatus = GraphicsStatus.createGraphicsStatusOwner({logger, models: graphicsModels, resume: gamePath => resumeGraphics(gamePath), send(event) {
  const activeLaunch = graphicsActiveLaunches.get(event.gamePath), payload = activeLaunch ? {...event, activeLaunch} : event;
  for (const window of BrowserWindow.getAllWindows()) {
    try {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue;
      window.webContents.send("launcher:graphicsStatus", payload);
    } catch {}
  }
}});
// The graphics catalog follows editor demand (src/main/graphics-catalog.js).
// Its inputs are the inventories and settings ReShade.getState reads.
const graphicsCatalog = require("./graphics-catalog").createGraphicsCatalog({logger,
  build: () => backendService.request("inspector", "graphicsCatalog", loadSettings()),
  inputs: () => JSON.stringify([runtimeInventoryRevision, ReShade.stateSettings(loadSettings()),
    require("../modules/shared/reshade/hardware-support").snapshot(ReShade.runtimeRoot(app))])});
// Rows of `plan` waiting for a curated model download, one acquisition per
// source, keyed like the status owner's rows. A launch that cannot use a newly
// installed model applies it on the next launch.
function graphicsAcquisitions(pending, launch, plan) {
  const nodes = new Map((plan?.video || []).map(node => [node.id, node]));
  const rows = pending.filter(row => row.acquisition?.operation && row.acquisition.source?.version && nodes.has(row.id));
  if (!rows.length) return [];
  const usable = require("../modules/shared/reshade/launch-binding").acceptsNeuralModels(launch), groups = new Map();
  const {effectSelectionKey} = require("../modules/shared/effects/selection-key.mjs");
  for (const row of rows) {
    const key = row.acquisition.operation + "\0" + row.acquisition.source.version;
    if (!groups.has(key)) groups.set(key, {operation: row.acquisition.operation, source: row.acquisition.source, rows: [], usable});
    groups.get(key).rows.push({id: row.id, selectionKey: effectSelectionKey(nodes.get(row.id))});
  }
  return [...groups.values()];
}
// The only reader of a game's saved graphics plan.
const storedGraphicsPlan = entry => StoredPlan.read(entry, {userDataDir});
function graphicsSession(entry) {
  const sessions = [...(runningGameSessions.get(entry.gamePath)?.values() || [])];
  if (!sessions.length) return {running: false, live: false, launchId: null, pid: null};
  const runningPids = sessions.map(session => session.pid).filter(pid => Number.isSafeInteger(pid) && pid > 0);
  const launch = require("../modules/shared/reshade/launch-binding").read(entry, {userDataDir, runningPids});
  // Live editing needs the binding of a process that is running now.
  return {running: true, live: launch?.effectPlanAPI === 1 && runningPids.includes(launch.pid), launchId: launch?.launchId || null, pid: launch?.pid || null};
}
// E9/E10: running sessions bind and end the status record of their game. A
// process is registered before its launch records the PID, so a run whose
// binding is not readable yet is read again briefly, and on each status read.
const graphicsBindRetries = require("../modules/shared/bounded-retry").create({delays: [50, 100, 200, 400, 800, 1600, 3200], timers: globalThis});
function bindGraphicsRun(gamePath) {
  const runs = runningGameSessions.get(gamePath);
  if (!runs?.size) return;
  const entry = findGameByPath(gameRecordsCache || [], gamePath), session = entry ? graphicsSession(entry) : {live: false, launchId: null, pid: null};
  const key = JSON.stringify([[...runs.keys()], session.launchId, session.pid, session.live]);
  if (graphicsBoundRuns.get(gamePath) === key) return;
  graphicsBoundRuns.set(gamePath, key);
  graphicsStatus.bound(gamePath, {launchId: session.launchId, pid: session.pid, live: session.live});
  if (entry && session.live) {graphicsBindRetries.stop(gamePath);adoptGraphicsLaunch(entry, session);}
  else if (entry) graphicsBindRetries.start(gamePath, () => {
    if (!runningGameSessions.get(gamePath)?.size) return true;
    bindGraphicsRun(gamePath);return graphicsStatus.status(gamePath).live;
  });
}
function graphicsRunsChanged() {
  for (const gamePath of runningGameSessions.keys()) bindGraphicsRun(gamePath);
  for (const gamePath of [...graphicsBoundRuns.keys()]) {
    if (runningGameSessions.get(gamePath)?.size) continue;
    graphicsBindRetries.stop(gamePath);graphicsBoundRuns.delete(gamePath);graphicsActiveLaunches.delete(gamePath);graphicsReadOutcomes.delete(gamePath);
    graphicsStatus.ended(gamePath);
  }
}
// A bound launch runs the plan it prepared. While no edit is being published,
// that plan's launch document is its publication: rows the launch bypassed
// keep their reasons and native acceptance applies it.
function adoptGraphicsLaunch(entry, session) {
  adoptGraphicsStatus(entry);
  const gamePath = entry.gamePath, status = graphicsStatus.status(gamePath), stored = storedGraphicsPlan(entry);
  if (status.phase !== "saved" || status.published || !status.desiredRevision || stored.revision !== status.desiredRevision) return;
  const launch = require("../modules/shared/reshade/launch-binding").read(entry, {userDataDir, runningPids: [session.pid]});
  if (!launch || launch.launchId !== session.launchId || launch.effectPlanRevision !== status.desiredRevision) return;
  if (launch.graphicsAttachment?.available === false &&
      require("../modules/shared/effects/execution-requirements").analyze(entry).needed.processor) {
    graphicsStatus.rejected(gamePath, status.desiredSeq, launch.graphicsAttachment.reason);
    return;
  }
  let document;
  try {document = JSON.parse(fs.readFileSync(EffectsRuntime.file(entry, userDataDir), "utf8"));} catch {return;}
  if (typeof document?.revision !== "string") return;
  const seq = status.desiredSeq, preparation = launch.graphicsPreparation || {};
  graphicsActiveLaunches.set(gamePath, {launchId: launch.launchId, pid: launch.pid, runtimeId: launch.runtimeId,
    graphicsHost: launch.graphicsHost, graphicsArchitecture: launch.graphicsArchitecture, graphicsInputs: launch.graphicsInputs});
  graphicsStatus.prepared(gamePath, seq, {pending: preparation.pending || [], skipped: preparation.skipped || []});
  // The first frame of a launch can wait for model and pipeline preparation.
  // Native code acknowledges a graph without processing as pass-through.
  graphicsStatus.published(gamePath, seq, {documentRevision: document.revision, slow: true,
    progress: () => EffectsRuntime.preparation?.(entry, {userDataDir, runningPids: [session.pid], documentRevision: document.revision}),
    explain: () => EffectsRuntime.acceptanceReason(entry, {userDataDir, runningPids: [session.pid]})});
  // A launch plan that needs no processing, such as Off, runs the game
  // unchanged from its first frame. Native code may never map the status page
  // for it, so the launch itself applies it with every row off.
  if (!require("../modules/shared/effects/execution-requirements").analyze(entry).needed.processor) {
    graphicsStatus.ack(gamePath, {documentRevision: document.revision, launchId: launch.launchId, state: "bypass"});return;
  }
  void observeGraphicsAcceptance(gamePath, seq, entry, {userDataDir, runningPids: [session.pid], launchBinding: launch},
    {documentRevision: document.revision, slow: true});
}
// E13 for an unreadable plan; otherwise the stored plan is adopted for display.
function adoptGraphicsStatus(entry) {
  const stored = storedGraphicsPlan(entry);
  if (stored.source === "invalid") {
    if (graphicsStatus.status(entry.gamePath).planSource !== "invalid") graphicsStatus.invalid(entry.gamePath, stored.error);
  } else graphicsStatus.adopt(entry.gamePath, {revision: stored.revision, plan: stored.plan, ...graphicsSession(entry)});
}
// An edited game reaches the library state without rebuilding it.
function updateGraphicsGame(entry) {
  const index = cachedState?.recents.findIndex(game => game.gamePath === entry.gamePath) ?? -1;
  if (index < 0) return;
  const recents = cachedState.recents.slice();recents[index] = decorateRecentEntry(entry, loadSettings());
  cachedState = {...cachedState, recents};broadcastState();
}
// A renderer plan is shape-checked here and validated once after the merge.
// A row a merge could misuse is left out ({plan, dropped}); the rest is kept.
function graphicsEditInput(value) {
  const {value: plan, dropped} = StoredPlan.shapeRows(value);
  return {plan: plan.schema === 1 ? EffectsPlan.migrate(plan) : plan, dropped};
}
// Reports native acceptance of one publication to the owner (E7) until it is
// confirmed or a newer plan/session replaces it. Observation slows after the
// confirmation window; a slow valid preparation is never rejected by time.
// Acceptance is read only through EffectsRuntime.acceptance, the marked seam
// that the native acknowledgement watcher replaces.
// A row the accepting contexts report as not running (bypassed or failed with
// a reason) counts once that lasts this long without completing a frame, so a
// brief busy bypass during a change is not reported. A row that completed a
// frame since the previous read runs. A row the owner already shows bypassed
// keeps that while it stays so. `known` also lists rows still being timed.
const GRAPHICS_OUTCOME_MS = 1000;
function graphicsOutcomes(tracked, stages, now = Date.now()) {
  const next = {}, rows = {}, known = {};let waiting = false;
  for (const [id, stage] of Object.entries(stages || {})) {
    if (stage.running || !stage.reason) continue;
    const earlier = tracked?.[id];
    if (earlier?.completed !== undefined && stage.completed > earlier.completed) continue;
    const since = earlier ? earlier.since : now;
    const row = {reason: stage.reason, ...(stage.pending ? {state: "pending"} : {})};
    next[id] = {since, completed: stage.completed};known[id] = row;
    if (now - since >= GRAPHICS_OUTCOME_MS) rows[id] = row;else waiting = true;
  }
  return {tracked: next, rows, known, waiting};
}
async function observeGraphicsAcceptance(gamePath, seq, entry, options, {documentRevision, slow}) {
  const until = Date.now() + (GraphicsStatus.PREPARING_CONFIRM_MS || (slow ? GraphicsStatus.SLOW_CONFIRM_MS : GraphicsStatus.CONFIRM_MS));
  const {signal: _signal, publication: _publication, ...scope} = options;
  const publishedAt = graphicsStatus.status(gamePath).published?.at;
  const current = () => {
    const status = graphicsStatus.status(gamePath);
    return graphicsStatus.isCurrent(gamePath, seq) && ["published", "preparing", "unconfirmed"].includes(status.phase) &&
      status.published?.documentRevision === documentRevision && status.published.at === publishedAt;
  };
  // A revision applied from a held acknowledgement stays observed until its
  // row outcomes are final.
  const settled = () => {
    const status = graphicsStatus.status(gamePath);
    return graphicsStatus.isCurrent(gamePath, seq) && ["applied", "partial"].includes(status.phase) &&
      status.acknowledged?.documentRevision === documentRevision && status.published?.at === publishedAt;
  };
  let previousError, held = null;
  const observing = () => current() || Boolean(held) && settled();
  try {
    while (observing()) {
      const remaining = until - Date.now();
      const slowObservation = remaining <= 0 || graphicsStatus.status(gamePath).phase === "unconfirmed";
      try {
        const preparing = held ? null : EffectsRuntime.preparation?.(entry, {...scope, documentRevision});
        if (preparing) graphicsStatus.native?.(gamePath, seq, preparing);
        if (graphicsStatus.status(gamePath).phase === "rejected") return;
        // Once the revision is accepted, a row that is not running is read
        // again from the contexts that accepted it (renewing the status lease)
        // until it runs or its outcome counts, without another acceptance vote:
        // a context that still shows the previous revision cannot hold it back.
        const accepted = held ? held.accepted : await EffectsRuntime.acceptance(entry, {...scope, revision: documentRevision,
          timeoutMs: slowObservation ? 0 : Math.min(remaining, 2500)});
        let stages = accepted?.stages;
        if (held) try {stages = (await EffectsRuntime.outcomes(entry, {...scope, revision: documentRevision}))?.stages || held.stages;}
        catch (error) {if (error?.code === "GRAPHICS_LIVE_STALE") throw error;stages = held.stages;}
        if (!observing()) return;
        const outcome = accepted?.revision === documentRevision ? graphicsOutcomes(held?.tracked, stages) : null;
        held = outcome?.waiting ? {accepted, stages, tracked: outcome.tracked} : null;
        const ack = accepted && {documentRevision: accepted.revision, launchId: accepted.launchId,
          ...(accepted.controlsDigest ? {controlsDigest: accepted.controlsDigest} : {}), ...(outcome ? {outcomes: held ? outcome.known : outcome.rows} : {})};
        // While outcomes are timed, the owner applies what is known if its
        // confirmation deadline arrives, or has already passed.
        if (held) {
          graphicsStatus.holding?.(gamePath, documentRevision, ack);
          if (graphicsStatus.status(gamePath).phase === "unconfirmed") graphicsStatus.ack(gamePath, ack);
        } else if (ack) graphicsStatus.ack(gamePath, ack);
        if (outcome && !held) return;
        previousError = undefined;
      } catch (error) {
        if (error?.code === "GRAPHICS_LIVE_STALE") return;
        const message = String(error?.message || error);
        if (message !== previousError) logger.warn("[graphics] Plan acceptance could not be read.", message);
        previousError = message;
      }
      if (observing()) {
        const slow = !held && (previousError || Date.now() >= until || graphicsStatus.status(gamePath).phase === "unconfirmed");
        await require("node:timers/promises").setTimeout(slow ? 5000 : 100, undefined, {ref: false});
      }
    }
  } finally {graphicsStatus.holding?.(gamePath, documentRevision);}
}
// The publication of one desired plan (E2–E7). A newer desired plan, a Reset
// or a stopped game ends it without a status of its own. A running game that
// has not confirmed its current graph yet is asked again within this
// publication before the plan is deferred to the next launch.
function publishGraphics(gamePath, seq, revision, effects, {forceShaderPresets} = {}) {
  const call = {waiting: null}, earlier = graphicsPublications.get(gamePath);graphicsPublications.set(gamePath, call);
  earlier?.waiting?.abort(Object.assign(new Error("A newer graphics publication replaced this one."), {name: "AbortError"}));
  void editGraphics(gamePath, async signal => {
    if (!graphicsStatus.isCurrent(gamePath, seq)) return;
    signal.throwIfAborted();
    const current = findGameByPath(loadGamesHydrated({persist: false}), gamePath);
    if (!current || storedGraphicsPlan(current).revision !== revision) return;
    if (forceShaderPresets) await backendService.invalidateGraphicsPreparation(current);
    const target = {...current, effects}, published = {done: false};
    const options = {...await gameEffectsOptions(current), signal, ...(forceShaderPresets ? {forceShaderPresets} : {})};
    signal.throwIfAborted();
    const sessionCurrent = options.isCurrent;
    options.isCurrent = () => graphicsStatus.isCurrent(gamePath, seq) && sessionCurrent();
    const active = options.launchBinding;
    if (options.running && active) graphicsActiveLaunches.set(gamePath, {launchId: active.launchId, pid: active.pid, runtimeId: active.runtimeId,
      graphicsHost: options.graphicsHost, graphicsArchitecture: options.graphicsArchitecture, graphicsInputs: options.graphicsInputs});
    options.onPublication = publication => {
      published.done = true;
      if (!options.running || !graphicsStatus.isCurrent(gamePath, seq)) return;
      const status = publication.prepared?.preparationStatus, pending = status?.pending || [];
      graphicsStatus.prepared(gamePath, seq, {pending, skipped: status?.skipped || [], acquisitions: graphicsAcquisitions(pending, options.launchBinding, effects)});
      graphicsStatus.published(gamePath, seq, {documentRevision: publication.documentRevision || revision, slow: publication.slow,
        committedAt: publication.committedAt,
        progress: () => EffectsRuntime.preparation?.(target, {userDataDir: options.userDataDir, runningPids: options.runningPids,
          documentRevision: publication.documentRevision || revision}),
        explain: () => EffectsRuntime.acceptanceReason(target, {userDataDir: options.userDataDir, runningPids: options.runningPids})});
      void observeGraphicsAcceptance(gamePath, seq, target, options, {...publication, documentRevision: publication.documentRevision || revision});
    };
    // A rollback restores the publication that was running before this one.
    const before = graphicsStatus.status(gamePath).published || null;
    options.onRollback = ({retrying}) => {
      if (retrying) return graphicsStatus.retrying(gamePath, seq);
      published.done = false;graphicsStatus.rolledBack(gamePath, seq, {restored: before});
    };
    // A row that cannot be prepared is bypassed, as at launch; a stopped
    // game's plan stays saved, and its launch reports the row.
    const apply = () => require("./graphics-update").apply(target, options,
      scoped => EffectsRuntime.prepare(target, {...scoped, live: scoped.running, bypassRows: true, deferRenderResolution: true}), ReShade.createPublication);
    let prepared = await apply();
    if (prepared?.retryable === true && !published.done) prepared = await retryGraphicsPublication(gamePath, call, signal, prepared, apply);
    signal.throwIfAborted();
    if (!options.running || published.done || !graphicsStatus.isCurrent(gamePath, seq)) return;
    // Nothing was published to the running game; the plan applies next launch.
    const pending = prepared?.preparationStatus?.pending || [];
    graphicsStatus.prepared(gamePath, seq, {pending, skipped: prepared?.preparationStatus?.skipped || [], acquisitions: graphicsAcquisitions(pending, options.launchBinding, effects)});
    graphicsStatus.deferred(gamePath, seq, !prepared ? GraphicsStatus.REASONS.unbound
      : prepared.reason || [...new Set(pending.map(row => row.reason).filter(Boolean))].join(" ") || GraphicsStatus.REASONS.retained);
  }, {planCandidate: true}).catch(error => {
    if (!graphicsStatus.isCurrent(gamePath, seq) || error?.name === "AbortError" || error?.code === "GRAPHICS_PLAN_SUPERSEDED") return;
    graphicsStatus.rejected(gamePath, seq, error?.message || "Graphics settings could not be applied.");
  });
}
// K1: native acceptance of the running graph can be briefly unavailable (no
// frame drawn yet, or the status lease busy). The same publication asks again
// after 1, 2 and 4 seconds, keeping its queue slot and rollback state. A
// newer desired plan, a Reset or another publication of the game ends the wait.
const graphicsPublications = new Map();
async function retryGraphicsPublication(gamePath, call, signal, prepared, apply) {
  const waiting = new AbortController(), forward = () => waiting.abort(signal.reason);
  const latest = () => {
    if (graphicsPublications.get(gamePath) !== call) throw Object.assign(new Error("A newer graphics publication replaced this one."), {name: "AbortError"});
  };
  latest();signal.addEventListener("abort", forward, {once: true});call.waiting = waiting;
  try {
    return await require("../modules/shared/bounded-retry").until(prepared, () => {latest();return apply();},
      {delays: [1000, 2000, 4000], settled: result => result?.retryable !== true, signal: waiting.signal, timers: globalThis});
  } finally {signal.removeEventListener("abort", forward);call.waiting = null;}
}
function refreshShaderSelections(presetIds) {
  const sourcePath = file => {try {return fs.realpathSync(file);} catch {return file;}};
  const presets = new Set(presetIds), paths = new Set(ReShadeFilters.list(userDataDir)
    .filter(filter => presets.has(`filter:${filter.id}`)).map(filter => sourcePath(filter.path)));
  if (!presets.size) return;
  const matches = shader => presets.has(shader?.preset) || shader?.preset === "custom" && paths.has(sourcePath(shader.effectPath));
  for (const entry of loadGamesHydrated({persist: false})) {
    if (!runningGameSessions.get(entry.gamePath)?.size) continue;
    const stored = storedGraphicsPlan(entry);
    if (stored.source !== "effects" || stored.plan.enabled === false ||
        !stored.plan.video.some(node => node.enabled && node.kind === "shader" && matches(node.shader))) continue;
    const gamePath = entry.gamePath, session = graphicsSession(entry);
    const superseded = Object.assign(new Error("The shader source changed during preparation."), {name: "AbortError", code: "GRAPHICS_PLAN_SUPERSEDED"});
    for (const operation of graphicsEditControllers.get(gamePath) || []) if (operation.planCandidate) operation.abort(superseded);
    const seq = graphicsStatus.desired(gamePath, {revision: stored.revision, plan: stored.plan, ...session});
    if (session.live) publishGraphics(gamePath, seq, stored.revision, stored.plan, {forceShaderPresets: presets});
  }
}
// The editor's discovery reads runtime and graphics inventories. For a game
// that is not running it runs in the inspector's worker with the data options;
// a running game's editor reads its live session here.
const EFFECTS_INFO_OPTIONS = ["settings", "root", "graphicsHost", "graphicsArchitecture", "running", "runningPids", "launchBinding",
  "graphicsInputs", "graphicsHardware", "inventoryRevision"];
// The inspector's read of a game being removed waits for the removal and is
// cancelled once the game is gone; its editor has closed, so it gets no answer.
const cancelledRead = (read, value) => read.catch(error => { if (isAbortError(error)) return value; throw error; });
ipcMain.handle("launcher:getGameEffects", async (_event, gamePath) => {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) {
    if (coordinatorFor(userDataDir).wasGameRemoved(gamePath)) return null;
    throw new Error("Game not found in library.");
  }
  const options = await cancelledRead(gameEffectsOptions(entry, undefined, { readOnly: true }), null);
  if (!options) return null;
  const info = options.running ? EffectsRuntime.info(entry, options) : await cancelledRead(backendService.request("inspector", "gameEffectsInfo", entry,
    Object.fromEntries(EFFECTS_INFO_OPTIONS.filter(key => options[key] !== undefined).map(key => [key, options[key]]))), null);
  if (!info) return null;
  adoptGraphicsStatus(entry);
  // Notices from the one-time upgrade, then parts the read left out (GraphicsNotice).
  const notices = [...entry.effectsNotices?.length ? entry.effectsNotices : [], ...info.notices || []];
  return {...info, ...(notices.length ? {notices} : {}), graphicsStatus: graphicsStatus.status(gamePath)};
});
ipcMain.handle("launcher:graphicsCatalog", (event, request) => graphicsCatalog.request(event.sender, request));
ipcMain.handle("launcher:getGameEffectTemplates", async (_event, gamePath) => {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) {
    if (coordinatorFor(userDataDir).wasGameRemoved(gamePath)) return [];
    throw new Error("Game not found in library.");
  }
  const options = await cancelledRead(gameEffectsOptions(entry, undefined, { readOnly: true }), null);
  if (!options) return [];
  // As with discovery, a game that is not running reads them in the inspector's worker.
  return options.running ? EffectsRuntime.templates(entry, options) : cancelledRead(backendService.request("inspector", "gameEffectTemplates", entry,
    Object.fromEntries(EFFECTS_INFO_OPTIONS.filter(key => options[key] !== undefined).map(key => [key, options[key]]))), []);
});
ipcMain.handle("launcher:getGraphicsStatus", (_event, gamePath) => {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  adoptGraphicsStatus(entry);bindGraphicsRun(gamePath);
  return graphicsStatus.status(gamePath);
});
ipcMain.handle("launcher:getGameGraphicsStatus", (_event, gamePath) => {
  const entry = findGameByPath(loadGamesHydrated({persist: false}), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  const runningPids = [...(runningGameSessions.get(entry.gamePath)?.values() || [])]
    .filter(session => session.stopRequested !== true).map(session => session.pid).filter(pid => Number.isSafeInteger(pid) && pid > 0);
  const Status = require("../modules/shared/reshade/runtime-status"), result = Status.read(entry, {userDataDir, runningPids,settings:loadSettings()});
  // A status read also reports rows that stopped or resumed running after the
  // accepted revision settled, such as a provider lost after a GPU timeout.
  // A row no current context reports keeps what the status shows.
  const owner = graphicsStatus.status(entry.gamePath), revision = owner.acknowledged?.documentRevision;
  if (revision && owner.running && ["applied", "partial"].includes(owner.phase) && Array.isArray(result?.contexts)) {
    const stages = Status.rowOutcomes(result.contexts, revision), earlier = graphicsReadOutcomes.get(entry.gamePath);
    const shown = Object.entries(owner.rows || {}).filter(([, row]) => ["bypassed", "pending"].includes(row.state) && row.reason);
    const outcome = graphicsOutcomes({...Object.fromEntries(shown.map(([id]) => [id, {since: 0}])),
      ...(earlier?.revision === revision ? earlier.tracked : {})}, stages);
    graphicsReadOutcomes.set(entry.gamePath, {revision, tracked: outcome.tracked});
    graphicsStatus.observed(entry.gamePath, {documentRevision: revision, launchId: result.launchId, outcomes: {
      ...Object.fromEntries(shown.filter(([id]) => !stages[id]).map(([id, row]) => [id, {state: row.state, reason: row.reason}])), ...outcome.rows}});
  }
  if (result?.contexts?.some(context => context.stages?.some(stage => stage.gpu))) effectsPresets.measured(storedGraphicsPlan(entry).plan, result.contexts);
  return result;
});
// Describing a shader row verifies the included graphics runtime's files, so
// it runs in the inspector's worker, as the editor's discovery does.
ipcMain.handle("launcher:getGameEffectParameters", async (_event, gamePath, nodeId, draftPlan) => {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  const options = await gameEffectsOptions(entry);
  return backendService.request("inspector", "gameEffectParameters", entry, nodeId, draftPlan,
    Object.fromEntries(EFFECTS_INFO_OPTIONS.filter(key => options[key] !== undefined).map(key => [key, options[key]])));
});
ipcMain.handle("launcher:setGameEffects", (_event, gamePath, value, request = {}) => setGameEffects(gamePath, value, request));
// The Graphics editor and the bypass shortcut save and publish through here.
function setGameEffects(gamePath, value, request = {}) {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  if (!request || typeof request !== "object" || Array.isArray(request)) throw new Error("Choose valid graphics edit options.");
  const stored = storedGraphicsPlan(entry);
  // An unreadable saved plan is never replaced by an edit. Clear effects is
  // the change it accepts.
  if (stored.source === "invalid") throw StoredPlan.error(stored);
  const EditOperations = require("../modules/shared/effects/edit-operations.mjs");
  // A desired plan is salvaged like a stored one: a row that cannot be read is
  // left out and reported, and the valid rows are saved and published.
  const base = request.basePlan == null ? null : graphicsEditInput(request.basePlan).plan, desired = graphicsEditInput(value);
  const salvaged = StoredPlan.salvage(EditOperations.rebase(stored.plan, base, desired.plan));
  if (salvaged.error) throw new Error(salvaged.error.message);
  const effects = salvaged.plan, dropped = StoredPlan.notices({dropped: [...desired.dropped, ...salvaged.dropped]});
  const desiredRevision = StoredPlan.revision(effects);
  const reason = Object.assign(new Error("A newer graphics selection replaced this update."),
    {name: "AbortError", code: "GRAPHICS_PLAN_SUPERSEDED"});
  // A newer desired graph reaches cancellation before model/compile work and
  // before its publication queue slot. Persist intent independently of whether
  // the running process can accept that graph.
  for (const operation of graphicsEditControllers.get(gamePath) || [])
    if (operation.planCandidate || effects.enabled === false) operation.abort(reason);
  entry.effects = effects;entry.updatedAt = Date.now();
  // A notice about a row stays while that row is still off.
  const notices = (entry.effectsNotices || []).filter(notice => !notice.rowId || effects.video.some(row => row.id === notice.rowId && !row.enabled));
  if (notices.length) entry.effectsNotices = notices;else delete entry.effectsNotices;
  saveGameRecord(entry);
  if (stored.revision !== desiredRevision) void backendService.invalidateGraphicsPreparation(entry).catch(error => logger.warn("Graphics preparation could not be refreshed.", error.message));
  const session = graphicsSession(entry), clientRevision = Number.isSafeInteger(request.clientRevision) ? {clientRevision: request.clientRevision} : {};
  const seq = graphicsStatus.desired(gamePath, {revision: desiredRevision, plan: effects, ...session, extra: clientRevision});
  updateGraphicsGame(entry);
  // A running game without a live binding takes the plan at its next launch.
  if (!session.running || session.live) publishGraphics(gamePath, seq, desiredRevision, effects);
  return {plan: effects, desiredRevision, ...clientRevision, ...(dropped.length ? {notices: dropped} : {})};
}
// User-assigned graphics shortcuts. Bypass toggles the same master switch as
// the Graphics checkbox; a screenshot asks the running game's frame capture
// for its final image, processed or, with no processing attached, the game's
// own frame, and moves it into the screenshot folder.
const GraphicsShortcuts = require("./graphics-shortcuts");
async function shortcutGame() {
  const running = [...runningGameSessions.entries()].flatMap(([gamePath, runs]) => [...runs.values()].map(run => ({gamePath, pid: run.pid})));
  if (running.length <= 1) return GraphicsShortcuts.chooseGame(running, null);
  // A window-graphics entry runs a helper; its captured app's pid is on the entry.
  const games = loadGamesHydrated({ persist: false });
  for (const item of running) item.targetPid = findGameByPath(games, item.gamePath)?.moduleData?.pid;
  // A launched process can start the frontmost app, such as a Wine supervisor and its wine child.
  const [pid, processes] = await Promise.all([GraphicsShortcuts.frontmostPid(), require("../core/process-tree").list()]);
  return GraphicsShortcuts.chooseGame(running, pid, processes);
}
graphicsShortcuts.handle("bypass", async () => {
  const gamePath = await shortcutGame(), entry = gamePath && findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  const stored = entry && storedGraphicsPlan(entry);
  if (!stored?.plan || stored.source === "invalid") return;
  setGameEffects(gamePath, require("../modules/shared/effects/edit-operations.mjs").setMaster(stored.plan, stored.plan.enabled === false));
});
let screenshotPending = false;
graphicsShortcuts.handle("screenshot", async () => {
  if (screenshotPending) return;
  screenshotPending = true;
  try {
    const gamePath = await shortcutGame(), entry = gamePath && findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
    if (!entry) return;
    const session = graphicsSession(entry);
    const launch = session.live ? require("../modules/shared/reshade/launch-binding").read(entry, {userDataDir, runningPids: [session.pid]}) : null;
    const channel = launch?.screenshotCapture;
    if (!channel) { logger.warn("[graphics] Processed screenshots need a running game with live graphics and an updated graphics runtime."); return; }
    const Screenshots = require("../modules/shared/reshade/screenshots");
    Screenshots.cleanup(channel.prefix);
    const requestedAt = Date.now();
    Screenshots.request(channel.trigger);
    if (!await Screenshots.wait(channel.prefix, requestedAt)) {
      Screenshots.cleanup(channel.prefix);
      logger.warn("[graphics] No frame was captured for the screenshot. The game presented no frame that its graphics connection could read.");
      return;
    }
    logger.info("[graphics] Screenshot saved:", Screenshots.save({prefix: channel.prefix, title: entry.name, settings: loadSettings().launcher}));
  } finally { screenshotPending = false; }
});
ipcMain.handle("launcher:getGraphicsShortcuts", () => graphicsShortcuts.status());
ipcMain.handle("launcher:chooseScreenshotFolder", async event => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {properties: ["openDirectory", "createDirectory"],
    defaultPath: require("../modules/shared/reshade/screenshots").folder(loadSettings().launcher)});
  return result.canceled ? null : result.filePaths[0] || null;
});
ipcMain.handle("launcher:resetGameEffects", (_event, gamePath) => editGraphics(gamePath, async signal => {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  const cleared = {...entry, effects: null}, published = {};
  const effectOptions = {...await gameEffectsOptions(entry), signal, onPublication: publication => {published.revision = publication.documentRevision;}};
  await require("./graphics-update").apply(cleared, effectOptions, options => {
    if (options.running && !gameGraphicsLive(entry)) return {deferred: true};
    require("../modules/shared/reshade/live-controls").write(cleared, userDataDir, options);
    EffectsRuntime.publishSimple(cleared, userDataDir, options);
    return {document: EffectsRuntime.emptyDocument()};
  }, ReShade.createPublication);
  entry.effects = null;delete entry.effectsNotices;entry.updatedAt = Date.now();saveGameRecord(entry);
  const empty = storedGraphicsPlan(entry), session = graphicsSession(entry);
  const seq = graphicsStatus.desired(gamePath, {revision: empty.revision, plan: empty.plan, ...session});
  // Native code acknowledges the empty document as pass-through.
  if (published.revision && session.live) {
    graphicsStatus.published(gamePath, seq, {documentRevision: published.revision,
      progress: () => EffectsRuntime.preparation?.(cleared, {userDataDir, runningPids: effectOptions.runningPids, documentRevision: published.revision}),
      explain: () => EffectsRuntime.acceptanceReason(cleared, {userDataDir, runningPids: effectOptions.runningPids})});
    void observeGraphicsAcceptance(gamePath, seq, cleared, effectOptions, {documentRevision: published.revision});
  }
  updateGraphicsGame(entry);
  return true;
}, {reset: true}));
ipcMain.handle("launcher:pickGameEffectFile", async (_event, gamePath, kind, expectedOperation) => {
  if (!findGameByPath(loadGamesHydrated({ persist: false }), gamePath)) throw new Error("Game not found in library.");
  return pickEffectFile(kind,expectedOperation);
});
async function pickEffectFile(kind,expectedOperation) {
  if (kind !== undefined && kind !== "neural-model") throw new Error("Choose a supported effect file type.");
  if(expectedOperation!==undefined&&(kind!=="neural-model"||typeof expectedOperation!=="string"||!Object.hasOwn(require('../modules/shared/effects/operation-contracts.mjs').MODEL_OPERATIONS,expectedOperation)))throw new Error('Choose a supported model operation.');
  const options = kind === "neural-model" ? { title: "Choose neural rendering model", properties: ["openFile", "openDirectory"], filters: [{name: "Neural rendering model source", extensions: [...require("../modules/shared/reshade/neural/model-sources").PICKER_EXTENSIONS]}] }
    : { title: "Choose shader or filter", properties: ["openFile"], filters: [{ name: "Shaders and filters", extensions: [...ReShadeFilters.SUPPORTED_EXTENSIONS] }] };
  const owner = getLauncherDialogOwner();
  const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths[0]) return null;
  const file = fs.realpathSync(result.filePaths[0]);
  if (kind === "neural-model") {
    const managed = require("../modules/shared/reshade/neural").modelIdentity(userDataDir, file);
    const selected=managed?file:(await importNeuralModelFile(file)).modelPath;
    return expectedOperation===undefined?selected:require('../modules/shared/reshade/neural').model(selected,expectedOperation);
  }
  if (!ReShadeFilters.formatForPath(file) || !fs.statSync(file).isFile()) throw new Error("Choose a supported shader or filter file.");
  return file;
}
function publishReShadeFilters() {
  graphicsCatalog.changed();
}
ipcMain.handle("launcher:importReShadeFilters", async (event, family, inputPaths) => {
  const extensions = ReShadeFilters.extensionsForFamily(family);
  if(inputPaths!==undefined&&(!Array.isArray(inputPaths)||!inputPaths.length||inputPaths.length>ReShadeFilters.LIMITS.imports||inputPaths.some(file=>typeof file!=="string"||!path.isAbsolute(file)||/[\x00-\x1f]/.test(file))))throw new Error("Choose shader file paths to import.");
  let files=inputPaths;
  if(files===undefined){
    const options = { title: "Import shaders and filters", properties: ["openFile", "multiSelections"], filters: [{ name: "Shaders and filters", extensions: [...extensions] }] };
    const owner = BrowserWindow.fromWebContents(event.sender) || getLauncherDialogOwner();
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length) return null;
    files=result.filePaths;
  }
  const formats=new Set(extensions.map(extension=>ReShadeFilters.formatForPath("filter."+extension)));
  if (family !== undefined && files.some(file => !formats.has(ReShadeFilters.formatForPath(file))))
    throw new Error("Choose a shader file from the selected family.");
  const filters = GraphicsImports.importFilters(userDataDir, files);
  const identity=file=>{try{return fs.realpathSync(file);}catch{return path.resolve(file);}},selectedIds=new Set();
  const selected=files.flatMap(file=>{const filter=filters.find(row=>identity(row.path)===identity(file));if(!filter||selectedIds.has(filter.id))return [];selectedIds.add(filter.id);return [filter];});
  publishReShadeFilters();
  refreshShaderSelections(selected.map(filter=>`filter:${filter.id}`));
  return selected;
});
ipcMain.handle("launcher:updateReShadeFilter", async (_event, id, patch) => {
  const previous = ReShadeFilters.list(userDataDir).find(item => item.id === id);
  const filters = ReShadeFilters.update(userDataDir, id, patch);
  if (previous && previous.path !== filters.find(item => item.id === id)?.path) {
    const preset = `filter:${id}`;
    // Parameters saved for the previous file no longer apply to the new one.
    const without = plan => plan.video.map(node => {
      if (node.kind !== "shader" || node.shader.preset !== preset || !node.shader.parameters) return node;
      const {parameters: _parameters, ...shader} = node.shader;return {...node, shader};
    });
    for (const entry of loadGamesHydrated({ persist: false })) {
      const stored = storedGraphicsPlan(entry);
      if (stored.source !== "effects") continue;
      const video = without(stored.plan);
      if (video.every((node, index) => node === stored.plan.video[index])) continue;
      entry.effects = StoredPlan.accept({...stored.plan, video});entry.updatedAt = Date.now();
      saveGameRecord(entry);
    }
    cachedState = buildState(loadSettings(), loadGamesHydrated({persist: false}));broadcastState();
  }
  publishReShadeFilters();
  if (Object.hasOwn(patch, "path")) refreshShaderSelections([`filter:${id}`]);
  return true;
});
ipcMain.handle("launcher:renameReShadeShader", (_event, presetId, name) => {
  require("../modules/shared/reshade/shader-library").rename(userDataDir, presetId, name);
  publishReShadeFilters();
  return true;
});
ipcMain.handle("launcher:removeReShadeFilter", (_event, id) => {
  ReShadeFilters.remove(userDataDir, id);
  publishReShadeFilters();
  return true;
});
ipcMain.handle("launcher:pickReShadeFilterPath", async (event, id) => {
  const filter = ReShadeFilters.list(userDataDir).find(item => item.id === id);
  if (!filter) throw new Error("Shader or filter not found. Import the file again or choose another entry.");
  const options = { title: "Choose shader or filter", defaultPath: filter.path, properties: ["openFile"], filters: [{ name: "Shaders and filters", extensions: [...ReShadeFilters.SUPPORTED_EXTENSIONS] }] };
  const owner = BrowserWindow.fromWebContents(event.sender) || getLauncherDialogOwner();
  const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
});

ipcMain.handle("launcher:setLibrarySort", async (_event, sort) => {
  const settings = loadSettings();
  settings.launcher.library = LibraryState.setLibrarySort(settings.launcher.library, sort);
  saveSettings(settings);
  cachedState = buildState(settings, loadGamesHydrated({ persist: false }));
  broadcastState();
  return true;
});

ipcMain.handle("launcher:moveGame", async (_event, gamePath, delta) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const nextGames = moveGame(games, gamePath, Number(delta) || 0, settings);
  persistGames(nextGames);
  saveSettings(settings);
  cachedState = buildState(settings, nextGames);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:reorderGame", async (_event, gamePath, toIndex) => {
  const settings = loadSettings();
  const idx = Number(toIndex);
  const games = loadGamesHydrated({ persist: false });
  const nextGames = reorderGame(games, gamePath, Number.isFinite(idx) ? idx : 0, settings);
  persistGames(nextGames);
  saveSettings(settings);
  cachedState = buildState(settings, nextGames);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:deleteGame", async (event, gamePath) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!gamePath) throw new Error("Missing game path");
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  assertGameRemovalAvailable(entry);

  const acknowledgments = await confirmGameRemoval([entry], { owner: win, trash: true, confirmOriginal: true });
  if (acknowledgments === null) return false;
  return removeLibraryEntry(gamePath, { trash: true, retainedGameDataAcknowledgments: acknowledgments });
});

ipcMain.handle("launcher:launchGame", async (_event, gamePath) => {
  return runGameByPath(gamePath);
});

ipcMain.handle("launcher:openSaveEditor", async (_event, gamePath) => {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
  if (!entry) throw new Error("Game not found in library.");
  if (!Modules.getModuleInfo(resolveModuleId(entry))?.supports?.saveLocation) throw new Error("Save tools are unavailable for this game.");
  await createSaveEditorWindow(entry);
  return true;
});

ipcMain.handle("launcher:launchGameWithRuntime", async (_event, gamePath, runtimeOverride) => {
  return runGameByPath(gamePath, { runtimeOverride });
});

ipcMain.handle("launcher:createGameCommand", async (event, gamePath) => {
  if (!gamePath) throw new Error("Missing game path");
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  const displayName = entry?.name || path.basename(gamePath);
  const defaultName = `${sanitizeFileName(displayName)}.command`;
  const defaultDir = app.getPath("desktop");
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showSaveDialog(win, {
    title: "Save Game Shortcut",
    defaultPath: path.join(defaultDir, defaultName),
    filters: [{ name: "Command Script", extensions: ["command"] }],
    properties: ["createDirectory", "showOverwriteConfirmation"]
  });
  if (result.canceled || !result.filePath) return null;

  const filePath = writeGameCommand(result.filePath, {
    gamePath: path.resolve(gamePath),
    gameId: entry?.gameId,
    userDataDir,
    executablePath: process.execPath,
    appBundlePath: resolveAppBundlePath(process.execPath),
    repoRoot: app.getAppPath(),
    packaged: app.isPackaged
  });
  try {
    shell.showItemInFolder(filePath);
  } catch {}
  return filePath;
});

ipcMain.handle("launcher:stopGame", async (_event, gamePath) => {
  if (!gamePath) throw new Error("Missing game path");
  return stopGameRuns(gamePath);
});

// The save-location notice each game's row shows after a failed read.
const saveLocationNotices = new Map();
ipcMain.handle("launcher:setGameRuntime", async (_event, gamePath, runtimeId) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");

  const merged = entry;
  const moduleId = resolveModuleId(merged);
  const mod = Modules.getModule(moduleId);
  const moduleInfo = Modules.getModuleInfo(moduleId);
  const moduleSettings = resolveModuleSettings(settings, moduleId);
  const normalized = normalizeGameEntry(merged, settings);
  const resolvedRuntime = resolveRuntimeForEntry(
    runtimeId,
    mod,
    moduleInfo,
    normalized,
    moduleSettings,
    settings
  );

  entry.runtimeId = resolvedRuntime;

  entry.updatedAt = Date.now();
  saveGameRecord(entry);
  cachedState = buildState(settings, games);
  broadcastState();
  // The Runtime menu shows the choice at once. Save locations come from the
  // game's files, so the game's lane reads them afterwards and its
  // entryChanged event updates the row.
  // A failure is shown on the game's row under the runtime's name, and a
  // later successful read removes it.
  const runtimeLabel = moduleInfo?.runtime?.entries?.[entry.runtimeId]?.label || entry.runtimeId;
  const showSaveLocationNotice = notice => {
    const previous = saveLocationNotices.get(entry.gamePath), shown = gameLaunchNotices.get(entry.gamePath) || [];
    if (notice ? previous === notice && shown.includes(notice) : !previous) return;
    const rows = shown.filter(row => row !== previous);
    if (notice) { rows.push(notice); saveLocationNotices.set(entry.gamePath, notice); } else saveLocationNotices.delete(entry.gamePath);
    if (rows.length) gameLaunchNotices.set(entry.gamePath, rows); else gameLaunchNotices.delete(entry.gamePath);
    cachedState = buildState(loadSettings(), loadGamesHydrated({ persist: false }));
    broadcastState();
  };
  void backendService.request(`game:${entry.gameId || gamePath}`, "refreshSaveLocations", entry, settings)
    .then(() => showSaveLocationNotice(null), error => {
      logger.warn("[runtime] Save locations could not be refreshed:", error?.message || error);
      showSaveLocationNotice(`Save locations for ${runtimeLabel} could not be read: ${error?.message || error}`);
    });
  return true;
});

ipcMain.handle("launcher:setGameRuntimeSettings", async (_event, gamePath, runtimeId, payload) => {
  if (!runtimeId) throw new Error("Missing runtime id");
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");
  const moduleId = resolveModuleId(entry);
  const moduleInfo = Modules.getModuleInfo(moduleId);
  const schema = resolveRuntimeSettingsSchema(moduleInfo, runtimeId);
  if (!schema) throw new Error("Runtime settings not supported.");
  if (payload === null) {
    setEntryRuntimeSettings(entry, runtimeId, null);
  } else {
    const defaults =
      resolveModuleRuntimeSettings(settings, moduleId, moduleInfo, runtimeId) ||
      buildRuntimeSettingsDefaults(schema);
    const normalized = reviewRuntimeSettings(moduleId, runtimeId, normalizeRuntimeSettings(schema, payload, defaults),
      resolveRuntimeSettingsForEntry(entry, settings, moduleInfo, runtimeId));
    if (shallowEqual(normalized, defaults)) {
      setEntryRuntimeSettings(entry, runtimeId, null);
    } else {
      setEntryRuntimeSettings(entry, runtimeId, normalized);
    }
  }
  entry.updatedAt = Date.now();
  saveGameRecord(entry);
  // A module can apply some settings to its running session at once, in the
  // game's lane, where that session runs.
  if (runningGameSessions.get(entry.gamePath)?.size && typeof Modules.getModule(moduleId)?.runtimeSettingsChanged === "function") {
    void backendService.request(`game:${entry.gameId || entry.gamePath}`, "runtimeSettingsChanged", entry, runtimeId,
      resolveRuntimeSettingsForEntry(entry, settings, moduleInfo, runtimeId))
      .catch(error => logger.warn("[runtime] Settings could not be applied to the running session:", error.message));
  }
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:openRuntimeSettings", async (_event, payload) => {
  const data = payload && typeof payload === "object" ? payload : {};
  const scope = data.scope === "game" ? "game" : "module";
  let runtimeId = typeof data.runtimeId === "string" ? data.runtimeId.trim() : "";
  let moduleId = typeof data.moduleId === "string" ? data.moduleId.trim() : "";
  const gamePath = typeof data.gamePath === "string" ? data.gamePath : "";
  if (scope === "game") {
    if (!gamePath) throw new Error("Missing game path");
    const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath);
    if (!entry) throw new Error("Game not found in library");
    // Selection is saved before its refreshed renderer snapshot is broadcast.
    const current = normalizeGameEntry(entry, loadSettings());
    moduleId = current.moduleId;
    runtimeId = current.runtimeId;
  }
  if (!runtimeId) throw new Error("Missing runtime id");
  if (!moduleId) throw new Error("Missing module id");
  await createRuntimeSettingsWindow({
    scope,
    moduleId,
    runtimeId,
    ...(scope === "game" ? { gamePath } : {})
  });
  return true;
});

ipcMain.handle("launcher:setLauncherSettings", async (_event, patch) => {
  const settings = loadSettings();
  const current = settings.launcher && typeof settings.launcher === "object" ? settings.launcher : {};
  const next = { ...current };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  settings.launcher = next;
  normalizeLauncherSettings(settings);
  nativeTheme.themeSource = settings.launcher.appearance;
  saveSettings(settings);
  graphicsShortcuts.refresh();
  cachedState = buildState(settings, loadGamesHydrated({ persist: false }));
  broadcastState();
  return true;
});

// One translator's global environment values; null restores its defaults.
ipcMain.handle("launcher:setTranslatorEnvironment", async (_event, translatorId, values) => {
  const declaration = Modules.listTranslatorEnvironments().find(item => item.id === translatorId);
  if (!declaration) throw new Error("Unknown translator.");
  const normalized = TranslatorEnvironment.normalizeValues(values, { declarations: [declaration] });
  const settings = loadSettings();
  const current = settings.launcher && typeof settings.launcher === "object" ? settings.launcher : {};
  settings.launcher = { ...current, translatorEnvironment: TranslatorEnvironment.withValues(current.translatorEnvironment, translatorId, normalized) };
  normalizeLauncherSettings(settings);
  saveSettings(settings);
  cachedState = buildState(settings, loadGamesHydrated({ persist: false }));
  broadcastState();
  return true;
});

ipcMain.handle("launcher:setModuleSettings", async (_event, moduleId, patch) => {
  if (!moduleId) throw new Error("Missing module id");
  const mod = Modules.getModule(moduleId);
  if (!mod) throw new Error("Unknown module");

  const settings = loadSettings();
  const current = resolveModuleSettings(settings, moduleId);
  const next = { ...current };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  if (typeof next.defaultRuntime === "string" && next.defaultRuntime.trim() && typeof mod.normalizeRuntimeId === "function") {
    next.defaultRuntime = mod.normalizeRuntimeId(next.defaultRuntime);
  }
  if (!settings.modules || typeof settings.modules !== "object") settings.modules = {};
  settings.modules[moduleId] = next;
  saveSettings(settings);
  cachedState = buildState(settings, loadGamesHydrated({ persist: false }));
  broadcastState();
  return true;
});

ipcMain.handle("launcher:setModuleRuntimeSettings", async (_event, moduleId, runtimeId, payload) => {
  if (!moduleId) throw new Error("Missing module id");
  if (!runtimeId) throw new Error("Missing runtime id");
  const mod = Modules.getModule(moduleId);
  if (!mod) throw new Error("Unknown module");
  const moduleInfo = Modules.getModuleInfo(moduleId);
  const schema = resolveRuntimeSettingsSchema(moduleInfo, runtimeId);
  if (!schema) throw new Error("Runtime settings not supported.");

  const settings = loadSettings();
  const current = resolveModuleSettings(settings, moduleId);
  const runtimeSettings =
    current.runtimeSettings && typeof current.runtimeSettings === "object"
      ? { ...current.runtimeSettings }
      : {};
  if (payload === null) {
    delete runtimeSettings[runtimeId];
  } else {
    const defaults = readRuntimeDefaults(runtimeId, moduleInfo) || buildRuntimeSettingsDefaults(schema);
    const normalized = reviewRuntimeSettings(moduleId, runtimeId, normalizeRuntimeSettings(schema, payload, defaults),
      { ...defaults, ...(runtimeSettings[runtimeId] || {}) });
    if (shallowEqual(normalized, defaults)) {
      delete runtimeSettings[runtimeId];
    } else {
      runtimeSettings[runtimeId] = normalized;
    }
  }
  const next = { ...current, runtimeSettings };
  if (typeof next.defaultRuntime === "string" && next.defaultRuntime.trim() && typeof mod.normalizeRuntimeId === "function") {
    next.defaultRuntime = mod.normalizeRuntimeId(next.defaultRuntime);
  }
  if (!settings.modules || typeof settings.modules !== "object") settings.modules = {};
  settings.modules[moduleId] = next;
  saveSettings(settings);
  cachedState = buildState(settings, loadGamesHydrated({ persist: false }));
  broadcastState();
  return true;
});

ipcMain.handle("launcher:setGameModuleData", async (_event, gamePath, patch) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");

  const previousOverride = entry.moduleData?.toolsButtonVisibleOverride;
  updateEntryModuleData(entry, patch || {});

  const moduleId = resolveModuleId(entry);
  const needsRepatch =
    patch && Object.prototype.hasOwnProperty.call(patch, "toolsButtonVisibleOverride");
  const patcher = needsRepatch ? getCheatsPatcherIfSupported(moduleId) : null;

  // The choice shows at once. Patching the game's files for the Tools button
  // follows in the game's lane; when it fails, the earlier choice returns.
  entry.updatedAt = Date.now();
  saveGameRecord(entry);
  cachedState = buildState(settings, games);
  broadcastState();
  if (patcher) {
    const requested = entry.moduleData?.toolsButtonVisibleOverride;
    const patches = toolsButtonPatches.get(gamePath) || { latest: 0, applied: previousOverride };
    const request = ++patches.latest;
    toolsButtonPatches.set(gamePath, patches);
    try {
      await backendService.request(`game:${entry.gameId || gamePath}`, "patcher", entry, "cheats", "updateVisibility",
        { toolsButtonVisible: resolveToolsButtonVisible(entry, settings) });
      patches.applied = requested;
    } catch (error) {
      // Only the latest request restores, and only while the record still
      // holds its choice; it restores the last choice whose patch succeeded.
      const restored = loadGamesHydrated({ persist: false }), current = findGameByPath(restored, gamePath);
      if (current && patches.latest === request && current.moduleData?.toolsButtonVisibleOverride === requested) {
        updateEntryModuleData(current, { toolsButtonVisibleOverride: patches.applied ?? null });
        current.updatedAt = Date.now();
        saveGameRecord(current);
        cachedState = buildState(loadSettings(), restored);
        broadcastState();
      }
      throw error;
    } finally {
      if (patches.latest === request && toolsButtonPatches.get(gamePath) === patches) toolsButtonPatches.delete(gamePath);
    }
  }
  return true;
});

ipcMain.handle("launcher:setGameRuntimeData", async (_event, gamePath, runtimeId, patch) => {
  if (!runtimeId) throw new Error("Missing runtime id");
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");
  updateEntryRuntimeData(entry, runtimeId, patch);
  entry.updatedAt = Date.now();
  saveGameRecord(entry);
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:appUpdate", (event, action) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  // A check or restart answers in a native dialog; the IPC call returns at once.
  if (action === "cancel") return appUpdater.cancel();
  if (!["check", "restart"].includes(action)) throw new Error("Unknown update action.");
  void appUpdater.act(action, owner && launcherWindows.has(owner) ? owner : undefined).catch(error => logger.error("[update]", error.message));
  return true;
});

ipcMain.handle("launcher:cancelDownload", async (_event, downloadId) => {
  if (!downloadId) return false;
  return String(downloadId).includes("|") ? backendService.cancelDownload(String(downloadId)) : downloadManager.cancel(String(downloadId));
});

ipcMain.handle("launcher:runtimeAction", async (event, managerId, action, payload) => {
  if (!getRuntimeManager(managerId)) throw new Error("Runtime manager not found");
  try { return await backendService.request(`runtime:${managerId}`, "runtimeAction", managerId, action, payload); }
  finally { flushStateRebuild(); }
});

// Runtimes → Components; the backend lists, removes, adds and reveals them.
ipcMain.handle("launcher:componentAction", (_event, action, payload) =>
  backendService.request("components", "componentAction", String(action || ""), payload && typeof payload === "object" ? payload : {}));

ipcMain.handle("launcher:moduleSettingsAction", async (_event, moduleId, action, payload) => {
  if (!Modules.getModule(moduleId)) throw new Error("Module not found.");
  if (hostAccountActions.handles(moduleId, action)) return hostAccountActions.run(moduleId, action, payload);
  // A runtime's choice lists in Settings are inspector reads too; see settingChoiceReads.
  const lane = settingChoiceReads(Modules.getModuleInfo(moduleId), payload?.runtimeId).has(action) ? "inspector" : `module:${moduleId}:settings`;
  return backendService.request(lane, "moduleSettingsAction", moduleId, action, payload);
});

const moduleActionRequests = createModuleActionRequests({ request: (...args) => backendService.request(...args) });
ipcMain.handle("launcher:cancelModuleAction", (event, requestId) => moduleActionRequests.cancel(event.sender, requestId));
ipcMain.handle("launcher:moduleAction", async (event, gamePath, action, payload, options) => {
  const settings = loadSettings();
  const entry = loadGameHydrated(gamePath);
  if (!entry) throw new Error("Game not found in library");

  try {
    const actionOptions = { ...options };
    // The inspector's runtime reads share one worker that keeps installed
    // runtimes read between games, so they never start a worker or wait
    // behind the game's actions, Play or an install.
    const lane = inspectorReads(entry, options?.runtimeId || entry.runtimeId).has(action) ? "inspector" : `game:${entry.gameId || entry.gamePath}`;
    const result = options?.requestId !== undefined ? await moduleActionRequests.run(event.sender, options.requestId,
      lane, [entry, action, payload, settings], actionOptions) :
      await backendService.request(lane, "moduleAction", entry, action, payload, settings, actionOptions);
    return action === "graphicsInputs" ? {...result, graphicsLive: gameGraphicsLive(entry)} : result;
  } catch (e) {
    if (isAbortError(e)) return false;
    throw e;
  }
});

// The requests the inspector makes for a selected game: its runtime's status
// action as the module declares it, graphics inputs, the recommended version
// and the version Play uses without a choice, plus the choice lists of the
// game's runtime settings window.
function inspectorReads(entry, runtimeId = entry.runtimeId) {
  const info = Modules.getModuleInfo(resolveModuleId(entry)), runtime = info?.runtime;
  return new Set(["graphicsInputs", "runtimeRecommendation", "runtimeAutomaticVersion",
    ...Object.values(runtime?.entries || {}).map(item => item?.statusAction),
    ...Object.values(runtime?.preLaunch || {}).map(item => item?.statusAction),
    ...settingChoiceReads(info, runtimeId)].filter(Boolean));
}
// A runtime settings field's choice list, such as its translator or version
// menu, reads installed runtimes and saved state only (see runActionOnce in
// src/core/launcher.js). It shares the inspector worker, which keeps those
// reads between games and windows, instead of a game or settings worker that
// reads every installed translator again before the menu can open.
function settingChoiceReads(info, runtimeId) {
  return new Set((resolveRuntimeSettingsSchema(info, runtimeId)?.fields || []).map(field => field.optionsAction)
    .filter(action => typeof action === "string" && action));
}

ipcMain.handle("launcher:setCheats", async (_event, gamePath, cheats) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");

  const moduleId = resolveModuleId(entry);
  if (!getModuleCheats(moduleId)) return true;
  const normalized = normalizeCheatsForModule(moduleId, cheats);
  if (!normalized) return true;
  entry.cheats = normalized;
  entry.updatedAt = Date.now();
  writeCheatsFile(entry.gameId, moduleId, normalized);
  saveGameRecord(entry);
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:getCheatsPatchStatus", async (_event, gamePath) => {
  const entry = loadGameHydrated(gamePath);
  if (!gamePath) return null;
  try {
    return await backendService.request(`game:${entry?.gameId || gamePath}`, "patcher", entry || { gamePath, importPath: gamePath }, "cheats", "status");
  } catch {
    return null;
  }
});

ipcMain.handle("launcher:patchCheatsIntoGame", async (_event, gamePath) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");

  return backendService.request(`game:${entry.gameId || gamePath}`, "patcher", entry, "cheats", "patch");
});

ipcMain.handle("launcher:unpatchCheatsFromGame", async (_event, gamePath) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");

  return backendService.request(`game:${entry.gameId || gamePath}`, "patcher", entry, "cheats", "unpatch");
});

ipcMain.handle("launcher:setGameLibVersion", async (_event, gamePath, depId, versionId) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");

  const moduleId = resolveModuleId(entry);
  const mod = Modules.getModule(moduleId);
  if (!mod?.libs?.catalog) throw new Error("Library patching is not supported for this module.");
  const dep = mod.libs.catalog.getDependency(depId);
  if (!dep) throw new Error("Unknown library dependency.");
  if (dep.engine && dep.engine !== moduleId) {
    throw new Error("Library dependency does not match this module.");
  }

  const nextVersion = typeof versionId === "string" ? versionId.trim() : "";
  if (nextVersion && !mod.libs.catalog.getVersion(depId, nextVersion)) {
    throw new Error("Unknown library version.");
  }

  const libVersions =
    entry.moduleData && typeof entry.moduleData === "object" && entry.moduleData.libVersions
      ? { ...entry.moduleData.libVersions }
      : {};
  if (nextVersion) libVersions[depId] = nextVersion;
  else delete libVersions[depId];

  updateEntryModuleData(entry, { libVersions });
  entry.updatedAt = Date.now();
  saveGameRecord(entry);
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:getLibsPatchStatus", async (_event, gamePath) => {
  const entry = loadGameHydrated(gamePath) || { gamePath, importPath: gamePath };
  return backendService.request(`game:${entry.gameId || gamePath}`, "patcher", entry, "libs", "status");
});

ipcMain.handle("launcher:patchLibs", async (_event, gamePath) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath) || { gamePath, importPath: gamePath };
  return backendService.request(`game:${entry.gameId || gamePath}`, "patcher", entry, "libs", "patch");
});

ipcMain.handle("launcher:unpatchLibs", async (_event, gamePath) => {
  const entry = findGameByPath(loadGamesHydrated({ persist: false }), gamePath) || { gamePath, importPath: gamePath };
  return backendService.request(`game:${entry.gameId || gamePath}`, "patcher", entry, "libs", "unpatch");
});

ipcMain.handle("launcher:pickSaveDir", async (_event, gamePath) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");
  if (!canOverrideSaveLocation(entry, Modules)) throw new Error("This runtime uses a fixed private save folder.");

  const defaultDir = entry.defaultSaveDir;

  const result = await dialog.showOpenDialog({
    title: defaultDir
      ? `Select save directory. Default is ${defaultDir}`
      : "Select save directory.",
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;

  const nextDir = result.filePaths[0];
  entry.saveDirOverride = nextDir;

  entry.updatedAt = Date.now();
  saveGameRecord(entry);
  cachedState = buildState(settings, games);
  broadcastState();
  return nextDir;
});

ipcMain.handle("launcher:resetSaveDir", async (_event, gamePath) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");
  if (!canOverrideSaveLocation(entry, Modules)) throw new Error("This runtime uses a fixed private save folder.");

  entry.saveDirOverride = null;
  entry.updatedAt = Date.now();
  saveGameRecord(entry);
  cachedState = buildState(settings, games);
  broadcastState();
  return true;
});

ipcMain.handle("launcher:getSaveInfo", async (_event, gamePath) => {
  const entry = loadGameHydrated(gamePath);
  if (!entry) throw new Error("Game not found in library.");
  return backendService.request(`game:${entry.gameId || gamePath}`, "saveInfo", entry, loadSettings());
});

ipcMain.handle("launcher:selectSaveLocation", async (_event, gamePath, directory) => {
  const settings = loadSettings();
  const games = loadGamesHydrated({ persist: false });
  const entry = findGameByPath(games, gamePath);
  if (!entry) throw new Error("Game not found in library");
  return backendService.request(`game:${entry.gameId || gamePath}`, "selectSaveLocation", entry, directory, settings);
});

ipcMain.handle("launcher:listSaveFiles", async (_event, gamePath) => {
  const { entry } = resolveSaveContext(gamePath);
  return backendService.request(`game:${entry.gameId || gamePath}`, "save", entry, "listFiles");
});

ipcMain.handle("launcher:importSaveDir", async (event, gamePath) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { saveDir, detected, entry } = resolveSaveContext(gamePath);

  const result = await dialog.showOpenDialog(win, {
    title: `Import save folder for ${detected.name}`,
    properties: ["openDirectory"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const srcDir = result.filePaths[0];

  const confirm = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: ["Cancel", "Import"],
    defaultId: 1,
    cancelId: 0,
    message: "Importing will overwrite any existing save files in the selected save directory.",
    detail: `From:\n${srcDir}\n\nTo:\n${saveDir}`
  });
  if (confirm.response !== 1) return null;

  await backendService.request(`game:${entry.gameId || gamePath}`, "save", entry, "runAction", "importSaveFolder", { directory: srcDir });
  return true;
});

ipcMain.handle("launcher:exportSaveDir", async (event, gamePath) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { detected, entry } = resolveSaveContext(gamePath);

  const result = await dialog.showOpenDialog(win, {
    title: `Export save folder for ${detected.name}`,
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const targetRoot = result.filePaths[0];

  const folderName = `${sanitizeFileSegment(detected.name)}_saves_${timestampForPath()}`;
  let outDir = path.join(targetRoot, folderName);
  let tries = 0;
  while (fs.existsSync(outDir) && tries < 50) {
    tries++;
    outDir = path.join(targetRoot, `${folderName}_${tries}`);
  }

  await backendService.request(`game:${entry.gameId || gamePath}`, "save", entry, "exportFolder", outDir);

  return outDir;
});

ipcMain.handle("launcher:importSaveFiles", async (event, gamePath) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { detected, entry } = resolveSaveContext(gamePath);
  const saveExtensions = listKnownSaveExtensions();

  const result = await dialog.showOpenDialog(win, {
    title: `Import save files for ${detected.name}`,
    properties: ["openFile", "multiSelections"],
    filters: saveExtensions.length
      ? [
          { name: "Save Files", extensions: saveExtensions },
          { name: "All Files", extensions: ["*"] }
        ]
      : [{ name: "All Files", extensions: ["*"] }]
  });
  if (result.canceled || result.filePaths.length === 0) return null;

  await backendService.request(`game:${entry.gameId || gamePath}`, "save", entry, "runAction", "importSaveFiles", { filePaths: result.filePaths });
  return true;
});

ipcMain.handle("launcher:readSaveJson", async (_event, gamePath, fileName) => {
  const { entry } = resolveSaveContext(gamePath);
  const { json } = await backendService.request(`game:${entry.gameId || gamePath}`, "save", entry, "runAction", "readSaveDocument", { fileName });
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
});

ipcMain.handle("launcher:writeSaveJson", async (_event, gamePath, fileName, nextJson, expectedHash) => {
  const { entry } = resolveSaveContext(gamePath);
  await backendService.request(`game:${entry.gameId || gamePath}`, "save", entry, "runAction", "writeSaveDocument", { fileName, json: nextJson, expectedHash });
  return true;
});

ipcMain.handle(
  "launcher:openSaveJsonInExternalEditor",
  async (_event, gamePath, fileName, jsonText) => {
    const { entry } = resolveSaveContext(gamePath);
    const externalPath = await backendService.request(`game:${entry.gameId || gamePath}`, "save", entry, "prepareExternalDocument", { fileName, json: String(jsonText ?? "") });
    const err = await shell.openPath(externalPath);
    if (err) throw new Error(err);
    return externalPath;
  }
);

ipcMain.handle("launcher:readExternalSaveJson", async (_event, gamePath, fileName) => {
  const { entry } = resolveSaveContext(gamePath);
  return backendService.request(`game:${entry.gameId || gamePath}`, "save", entry, "readExternalDocument", { fileName });
});

ipcMain.handle("launcher:revealInFinder", async (_event, targetPath) => {
  if (!targetPath) return false;
  await shell.showItemInFolder(targetPath);
  return true;
});

ipcMain.handle("launcher:openExternal", async (_event, url) => {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
  } catch {
    return false;
  }
  try {
    await shell.openExternal(trimmed);
    return true;
  } catch (e) {
    logger.error("[shell] openExternal failed", String(e?.message || e));
    return false;
  }
});

ipcMain.on("maclauncher:debug:openDevTools", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  openDevToolsForWindow(win, "ipc");
});

ipcMain.on("maclauncher:debug:focusWindow", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.show();
  win.focus();
});

ipcMain.on("maclauncher:debug:closeWindow", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.close();
});

ipcMain.on("maclauncher:game:reload", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.webContents.reloadIgnoringCache();
});

ipcMain.on("maclauncher:window:show", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.show();
});

ipcMain.on("maclauncher:window:hide", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.hide();
});

ipcMain.on("maclauncher:window:maximize", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.maximize();
});

ipcMain.on("maclauncher:window:minimize", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.minimize();
});

ipcMain.on("maclauncher:window:restore", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.restore();
});

ipcMain.on("maclauncher:window:moveTo", (event, x, y) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const nx = Number(x);
  const ny = Number(y);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
  win.setPosition(Math.round(nx), Math.round(ny));
});

ipcMain.on("maclauncher:window:resizeTo", (event, w, h, options) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const nw = Number(w);
  const nh = Number(h);
  if (!Number.isFinite(nw) || !Number.isFinite(nh)) return;
  const opts = options && typeof options === "object" ? options : null;
  const mode = opts?.mode === "outer" ? "outer" : "content";
  const nextW = Math.max(200, Math.round(nw));
  const nextH = Math.max(200, Math.round(nh));
  const wasResizable = win.isResizable();
  if (!wasResizable) win.setResizable(true);
  if (mode === "outer") {
    win.setSize(nextW, nextH);
  } else {
    win.setContentSize(nextW, nextH);
  }
  try {
    if (mode === "outer") {
      const [ow, oh] = win.getSize();
      if (ow !== nextW || oh !== nextH) {
        win.setContentSize(nextW, nextH);
      }
    } else {
      const [cw, ch] = win.getContentSize();
      if (cw !== nextW || ch !== nextH) {
        win.setSize(nextW, nextH);
      }
    }
  } catch {}
  if (!wasResizable) win.setResizable(false);
});

ipcMain.on("maclauncher:window:setAlwaysOnTop", (event, flag) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.setAlwaysOnTop(Boolean(flag));
});

ipcMain.on("maclauncher:window:setResizable", (event, flag) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.setResizable(Boolean(flag));
});

ipcMain.on("maclauncher:shell:openExternal", (_event, url) => {
  if (typeof url !== "string") return;

  try {
    const policy = gamePoliciesByWebContentsId.get(_event.sender.id);
    if (!policy?.allowExternal) {
      logger.warn(`[shell] blocked openExternal ${url}`);
      return;
    }
  } catch {
    logger.warn(`[shell] blocked openExternal ${url}`);
    return;
  }

  try {
    const u = new URL(url);
    if (!["http:", "https:", "mailto:", "file:"].includes(u.protocol)) {
      logger.warn(`[shell] blocked openExternal protocol ${u.protocol} ${url}`);
      return;
    }
  } catch {}

  shell.openExternal(url).catch(e => {
    logger.error("[shell] openExternal failed", String(e?.message || e));
  });
});

app.on("activate", () => {
  if (isChildGame || isSmoke || !cachedState) return;
  void ensureLauncherWindow().catch(error => logger.error("[launcher]", error.message));
});
// A drive connected while the launcher was in the background is found on return.
app.on("browser-window-focus", (_event, win) => {
  if (!isChildGame && cachedState && launcherWindows.has(win)) gameAvailability.focus();
  // Running apps change while the launcher is in the background.
  if (!isChildGame && cachedState && launcherWindows.has(win)) refreshModuleAppActions();
});
// Runtimes changed outside the launcher, such as an updated or removed
// CrossOver or a deleted translator folder, are read again on return. A
// changed inventory starts a new display revision in every backend lane.
app.on("did-become-active", () => {
  if (!isChildGame && cachedState && !runtimeInventoryReading) void readRuntimeInventory();
});
app.on("will-quit", () => {gameAvailability.close();graphicsShortcuts.dispose();});

app.on("window-all-closed", () => {
  app.quit();
});

app.whenReady().then(async () => {
  try {
    nativeTheme.themeSource = loadSettings().launcher.appearance;
    await init();
  } catch (e) {
    logger.error("Fatal error:", String(e?.stack || e));
    app.quit();
  }
});
