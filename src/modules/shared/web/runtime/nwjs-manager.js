const Core = require("./nwjs-runtime-manager");
const fs = require("node:fs");
const path = require("node:path");
const Custom = require("../../runtime/custom-runtime");
const { selectRuntimeVersion, installedRuntimeVersion, managerDefaultVersion, savedDefaultVersion } = require("../../runtime/version-choices");
const AppBundle = require("../../runtime/app-bundle");
const managedInstalled = Core.listInstalled;
const Greenworks = require("./greenworks-runtime");
const GreenworksSdk = require("./greenworks-sdk");
const { cleanupNwjsGameData } = require("./nwjs-cleanup");
const { runDownloadTask } = require("../../runtime/download-manager");
const { buildRuntimeDownloadMeta } = require("../../runtime/runtime-downloads");
const Architecture = require("../../runtime/architecture");
const Host = require("../../runtime/host-capabilities");

let catalogPromise = null;
let catalogPromiseMode = null;
let catalog = {
  status: "idle",
  versions: [],
  fetchedAt: null,
  source: null,
  error: null
};
let greenworksCatalogPromise = null;
let greenworksCatalog = {
  status: "idle",
  versions: [],
  fetchedAt: null,
  source: null,
  error: null
};
let greenworksCatalogRows = [];
const DEFAULT_VARIANT = "sdk";
const VARIANTS = [];
const GREENWORKS_SECTION_ID = "greenworks";

function normalizeSettings(input) {
  return {
    defaultVersion: typeof input?.defaultVersion === "string" && input.defaultVersion.trim() !== "auto" ? input.defaultVersion.trim() || null : null,
    defaultVariant: input?.defaultVariant ? Core.normalizeVariant(input.defaultVariant) : DEFAULT_VARIANT,
    greenworksDefaultVersion: typeof input?.greenworksDefaultVersion === "string" && input.greenworksDefaultVersion.trim() !== "auto" ? input.greenworksDefaultVersion.trim() || null : null,
    ...(Architecture.targetArchitecture(input?.defaultArchitecture) ? {defaultArchitecture: Architecture.targetArchitecture(input.defaultArchitecture)} : {})
  };
}

function parseSemver(v) {
  const m = String(v || "").trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return String(a || "").localeCompare(String(b || ""));
  for (let i = 0; i < 3; i++) {
    const d = pa[i] - pb[i];
    if (d !== 0) return d;
  }
  return 0;
}

function newestInstalled(installed) {
  const list = Array.isArray(installed) ? installed.filter(entry => entry.ready !== false) : [];
  list.sort((a, b) => {
    const byVersion = compareSemver(String(b?.version || ""), String(a?.version || ""));
    if (byVersion !== 0) return byVersion;
    return String(a?.installDir || "").localeCompare(String(b?.installDir || ""));
  });
  return list[0] || null;
}

// Greenworks plays a role only for a game whose record lists Greenworks from
// detection. For such a game without a version choice or saved default,
// Automatic prefers an installed NW.js with a Greenworks ABI, or one when no
// NW.js is installed and Play downloads one anyway. A version chosen for the
// game or saved as the default is always the one used; when it has no
// Greenworks ABI the game starts without the Steam bridge.
function runtimeSelection({ entry, runtimeData, managerSettings, userDataDir, sourceRoot, needsGreenworks, platform = process.platform, arch } = {}) {
  arch = Architecture.chooseArchitecture({ request: { architecture: arch }, saved: runtimeData?.architecture || managerSettings?.defaultArchitecture });
  const manual = selectRuntimeVersion({ manual: runtimeData?.version }).version;
  needsGreenworks ??= require("./greenworks-detection").recordedGreenworksTargets(entry, sourceRoot || entry?.contentRootDir || entry?.gamePath).length > 0;
  const listed = (catalog.installableVersions || catalog.versions).filter(value => catalog.availabilityByVersion?.[value]?.unavailable !== true)
    .sort((a,b) => compareSemver(b,a));
  const installedRows = userDataDir ? Core.listInstalled(userDataDir) : [];
  const ready = userDataDir ? Core.resolveBestInstalled({ userDataDir, variant: DEFAULT_VARIANT, platform, arch }) : null;
  const fallback = managerDefaultVersion({ listed, installed: ready ? [ready.version] : [] });
  const saved = managerSettings?.customDefaults?.default || savedDefaultVersion(managerSettings?.defaultVersion,
    { listed: catalog.versions, installed: installedRows.map(row => row.version) });
  let recommended = null;
  if (needsGreenworks && !manual && !saved) {
    const compatibleVersions = require("./greenworks-contracts.json").map(item => item.nwVersion);
    const compatibleReady = userDataDir ? Core.resolveBestInstalled({ userDataDir, variant: DEFAULT_VARIANT, platform, arch, versions: compatibleVersions }) : null;
    recommended = compatibleReady?.version || (!ready ? listed.find(value => compatibleVersions.includes(value)) : null) || null;
  }
  const selection = selectRuntimeVersion({ manual, recommended, defaultVersion: saved, fallback });
  const version = installedRuntimeVersion({ ...selection, compatibility: module.exports.versionCompatibility,
    installed: installedRows.filter(row => Core.resolveBestInstalled({ userDataDir, version: row.version, variant: DEFAULT_VARIANT, platform, arch })) }) ||
    selection.version;
  const source = selection.source;
  const install = version && userDataDir ? Core.resolveBestInstalled({ userDataDir, version, variant: DEFAULT_VARIANT, platform, arch }) : null;
  return { version, source, variant: DEFAULT_VARIANT, architecture: arch, install };
}

