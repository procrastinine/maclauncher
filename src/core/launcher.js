const fs = require("node:fs");
const ReShade = require("../modules/shared/reshade");
const warnGraphics = require("../modules/shared/graphics-warning");
const os = require("node:os");
const path = require("node:path");
const Modules = require("../modules/registry");
const GameData = require("../modules/shared/game-data");
const AppBundle = require("../modules/shared/runtime/app-bundle");
const LaunchScript = require("../modules/shared/runtime/launch-script");
const LaunchArguments = require("../modules/shared/runtime/launch-arguments");
const GameStore = require("./game-store");
const NetworkAccess = require("./network-access");
const LibraryState = require("./library-state");
const { pickRuntimeId } = require("./runtime-utils");
const { canLaunchEntry, hostRequirement, resolveRuntimeSupportForEntry } = require("./launch-capability");
const { mergeDetectedEntry, detectedNativeRuntime } = require("./launch-utils");
const { hydrateGameSaveLocations, saveDirectoryForEntry, isManagedSaveDirectory } = require("./save-locations");
const { createRuntimeSettingsStore, resolveRuntimeSettingsSchema } = require("./runtime-settings");
const { createProcessLauncher } = require("./processes");
const Rosetta = require("../modules/shared/runtime/rosetta");
const { readJsonObject, readJsonDocument, writeJsonAtomic } = require("./json-files");
const { createSaveService } = require("./save-service");
const { automaticRuntimeVersion, prepareForLaunch, listRuntimeManagers } = require("./runtime-preparation");
const { coordinatorFor } = require("./runtime-coordinator");
const { instrumentRuntimeManagers, withRuntimeCoordinator, withRuntimeUseScope, withRuntimeMutation, createRuntimeUseScope } = require("./coordinated-runtime-managers");
const { mergeSettingsChanges, withoutClearedDefaults } = require("./settings-merge");
const AppMaintenance = require("../modules/shared/runtime/app-maintenance");
const SteamApi = require("../modules/shared/runtime/steamworks/automatic");
const SteamClient = require("../modules/shared/runtime/steamworks/installed-client");
const SteamClientStart = require("../modules/shared/runtime/steamworks/client-start");
const { attemptSteam } = require("../modules/shared/runtime/steamworks/attempt");
const Installers = require("../modules/shared/installers");
const { prepareModuleInput, applyInputChanges } = require("../modules/shared/writable-input");
const { applySaveIdentity } = require("./save-identity");
const { CURRENT_SETTINGS_MIGRATION, VULKAN_SETTING_MIGRATION } = require("./data-migration-ids");
const { isAbortError } = require("../modules/shared/runtime/download-utils");
const { afterProcessStop, waitForProcessStop } = require("./process-lifecycle");
const GameAvailability = require("./game-availability");

const isRecord = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
// Actions that change only the library record and never read the game's files.
const RECORD_ACTIONS = new Set(["setGameNotes", "setGameLaunchArguments", "setGameTranslatorEnvironment", "setGameNetworkAccess", "setGameSteamClientStart"]);
const defaultUserDataDir = () => path.join(os.homedir(), "Library", "Application Support", "maclauncher");

function resolveModuleId(entry) {
  const moduleId = typeof entry?.moduleId === "string" ? entry.moduleId.trim() : "";
  const engine = typeof entry?.engine === "string" ? entry.engine.trim() : "";
  if ((moduleId === "web" || moduleId === "unknown") && engine && engine !== moduleId) return engine;
  return moduleId || engine || "unknown";
}

function resolveHostedRuntimeInfo(info) {
  const hosted = info?.runtime?.hosted;
  if (typeof hosted === "string") return hosted.trim() ? { id: hosted.trim() } : null;
  return isRecord(hosted) && typeof hosted.id === "string" && hosted.id.trim()
    ? { ...hosted, id: hosted.id.trim() } : null;
}

function resolveNativeLaunchPath(entry) {
  for (const value of [entry?.nativeAppPath, entry?.gamePath]) {
    if (typeof value !== "string") continue;
    try {
      if (fs.statSync(value).isDirectory() && (value.toLowerCase().endsWith(".app") || AppBundle.inspectApplicationBundle(value))) return value;
    } catch {}
  }
  return null;
}

function resolveModuleSettings(settings, moduleId) {
  return isRecord(settings?.modules?.[moduleId]) ? settings.modules[moduleId] : {};
}

