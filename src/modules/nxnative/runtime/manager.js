const { createManagedPythonTool } = require("../../shared/runtime/managed-python-tool");
const Upstream = require("../../shared/runtime/upstream");
const Custom = require("../../shared/runtime/custom-runtime");
const { githubCommitSource } = require("../../shared/runtime/github-runtime-catalog");
const { selectRuntimeVersion, managerDefaultVersion, savedDefaultVersion } = require("../../shared/runtime/version-choices");
const { createManager: createLegacyManager } = require("./legacy-manager");
const NativeTools = require("./native-tools");

const SOURCE_FILES = ["scripts/build_ipa_from_nsp.py", "dm/tools/nso2elf.py", "dm/host/front_mac.m"];
const gitVersion = version => /^git-[a-f0-9]{40}$/.test(version || "");
const OWNER = "seedds", REPOSITORY = "nxnative";

// The upstream source revision a native-tools package was built from. Its host
// and shader chain match that revision; upstream changes the chain several
// times a day, so a newer commit usually needs another host.
function pairing(native) {
  const requirement = native?.ready ? native.sourceRequirement : null;
  const revision = String(requirement?.nativeSourceRevision || "").toLowerCase();
  return /^[a-f0-9]{40}$/.test(revision) ? { version: `git-${revision}`, revision, committedAt: requirement.nativeSourceCommittedAt || null } : null;
}
// The commit row of a paired revision in the shape githubCommits lists. The
// pair is usually older than the newest commits the list fetches.
function pairedRow({ revision, committedAt }) {
  const base = githubCommitSource({ sha: revision, commit: { committer: { date: committedAt } } }, { owner: OWNER, repo: REPOSITORY });
  return { version: base.version, revision, sourceUrl: base.sourceUrl, ...(base.committedAt ? { publishedAt: base.committedAt } : {}),
    label: base.versionLabel, files: [{ name: `${REPOSITORY}-${revision}.zip`, url: base.url }] };
}