function resolveRuntimeConfig(options) {
  const { version, variant, architecture } = runtimeSelection(options);
  const explicit = Architecture.targetArchitecture(options?.runtimeData?.architecture || options?.managerSettings?.defaultArchitecture);
  return { version, variant, ...(explicit || architecture !== Architecture.defaultArchitecture() ? {architecture} : {}) };
}

async function resolveSelection(entry, settings, userDataDir) {
  const options = { entry, userDataDir, managerSettings: settings?.runtimes?.nwjs, runtimeData: entry?.runtimeData?.[entry?.runtimeId || "nwjs"],
    sourceRoot: entry?.contentRootDir || entry?.gamePath };
  const selected = runtimeSelection(options);
  const actualArchitecture = selected.install?.platformKey === "osx-x64" ? "x64" : selected.architecture;
  const support = Host.architectureSupport(actualArchitecture);
  const { source, ...rest } = selected;
  return { ...rest, ready: Boolean(selected.install) && support.supported, requiresDownload:!selected.install,
    ...(support.reason ? {reason: support.reason} : {}),
    // A default that is not installed is chosen from a list read this session,
    // so a saved default that upstream removed gives way on the first Play.
    discoveryRequired: !selected.version || !selected.install && source === "default" && !catalog.fetchedAt,
    installOptions: { sectionId: "default", variant: selected.variant, architecture: selected.architecture } };
}

async function refreshCatalog({ logger, force, sectionId, latestOnly } = {}) {
  if (sectionId === GREENWORKS_SECTION_ID) {
    return refreshGreenworksCatalog({ logger, force });
  }
  return refreshNwjsCatalog({ logger, force, latestOnly });
}

async function refreshNwjsCatalog({ logger, force, latestOnly } = {}) {
  const ttlMs = 1000 * 60 * 60 * 6;
  const now = Date.now();
  const mode = latestOnly === true ? "latest" : "all";
  if (!force && catalog.status === "success" && catalog.mode === mode &&
      catalog.fetchedAt && now - catalog.fetchedAt < ttlMs) return catalog;
  if (catalogPromise) {
    if (catalogPromiseMode === mode) return catalogPromise;
    await catalogPromise.catch(() => {});
    return refreshNwjsCatalog({ logger, force, latestOnly });
  }

  const previous = catalog;
  catalog = { ...catalog, status: "loading", error: null };

  catalogPromiseMode = mode;
  catalogPromise = (async () => {
    try {
      const res = await Core.fetchAvailableVersions({ logger, latestOnly: latestOnly === true, arch: Architecture.selectedArchitecture() });
      catalog = {
        status: "success",
        versions: res.versions || [],
        fetchedAt: Date.now(),
        source: res.source || null,
        mode,
        rows: res.rows || [],
        availabilityByVersion: res.availabilityByVersion || {},
        versionRequirements: res.versionRequirements || {},
        architectureCatalogs: res.architectureCatalogs || {},
        installableVersions: res.installableVersions || res.versions || [],
        error: null
      };
      return catalog;
    } catch (e) {
      catalog = {
        ...previous, status: "error",
        error: String(e?.message || e)
      };
      throw e;
    } finally {
      catalogPromise = null;
      catalogPromiseMode = null;
    }
  })();

  return catalogPromise;
}

