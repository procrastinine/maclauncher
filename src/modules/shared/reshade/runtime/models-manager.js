const Models = require("../models");
const Sources = require("../model-sources");
const SteamClient = require("../steam-client-models");
const Releases = require('../lossless-catalog');
const {runDownloadTask} = require("../../runtime/download-manager");
const STEAMCMD_DESCRIPTION = "Downloads SteamCMD from Valve and opens Terminal for Steam sign-in and Steam Guard, separately from the Steam desktop app. An account that owns Lossless Scaling is required. Rosetta may be installed after consent. Compatible models are imported automatically; temporary downloads and sign-in files are removed. CrossOver and the Steam desktop app are not required.";

function runImport(context, action, detail) {
  return runDownloadTask(context.downloads, {managerId: "graphics-models", sectionId: "default", kind: "import",
    label: "Lossless Scaling models", detail,
    dedupeKey: `lossless-import:${context.userDataDir}:${context.runtimePath || "findInstalled"}`}, task => {
    const signal = context.signal && task.signal ? AbortSignal.any([context.signal, task.signal]) : context.signal || task.signal || undefined;
    return action({...context, signal, onProgress: task.onProgress});
  }, {onProgress: context.onProgress});
}
function importRuntime(context = {}) { return runImport(context, Models.importModel, "Inspecting models…"); }

// Imported files carry separate LS1 spatial upscaling and LSFG frame generation
// models; each family is available once one ready file is compatible with it.
const FAMILIES = Object.freeze([{ id: "ls1", label: "LS1 spatial upscaling" }, { id: "lsfg", label: "LSFG frame generation" }]);
const carries = (item, prefix) => item.ready !== false &&
  Object.entries(item.inspection?.capabilities || {}).some(([key, value]) => key.startsWith(prefix) && value?.compatible === true);
function modelFamilies(installed) {
  return FAMILIES.map(family => ({ ...family, available: installed.some(item => carries(item, family.id)) }));
}
// Each imported file names the families it provides.
function fileDetail(item) {
  const families = FAMILIES.filter(family => carries(item, family.id)).map(family => family.label);
  return families.length ? `Provides ${families.join(" and ")}.` : undefined;
}

function normalizeSettings(value) {
  return { defaultVersion: /^sha256-[a-f0-9]{64}$/.test(value?.defaultVersion || "") ? value.defaultVersion : null };
}
function getState({ userDataDir, settings, runtimeSettings, root, platform, macOSVersion } = {}) {
  const steamClient = process.platform === "darwin" && SteamClient.findClient();
  const installed = Models.listManaged(userDataDir).map(item => ({ ...item, detail: fileDetail(item), removalLabel: "Remove",
    removalConfirm: "Remove this imported model copy? The original Lossless Scaling files will remain unchanged." }));
  const versions = installed.map(item => item.version), versionLabels = Object.fromEntries(installed.map(item => [item.version, item.versionLabel]));
  const releaseCatalog = Releases.read(userDataDir), releases = releaseCatalog?.entries || [];
  for (const row of releases) versionLabels[row.version] = row.versionLabel;
  const catalog = { status: "success", delivery: "local-files", versions, versionLabels, installable: false, importable: Models.inspectionAvailable(),
    importLabel: "Import DLL…", importBusyLabel: "Inspecting models…",
    importInputKinds: ["file"], importExtensions: ["dll"],
    importDescription: "Copies the compatible models of a Lossless Scaling DLL into MacLauncher. The copy stays usable when Steam updates or removes the original, which remains unchanged.",
    refreshLabel: "Reload installed models", supportsLatestOnly: false, fetchedAt: null, error: null,
    latestInstalledVersion: versions[0] || null, latestAvailableVersion: null, updateAvailable: false };
  // A default chosen in Runtimes is kept; otherwise MacLauncher uses the first ready model.
  const saved = normalizeSettings(settings).defaultVersion;
  const section = { id: "default", label: "Lossless Scaling", supportsDefault: true, installed, installing: null,
    capabilities: modelFamilies(installed),
    registrationPresentation: { label: "Use DLL in place…",
      description: "Uses a Lossless Scaling DLL where it is, without copying it. When Steam updates or moves that file, it has to be chosen again." },
    components: require("./components").getComponents({ root, platform, macOSVersion, userDataDir, settings: runtimeSettings ? { runtimes: runtimeSettings } : undefined, installed: installed.filter(item => item.ready !== false) }),
    componentsDescription: "Included components follow MacLauncher updates; MetalFX follows macOS updates. Available game options depend on the renderer and the inputs it provides.",
    description: "Lossless Scaling provides LS1 spatial upscaling and LSFG frame generation models. They can be downloaded through Steam, found in an existing installation or imported from a DLL. An account that owns Lossless Scaling is required.",
    setupActions: [
      { id: "findInstalled", label: "Installed copies", buttonLabel: "Find in Steam or CrossOver", available: Models.inspectionAvailable(),
        description: "Finds compatible DLLs in standard Steam libraries, Steam console downloads and CrossOver bottles, and imports them. No network access." },
      { id: "downloadSteam", label: "Steam download", buttonLabel: "Download with Steam…", available: Models.inspectionAvailable() && process.platform === "darwin",
        description: steamClient ? "Uses the installed Mac Steam client and its signed-in account to download Windows files, then imports compatible models automatically. The account must own Lossless Scaling. Steam keeps the downloaded files. Cancel stops waiting and importing; Steam may finish its own download. CrossOver is not required." : STEAMCMD_DESCRIPTION },
      ...(steamClient ? [{ id: "downloadSteamCMD", label: "SteamCMD download", buttonLabel: "Download with SteamCMD…",
        available: Models.inspectionAvailable(), description: STEAMCMD_DESCRIPTION }] : [])
    ],
    defaultVersion: saved || installed.find(item => item.ready !== false)?.version || null, defaultSource: saved ? "saved" : "manager",
    versionLabels, catalog, variants: [] };
  catalog.sourceUrl = Sources.STORE_URL; catalog.source = Sources.STORE_URL;
  // The version menu downloads exact Steam manifests, so it lists only those;
  // imported and found files are installed rows. A listed manifest whose model
  // is installed is marked available without a download.
  Object.assign(catalog, {versions: releases.map(row => row.version), versionLabels,
    delivery: 'download', fetchedAt: releaseCatalog?.fetchedAt || null, refreshLabel: 'Refresh Steam manifest history',
    installable: Boolean(steamClient && releases.length), installableVersions: steamClient ? releases.map(row => row.version) : [],
    latestAvailableVersion: releases[0]?.version || null,
    versionRequirements: Object.fromEntries(releases.map(row => [row.version, {requiresDownload: !installed.some(item => Releases.installedManifest(item) === row.manifestId),
      available: installed.some(item => Releases.installedManifest(item) === row.manifestId), requiresBuild: false,
      ...(!steamClient ? {installReason: 'Install Steam for Mac to download an exact depot manifest, or import an installed DLL.'} : {})}]))});
  section.sourceLinks = [{label: 'Lossless Scaling on Steam', url: Sources.STORE_URL}, {label: 'SteamDB manifest history (third-party)', url: Releases.sourceUrl}];
  return { ...section, id: "graphics-models", sections: [section] };
}