function createManager(dependencies = {}) {
  // The newest commits, and the commit each installed native-tools package was
  // built from, so its paired source can be installed.
  const commits = Upstream.githubCommits({ repository: `${OWNER}/${REPOSITORY}`, recognize: () => ({ archive: true }) });
  const upstream = { ...commits, async discover(options = {}) {
    const rows = await commits.discover(options), seen = new Set(rows.map(row => row.version));
    for (const pair of options.userDataDir ? pairs(options.userDataDir) : []) if (!seen.has(pair.version)) { seen.add(pair.version);rows.push(pairedRow(pair)); }
    return rows;
  } };
  const source = dependencies.sourceManager || createManagedPythonTool({ id: "nxnative", sourceId: "upstream", label: "nxnative",
    archiveLimits: { archive: 128 * 1024 ** 2, expanded: 2 * 1024 ** 3, entries: 100000 },
    scriptName: SOURCE_FILES[0], requiredFiles: SOURCE_FILES, sourceUrl: `https://github.com/${OWNER}/${REPOSITORY}`, upstream });
  const legacy = dependencies.legacyManager || createLegacyManager(dependencies);
  const tools = dependencies.toolsManager || NativeTools.createManager(dependencies);
  function pairs(userDataDir) {
    try {
      return (tools.getState({ userDataDir }).installed || []).filter(row => row.ready !== false && typeof row.version === "string")
        .map(row => pairing(tools.resolveSelection(null, {}, userDataDir, { version: row.version, verification: "status" }))).filter(Boolean);
    } catch { return []; }
  }
  // Source precedence: this game's choice, a game recommendation, the saved
  // default, then the source the selected native tools were built from, then
  // the newest installed or listed source.
  function choice(entry, settings, userDataDir, options = {}) {
    const manual = [options.version, entry?.runtimeData?.nxnative?.version]
      .find(value => typeof value === "string" && !["", "auto", "latest"].includes(value.trim()));
    const recommendation = options.recommendedVersion ?? options.recommended;
    const explicit = selectRuntimeVersion({ manual, recommended: manual ? null : typeof recommendation === "function" ? recommendation() : recommendation }).version;
    if (explicit) return { version: explicit, source: "explicit" };
    const state = manager.getState({ userDataDir, settings: settings?.runtimes?.nxnative, runtimeSettings: settings?.runtimes });
    const installed = state.installed.filter(row => row.ready !== false).map(row => row.version);
    const listed = state.catalog.versions.filter(version => !state.catalog.versionRequirements?.[version]?.installReason);
    // A saved default that is neither listed nor installed gives way to the automatic choice.
    const saved = savedDefaultVersion(source.normalizeSettings(settings?.runtimes?.nxnative).defaultVersion, { listed: state.catalog.versions, installed });
    if (saved) return { version: saved, source: "saved" };
    const native = tools.resolveSelection(entry, settings, userDataDir), paired = pairing(native);
    if (paired) return { version: paired.version, source: "paired" };
    return { version: managerDefaultVersion({ listed, installed: state.installed.map(row => row.version).filter(version => installed.includes(version)) }),
      source: "automatic", toolsReady: Boolean(native.ready) };
  }
  const runtimeUses = (version, sourceInstall, native) => sourceInstall && native.ready ? [
    { managerId: "nxnative", version, sectionId: "default", sourcePath: sourceInstall.root || sourceInstall.installDir },
    { managerId: NativeTools.ID, version: native.version, sectionId: "default", sourcePath: native.install.installDir || native.install.root }
  ] : [];
  function fromSource(version, sourceInstall, settings, userDataDir, entry) {
    const native = tools.resolveSelection(entry, settings, userDataDir);
    return { version, sourceInstall, toolsVersion: native.version, toolsManagerId: NativeTools.ID,
      install: native.install, ready: Boolean(sourceInstall && native.ready && native.sourceRequirement),
      runtimeUses: runtimeUses(version, sourceInstall, native),
      reason: !sourceInstall ? "The selected nxnative source is not installed." : native.reason || (!native.sourceRequirement ? "The selected native tools do not expose source selection." : null) };
  }
  function resolveSelection(entry, settings, userDataDir, options = {}) {
    const { version, source: origin, toolsReady } = choice(entry, settings, userDataDir, options);
    // Without native tools the paired source is not known yet: installation
    // installs the tools first and then the source they were built from,
    // instead of the newest commit.
    if ((!version || gitVersion(version)) && origin === "automatic" && !toolsReady)
      return { version: null, ready: false, install: null, sourceInstall: null, discoveryRequired: true, installResolvesVersion: true,
        reason: "The nxnative native tools are not installed." };
    if (version) return gitVersion(version) ? fromSource(version, source.resolve({ userDataDir, version }), settings, userDataDir, entry)
      : legacy.resolveSelection(entry, settings, userDataDir, { ...options, version });
    return { version: null, ready: false, install: null, sourceInstall: null, discoveryRequired: true,
      reason: "No nxnative versions are available to download." };
  }

  // Download consent names the runtime plainly and gives the size its catalog
  // lists. The upstream source snapshot has no listed size.
  function downloadConsent(entry, settings, userDataDir, version, { update = false } = {}) {
    const listedBytes = (owner, wanted) => {
      try { return owner.core.listDiscoveredCatalog({ userDataDir }).find(pin => pin.version === wanted)?.asset?.bytes || 0; } catch { return 0; }
    };
    const size = bytes => bytes > 0 ? ` (${Math.max(0.1, bytes / 1048576).toFixed(1)} MB)` : "";
    const native = tools.resolveSelection(entry, settings, userDataDir), name = entry?.name || "this game";
    let parts;
    if (version && !gitVersion(version)) parts = `the Switch runtime${size(listedBytes(legacy, version))} from MacLauncher Builds`;
    else if (update) parts = "newer Switch runtime tools from MacLauncher Builds";
    else if (!native.ready) parts = `the Switch runtime tools${size(listedBytes(tools, native.version))} from MacLauncher Builds and the matching nxnative source from GitHub`;
    else parts = "the matching nxnative source from GitHub";
    return update
      ? { label: "Switch runtime", message: "Update the Switch runtime?", detail: `${name} needs a newer Switch runtime for this game format or game update choice. The download is ${parts}.` }
      : { label: "Switch runtime", message: "Download the Switch runtime?", detail: `Required to run ${name}. The download is ${parts}.` };
  }

  const manager = { ...source, id: "nxnative", label: "nxnative", sourceManager: source, legacyManager: legacy, toolsManager: tools,
    ui: { ...legacy.ui, tabLabel: "nxnative", sectionLabel: "nxnative", management: "managed" }, resolveSelection, downloadConsent,
    getState(options = {}) {
      const state = source.getState(options), old = legacy.getState(options);
      const native = tools.resolveSelection(null, { runtimes: options.runtimeSettings || { nxnative: options.settings } }, options.userDataDir);
      const sources = state.installed.filter(row => !row.custom).map(row => ({ ...row, ready: row.ready !== false && native.ready && Boolean(native.sourceRequirement),
        runtimeUses: runtimeUses(row.version, row, native),
        ...(!native.ready ? { reason: native.reason, status: "native-tools-required" } : {}) }));
      const installed = [...sources, ...old.installed.filter(row => !row.custom)];
      const paired = pairing(native), pairedVersions = paired && !state.catalog.versions.includes(paired.version) ? [paired.version] : [];
      const sourceRequirements = Object.fromEntries([...new Set([...state.catalog.versions, ...pairedVersions, ...sources.map(row => row.version)])].map(version => {
        const present = sources.some(row => row.version === version && row.ready);
        return [version, { ...state.catalog.versionRequirements[version], available: present, requiresDownload: !present,
          requiresBuild: false, installLabel: "Install" }];
      }));
      const {sourceCatalog}=require('../../shared/runtime/runtime-sources');
      const { sections, ...view } = { ...state, installed, catalog: { ...state.catalog, latestInstalledVersion: installed[0]?.version || null,
        versions:[...new Set([...state.catalog.versions,...pairedVersions,...old.catalog.versions])],
        ...(pairedVersions.length ? { versionLabels: { ...state.catalog.versionLabels, [paired.version]: pairedRow(paired).label } } : {}),
        sources:[sourceCatalog(state.catalog,{id:'upstream',label:'Upstream',source:state.catalog.source}),
          sourceCatalog(old.catalog,{id:'builds',label:'MacLauncher Builds',source:old.catalog.source})],
        versionRequirements: { ...old.catalog.versionRequirements,...sourceRequirements, ...Object.fromEntries(old.installed.filter(row => !row.custom).map(row => [row.version,
          { available: row.ready !== false, requiresDownload: false, requiresBuild: false, installLabel: "Installed" }])) } } };
      const saved = source.normalizeSettings(options.settings).defaultVersion;
      const defaultVersion = selectRuntimeVersion({ defaultVersion: saved || paired?.version, fallback: managerDefaultVersion({
        listed: view.catalog.versions.filter(version => !view.catalog.versionRequirements[version]?.installReason),
        installed: installed.filter(row => row.ready !== false).map(row => row.version) }) }).version;
      view.defaultVersion = defaultVersion;view.defaultSource = saved ? "saved" : "manager";
      return { ...view, sections: [{ ...sections[0], ...view, id: "default", label: "nxnative versions" }] };
    },
    async refreshCatalog(options = {}, ...args) { await source.refreshCatalog(options, ...args); return manager.getState(options).catalog; },
    async installRuntime(options = {}) {
      const picked = choice(null, options.settings, options.userDataDir, options), selected = picked.version;
      if (Custom.isPath(selected)) return manager.installRuntime({ ...options, version: selected });
      if (selected && !gitVersion(selected)) return legacy.installRuntime({ ...options, version: selected });
      // The native tools come first: an automatic source is the one they were built from.
      const install = await tools.installRuntime({ ...options, version: undefined });
      const wanted = picked.source === "automatic" ? choice(null, options.settings, options.userDataDir, { ...options, version: undefined }).version : selected;
      const sourceInstall = await source.installRuntime({ ...options, version: gitVersion(wanted) ? wanted : undefined }, dependencies);
      const version = sourceInstall.version;
      const result = fromSource(version, sourceInstall, options.settings, options.userDataDir);
      if (!result.ready) throw new Error(result.reason);
      const paired = pairing(tools.resolveSelection(null, options.settings, options.userDataDir));
      return { ...sourceInstall, sourceInstall, toolsVersion: install.version, toolsManagerId: NativeTools.ID, install,
        runtimeUses: result.runtimeUses, ...(paired ? { pairedVersion: paired.version } : {}) };
    },
    // The source the native tools were built from is already the automatic
    // choice; saving it as the default would keep it after the tools change.
    updateSettingsAfterInstall(settings, installed, data) {
      return installed?.pairedVersion && installed.pairedVersion === installed.version ? settings : source.updateSettingsAfterInstall(settings, installed, data);
    },
    uninstallRuntime(options = {}) { return (gitVersion(options.version) ? source : legacy).uninstallRuntime(options); },
    updateSettingsAfterUninstall(settings, payload) {
      return source.normalizeSettings(settings).defaultVersion === payload.version ? { ...settings, defaultVersion: null } : settings;
    }
  };
  const sourceInspect = source.customRuntime.inspect, legacyInspect = legacy.customRuntime.inspect;
  Custom.configure(manager, { inspect(runtimePath, options) {
    try {
      const sourceInstall = { ...sourceInspect(runtimePath, options), version: runtimePath, source: "custom" };
      const selected = fromSource(runtimePath, sourceInstall, null, options.userDataDir);
      return { ...sourceInstall, ...selected, selectionKind: "source", installable: true, requiresDownload: !selected.ready };
    }
    catch { return { ...legacyInspect(runtimePath, options), selectionKind: "legacy" }; }
  }, selection(install, { settings, userDataDir }) {
    return install.selectionKind === "source" ? fromSource(install.version, install.sourceInstall, settings, userDataDir) : { install, ready: true, reason: null };
  }, async prepareInstall(registered, options) {
    if (registered.selectionKind !== "source") return registered;
    await tools.installRuntime({ ...options, version: undefined });
    const selected = fromSource(registered.version, registered.sourceInstall, options.settings, options.userDataDir);
    if (!selected.ready) throw new Error(selected.reason);
    return { ...registered, ...selected, requiresDownload: false };
  } });
  Custom.instrumentManagers([manager]);
  return manager;
}
module.exports = createManager();
module.exports.createManager = createManager;