async function refreshGreenworksCatalog({ logger, force } = {}) {
  const ttlMs = 1000 * 60 * 60 * 6;
  const now = Date.now();
  if (!force && greenworksCatalog.status === "success" && greenworksCatalog.fetchedAt && now - greenworksCatalog.fetchedAt < ttlMs) {
    return greenworksCatalog;
  }
  if (greenworksCatalogPromise) return greenworksCatalogPromise;

  const previous = greenworksCatalog;
  greenworksCatalog = { ...greenworksCatalog, status: "loading", error: null };

  greenworksCatalogPromise = (async () => {
    try {
      const res = await Greenworks.fetchAvailableVersions({ logger });
      greenworksCatalogRows = res.rows || [];
      greenworksCatalog = {
        status: "success",
        versions: res.versions || [],
        fetchedAt: Date.now(),
        source: res.source || null,
        error: null
      };
      return greenworksCatalog;
    } catch (e) {
      greenworksCatalog = {
        ...previous, status: "error",
        error: String(e?.message || e)
      };
      throw e;
    } finally {
      greenworksCatalogPromise = null;
    }
  })();

  return greenworksCatalogPromise;
}

function getState({ settings, userDataDir }) {
  const cfg = normalizeSettings(settings);
  const installed = Core.listInstalled(userDataDir).map(row => Architecture.tagInstall(row,
    row.platformKey === "osx-arm64" ? "arm64" : row.platformKey === "osx-x64" ? "x64" : row.platformKey === "osx-universal" ? "universal" : undefined));
  const latestInstalled = newestInstalled(installed.filter(row => row.ready !== false && row.status !== "damaged" &&
    (!row.architecture || row.architecture === Architecture.defaultArchitecture() || Architecture.defaultArchitecture() === "arm64" && row.architecture === "x64")));
  const latestAvailable = Array.isArray(catalog.versions) ? catalog.versions[0] : null;
  const base = {
    ...cfg,
    supportsDefault: true,
    defaultVersion: selectRuntimeVersion({ defaultVersion: cfg.defaultVersion, fallback: managerDefaultVersion({
      listed: (catalog.installableVersions || catalog.versions).filter(version => catalog.availabilityByVersion?.[version]?.unavailable !== true), installed: latestInstalled ? [latestInstalled.version] : [] }) }).version,
    defaultSource: cfg.defaultVersion ? "saved" : "manager",
    installed,
    launcherArchitecture: Architecture.defaultArchitecture(),
    installing: null,
    availabilityByVersion: catalog.availabilityByVersion || {},
    catalog: {
      status: catalog.status,
      versions: catalog.versions,
      fetchedAt: catalog.fetchedAt,
      source: catalog.source || "https://dl.nwjs.io/",
      error: catalog.error,
      mode: catalog.mode || null,
      supportsLatestOnly: false,
      installableVersions: catalog.installableVersions || catalog.versions,
      versionRequirements: catalog.versionRequirements || {},
      latestAvailableVersion: latestAvailable,
      latestInstalledVersion: latestInstalled?.version || null,
      updateAvailable:
        latestAvailable && latestInstalled?.version
          ? compareSemver(String(latestAvailable), String(latestInstalled.version)) > 0
          : false
    }
  };
  if (Object.keys(catalog.architectureCatalogs || {}).length) {
    base.catalog.architecture = Architecture.defaultArchitecture();
    base.catalog.architectureCatalogs = Object.fromEntries(Object.entries(catalog.architectureCatalogs).map(([architecture, selected]) =>
      [architecture, {...base.catalog, ...selected, architecture,
        // Each CPU's list declares the CPU of the builds published for it.
        versionRequirements: {...base.catalog.versionRequirements, ...Object.fromEntries((selected.versions || []).map(version => [version,
          {...base.catalog.versionRequirements?.[version], architecture}]))},
        ...(architecture === Architecture.defaultArchitecture() ? {versions: catalog.versions, installableVersions: catalog.installableVersions || catalog.versions} : {})}]));
  }
  const greenworksInstalled = Greenworks.listInstalled(userDataDir);
  const greenworksLatestInstalled = newestInstalled(greenworksInstalled);
  const greenworksLatestAvailable = Array.isArray(greenworksCatalog.versions)
    ? greenworksCatalog.versions[0]
    : null;
  const nativeSdk = GreenworksSdk.resolveManagedTicket(userDataDir);
  const greenworksState = {
    defaultVersion: cfg.greenworksDefaultVersion,
    defaultSource: cfg.greenworksDefaultVersion ? "saved" : "manager",
    supportsDefault: true,
    installed: greenworksInstalled,
    installing: null,
    catalog: {
      importable: true,
      importLabel: nativeSdk ? "Reimport Steamworks SDK 1.63…" : "Import Steamworks SDK 1.63…",
      importInputKinds: ["directory"],
      importDescription: "Choose an authorized Steamworks SDK 1.63 folder or its native encrypted-ticket library directory. The optional native Steam API is also validated when present. Inputs are registered once; SDK headers and command-line tools are unnecessary.",
      nativeTicket: { ...GreenworksSdk.PIN, available: Boolean(nativeSdk), nativeApiAvailable: Boolean(nativeSdk?.apiLibraryPath) },
      status: greenworksCatalog.status,
      versions: greenworksCatalog.versions,
      fetchedAt: greenworksCatalog.fetchedAt,
      source: greenworksCatalog.source || "https://github.com/greenheartgames/greenworks/releases",
      error: greenworksCatalog.error,
      supportsLatestOnly: false,
      latestAvailableVersion: greenworksLatestAvailable,
      latestInstalledVersion: greenworksLatestInstalled?.version || null,
      updateAvailable:
        greenworksLatestAvailable && greenworksLatestInstalled?.version
          ? compareSemver(
              String(greenworksLatestAvailable),
              String(greenworksLatestInstalled.version)
            ) > 0
          : false
    }
  };
  return {
    ...base,
    variants: VARIANTS,
    sections: [
      {
        id: "default",
        label: "NW.js versions",
        ...base,
        variants: VARIANTS
      },
      {
        id: GREENWORKS_SECTION_ID,
        label: "Greenworks (Steamworks)",
        ...greenworksState,
        variants: []
      }
    ]
  };
}