module.exports = {
  id: "graphics-models", label: "Graphics",
  ui: { groupId: "graphics", tabLabel: "Graphics", sectionLabel: "Lossless Scaling", order: 0, memberOrder: 0, management: "managed" },
  normalizeSettings, getState, importRuntime, coordinateImportRuntime: importRuntime,
  prepareLocalState: ({root, app, ...options} = {}) => require("../hardware-support").inspect(root || require("..").runtimeRoot(app), options),
  performSetupAction: context => {
    if (context.setupActionId === "findInstalled") return runImport(context, Sources.importFound, "Finding installed models…");
    if (context.setupActionId === "downloadSteam" && SteamClient.findClient()) return SteamClient.downloadWithClient(context);
    if (["downloadSteam", "downloadSteamCMD"].includes(context.setupActionId)) return require("../steam-models").downloadFromSteam(context);
    throw new Error("Unknown graphics model action.");
  },
  refreshCatalog: async context => { await Releases.refresh(context); return getState(context).catalog; },
  installRuntime: async context => {
    const release = Releases.read(context.userDataDir)?.entries.find(row => row.version === context.version);
    const installed = release && Models.listInstalled(context.userDataDir).find(row => Releases.installedManifest(row) === release.manifestId);
    if (installed) return installed;
    if (!release) throw Error('Refresh the Steam manifest history and choose an available version.');
    if (!SteamClient.findClient()) throw Error('Install Steam for Mac to download an exact depot manifest, or import an installed DLL.');
    return Releases.recordInstalled(await SteamClient.downloadWithClient({...context, manifestId: release.manifestId}), release.manifestId);
  },
  uninstallRuntime: ({ userDataDir, version }) => Models.removeModel(userDataDir, version),
  applySettingsUpdate: (action, payload, settings) => action === "setDefault"
    ? normalizeSettings({ defaultVersion: payload?.version }) : normalizeSettings(settings),
  updateSettingsAfterUninstall: (settings, _payload, { userDataDir } = {}) => {
    const current = normalizeSettings(settings);
    return Models.listInstalled(userDataDir).some(item => item.version === current.defaultVersion) ? current : { defaultVersion: null };
  },
  core: Models
};
require("../../runtime/custom-runtime").configure(module.exports, { defaultsPath: () => ["defaultVersion"],
  prepare: Models.prepareCustom, inspect: Models.inspectCustom, providers: [{ core: Models, lists: { listInstalled: "default" },
    resolves: { resolveModel: { section: "default", userDataDir: ({ args }) => args[0], version: ({ args }) => args[1],
      compatible: (install, { args }) => install.inspection?.capabilities?.[args[2]]?.compatible,
      missing: "The registered graphics model is unavailable or incompatible." } } }] });