/** Shared application services. No Electron dependency, UI creation, or implicit downloads. */
function createLauncher({
  userDataDir = defaultUserDataDir(), registry = Modules, logger = console, ui,
  app, processOptions = {}, spawn, launchHosted, onEntryChange, onSessionEvent, onRuntimeStateChange,
  writeCheatsFile: writeCheatsOverride, isGameRunning, downloads, onPreparationChange, confirmRuntimeInstall,
  rosetta = Rosetta, onToolLaunch, onToolProcessSpawn, onGameProcessSpawn, runtimeCoordinator, steamApiService = SteamApi.prepareAutomaticLaunch,
  steamClientService = SteamClient.prepareNativeLaunch, steamClientStart = SteamClientStart.ensureClient,
  inputPreparation = Installers.prepareInput, getRuntimeManagerState
} = {}) {
  userDataDir = path.resolve(userDataDir);
  const preparationProgress = require("./progress-reporter").createProgressReporter(onPreparationChange);
  // A notice of the current Play stays under each later status until its preparation ends.
  const preparationNotices = new Map(), latestPreparation = new Map();
  const reportPreparation = state => {
    if (state.phase === "done") { preparationNotices.delete(state.gamePath); latestPreparation.delete(state.gamePath); }
    else latestPreparation.set(state.gamePath, state);
    const notice = state.phase !== "done" && preparationNotices.get(state.gamePath)?.join(" ");
    preparationProgress.report(state.gamePath, notice ? { ...state, notice } : state);
  };
  const notePreparation = (gamePath, line) => {
    const lines = preparationNotices.get(gamePath) || [];
    if (!lines.includes(line)) preparationNotices.set(gamePath, [...lines, line]);
    reportPreparation(latestPreparation.get(gamePath) || { gamePath, phase: "check", label: "Starting game…" });
  };
  runtimeCoordinator ||= coordinatorFor(userDataDir).client();
  const gameLifecycle = require("./game-lifecycle").createGameLifecycle({ userDataDir, coordinator: runtimeCoordinator });
  let runtimeManagers;
  function managedRuntimes() {
    if (!runtimeManagers) { runtimeManagers = listRuntimeManagers(registry); instrumentRuntimeManagers(runtimeManagers); }
    return runtimeManagers;
  }
  const runtimeSettingsStore = createRuntimeSettingsStore({ userDataDir });
  const processes = createProcessLauncher({ spawn, rosetta });
  const activeRuns = new Map();
  const pendingLaunches = new Map();
  const activeSaveRoots = new Map();
  function saveIdentity(entry, runtimeId = entry.runtimeId) {
    const directory = saveDirectoryForEntry(entry, registry, runtimeId);
    if (typeof directory !== "string" || !path.isAbsolute(directory)) return null;
    try { return fs.realpathSync(directory); } catch { return path.resolve(directory); }
  }
  const saveService = createSaveService({ userDataDir, registry,
    isGameRunning: entry => {
      if (isGameRunning?.(entry) || activeRuns.get(entry.gameId || entry.gamePath)) return true;
      const root = saveIdentity(entry);
      return root && [...activeSaveRoots.keys()].some(active => active === root || active.startsWith(root + path.sep) || root.startsWith(active + path.sep));
    } });
  const spawnDetachedChecked = (cmd, args, options, needsRosetta, context) => {
    const launch = { ...options, ...processOptions };
    // CLI output defaults must preserve runtime-owned pipes and numbered descriptors.
    if (Array.isArray(options?.stdio)) launch.stdio = options.stdio;
    return processes.spawnDetachedChecked(cmd, args, launch, needsRosetta, context);
  };

  function loadSettings() {
    let document;
    try { document = readJsonDocument(path.join(userDataDir, "settings.json")) || {}; }
    catch (error) { logger?.warn?.("[settings] Stored settings could not be read:", error.message); }
    let raw = document?.dataMigrations?.[CURRENT_SETTINGS_MIGRATION]?.complete === true ? document
      : document ? require("./backcompat/settings-conversions").migrateLegacySettings(document, {
      userDataDir, registry, logger,
      commitSettings: (before, next) => coordinatorFor(userDataDir).client().applySettings(before, next)
    }) : {};
    if (document && raw?.dataMigrations?.[VULKAN_SETTING_MIGRATION]?.complete !== true)
      raw = require("./backcompat/vulkan-setting").migrateSettings(raw, { userDataDir,
        commitSettings: (before, next) => coordinatorFor(userDataDir).client().applySettings(before, next) });
    const modules = isRecord(raw.modules) ? { ...raw.modules } : {};
    for (const info of registry.listModules()) {
      modules[info.id] = {
        ...(isRecord(info.settingsDefaults) ? info.settingsDefaults : {}),
        ...(isRecord(modules[info.id]) ? modules[info.id] : {})
      };
    }
    const launcher = isRecord(raw.launcher) ? raw.launcher : {};
    return {
      modules,
      runtimes: isRecord(raw.runtimes) ? withoutClearedDefaults(raw.runtimes) : {},
      launcher: {
        showIcons: true, showNonDefaultTags: true, ...launcher, networkAccess: launcher.networkAccess === true,
        startSteamClient: SteamClientStart.startPreference(launcher.startSteamClient),
        library: LibraryState.normalizeLibraryState(launcher.library)
      }
    };
  }

  function resolveModuleNativeLaunchPath(entry, mod) {
    return typeof mod?.resolveNativeLaunchPath === "function"
      ? mod.resolveNativeLaunchPath(entry, { resolveNativeLaunchPath, app, fs, path, userDataDir })
      : resolveNativeLaunchPath(entry);
  }

  function resolveDefaultRuntimeForModule(mod, info, moduleSettings, settings, entry) {
    const configured = typeof moduleSettings?.defaultRuntime === "string"
      ? moduleSettings.defaultRuntime.trim().toLowerCase() : "";
    if (configured) return configured;
    const preferred = typeof mod?.resolveDefaultRuntime === "function"
      ? mod.resolveDefaultRuntime(entry, moduleSettings, { app, userDataDir, settings, getRuntimeManagerState }) : null;
    return String(preferred || info.runtime?.default || resolveHostedRuntimeInfo(info)?.id || "")
      .trim().toLowerCase();
  }

  // Display effective defaults without persisting automatic choices as overrides.
  function getResolvedModuleSettings(settings = loadSettings()) {
    const modules = { ...settings.modules };
    for (const info of registry.listModules()) {
      const mod = registry.getModule(info.id);
      if (typeof mod?.resolveDefaultRuntime !== "function") continue;
      const moduleSettings = resolveModuleSettings(settings, info.id);
      modules[info.id] = { ...moduleSettings,
        defaultRuntime: resolveDefaultRuntimeForModule(mod, info, moduleSettings, settings) };
    }
    return modules;
  }

  function resolveRuntimeForEntry(requested, mod, info, entry, moduleSettings, settings, { strict = false } = {}) {
    const normalized = typeof requested === "string" ? requested.trim().toLowerCase() : "";
    const context = { app, userDataDir, settings };
    const supported = resolveRuntimeSupportForEntry(mod, info, entry, moduleSettings, context);
    if (strict && normalized && !supported.includes(normalized)) {
      throw new Error(`Runtime ${normalized} is not supported for ${info.label || info.id}. Supported: ${supported.join(", ")}`);
    }
    const nativePath = resolveModuleNativeLaunchPath(entry, mod);
    if (strict && normalized === "native" && !nativePath) throw new Error("Native app bundle not found.");
    if (strict && normalized && typeof mod?.canLaunchRuntime === "function" &&
        !mod.canLaunchRuntime(normalized, entry, moduleSettings, context)) {
      throw new Error(`Runtime ${normalized} cannot launch this game. Check its runtime and content configuration.`);
    }
    if (strict && normalized) return normalized;
    // Keep an explicit provider choice visible even when its input is no longer
    // applicable. Execution still goes through the strict capability checks.
    if (normalized && mod?.getRuntimeProvider?.(normalized)) return normalized;
    const defaultRuntime = normalized && supported.includes(normalized) &&
      (normalized !== "native" || nativePath)
      ? String(moduleSettings.defaultRuntime || info.runtime?.default ||
          resolveHostedRuntimeInfo(info)?.id || "").trim().toLowerCase()
      : resolveDefaultRuntimeForModule(mod, info, moduleSettings, settings, entry);
    const canLaunch = runtimeId => canLaunchEntry({ mod, info, entry, runtimeId, moduleSettings, context });
    const engineCanLaunch = supported.some(id => !info.runtime?.entries?.[id]?.runtimeProvider && canLaunch(id));
    // A detected engine keeps its tools and identity even when playback needs
    // a shared provider. Provider order supplies the first compatible fallback.
    const automaticSupported = supported.filter(id => !engineCanLaunch || !info.runtime?.entries?.[id]?.runtimeProvider ||
      id === defaultRuntime || id === info.runtime?.default || id === moduleSettings.defaultRuntime || id === normalized);
    return pickRuntimeId({
      requestedRuntime: !engineCanLaunch && !canLaunch(normalized) ? null : requested,
      supported: automaticSupported, defaultRuntime, nativePath,
      canLaunchRuntime: mod?.canLaunchRuntime, entry, moduleSettings, context
    });
  }

  // The checks behind a library row that may read the game's files: the
  // effective runtime, the runtimes that apply, whether the game can launch
  // and whether its save folder is launcher storage. The launcher process has
  // a backend worker run them, so a slow drive never blocks the interface. A
  // game whose files are unavailable is checked from its record.
  // A runtime this Mac can never run, or a game type left with none, names the requirement.
  function hostRuntimeReason(info, runtimeId) {
    const unavailable = info?.runtime?.unavailableHere || {};
    return unavailable[runtimeId] || (!(info?.runtime?.supported || []).length ? Object.values(unavailable)[0] : null) || null;
  }

  function resolveEntryRuntimeId(entry, settings = loadSettings()) {
    const moduleId = resolveModuleId(entry), mod = registry.getModule(moduleId), info = registry.getModuleInfo(moduleId);
    const moduleSettings = settings?.modules?.[moduleId] || {};
    const raw = typeof entry.runtimeId === "string" && entry.runtimeId.trim() ? entry.runtimeId : null;
    const requested = raw && typeof mod?.normalizeRuntimeId === "function" ? mod.normalizeRuntimeId(raw) : raw;
    const context = { ...entry, moduleId, moduleData: isRecord(entry.moduleData) ? { ...entry.moduleData } : {},
      runtimeData: isRecord(entry.runtimeData) ? { ...entry.runtimeData } : {} };
    return resolveRuntimeForEntry(requested, mod, info, context, moduleSettings, settings);
  }

  function resolveEntryChecks(entry, settings = loadSettings(), { availability = null, getRuntimeManagerState: states = getRuntimeManagerState } = {}) {
    const moduleId = resolveModuleId(entry), mod = registry.getModule(moduleId), info = registry.getModuleInfo(moduleId);
    const moduleSettings = settings?.modules?.[moduleId] || {};
    const raw = typeof entry.runtimeId === "string" && entry.runtimeId.trim() ? entry.runtimeId : null;
    const requested = raw && typeof mod?.normalizeRuntimeId === "function" ? mod.normalizeRuntimeId(raw) : raw;
    const context = { ...entry, moduleId, moduleData: isRecord(entry.moduleData) ? { ...entry.moduleData } : {},
      runtimeData: isRecord(entry.runtimeData) ? { ...entry.runtimeData } : {}, ...(availability ? { availability } : {}) };
    const runtimeId = resolveEntryRuntimeId(context, settings);
    const supports = mod?.getRuntimeProvider?.(runtimeId)?.supports || {};
    const saveLocationOverride = (supports.saveLocationOverride ?? info?.supports?.saveLocationOverride) !== false;
    const defaultSaveDir = typeof entry.defaultSaveDir === "string" && entry.defaultSaveDir ? entry.defaultSaveDir : null;
    const launch = canLaunchEntry({ mod, info, entry: context, runtimeId, moduleSettings, context: { app, userDataDir, settings } });
    // A runtime whose selected version measurably refuses the graphics layer
    // leaves the game's Graphics section out. Unknown counts as attachable.
    let graphicsLayer = true;
    try { graphicsLayer = mod?.getRuntimeProvider?.(runtimeId)?.graphicsLayer?.(context, { app, userDataDir, settings }) !== false; } catch {}
    return { runtimeId, ...(graphicsLayer ? {} : { graphicsLayer: false }),
      runtimeSupport: resolveRuntimeSupportForEntry(mod, info, context, moduleSettings, { app, userDataDir, settings, getRuntimeManagerState: states }),
      launch,
      launchRequirement: hostRequirement(mod)?.message || (!launch && hostRuntimeReason(info, requested || runtimeId)) || null,
      managedSaveDir: isManagedSaveDirectory((saveLocationOverride && entry.saveDirOverride) || defaultSaveDir, userDataDir) };
  }

  function getModuleCheats(moduleId) {
    const cheats = registry.getModule(moduleId)?.cheats;
    return registry.getModuleInfo(moduleId)?.supports?.cheats && typeof cheats?.normalize === "function"
      ? cheats : null;
  }
  function normalizeCheatsForModule(moduleId, value) {
    return getModuleCheats(moduleId)?.normalize(value) || null;
  }
  function writeCheatsFile(gameId, moduleId, value) {
    if (writeCheatsOverride) return writeCheatsOverride(gameId, moduleId, value);
    const cheats = normalizeCheatsForModule(moduleId, value);
    if (!cheats || !gameId) return null;
    const filePath = GameData.resolveGameCheatsPath(userDataDir, gameId);
    // Avoid waking watchers when the stored settings have not changed. A
    // stored file that cannot be read now stays for the game to read.
    let stored;
    try { stored = readJsonDocument(filePath); } catch { return filePath; }
    if (JSON.stringify(stored) !== JSON.stringify(cheats)) writeJsonAtomic(filePath, cheats);
    return filePath;
  }
  function resolveToolsButtonVisible(entry, settings) {
    const moduleId = resolveModuleId(entry);
    if (!getModuleCheats(moduleId)) return false;
    const override = entry.moduleData?.toolsButtonVisibleOverride;
    const defaultValue = resolveModuleSettings(settings, moduleId).toolsButtonVisible;
    return typeof override === "boolean" ? override : defaultValue !== false;
  }

  function persistEntry(entry) {
    const current = GameStore.readGameRecord(userDataDir, entry.gameId);
    if (JSON.stringify(current) === JSON.stringify(entry)) return null;
    return GameStore.writeGameRecord(userDataDir, entry);
  }

  function getLaunchContext(entry, settings = loadSettings(), options = {}) {
    const moduleId = resolveModuleId(entry);
    const mod = registry.getModule(moduleId);
    const info = registry.getModuleInfo(moduleId);
    const runtimeId = options.runtimeId || entry.runtimeId;
    const context = {
      settings, moduleSettings: resolveModuleSettings(settings, moduleId), userDataDir, logger, ui, app,
      signal: options.signal,
      downloads: typeof downloads === "function" ? downloads() : downloads,
      autoInstallRuntime: options.autoInstallRuntime === true,
      // A download declined earlier in this Play is not offered again.
      confirmRuntimeInstall: typeof confirmRuntimeInstall === "function"
        ? plan => options.declinedChoices?.has(`download:${plan?.managerId}`) ? Promise.resolve(false) : confirmRuntimeInstall(plan, entry, {signal: options.signal}) : undefined,
      ...(options.declinedChoices ? { declinedChoices: options.declinedChoices } : {}),
      toolsButtonVisible: options.toolsButtonVisible ?? resolveToolsButtonVisible(entry, settings),
      cheatsFilePath: options.cheatsFilePath ?? writeCheatsFile(entry.gameId, moduleId, entry.cheats),
      runtimeId,
      moduleLaunchOptions: options.moduleOptions,
      isGameRunning: () => Boolean(isGameRunning?.(entry) || activeRuns.get(entry.gameId || entry.gamePath)),
      onProgress: state => {
        options.onProgress?.(state);
        if (options.reportPreparation === true) reportPreparation({ gamePath: entry.gamePath, ...state });
      },
      assertSaveWriteAllowed: () => saveService.assertWriteAllowed(entry),
      snapshotSaves: payload => saveService.createSnapshot(entry, payload),
      runtimeSettings: options.runtimeSettings ?? runtimeSettingsStore.resolveForEntry(entry, settings, info, runtimeId),
      ...(options.runtimeSettings != null ? { runtimeSettingsOverrides: options.runtimeSettingsOverrides ?? options.runtimeSettings } : {}),
      onEntryChange: patch => {
        if (typeof patch === "function") patch = patch(entry);
        for (const key of ["contentRootDir", "defaultSaveDir", "moduleData", "runtimeData"]) {
          if (Object.hasOwn(patch || {}, key)) entry[key] = patch[key];
        }
        if (onEntryChange) onEntryChange(entry, patch);
        else if (entry.gameId) {
          const stored = GameStore.readGameRecord(userDataDir, entry.gameId);
          if (stored) {
            for (const key of ["contentRootDir", "defaultSaveDir", "moduleData", "runtimeData"]) {
              if (Object.hasOwn(patch || {}, key)) stored[key] = patch[key];
            }
            persistEntry(stored);
          }
        }
      },
      // A running session's own output for launcher views, such as a picker
      // list that the session's process supplies.
      emitSessionEvent: event => onSessionEvent?.(entry, event),
      onRuntimeStateChange,
      onToolProcessSpawn: async (child, options) => {
        // Register temporary ownership before an asynchronous reservation bind,
        // so shutdown can see a helper as soon as the module has spawned it.
        const identity = Object.fromEntries(Object.entries({ gameId: entry.gameId, moduleId, runtimeId })
          .filter(([, value]) => typeof value === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(value)));
        await onToolProcessSpawn?.(child, options, identity);
        await gameLifecycle.bindProcess(child);
      }
    };
    context.networkAllowed = NetworkAccess.allowedForEntry(entry, settings, info, runtimeId);
    context.runtimeSettings = { ...context.runtimeSettings, networkIsolation: !context.networkAllowed };
    context.gameArguments = options.gameEffects === true
      ? (options.gameArguments != null ? LaunchArguments.validate(options.gameArguments)
        : LaunchArguments.parse(entry.launchArguments || "")) : [];
    context.resolveRuntimeArguments = async launch => LaunchArguments.validate(
      options.gameEffects === true && typeof mod?.resolveRuntimeArguments === "function"
        ? await mod.resolveRuntimeArguments(entry, context, launch) : launch.arguments);
    context.resolveRuntimeSettings = async launch => {
      const value = options.gameEffects === true && typeof mod?.resolveRuntimeSettings === "function"
        ? await mod.resolveRuntimeSettings(entry, context, launch) : launch.settings;
      if (!isRecord(value)) throw new Error("Runtime settings must be an object.");
      return { ...value };
    };
    const graphicsDiagnostics = Object.fromEntries(["diagnostics", "capture", "gpuTiming", "trace"]
      .filter(key => typeof options.graphicsDiagnostics?.[key] === "boolean")
      .map(key => [key, options.graphicsDiagnostics[key]]));
    let gameEffects, preparedGraphics, graphicsProcessBound = false, graphicsAttachment;
    const graphicsPreparation=options.graphicsPreparation||require('./graphics-preparation').createGraphicsPreparation();
    // Only library ids can name a stored record; other launch identities have none.
    const latestGraphicsRecord=()=>typeof entry.gameId==='string'&&/^[0-9A-Za-z_-]+$/.test(entry.gameId)?GameStore.readGameRecord(userDataDir,entry.gameId):null;
    let storedGraphicsSelection=require('./graphics-preparation').selection(latestGraphicsRecord(),{}),graphicsRequestRevision=0;
    context.bindGameEffectsProcess = child => {
      if (!preparedGraphics || graphicsProcessBound || !Number.isSafeInteger(child?.pid) || child.pid < 1) return;
      graphicsProcessBound = true;
      try { ReShade.bindLaunchProcess(entry, child.pid, {userDataDir}); }
      catch (error) { warnGraphics(logger, "Graphics live controls are unavailable for this launch.", error.message); }
    };
    const prepareGameEffects = graphicsArchitecture => options.gameEffects === true
      ? (async () => {
        for(;;){const request=graphicsPreparation.snapshot();try{
        const {selection}=require('./graphics-preparation'),before=selection(entry,context.settings),stored=latestGraphicsRecord();
        const storedSelection=selection(stored,{}),refresh=request.revision!==graphicsRequestRevision||storedSelection!==storedGraphicsSelection;
        if(stored){if(refresh){if(Object.hasOwn(stored,'effects'))entry.effects=stored.effects;else delete entry.effects;}context.settings=loadSettings();}
        storedGraphicsSelection=storedSelection;graphicsRequestRevision=request.revision;
        const settingsSelection=JSON.stringify(context.settings.runtimes||{});
        const selected=selection(entry,context.settings);
        const graphicsSignal=options.signal?AbortSignal.any([options.signal,request.signal]):request.signal;
        if(selected!==before&&typeof context.refreshGraphicsPreparation==='function')await context.refreshGraphicsPreparation({signal:graphicsSignal});
        graphicsSignal.throwIfAborted();
        preparedGraphics = undefined;
        delete context.graphicsPreparationFailure;
        const diagnosticRequest = (graphicsDiagnostics.diagnostics ?? process.env.MACLAUNCHER_RESHADE_DIAGNOSTICS === "1") &&
          ((graphicsDiagnostics.capture ?? process.env.MACLAUNCHER_RESHADE_CAPTURE === "1") ||
            (graphicsDiagnostics.gpuTiming ?? process.env.MACLAUNCHER_RESHADE_GPU_TIMING === "1"));
        const processorNeeded = ReShade.executionRequirements(context.effectsEntry || entry, {diagnostics: diagnosticRequest}).needed.processor;
        const graphicsHost = info.runtime?.entries?.[runtimeId]?.graphicsHost || null;
        const LiveResources = require("../modules/shared/reshade/live-resources");
        if (!processorNeeded && !LiveResources.supportsHost(graphicsHost)) return {};
        const graphicsRoot = options.graphicsRuntimeRoot || (options.presentationLibrary ? path.dirname(options.presentationLibrary) : undefined);
        if (!processorNeeded && !LiveResources.supported(graphicsRoot || ReShade.runtimeRoot(app), graphicsHost)) return {};
        if (!Object.hasOwn(context, "graphicsInputs")) context.graphicsInputs = await mod?.resolveGraphicsInputs?.(entry, context) || null;
        context.graphicsInputs = require("../modules/shared/runtime/native-graphics-inputs").withInputs(entry, {
          runtimeId, graphicsInputs: context.graphicsInputs,
          declaredArchitecture: info.runtime?.entries?.[runtimeId]?.graphicsArchitecture });
        if (graphicsArchitecture) context.graphicsInputs = {...context.graphicsInputs, architecture: graphicsArchitecture};
        const environment = await ReShade.prepare(context.effectsEntry || entry, { userDataDir, app, signal: graphicsSignal, runtimeId, logger, settings:context.settings,
        downloads:context.downloads,confirmRuntimeInstall:context.confirmRuntimeInstall,onRuntimeStateChange:context.onRuntimeStateChange,
        ...(graphicsRoot ? { root: fs.realpathSync(graphicsRoot) } : {}), ...graphicsDiagnostics,
        graphicsInputs: context.graphicsInputs, translatorPlan: context.translatorPlan,
        graphicsArchitecture: context.graphicsInputs?.architecture || info.runtime?.entries?.[runtimeId]?.graphicsArchitecture,
        // A runtime whose own process submits frames through the library, such
        // as a window capture session, keeps the capabilities of its host.
        explicitHost: info.runtime?.entries?.[runtimeId]?.graphicsHost === "explicit" || info.runtime?.entries?.[runtimeId]?.explicitFrames === true,
        graphicsHost,
        useModel: version => options.runtimeUseScope?.useRuntime({ managerId: "graphics-models", version }),
        useRuntime: identity => options.runtimeUseScope?.useRuntime(identity) });
        // Component development can pair a checked processor with a separately
        // verified asset root. Preparation and the final merge remain shared.
        if (environment.DYLD_INSERT_LIBRARIES && options.presentationLibrary) {
          const library = fs.realpathSync(options.presentationLibrary);
          if (!fs.statSync(library).isFile()) throw new Error("The graphics processor must be a regular file.");
          const MachO = require("../modules/shared/runtime/macho-load-commands");
          MachO.assertSystemLibraryClosure(MachO.readMachOLoadCommands(library, { architecture: process.arch }),
            { fileType: 6, maximumMacOS: require("../modules/shared/runtime/bundled-native").systemVersionSync() });
          environment.DYLD_INSERT_LIBRARIES = library;
        }
        const current=latestGraphicsRecord();
        if(!graphicsPreparation.isCurrent(request)||selection(current,{})!==storedSelection||current&&JSON.stringify(loadSettings().runtimes||{})!==settingsSelection){if(graphicsPreparation.isCurrent(request))graphicsPreparation.invalidate();continue;}
        if (environment.DYLD_INSERT_LIBRARIES) preparedGraphics = environment;
        return environment;
        }catch(error){if(!options.signal?.aborted&&!graphicsPreparation.isCurrent(request))continue;throw error;}}
      })().catch(error => {
        if (options.signal?.aborted || isAbortError(error)) throw error;
        // Graphics preparation is additive. A missing shader, provider or
        // allocation must not prevent the original game from starting.
        context.graphicsPreparationFailure = {reason: error?.message || String(error)};
        warnGraphics(logger, "Graphics processing could not be prepared. Starting with the game's original rendering.",
          context.graphicsPreparationFailure.reason);
        return {};
      }) : Promise.resolve({});
    context.invalidateGraphicsPreparation=()=>graphicsProcessBound?false:graphicsPreparation.invalidate();
    let graphicsProcessArchitecture;
    context.getGameEffectsEnvironment = ({needsRosetta} = {}) => {
      if (graphicsAttachment?.available === false) return Promise.resolve({});
      if (needsRosetta === true && graphicsProcessArchitecture !== "x86_64") {
        // Scripts can select their real executable after an initial inspection.
        // Complete earlier preparation before replacing its unused publication.
        const previous = gameEffects;graphicsProcessArchitecture = "x86_64";
        gameEffects = (async () => {
          if (previous) await previous.catch(() => {});
          if (graphicsProcessBound) throw new Error("The running graphics process cannot change architecture.");
          return prepareGameEffects("x86_64");
        })();
      }
      return gameEffects ||= prepareGameEffects(graphicsProcessArchitecture);
    };
    context.applyGameEnvironment = async (base, { gameArguments = true, needsRosetta } = {}) => {
      const environment = ReShade.mergeEnvironment(base || process.env, await context.getGameEffectsEnvironment({needsRosetta}));
      if (options.gameEffects === true && gameArguments !== false && context.gameArguments.length)
        environment.MACLAUNCHER_GAME_ARGUMENTS = JSON.stringify(context.gameArguments);
      else delete environment.MACLAUNCHER_GAME_ARGUMENTS;
      return environment;
    };
    // A game whose code signature refuses the shared processor runs from a
    // private, re-signed copy while its plan needs processing. Every other
    // launch runs the original, and a copy it no longer needs is removed.
    let applicationCopy = null;
    const copyDirectory = typeof entry.gameId === "string" && /^[0-9A-Za-z_-]+$/.test(entry.gameId)
      ? path.join(GameData.resolveGameDir(userDataDir, entry.gameId), "effects", "app-copy") : null;
    context.launchedPath = file => applicationCopy ? applicationCopy.map(file) : file;
    const releaseCopy = target => {
      if (!copyDirectory || applicationCopy || typeof target !== "string" || context.isGameRunning()) return;
      const NativeApplication = require("../modules/shared/native-application");
      void NativeApplication.releaseCopy(copyDirectory, NativeApplication.copyUnit(target))
        .catch(error => warnGraphics(logger, "The private graphics copy could not be removed.", error.message));
    };
    const preflightGameGraphics = async (command, args, spawnOptions) => {
      const {graphicsExecutable, graphicsUnavailable, graphicsInProcess, ...nativeOptions} = spawnOptions || {};
      const target = Object.hasOwn(spawnOptions || {}, "graphicsExecutable") ? graphicsExecutable : command;
      const original = {command, args, options: nativeOptions};
      const Injection = require("../modules/shared/runtime/native-injection");
      if (graphicsAttachment?.available === false)
        return {...original, options: {...nativeOptions, env: Injection.withoutGraphics(nativeOptions.env, preparedGraphics)}};
      if (graphicsProcessBound || target === null) return original;
      // A runtime that loads the layer inside the game's process itself needs
      // neither the DYLD route nor a private copy.
      if (graphicsInProcess === true) {releaseCopy(target);return original;}
      const processing = ReShade.executionRequirements(context.effectsEntry || entry).needed.processor;
      if (!preparedGraphics?.DYLD_INSERT_LIBRARIES) {if (!processing) releaseCopy(target);return original;}
      const libraries = preparedGraphics.DYLD_INSERT_LIBRARIES.split(path.delimiter).filter(Boolean);
      // A runtime that measured its game process refusing the layer says so;
      // a private copy of the program it starts cannot change that.
      const refused = typeof graphicsUnavailable === "string" && graphicsUnavailable;
      let checked = refused ? {available: false, reason: graphicsUnavailable} : await Injection.preflight(target, libraries, {signal: context.signal});
      if (checked.available !== false) {if (checked.available || !processing) releaseCopy(target);return original;}
      if (!refused && processing && copyDirectory && typeof target === "string" && fs.statSync(target, {throwIfNoEntry: false})?.isFile()) {
        try {
          const NativeApplication = require("../modules/shared/native-application"), unit = NativeApplication.copyUnit(target);
          const prepared = await NativeApplication.prepareCopy({unit, directory: copyDirectory, signal: context.signal,
            executables: async () => [...new Set([path.resolve(target), ...await Injection.blockingExecutables(unit, libraries, {signal: context.signal})])]});
          const copied = await Injection.preflight(prepared.map(target), libraries, {signal: context.signal});
          if (copied.available !== false) {
            applicationCopy = prepared;
            if (prepared.droppedEntitlements.length) logger?.info?.("[graphics] The private copy leaves out restricted entitlements: " + prepared.droppedEntitlements.join(", "));
            return prepared.launch(original);
          }
          checked = copied;
        } catch (error) {
          if (context.signal?.aborted || isAbortError(error)) throw error;
          checked = {available: false, reason: checked.reason + " A private copy for graphics could not be used: " + (error?.message || String(error))};
        }
      } else if (!processing || refused) releaseCopy(target);
      graphicsAttachment = checked;
      try { require("../modules/shared/reshade/launch-binding").attachmentUnavailable(entry, checked.reason, {userDataDir}); }
      catch (error) { warnGraphics(logger, "Graphics attachment status could not be recorded.", error.message); }
      if (processing) {
        context.graphicsPreparationFailure = {reason: checked.reason};
        warnGraphics(logger, "Graphics processing is unavailable. Starting with the game's original rendering.", checked.reason);
      }
      return {...original, options: {...nativeOptions, env: Injection.withoutGraphics(nativeOptions.env, preparedGraphics)}};
    };
    // The game's own Steam API can request client startup during Play.
    // The default asks before Steam starts; declining still launches the game.
    // A consent earlier in this Play can already include the start.
    // A Steam client that cannot be found or started leaves the game to start without it.
    const ensureSteamClient = async required => {
      if (!required || !options.launchNotices || !SteamClientStart.clientStartEnabled(entry, settings)) return;
      const report = label => reportPreparation({ gamePath: entry.gamePath, phase: "launch", label });
      const started = await attemptSteam(() => steamClientStart({ signal: context.signal, logger, report,
        mode: SteamClientStart.playStartPreference(SteamClientStart.clientStartPreference(entry, settings), context.grants),
        confirmRuntimeInstall: context.confirmRuntimeInstall }), { context, label: "the Steam client" });
      if (started?.notice) options.launchNotices.push(started.notice);
      if (started?.started) report("Starting game…");
    };
    // The game's own Steam API reaches a running Steam client through local
    // IPC, which network isolation permits for this game's processes.
    const usesSteamClient = async required => {
      if (required) context.steamClientConnection = true;
      await ensureSteamClient(required);
    };
    context.useSteamClient = usesSteamClient;
    context.prepareSteamApi = async (request, { baseEnvironment = process.env } = {}) => {
      const prepared = await steamApiService({
        ...request,
        ownedDirectory: request?.ownedDirectory || path.join(GameData.resolveGameModuleDir(userDataDir, entry.gameId, moduleId), "steam")
      }, { userDataDir, resourcesRoot: app?.isPackaged ? process.resourcesPath : undefined, baseEnvironment });
      await usesSteamClient(SteamClientStart.preparedApiNeedsClient(prepared, entry));
      return prepared;
    };
    // Native Mac apps run their original Steam libraries unchanged.
    context.prepareNativeSteam = async appPath => {
      const steam = await attemptSteam(() => steamClientService(appPath, { signal: context.signal }),
        { context, label: "Steam", fallback: () => ({ environment: { ...process.env }, installation: null }) });
      await usesSteamClient(SteamClientStart.nativeAppNeedsClient(steam?.installation));
      return steam;
    };
    context.withRuntimeMutation = (identity, fn) => {
      if (!managedRuntimes().some(manager => manager.id === identity?.managerId)) throw new Error("Runtime mutation must identify a registered manager.");
      if (typeof fn !== "function") throw new TypeError("Runtime mutation needs an asynchronous operation.");
      const mutate = () => withRuntimeCoordinator(runtimeCoordinator, userDataDir, () => withRuntimeMutation(identity, fn));
      return options.runtimeUseScope ? options.runtimeUseScope.withMutablePreparation(identity, mutate) : mutate();
    };
    const scope = options.runtimeUseScope;
    if (scope) {
      context.useRuntime = identity => scope.useRuntime(identity);
      context.recordRuntimeUse = identity => scope.recordSelection(identity);
      context.flushRuntimeUses = () => scope.flushSelections();
    }
    context.onProcessSpawn = async child => {
      options.ownedProcesses?.add(child);
      // Publish the owned PID before awaiting lease IPC or module readiness.
      if (options.reportPreparation === true) onGameProcessSpawn?.(entry, child, runtimeId, {processPlan:context.processPlan,runtimePlan:context.runtimePlan});
      options.signal?.throwIfAborted();
      context.bindGameEffectsProcess(child);
      await scope?.bind(child.pid);
    };
    const processAdapter = options.processAdapter;
    if (processAdapter != null && typeof processAdapter !== "function") throw new TypeError("A process adapter must be a function.");
    context.spawnDetachedChecked = async (cmd, args, options, needsRosetta) => {
      context.signal?.throwIfAborted();
      if (typeof mod?.getSteamApiRequirement === "function") {
        // Without a usable Steam API the original command starts unchanged.
        const plan = { cmd, args, options: options || {} };
        const steamPlan = await attemptSteam(async () => {
          const request = await mod.getSteamApiRequirement(entry, context, plan);
          if (request?.required !== true) return null;
          const prepared = await context.prepareSteamApi(request, { baseEnvironment: plan.options.env || process.env });
          let next = { cmd, args, options: { ...plan.options, env: prepared.environment } };
          if (typeof mod.applySteamApi === "function") {
            const applied = await mod.applySteamApi(entry, prepared, context, { ...plan, options: next.options });
            if (applied) next = { cmd: applied.cmd || next.cmd, args: applied.args || next.args, options: applied.options || next.options };
          }
          return next;
        }, { context, label: "the Steam API" });
        if (steamPlan) ({ cmd, args, options } = steamPlan);
      }
      if (scope) {
        await scope.flushSelections();
        const ids = new Set([info.runtime?.manager?.[runtimeId], ...(info.runtime?.prerequisites?.[runtimeId] || []).map(item => item.managerId)].filter(Boolean));
        await scope.useProcessArtifacts(cmd, args, managedRuntimes().filter(manager => ids.has(manager.id)));
      }
      options = { ...options, env: await context.applyGameEnvironment(options?.env, { gameArguments: options?.gameArguments, needsRosetta }),
        networkIsolation: context.networkAllowed === false, networkSteamClient: context.steamClientConnection === true };
      // The adapter's launch checks graphics again for the same program, with
      // the same route facts that the plan gave the first check.
      const graphicsTarget = Object.fromEntries(["graphicsExecutable", "graphicsUnavailable", "graphicsInProcess"]
        .filter(key => Object.hasOwn(options, key)).map(key => [key, options[key]]));
      ({ command: cmd, args, options } = await preflightGameGraphics(cmd, args, options));
      context.signal?.throwIfAborted();
      // Instrumentation wraps the same final handoff used by Play and the CLI.
      // It cannot replace lazy graphics preparation or omit its scoped merge.
      if (!processAdapter) return spawnDetachedChecked(cmd, args, options, needsRosetta, context);
      const launch = async (command, parameters, spawnOptions, translation = needsRosetta) => {
        const prepared = await preflightGameGraphics(command, parameters,
          { ...(command === cmd ? graphicsTarget : {}), ...spawnOptions, env: await context.applyGameEnvironment(spawnOptions?.env, { gameArguments: spawnOptions?.gameArguments, needsRosetta: translation }),
            networkIsolation: context.networkAllowed === false, networkSteamClient: context.steamClientConnection === true });
        return spawnDetachedChecked(prepared.command, prepared.args, prepared.options, translation, context);
      };
      return processAdapter(cmd, args, options, needsRosetta, launch);
    };
    context.spawnOwnedChecked = (cmd, args, options, needsRosetta) =>
      context.spawnDetachedChecked(cmd, args, { ...options, detached: false }, needsRosetta);
    context.launchForTools = async toolOptions => {
      if (context.isGameRunning()) throw new Error("Quit the game before starting these tools.");
      const result = await launchEntry(entry, { ...toolOptions, strict: true });
      if (result.kind === "process") await onToolLaunch?.(entry, result);
      return result;
    };
    context.ensureRosetta = options => rosetta.ensure({ ...context, ...options });
    return context;
  }

  function getGameLaunchContext(entry, settings, options = {}) {
    return getLaunchContext(entry, settings, { ...options, gameEffects: true });
  }

  async function resolveEntry(inputPath, { runtimeId, persist = true, settings = loadSettings(), detectionReport, signal, onProgress } = {}) {
    if (typeof inputPath !== "string" || !inputPath.trim()) throw new Error("Missing game path.");
    const input = path.resolve(inputPath);
    const games = GameStore.loadGames(userDataDir);
    let existing = games.find(entry => [entry.importPath, entry.gamePath].some(value =>
      typeof value === "string" && path.resolve(value) === input));
    // A library game on a missing drive keeps its record; it is not re-detected.
    if (existing) await GameAvailability.assertGameAvailable(existing, { userDataDir });
    const sourcePath = existing?.importPath && fs.existsSync(existing.importPath) ? existing.importPath : input;
    const gameId = existing?.gameId || Installers.findCachedInputGameId(userDataDir, sourcePath) || GameData.createGameId();
    return gameLifecycle.use({ gameId, gamePath: existing?.gamePath || input }, async () => {
      // The installer reader learns the requested runtime, so its helpers and
      // that runtime's downloads can share one consent.
      const prepared = await inputPreparation(sourcePath, { userDataDir, gameId, signal, onProgress, readOnly: !persist,
        runtimeId: runtimeId || existing?.runtimeId, entry: existing, settings, logger, downloads: typeof downloads === "function" ? downloads() : downloads, onRuntimeStateChange,
        confirmRuntimeInstall: typeof confirmRuntimeInstall === "function"
          ? plan => confirmRuntimeInstall(plan, existing || { gameId, gamePath: sourcePath }) : undefined });
      const detectPath = prepared.inputPath;
      const detected = detectionReport?.detected && !detectionReport.error &&
        path.resolve(detectionReport.input?.requestedPath || "") === path.resolve(detectPath)
        ? detectionReport.detected
        : typeof registry.detectGameAsync === "function" ? await registry.detectGameAsync(detectPath) : registry.detectGame(detectPath);
      // A folder, its executable and its index can identify the same detected game.
      // Match again after detection to retain its ID, save overrides and settings.
      existing ||= games.find(entry => typeof entry.gamePath === "string" &&
        typeof detected.gamePath === "string" && path.resolve(entry.gamePath) === path.resolve(detected.gamePath));
      let entry = mergeDetectedEntry(existing, detected, { now: existing?.lastPlayedAt || 0 });
      entry.gameId = existing?.gameId || gameId;
      await gameLifecycle.claim(entry);
      entry.importPath = existing?.importPath || detected.importPath || input;
      if (prepared.containerData) entry.containerData = prepared.containerData;
      entry.moduleId = resolveModuleId(entry);
      const mod = registry.getModule(entry.moduleId);
      const info = registry.getModuleInfo(entry.moduleId);
      if (typeof mod?.mergeEntry === "function") entry = mod.mergeEntry(existing, entry, settings, { userDataDir });
      prepareModuleInput(entry, registry, { settings, userDataDir, logger, ui, app, signal, onProgress, readOnly: !persist });
      entry = hydrateGameSaveLocations(entry, registry, { settings, userDataDir });
      entry.gameType ??= info.gameType;
      entry.contentRootDir ??= entry.gamePath;
      entry.createdAt = existing?.createdAt || Date.now();
      entry.updatedAt = Date.now();
      entry.schemaVersion ??= GameStore.CURRENT_RECORD_SCHEMA_VERSION;
      const moduleSettings = resolveModuleSettings(settings, entry.moduleId);
      const savedDefault = readJsonObject(path.join(userDataDir, "settings.json"))?.modules?.[entry.moduleId]?.defaultRuntime;
      // Older settings snapshots materialized every module's shipped default.
      // Such a value must not replace a detected publisher-provided Mac app.
      const originalNative = !runtimeId && resolveModuleNativeLaunchPath(entry, mod)
        ? detectedNativeRuntime(existing, detected, info, { defaultRuntime: savedDefault }) : null;
      entry.runtimeId = resolveRuntimeForEntry(runtimeId ?? originalNative ?? entry.runtimeId, mod, info, entry,
        moduleSettings, settings, { strict: Boolean(runtimeId) });
      entry.networkAccess = NetworkAccess.preferenceForEntry(existing || {}, settings, entry.runtimeId);
      const cheatsPath = existing?.gameId && GameData.resolveGameCheatsPath(userDataDir, existing.gameId);
      // A damaged cheats file is kept beside it; its readable settings remain.
      let storedCheats = null;
      try { storedCheats = cheatsPath && readJsonDocument(cheatsPath); } catch {}
      entry.cheats = normalizeCheatsForModule(entry.moduleId, storedCheats || entry.cheats);
      if (persist) {
        if (!existing && typeof mod?.onImport === "function") {
          await mod.onImport(entry, { settings, userDataDir, logger, ui, app });
        }
        if (!existing) entry = applySaveIdentity(entry, { games: GameStore.loadGames(userDataDir),
          describe: (game, context) => registry.getModule(resolveModuleId(game))?.resolveSaveIdentity?.(game, context),
          context: { settings, userDataDir, logger, ui, app } });
        persistEntry(entry);
      }
      return entry;
    });
  }

  async function launchEntry(entry, options = {}) {
    const key = entry.gameId || entry.gamePath;
    if (pendingLaunches.has(key)) return pendingLaunches.get(key);
    // Unavailable files fail here with their reason, before any preparation.
    const pending = GameAvailability.assertGameAvailable(entry, { userDataDir }).then(() =>
      gameLifecycle.use(entry, () => withRuntimeCoordinator(runtimeCoordinator, userDataDir, async () => {
      try { return await launchEntryOnce(entry, options); }
      catch (error) {
        if (error.code !== "RUNTIME_CHANGED") throw error;
        // A concurrent install/removal can finish between selection and its lease.
        // Resolve the module's actual selection afresh once, rather than launch stale files.
        return launchEntryOnce(entry, options);
      }
    }), { launch: true })).catch(error => {
      if (isAbortError(error)) return { kind: "cancelled", runtimeId: options.runtimeId || entry.runtimeId };
      throw error;
    });
    pendingLaunches.set(key, pending);
    try { return await pending; }
    finally { pendingLaunches.delete(key); reportPreparation({ gamePath: entry.gamePath, phase: "done" }); }
  }

  async function launchEntryOnce(entry, options = {}) {
    const settings = options.settings || loadSettings();
    const moduleId = resolveModuleId(entry);
    const mod = registry.getModule(moduleId);
    const info = registry.getModuleInfo(moduleId);
    const runtimeId = resolveRuntimeForEntry(options.runtimeId ?? entry.runtimeId, mod, info, entry,
      resolveModuleSettings(settings, moduleId), settings, { strict: options.strict === true });
    if (!runtimeId) throw new Error(`No supported runtime for ${info.label || moduleId}.`);
    if (typeof entry.networkAccess !== "boolean") {
      entry.networkAccess = NetworkAccess.preferenceForEntry(entry, settings, runtimeId);
      const stored = entry.gameId && GameStore.readGameRecord(userDataDir, entry.gameId);
      if (typeof stored?.networkAccess === "boolean") entry.networkAccess = stored.networkAccess;
      else if (stored) {
        try { GameStore.setGameNetworkAccess(userDataDir, entry.gameId, entry.networkAccess); }
        catch (error) { try { Promise.resolve(logger?.warn?.("The game's network setting could not be saved.", error.message)).catch(() => {}); } catch {} }
      }
    }
    if (!canLaunchEntry({ mod, info, entry, runtimeId,
      moduleSettings: resolveModuleSettings(settings, moduleId), context: { app, userDataDir, settings } })) {
      throw new Error(hostRequirement(mod)?.message || `Runtime ${runtimeId} cannot launch this game. Inspect its format and runtime settings.`);
    }
    const runtimeUseScope = createRuntimeUseScope({ coordinator: runtimeCoordinator, managers: managedRuntimes(), userDataDir, readSettings: loadSettings });
    // Notices from this Play, such as a Steam client that did not sign in in time.
    const ownedProcesses = new Set(), launchNotices = [];options = {...options, ownedProcesses, launchNotices, declinedChoices: new Set()};
    let retained = false, failed = false;
    try {
      return await withRuntimeUseScope(runtimeUseScope, async () => {
        const context = getGameLaunchContext(entry, settings, { ...options, runtimeId, runtimeUseScope, reportPreparation: true, autoInstallRuntime: options.autoInstallRuntime !== false });
        const entryBeforePreparation = structuredClone(entry);
        if (entry.moduleData?.runtimeProviderSaveLocations && !mod?.getRuntimeProvider?.(runtimeId)) {
          Object.assign(entry, hydrateGameSaveLocations(entry, registry, { settings, userDataDir, runtimeId }));
        }
        prepareModuleInput(entry, registry, context);
        if (options.autoInstallRuntime !== false) {
          reportPreparation({ gamePath: entry.gamePath, phase: "check", label: "Starting game…" });
          const prepared = await prepareForLaunch({ entry, mod, info, context, registry,
            report: state => reportPreparation({ gamePath: entry.gamePath, ...state }),
            // The line also stays in the game's details after the game starts.
            notice: line => { launchNotices.push(line); notePreparation(entry.gamePath, line); },
            runAction: action => runAction(entry, action, {}, { settings: context.settings, runtimeId }),
            install: async (manager, payload, labels = {}) => {
              // Runtime-local stages such as copy/ready are still part of installation.
              // Preserve the selected manager/version and forward only real progress.
              let reportedPercent, reportedStep;
              const label = labels.progressLabel || `Installing ${labels.label || manager.label || manager.id}…`;
              const onProgress = state => {
                const percent = typeof state?.percent === "number" && Number.isFinite(state.percent)
                  ? Math.max(0, Math.min(100, Math.round(state.percent))) : undefined;
                // Once the download is complete, the manager's next step (checking,
                // extracting, verifying) replaces the finished percentage.
                const step = [state?.detail, state?.message].find(value => typeof value === "string" && value.trim())?.trim();
                if ((percent === 100 || reportedPercent === 100) && step && !/^Downloading\b/i.test(step)) {
                  reportedPercent = 100;
                  if (step === reportedStep) return;
                  reportedStep = step;
                  reportPreparation({ gamePath: entry.gamePath, phase: "install", label, managerId: manager.id, version: payload.version, step });
                  return;
                }
                if (percent === undefined || percent === reportedPercent) return;
                reportedPercent = percent;
                reportPreparation({ gamePath: entry.gamePath, phase: "install", label, managerId: manager.id,
                  version: payload.version, percent });
              };
              // Play already obtained consent for this plan; any other download still asks.
              const confirmRuntimeInstall = plan => plan?.managerId === manager.id && (plan.version == null || plan.version === payload.version)
                ? Promise.resolve(true) : typeof context.confirmRuntimeInstall === "function" ? context.confirmRuntimeInstall(plan) : Promise.resolve(false);
              const result = await manager.installRuntime({ ...context, ...payload, confirmRuntimeInstall, userDataDir, logger, downloads: context.downloads, onProgress });
              const fresh = loadSettings();
              Object.assign(context, getGameLaunchContext(entry, fresh, { ...options, runtimeId, runtimeUseScope, reportPreparation: true, autoInstallRuntime: true }));
              onRuntimeStateChange?.({ managerId: manager.id });
              return result;
            }
          });
          if (!prepared) return { kind: "cancelled", runtimeId };
          prepareModuleInput(entry, registry, context);
          Object.assign(entry, hydrateGameSaveLocations(entry, registry, { settings: context.settings, userDataDir, runtimeId }));
          const stored = entry.gameId && GameStore.readGameRecord(userDataDir, entry.gameId);
          if (stored) persistEntry(mergeSettingsChanges(entryBeforePreparation, entry, stored));
          reportPreparation({ gamePath: entry.gamePath, phase: "launch", label: "Starting game…" });
        }
        const hosted = resolveHostedRuntimeInfo(info)?.id;
        async function track(result, launchContext = context) {
          if (launchNotices.length) result = { ...result, launchNotices };
          if (result.child) launchContext.bindGameEffectsProcess?.(result.child);
          if (launchContext.graphicsPreparationFailure) result = {...result, graphicsWarnings: [
            "Graphics processing is unavailable. The game is using its original rendering. " + launchContext.graphicsPreparationFailure.reason
          ]};
          const target = result.child || result.win;
          if (typeof target?.once !== "function") return result;
          if (result.child && Number.isSafeInteger(result.child.pid)) await runtimeUseScope.bind(result.child.pid);
          retained = true;
          const key = entry.gameId || entry.gamePath;
          activeRuns.set(key, (activeRuns.get(key) || 0) + 1);
          const saveRoot = saveIdentity(entry, runtimeId);
          if (saveRoot) activeSaveRoots.set(saveRoot, (activeSaveRoots.get(saveRoot) || 0) + 1);
          let finished = false;
          const releaseOwnership = () => {
            if (finished) return;
            finished = true;
            const remaining = (activeRuns.get(key) || 1) - 1;
            if (remaining) activeRuns.set(key, remaining); else activeRuns.delete(key);
            if (saveRoot) {
              const rootsRemaining = (activeSaveRoots.get(saveRoot) || 1) - 1;
              if (rootsRemaining) activeSaveRoots.set(saveRoot, rootsRemaining); else activeSaveRoots.delete(saveRoot);
            }
            void runtimeUseScope.release().catch(error => warnGraphics(logger, "[runtime] lease release failed", error.message));
          };
          const release = () => afterProcessStop(target, releaseOwnership);
          target.once(result.win ? "closed" : "exit", release);
          if (result.child) {
            target.once("error", () => { if (!target.pid || target.exitCode != null || target.signalCode != null) release(); });
            target.once("close", release);
          }
          if (result.child?.exitCode != null || result.child?.signalCode != null) release();
          return result;
        }
        async function runHosted(id) {
          if (entry.gameType && entry.gameType !== "web") throw new Error(`${id} requires a web game.`);
          if (!entry.indexHtml) throw new Error(`Missing index.html; ${id} requires a web game.`);
          if (!launchHosted) throw new Error(`Runtime ${id} requires a game host. Provide launchHosted or use the command-line runner.`);
          const hostedContext = id === runtimeId ? context : getGameLaunchContext(entry, settings, { ...options, runtimeId: id, runtimeUseScope });
          const result = await launchHosted(prepareModuleInput(entry, registry, hostedContext), id, hostedContext);
          return track({ kind: result?.win ? "window" : "process", runtimeId: id,
            ...(result?.win ? result : { child: result?.child || result }) }, hostedContext);
        }
        // A version of the runtime that another provider runs, such as a
        // separately installed Electron, starts through that provider.
        const versionOwner = mod?.runtimeVersionOwner?.(runtimeId, entry, context) || null;
        if (hosted && runtimeId === hosted && !versionOwner) return runHosted(runtimeId);
        if (runtimeId === "native") {
          if (process.platform !== "darwin") throw new Error("Native macOS games require macOS.");
          if (typeof mod?.launchNativeRuntime === "function") {
            const child = await mod.launchNativeRuntime(entry, context);
            if (child) return track({ kind: "process", runtimeId, child });
          }
          const appPath = resolveModuleNativeLaunchPath(entry, mod);
          if (!appPath) throw new Error("Native app bundle not found.");
          const executable = AppBundle.resolveAppBundleExecutablePath(appPath);
          if (!executable) throw new Error("Native app executable not found.");
          const steam = await context.prepareNativeSteam(appPath);
          const prepared = await mod?.prepareNativeLaunch?.(entry, context, { appPath, executable });
          const launchOptions = { cwd: path.dirname(executable),
            env: prepared?.environment ? { ...process.env, ...steam.environment, ...prepared.environment } : steam.environment };
          const args = [...(prepared?.args || []), ...context.gameArguments];
          const child = LaunchScript.isShellScript(executable)
            ? await LaunchScript.launchScript(executable, args, launchOptions, false, context)
            : await context.spawnDetachedChecked(executable, args, launchOptions);
          return track({ kind: "process", runtimeId, child });
        }
        if (typeof mod?.launchRuntime === "function") {
          await runtimeUseScope.flushSelections();
          const input = prepareModuleInput(entry, registry, context);
          const child = await mod.launchRuntime(versionOwner || runtimeId, input, context);
          applyInputChanges(entry, input);
          if (child) return track({ kind: "process", runtimeId, child });
          if (versionOwner) throw new Error(`Runtime ${runtimeId} did not start.`);
        }
        if (hosted && options.strict !== true) return runHosted(hosted);
        throw new Error(`Runtime ${runtimeId} is not supported for ${info.label || moduleId}.`);
      });
    } catch (error) { failed = true;throw error; }
    finally { if (!retained) {
      // Cleanup failures are secondary; they never replace the launch error.
      const cleanup = message => error => {if (!failed) throw error;warnGraphics(logger, message, error?.message || String(error));};
      try {await Promise.all([...ownedProcesses].map(waitForProcessStop));}
      catch (error) {cleanup("[runtime] owned process stop failed")(error);}
      finally {await runtimeUseScope.release().catch(cleanup("[runtime] lease release failed"));}
    } }
  }

  function runAction(entry, actionId, payload, options) {
    if (actionId === "runtimeAutomaticVersion") return automaticVersion(entry, options?.settings);
    return gameLifecycle.use(entry, () => runActionOnce(entry, actionId, payload, options));
  }

  // The version Play uses for the game's selected runtime when the game has no
  // version choice, for the inspector's Automatic entry, and with a saved
  // choice, the version Play uses for it, so the Version menu shows a choice
  // that Play meets with an installed build as that build. The answer names the
  // choice it is for, also when Play has no version for it. It reads saved state
  // and installed runtimes only: no game use, coordinator or runtime lock, no
  // game files, catalog or network, and no write such as the cheats file.
  async function automaticVersion(entry, settings = loadSettings()) {
    const effective = structuredClone(entry), moduleId = resolveModuleId(effective);
    const mod = registry.getModule(moduleId), info = registry.getModuleInfo(moduleId);
    const moduleSettings = resolveModuleSettings(settings, moduleId);
    const runtimeId = resolveRuntimeForEntry(effective.runtimeId, mod, info, effective, moduleSettings, settings);
    const managerId = info?.runtime?.manager?.[runtimeId];
    if (!managerId) return null;
    effective.runtimeId = runtimeId;
    const context = { settings, moduleSettings, userDataDir, logger, runtimeId }, managers = managedRuntimes();
    const version = await automaticRuntimeVersion(effective, mod, info, context, managers);
    const requested = effective.runtimeData?.[runtimeId]?.version;
    const chosen = typeof requested === "string" && requested
      ? await automaticRuntimeVersion(effective, mod, info, context, managers, { choice: true }) : null;
    if (!version && !requested) return null;
    return { managerId, version: version || null, ...(requested ? { choice: { requested, version: chosen || null } } : {}) };
  }

  // The runtime that graphics inspection uses for an entry.
  function graphicsTarget(entry, settings = loadSettings()) {
    const effective = structuredClone(entry), moduleId = resolveModuleId(effective);
    const mod = registry.getModule(moduleId), info = registry.getModuleInfo(moduleId);
    effective.runtimeId = resolveRuntimeForEntry(effective.runtimeId, mod, info, effective,
      resolveModuleSettings(settings, moduleId), settings);
    return { mod, info, runtimeId: effective.runtimeId, effective };
  }
  // A module's graphics callbacks stay in the calling process and read no game
  // files. Serializable graphics inputs come from the graphicsInputs action.
  function graphicsCallbacks(entry, settings = loadSettings(), target = graphicsTarget(entry, settings)) {
    const { mod, runtimeId, effective } = target;
    if (typeof mod?.prepareEffectsEntry !== "function" && typeof mod?.withGraphicsUpdate !== "function") return { runtimeId };
    // The launch context is read when a callback first runs, not when the editor opens.
    const context = () => target.context ||= getLaunchContext(effective, settings, { runtimeId });
    return { runtimeId,
      ...(typeof mod.prepareEffectsEntry === "function" ? {prepareEffectsEntry: value => mod.prepareEffectsEntry(value, context())} : {}),
      ...(typeof mod.withGraphicsUpdate === "function" ? {
        withGraphicsUpdate: (value, options, publish) => mod.withGraphicsUpdate(value, context(), options, publish)
      } : {}) };
  }

  async function runActionOnce(entry, actionId, payload = {}, { settings = loadSettings(), signal, runtimeId } = {}) {
    signal?.throwIfAborted();
    const moduleId = resolveModuleId(entry), mod = registry.getModule(moduleId), info = registry.getModuleInfo(moduleId);
    const optionRuntimeId = runtimeId || entry.runtimeId;
    const schema = resolveRuntimeSettingsSchema(info, optionRuntimeId);
    const runtimeEntry = info.runtime?.entries?.[optionRuntimeId];
    if (schema?.fields.some(field => field.optionsAction === actionId) ||
        runtimeEntry?.statusFromRecord === true && runtimeEntry.statusAction === actionId) {
      const action = mod?.actions?.[actionId];
      if (typeof action !== "function") throw new Error(`Unknown module action: ${actionId}`);
      // Runtime setting choices inspect installed runtimes and saved state.
      // They remain usable without the game's source and never prepare input
      // or persist an entry merely because a settings window opened.
      const input = structuredClone(entry);
      const context = getLaunchContext(input, settings, { signal, runtimeId: optionRuntimeId, toolsButtonVisible: false, cheatsFilePath: "" });
      return withRuntimeCoordinator(runtimeCoordinator, userDataDir, () => action(input, payload, context));
    }
    // Record settings and save tools decide for themselves what they need. Every
    // other action reads the game's files and explains a missing drive up front.
    const availability = RECORD_ACTIONS.has(actionId) || saveService.hasAction(actionId) ? null
      : await GameAvailability.checkGameAvailability(entry, { userDataDir });
    signal?.throwIfAborted();
    if (actionId === "graphicsInputs") {
      const target = graphicsTarget(entry, settings), { mod, info, runtimeId, effective } = target;
      // Effect settings stay editable without the game's files; only the
      // runtime's declared inputs apply until the files return.
      if (!availability.available) return { runtimeId, filesUnavailable: true, graphicsInputs: require("../modules/shared/runtime/native-graphics-inputs")
        .withInputs({}, { runtimeId, graphicsInputs: null, declaredArchitecture: info.runtime?.entries?.[runtimeId]?.graphicsArchitecture }) };
      const context = target.context = getLaunchContext(effective, settings, { runtimeId });
      const prepared = prepareModuleInput(effective, registry, context);
      const graphicsInputs = require("../modules/shared/runtime/native-graphics-inputs").withInputs(prepared, {
        runtimeId, graphicsInputs: await mod?.resolveGraphicsInputs?.(prepared, context) || null,
        declaredArchitecture: info.runtime?.entries?.[runtimeId]?.graphicsArchitecture });
      return { graphicsInputs, ...graphicsCallbacks(entry, settings, target) };
    }
    if (availability && !availability.available) throw GameAvailability.unavailableError(availability);
    if (actionId === "runtimeRecommendation") {
      // The version, and where variants exist the variant, that the game's own
      // data recommends for its selected runtime, plus any variant the game
      // requires whatever is chosen, with its reason. Modules supply them;
      // installation stays an explicit Runtimes action.
      const effective = structuredClone(entry), moduleId = resolveModuleId(effective);
      const mod = registry.getModule(moduleId), info = registry.getModuleInfo(moduleId);
      const selectedRuntime = resolveRuntimeForEntry(effective.runtimeId, mod, info, effective,
        resolveModuleSettings(settings, moduleId), settings);
      const managerId = info.runtime?.manager?.[selectedRuntime];
      if (!managerId || typeof mod?.runtimeRecommendation !== "function") return null;
      effective.runtimeId = selectedRuntime;
      const recommendation = await mod.runtimeRecommendation(effective, getLaunchContext(effective, settings, { runtimeId: selectedRuntime }));
      const text = key => typeof recommendation?.[key] === "string" && recommendation[key] ? { [key]: recommendation[key] } : {};
      const recommended = { ...text("version"), ...text("variant"), ...text("requiredVariant") };
      return Object.keys(recommended).length ? { managerId, ...recommended, ...text("sectionId"),
        ...(recommended.requiredVariant ? text("requiredVariantReason") : {}) } : null;
    }
    if (actionId === "setGameNotes") {
      const updated = GameStore.setGameNotes(userDataDir, entry.gameId, payload.notes);
      Object.assign(entry, { notes: updated.notes, updatedAt: updated.updatedAt });
      return { notes: updated.notes, updatedAt: updated.updatedAt };
    }
    if (actionId === "setGameLaunchArguments") {
      const updated = GameStore.setGameLaunchArguments(userDataDir, entry.gameId, payload.launchArguments);
      Object.assign(entry, { launchArguments: updated.launchArguments, updatedAt: updated.updatedAt });
      return { launchArguments: updated.launchArguments, updatedAt: updated.updatedAt };
    }
    if (actionId === "setGameTranslatorEnvironment") {
      const updated = GameStore.setGameTranslatorEnvironment(userDataDir, entry.gameId, payload.translatorId, payload.values,
        { declarations: (typeof registry.listTranslatorEnvironments === "function" ? registry : Modules).listTranslatorEnvironments() });
      if (updated.translatorEnvironment) entry.translatorEnvironment = updated.translatorEnvironment;
      else delete entry.translatorEnvironment;
      entry.updatedAt = updated.updatedAt;
      return { translatorEnvironment: updated.translatorEnvironment || {}, updatedAt: updated.updatedAt };
    }
    if (actionId === "setGameNetworkAccess") {
      const updated = GameStore.setGameNetworkAccess(userDataDir, entry.gameId, payload.networkAccess);
      Object.assign(entry, { networkAccess: updated.networkAccess, updatedAt: updated.updatedAt });
      return { networkAccess: updated.networkAccess, updatedAt: updated.updatedAt };
    }
    if (actionId === "setGameSteamClientStart") {
      const updated = GameStore.setGameSteamClientStart(userDataDir, entry.gameId, payload.startSteamClient);
      if (updated.startSteamClient !== undefined) entry.startSteamClient = updated.startSteamClient;
      else delete entry.startSteamClient;
      entry.updatedAt = updated.updatedAt;
      return { startSteamClient: updated.startSteamClient ?? null, updatedAt: updated.updatedAt };
    }
    if (actionId === "explainDetection") {
      const detectPath = entry.importPath && fs.existsSync(entry.importPath) ? entry.importPath : entry.gamePath;
      const report = typeof registry.explainDetectionAsync === "function"
        ? await registry.explainDetectionAsync(detectPath) : registry.explainDetection(detectPath);
      return { ...report, summary: report.error?.message || `${report.selectedModuleId}: ${report.candidates.length} candidate(s), ${report.metrics.probes} probe(s).` };
    }
    if (actionId === "removeAppQuarantine") return AppMaintenance.removeQuarantine(entry);
    if (saveService.hasAction(actionId)) return saveService.runAction(entry, actionId, payload);
    const action = registry.getModule(resolveModuleId(entry))?.actions?.[actionId];
    if (typeof action !== "function") throw new Error(`Unknown module action: ${actionId}`);
    const before = structuredClone(settings);
    const entryBefore = structuredClone(entry);
    managedRuntimes();
    // Play's preparation actions act on the runtime being launched, not the stored one.
    const context = getLaunchContext(entry, settings, { signal, runtimeId });
    const input = prepareModuleInput(entry, registry, context);
    const result = await withRuntimeCoordinator(runtimeCoordinator, userDataDir, () => action(input, payload, context));
    applyInputChanges(entry, input);
    const stored = GameStore.readGameRecord(userDataDir, entry.gameId);
    persistEntry(stored ? mergeSettingsChanges(entryBefore, entry, stored) : entry);
    if (JSON.stringify(before) !== JSON.stringify(settings)) {
      // An extraction/download action may take minutes. Apply only its changes
      // to current disk settings so preferences edited elsewhere survive it.
      const previous = structuredClone(before), next = structuredClone(settings);
      for (const manager of managedRuntimes()) {
        if (typeof manager.normalizeSettings !== "function" || !Object.hasOwn(next.runtimes || {}, manager.id) ||
            JSON.stringify(previous.runtimes?.[manager.id]) === JSON.stringify(next.runtimes[manager.id])) continue;
        previous.runtimes ||= {};
        previous.runtimes[manager.id] = manager.normalizeSettings(previous.runtimes[manager.id]);
        next.runtimes[manager.id] = manager.normalizeSettings(next.runtimes[manager.id]);
      }
      await runtimeCoordinator.applySettings(previous, next);
    }
    return result;
  }

  return {
    userDataDir, loadSettings, resolveEntry, launchEntry, runAction, automaticVersion, graphicsCallbacks, getLaunchContext, getGameLaunchContext, persistEntry,
    resolveModuleNativeLaunchPath, resolveRuntimeForEntry, resolveRuntimeSupportForEntry, resolveEntryRuntimeId, resolveEntryChecks,
    getResolvedModuleSettings,
    resolveModuleSettings, resolveToolsButtonVisible, normalizeCheatsForModule, writeCheatsFile,
    runtimeSettingsStore, saveService
  };
}

module.exports = {
  createLauncher, defaultUserDataDir, resolveModuleId, resolveHostedRuntimeInfo,
  resolveNativeLaunchPath, resolveModuleSettings, resolveRuntimeSupportForEntry, mergeSettingsChanges
};