async function installRuntime({
  userDataDir,
  version,
  variant,
  architecture,
  logger,
  onProgress,
  sectionId,
  downloads,
  signal: callerSignal
}) {
  if (sectionId === GREENWORKS_SECTION_ID) {
    return installGreenworks({ userDataDir, version, logger, onProgress, downloads, signal: callerSignal });
  }
  if (!version || version === "auto") {
    // This install follows an explicit action or the shared Play consent.
    await refreshCatalog({ force: true, logger });
    version = runtimeSelection({ userDataDir, arch: architecture }).version;
    if (!version) throw new Error("No compatible NW.js version is available for install.");
  }
  const v = Core.normalizeVersion(version);
  const kind = Core.normalizeVariant(variant);
  const platform = process.platform;
  const arch = Architecture.targetArchitecture(architecture) || Architecture.selectedArchitecture();
  const meta = buildRuntimeDownloadMeta({
    label: "NW.js",
    managerId: "nwjs",
    sectionId: "default",
    version: v,
    variant: kind
  });
  return runDownloadTask(
    downloads,
    meta,
    ({ signal: taskSignal, onProgress: taskProgress }) =>
      Core.installVersion({
        userDataDir,
        version: v,
        variant: kind,
        platform,
        arch,
        files: catalog.rows?.find(row => row.version === v)?.files,
        logger,
        onProgress: taskProgress,
        signal: callerSignal && taskSignal ? AbortSignal.any([callerSignal, taskSignal]) : callerSignal || taskSignal
      }).then(installed => ({...installed, architecture: installed.platformKey === "osx-x64" ? "x64" : arch})),
    { onProgress }
  );
}

async function installGreenworks({ userDataDir, version, logger, onProgress, downloads, signal: callerSignal }) {
  const v = Greenworks.normalizeNwVersion(version);
  const meta = buildRuntimeDownloadMeta({
    label: "Greenworks",
    managerId: "nwjs",
    sectionId: GREENWORKS_SECTION_ID,
    version: v
  });
  return runDownloadTask(
    downloads,
    meta,
    ({ signal: taskSignal, onProgress: taskProgress }) =>
      Greenworks.installVersion({
        userDataDir,
        nwVersion: v,
        logger,
        rows: greenworksCatalogRows,
        onProgress: taskProgress,
        signal: callerSignal && taskSignal ? AbortSignal.any([callerSignal, taskSignal]) : callerSignal || taskSignal
      }),
    { onProgress }
  );
}

function uninstallRuntime({ userDataDir, version, platformKey, variant, installDir, sectionId }) {
  if (sectionId === GREENWORKS_SECTION_ID) {
    return Greenworks.uninstallVersion({ userDataDir, nwVersion: version, installDir });
  }
  return Core.uninstallVersion({ userDataDir, version, platformKey, variant, installDir });
}

function updateSettingsAfterInstall(settings, installed, payload) {
  const cfg = normalizeSettings(settings);
  const key = payload?.sectionId === GREENWORKS_SECTION_ID ? "greenworksDefaultVersion" : "defaultVersion";
  return installed?.version && !cfg[key] ? { ...cfg, [key]: installed.version } : settings;
}

function updateSettingsAfterUninstall(settings, payload, { userDataDir } = {}) {
  return settings;
}

function cleanupGameData({ entry, gameId, userDataDir } = {}) {
  const resolvedGameId =
    typeof gameId === "string" && gameId.trim()
      ? gameId.trim()
      : typeof entry?.gameId === "string"
        ? entry.gameId.trim()
        : "";
  if (!userDataDir || !resolvedGameId) return false;
  return cleanupNwjsGameData({
    userDataDir,
    gameId: resolvedGameId
  });
}

module.exports = {
  versionCompatibility: () => true, // Web content has no NW patch ABI; Greenworks overrides this with its exact native contract.
  id: "nwjs",
  label: "NW.js",
  // Newer NW.js runs older games; Greenworks SDKs stay tied to their NW.js ABI.
  installSetsDefault: ["default"],
  normalizeSettings,
  resolveSelection,
  resolveRuntimeConfig,
  applySettingsUpdate: (action, payload, settings) => action === "setDefault"
    ? { ...normalizeSettings(settings), [payload?.sectionId === GREENWORKS_SECTION_ID ? "greenworksDefaultVersion" : "defaultVersion"]:
      payload?.version && payload.version !== "auto" ? String(payload.version).trim() || null : null,
      ...(payload?.sectionId !== GREENWORKS_SECTION_ID && Architecture.requestedArchitecture(payload) ? {defaultArchitecture: Architecture.requestedArchitecture(payload)} : {}) } : settings,
  refreshCatalog,
  getState,
  installRuntime,
  importRuntime: async context => {
    if (context.sectionId !== GREENWORKS_SECTION_ID) throw new Error("SDK import is available in the Greenworks section.");
    return { ...(await GreenworksSdk.importSdk(context)), role: "encrypted-ticket" };
  },
  uninstallRuntime,
  trashFirst: true,
  cleanupGameData,
  updateSettingsAfterInstall,
  updateSettingsAfterUninstall,
  upstream: [Core.source, Greenworks.source],
  core: Core
};

Custom.configure(module.exports, {
  defaultsPath: sectionId => sectionId === GREENWORKS_SECTION_ID ? ["greenworksDefaultVersion"] : ["defaultVersion"],
  providers: [
    { core: Core, versions: ["normalizeVersion"], directories: ["getInstallDir"],
      lists: { listInstalled: "default" }, resolves: { resolveBestInstalled: "default" } },
    { core: Greenworks, versions: ["normalizeNwVersion"], directories: ["getInstallDir"], lists: { listInstalled: GREENWORKS_SECTION_ID } }
  ],
  // A registered NW.js without a known version runs the game without Greenworks.
  selection() {
    return {};
  },
  inspect(runtimePath, { sectionId, userDataDir }) {
    if (sectionId === GREENWORKS_SECTION_ID) return Greenworks.inspectCustomRuntime(runtimePath);
    const native = Custom.inspectExecutable(runtimePath, { candidates: ["nwjs.app/Contents/MacOS/nwjs", "nwjs"] });
    let appPath = runtimePath.toLowerCase().endsWith(".app") ? runtimePath : null;
    if (!appPath && native.executablePath.endsWith(".app/Contents/MacOS/nwjs")) appPath = path.resolve(native.executablePath, "../../..");
    const chromiumVersion = appPath ? AppBundle.readAppBundleVersion(appPath) : null;
    const known = userDataDir && managedInstalled(userDataDir).find(install => {
      try { return fs.realpathSync(install.executablePath) === fs.realpathSync(native.executablePath); } catch { return false; }
    });
    return { ...native, appPath: appPath || native.executablePath, runtimeVersion: known?.version || null, chromiumVersion,
      variant: DEFAULT_VARIANT, platformKey: native.architecture === "x64" ? "osx-x64" : "osx-arm64" };
  }
});
