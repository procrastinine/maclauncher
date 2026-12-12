const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const Native = require("./local-native");
const { throwIfAborted } = require("./download-utils");
const Upstream = require("./upstream");
const { runDownloadTask } = require("./download-manager");
const { buildRuntimeDownloadMeta } = require("./runtime-downloads");
const RuntimeCatalog = require("./runtime-catalog");
const { sanitizeErrorMessage } = require("../../../core/runtime-errors.mjs");
const Architecture = require("./architecture");
const ReadPass = require("./read-pass");
const { systemVersionSync, versionAtLeast } = require("./bundled-native");
const Custom = require("./custom-runtime");
const { selectRuntimeVersion, installedRuntimeVersion, managerDefaultVersion } = require("./version-choices");

// Catalog sorts compare often enough that each comparison reuses one module lookup.
let versionOrder;
const VersionOrder = () => versionOrder ||= require("./version-order.mjs");

// Release stems retain their committed ordering; source hashes identify builds.
function compareRuntimeVersions(left, right) {
  const sourceID = /^(?=[a-f0-9]*[a-f])[a-f0-9]{7,}(?:[-_]|$)/i;
  if (sourceID.test(String(left)) || sourceID.test(String(right))) return 0;
  const stem = value => String(value).replace(/[-_][a-f0-9]{7,}(?:[-_].*)?$/i, "");
  return VersionOrder().compareVersions(stem(right), stem(left));
}

function hashFile(filePath, algorithm = "sha256") {
  const hash = crypto.createHash(algorithm);
  const fd = fs.openSync(filePath, "r");
  try {
    const data = Buffer.alloc(1024 * 1024);
    let count;
    while ((count = fs.readSync(fd, data, 0, data.length, null))) hash.update(data.subarray(0, count));
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

// Module preparation may return source/signature/payload evidence. Keep this
// nested, bounded and immutable; it cannot override the shared version,
// archive or executable identities and caller-owned objects are never retained.
function installationEvidence(value) {
  if (value === undefined) return undefined;
  if (!value || Array.isArray(value) || typeof value !== "object") throw new Error("Runtime installation metadata must be a serializable object.");
  const active = new Set();
  function clone(current) {
    if (current === null || typeof current === "boolean") return current;
    if (typeof current === "number" && Number.isFinite(current)) return current;
    if (typeof current === "string") return current;
    if (Array.isArray(current) || current && typeof current === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(current))) {
      if (active.has(current)) throw new Error("Runtime installation metadata contains a cycle.");
      active.add(current);
      try { return Object.freeze(Array.isArray(current) ? current.map(clone) : Object.fromEntries(Object.entries(current).map(([key, item]) => [key, clone(item)]))); }
      finally { active.delete(current); }
    }
    throw new Error("Runtime installation metadata contains a non-serializable value.");
  }
  return clone(value);
}

// An upstream executable's own deployment version is its macOS floor, so a
// publisher release needs no recorded requirement. The slice for the build's
// CPU decides. MacLauncher Builds records already state the sealed floor.
function executableFloor(file, architecture) {
  try {
    const slices = require("./macho-load-commands").readMachOLoadCommands(file).slices;
    const slice = slices.find(item => item.architecture === (architecture === "x64" ? "x86_64" : "arm64")) || slices.find(item => item.architecture === "x86_64");
    return /^[1-9]\d{0,2}\.\d{1,3}\.\d{1,3}$/.test(slice?.minimumMacOS || "") ? slice.minimumMacOS : null;
  } catch { return null; }
}

// Versions come only from discovery: an upstream source, MacLauncher Builds
// records or a module's discovery callback. The manager has no option that
// names a version. Installed versions stay resolvable offline from their
// installation records. Release lists are displayed only after an explicit
// query or from a local cache. Every pinned manager offers the user's own
// default version, as other multi-version runtimes do, unless a game needs its
// exact engine version.
function createSingleArchitectureManager({ installationArchitecture, shareDiscovery, id, label, versionCompatibility, discoverCatalog, upstream, catalogSources, projectBuilds, buildsRepository, upstreamUrl, upstreamLabel, resolveExecutable, inspectRuntime = Native.resolveLocalRuntime, verifyArtifact, prepareInstall, prepareInstalled, buildRuntime, buildSourcePath, sourceUrl, sourceLabel, sourceName, sourceDescription, formatVersionLabel, versionContents, buildHelpUrl, buildRequirements, bundledRuntime, legacyInstalledRuntime, formerIds = [], bundledExecution = "copy", distributionRequired = false, importLocal = false, nativeLibrary = false, supportsDefault = true, customRuntime = true, maxEntries = 500, dependencies = {} }) {
  if (typeof distributionRequired !== "boolean") throw new Error("Runtime distribution requirements must be explicit booleans.");
  if (typeof importLocal !== "boolean") throw new Error("Local runtime imports must be explicitly enabled.");
  if (typeof nativeLibrary !== "boolean") throw new Error("Native library runtimes must be explicitly enabled.");
  if (typeof supportsDefault !== "boolean") throw new Error("Runtime default selection must be an explicit boolean.");
  if (typeof inspectRuntime !== "function") throw new Error("Runtime executable inspection requires a callback.");
  if (!/^[a-z0-9-]+$/.test(id || "") || typeof discoverCatalog !== "function" && !upstream && !projectBuilds) {
    throw new Error("Pinned native manager needs an id and a release source.");
  }
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 2000) throw new Error("Pinned native catalog limit must be an integer from 1 to 2000.");
  if (buildRuntime !== undefined && typeof buildRuntime !== "function") throw new Error("Native source installation requires a build callback.");
  if (discoverCatalog !== undefined && typeof discoverCatalog !== "function") throw new Error("Native release discovery requires a catalog callback.");
  if (prepareInstall !== undefined && typeof prepareInstall !== "function") throw new Error("Native installation preparation requires a callback.");
  if (verifyArtifact !== undefined && typeof verifyArtifact !== "function") throw new Error("Runtime artifact verification requires a callback.");
  if (buildSourcePath !== undefined && (typeof buildSourcePath !== "string" || !path.isAbsolute(buildSourcePath))) throw new Error("Default runtime source checkout must be an absolute local path.");
  if (sourceUrl !== undefined && (typeof sourceUrl !== "string" || !sourceUrl.startsWith("https://"))) throw new Error("Runtime source URL must use HTTPS.");
  if (buildHelpUrl !== undefined && (typeof buildHelpUrl !== "string" || !/^https?:\/\//.test(buildHelpUrl))) throw new Error("Runtime setup URL must use HTTP or HTTPS.");
  if (bundledRuntime !== undefined && (!bundledRuntime || typeof bundledRuntime.resolve !== "function" ||
    typeof bundledRuntime.install !== "function" || typeof bundledRuntime.verifyInstalled !== "function")) {
    throw new Error("Bundled runtime integration requires resolve, install and verifyInstalled callbacks.");
  }
  if (!["copy", "direct"].includes(bundledExecution) || bundledExecution === "direct" && typeof bundledRuntime?.resolveRuntime !== "function")
    throw new Error("The included runtime cannot be resolved.");
  if (legacyInstalledRuntime !== undefined && typeof legacyInstalledRuntime?.verifyInstalled !== "function")
    throw new Error("Existing runtime installations require an integrity verifier.");
  if (!Array.isArray(formerIds) || formerIds.some(former => typeof former !== "string" || !/^[a-z0-9-]+$/.test(former) || former === id))
    throw new Error("Former runtime manager ids must be other valid manager ids.");
  const catalogPath = (directory, managerId) => {
    const selected = RuntimeCatalog.catalogPath(directory, managerId, installationArchitecture);
    return fs.existsSync(selected) ? selected : RuntimeCatalog.catalogPath(directory, managerId);
  };
  const readRuntimeCatalog = options => RuntimeCatalog.readRuntimeCatalog({ ...options, sourceId: installationArchitecture }) || RuntimeCatalog.readRuntimeCatalog(options);
  const writeRuntimeCatalog = options => {
    const selected = RuntimeCatalog.writeRuntimeCatalog({ ...options, sourceId: installationArchitecture });
    const previous = RuntimeCatalog.readRuntimeCatalog({...options, maxEntries: 2000});
    const merge = field => [...new Map([...(previous?.[field] || []).filter(row => !Architecture.matchesArchitecture(row, installationArchitecture)),
      ...(options[field] || [])].map(row => [`${row.version}/${Architecture.recordArchitecture(row) || installationArchitecture}`, row])).values()].slice(0, 2000);
    RuntimeCatalog.writeRuntimeCatalog({...options, maxEntries: 2000, entries: merge("entries"), retainedEntries: merge("retainedEntries")});
    return selected;
  };
  // An upstream source lists the versions; each listed file becomes a catalog row.
  if (upstream) discoverCatalog = Object.assign(async options => upstreamPins(await upstream.discover(options)),
    { allArchitectures: upstream.discover.allArchitectures === true });
  const projectPackages = projectBuilds && require("./project-native-package").createProjectNativePackage(projectBuilds,
    { id, catalog: [], nativeLibrary, dependencies: dependencies.projectBuilds || {} });
  if (projectPackages) {
    const upstreamDiscovery = projectBuilds.upstreamMacDownloads === true ? discoverCatalog : null;
    discoverCatalog = async options => {
      if (options.sourceId === "builds") return projectPackages.discover(options);
      if (options.sourceId === "upstream") {
        if (!upstreamDiscovery) throw new Error("This runtime has no upstream Mac download source.");
        return upstreamDiscovery(options);
      }
      const [hosted, upstream] = await Promise.allSettled([
        projectPackages.discover(options), upstreamDiscovery ? upstreamDiscovery(options) : []
      ]);
      // A failed hosted provider retains the previous complete catalog.
      if (hosted.status === "rejected") throw hosted.reason;
      return [...hosted.value, ...(upstream.status === "fulfilled" ? upstream.value : [])];
    };
    discoverCatalog.allArchitectures = upstreamDiscovery?.allArchitectures === true || !upstreamDiscovery;
  }
  let manager;
  if (catalogSources) discoverCatalog = Object.assign(options => catalogSources.find(source => source.id === options.sourceId).discover(options), { allArchitectures: true });
  if (shareDiscovery && discoverCatalog) discoverCatalog = shareDiscovery(discoverCatalog, Boolean(buildsRepository));
  const sourceIds = catalogSources ? catalogSources.map(source => source.id) : projectPackages ? projectBuilds.upstreamMacDownloads === true ? ["builds", "upstream"] : ["builds"]
    : buildsRepository ? ["builds"] : ["upstream"];
  const catalogLimit = Math.min(2000, maxEntries * sourceIds.length);
  const entries = new Map();
  const validEntry = entry => Boolean(entry && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(entry.version || "") &&
    typeof entry.upstreamRevision === "string" && entry.upstreamRevision && entry.upstreamRevision.length <= 200 &&
    (entry.minimumMacOS === undefined || typeof entry.minimumMacOS === "string" && /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/.test(entry.minimumMacOS) && Number(entry.minimumMacOS.split(".")[0]) > 0) &&
    (entry.unusablePackage === undefined || typeof entry.unusablePackage === "string" && entry.unusablePackage.length > 0 && entry.unusablePackage.length <= 1000) &&
    (!entry.asset || (/^https:\/\//.test(entry.asset.url || "") && (/^[a-f0-9]{64}$/.test(entry.asset.sha256 || "") ||
      (entry.asset.integrity === "publisher-md5" && /^[a-f0-9]{32}$/.test(entry.asset.md5 || "") && typeof verifyArtifact === "function") ||
      // Without a publisher digest, the file's hash is recorded at install.
      entry.asset.integrity === "recorded-local") &&
      path.basename(entry.asset.filename || "") === entry.asset.filename && entry.asset.filename && ![".", ".."].includes(entry.asset.filename) && !entry.asset.filename.includes("\0") &&
      (entry.asset.expiresAt === undefined || typeof entry.asset.expiresAt === "string" && Number.isFinite(Date.parse(entry.asset.expiresAt))))));
  function selectEntries(rows) {
    const selected = new Map();
    for (const row of rows) {
      const previous = selected.get(row.version);
      if (!previous || Architecture.matchesArchitecture(row, installationArchitecture) && !Architecture.matchesArchitecture(previous, installationArchitecture) ||
        Architecture.recordArchitecture(row) === installationArchitecture && Architecture.recordArchitecture(previous) !== installationArchitecture) selected.set(row.version, row);
    }
    return [...selected.values()];
  }
  let versions = [];
  let remoteEntries = [];
  const resolvedVersions = new Set();
  const canonicalVersion = version => typeof version === "string" ? version.trim().replace(/^v(?=\d)/i, "") : "";
  const pinArchitecture = pin => Architecture.recordArchitecture(pin) ||
    (pin?.hostArchitectures?.length === 1 ? Architecture.normalizeArchitecture(pin.hostArchitectures[0]) : null);
  function preferredArchitectures(pins) {
    const native = pins.filter(pin => Architecture.matchesArchitecture(pin, installationArchitecture));
    return native.length ? native : pins.filter(pin => {
      const architecture = pinArchitecture(pin);
      return installationArchitecture === "arm64" && architecture === "x64" &&
        require("./host-capabilities").architectureSupport(architecture).supported;
    });
  }
  function managerDefault(userDataDir, { verification = "status", compatible } = {}) {
    const eligible = pin => !pin.deprecated && !hostReason(pin) && !pin.installReason && (!compatible || compatible(pin));
    const nativeDefaults = pins => {
      const candidates = preferredArchitectures(pins);
      const declared = candidates.filter(pin => [installationArchitecture, "universal"].includes(pinArchitecture(pin)));
      return declared.length ? declared : candidates;
    };
    const listed = nativeDefaults(remoteEntries.filter(pin => eligible(pin) && !assetReason(pin))).sort((a, b) => Number(preview(a)) - Number(preview(b)) || compareRuntimeVersions(a.version, b.version)).map(pin => pin.version);
    const installed = nativeDefaults(listRuntimeRows(userDataDir).filter(row => row.ready !== false && eligible({ ...(row.catalogEntry || entries.get(row.version) || row), ...(row.minimumMacOS ? { minimumMacOS: row.minimumMacOS } : {}) }) &&
      (verification === "status" || resolveInstalled({ userDataDir, version: row.version, verification })))).map(row => row.version).sort(compareRuntimeVersions);
    return managerDefaultVersion({ listed, installed });
  }
  // Whether this CPU lists or holds a build that can run here. The shared
  // build resolver uses it to choose another CPU when this one has none.
  function offersBuild({ userDataDir } = {}) {
    loadCatalog(userDataDir);
    const usable = pin => !pin.deprecated && !pin.installReason && !hostReason(pin) && !assetReason(pin) &&
      Boolean(pin.asset || bundledRuntime || buildRuntime && pin.localBuild !== false) &&
      (!Array.isArray(pin.hostArchitectures) || pin.hostArchitectures.map(Architecture.normalizeArchitecture).includes(installationArchitecture));
    // An installation in a directory that both CPUs read counts only for the
    // CPU its executable runs on.
    return preferredArchitectures(remoteEntries).some(usable) || preferredArchitectures((userDataDir || bundledExecution === "direct"
      ? listRuntimeRows(userDataDir) : []).filter(row => row.ready !== false)).length > 0;
  }
  function hostReason(pin) {
    if (!pin?.minimumMacOS) return null;
    const actual = process.platform === "darwin" || dependencies.systemVersionSync
      ? (dependencies.systemVersionSync || systemVersionSync)() : null;
    return actual && versionAtLeast(actual, pin.minimumMacOS) ? null : `${label} ${pin.version} requires macOS ${pin.minimumMacOS}.`;
  }
  // Why a listed download cannot be installed on this Mac now: an expired
  // link, a package this launcher found it cannot use, or a reason its source
  // reads live, such as a loader application that is not installed
  // (`dependencies.listedReason`).
  const assetReason = pin => pin?.asset?.expiresAt && Date.parse(pin.asset.expiresAt) <= (dependencies.now || Date.now)()
    ? "This build's download expired. Refresh versions to find a current build." : pin?.unusablePackage || pin && dependencies.listedReason?.(pin) || null;
  let discoveryState = { status: "idle", fetchedAt: null, error: null, source: sourceUrl || null, mode: null };
  const sourceStates = Object.fromEntries(sourceIds.map(sourceId => [sourceId, { status: "idle", fetchedAt: null, error: null, mode: null }]));
  const discoveryPromises = new Map();
  // UI broadcasts only revisit registration/executable metadata. Actual
  // selection, install and explicit Reload retain full integrity checks.
  const displayCache = new Map();
  const includedFailures = new Map();
  const DISPLAY_CACHE_LIMIT = 128;
  const loadedCaches = new Map();
  const loadedInstalledPins = new Map();
  let loadedCatalogDirectory = null;
  function metadataIdentity(file) {
    try {
      const stat = fs.statSync(file, {bigint: true});
      return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
    } catch { return null; }
  }
  const root = userDataDir => {
    if (typeof userDataDir !== "string" || !path.isAbsolute(userDataDir)) throw new Error("An absolute launcher data directory is required.");
    return path.join(userDataDir, "runtimes", id, installationArchitecture);
  };
  // Folders of earlier layouts: this manager's folder without a CPU subfolder,
  // then the folders of managers it replaced. Their versions are used in place.
  const installBases = userDataDir => [path.dirname(root(userDataDir)), ...formerIds.map(former => path.join(userDataDir, "runtimes", former))];
  // Every folder that can hold a version, in lookup order.
  const versionFolders = (userDataDir, version) => installBases(userDataDir).flatMap(base =>
    [path.join(base, version), ...["arm64", "x64", "universal"].map(architecture => path.join(base, architecture, version))]);
  const entrySource = entry => entry.catalogSourceId || (entry.projectPackage ? "builds" : "upstream");
  const sourceFor = pin => catalogSources?.find(source => source.id === entrySource(pin));
  const preview = pin => previewPin(pin) || Boolean(sourceFor(pin)?.isPrerelease?.(pin));
  function mergeEntries(incoming, sourceId) {
    if (!Array.isArray(incoming)) throw new Error("Discovered runtime catalog is not a version list.");
    // Rows this launcher cannot read are left out. A discovery answer without a
    // usable row fails, so the previous list stays.
    const usable = incoming.filter(validEntry).slice(0, sourceId ? maxEntries : catalogLimit);
    if (sourceId && !usable.length && (incoming.length || remoteEntries.some(entry => entrySource(entry) === sourceId)))
      throw new Error(`The ${label} release list has no version this MacLauncher can use. The previous list is kept.`);
    const selected = selectEntries(usable).map(entry => sourceId ? { ...entry, catalogSourceId: sourceId } : entry);
    const combined = sourceId ? [...remoteEntries.filter(entry => entrySource(entry) !== sourceId), ...selected] : selected;
    if (catalogSources) combined.sort((a, b) => sourceIds.indexOf(entrySource(a)) - sourceIds.indexOf(entrySource(b)));
    const deduplicated = new Map();
    for (const original of combined) {
      const version = canonicalVersion(original.version);
      if (deduplicated.has(version)) continue;
      // A floor read from the same file's executable outlives the refresh.
      const known = entries.get(version);
      const measured = known?.minimumMacOS && /^[a-f0-9]{64}$/.test(known.asset?.sha256 || "") &&
        known.asset.sha256 === original.asset?.sha256 &&
        (!original.minimumMacOS || versionAtLeast(known.minimumMacOS, original.minimumMacOS)) ? { minimumMacOS: known.minimumMacOS } : {};
      // So does a package this launcher found it cannot use.
      const unusable = known?.unusablePackage && /^[a-f0-9]{64}$/.test(known.asset?.sha256 || "") && known.asset.sha256 === original.asset?.sha256
        ? { unusablePackage: known.unusablePackage } : {};
      const entry = { ...original, version, ...measured, ...unusable,
        ...(original.sourceKind === "commit" ? {} : { upstreamTag: original.upstreamTag || original.version }) };
      deduplicated.set(version, entry);
      entries.set(version, Object.freeze({ ...entry, ...(entry.asset ? { asset: Object.freeze({ ...entry.asset }) } : {}) }));
    }
    remoteEntries = [...deduplicated.values()];
    // Successful refresh replaces the remote list. Removed releases remain
    // resolvable through installed records, never as stale download options.
    versions = [...new Set([...deduplicated.keys(), ...resolvedVersions])];
  }
  // Within one read pass the installed folders and the catalog file are read once.
  const passOwner = {};
  const passKey = (...parts) => JSON.stringify([Architecture.selectedArchitecture(), ...parts]);
  function loadCatalog(userDataDir) {
    ReadPass.remember(passOwner, passKey("catalog", userDataDir ?? null), () => { readCatalog(userDataDir); return true; });
  }
  function readCatalog(userDataDir) {
    if (userDataDir && loadedCatalogDirectory !== null && loadedCatalogDirectory !== userDataDir) {
      entries.clear();
      versions = []; remoteEntries = []; resolvedVersions.clear();
      loadedCaches.delete(userDataDir); loadedInstalledPins.delete(userDataDir);
      discoveryState = { status: "idle", fetchedAt: null, error: null, source: sourceUrl || null, mode: null };
      for (const sourceId of sourceIds) sourceStates[sourceId] = { ...discoveryState };
    }
    if (userDataDir) {
      loadedCatalogDirectory = userDataDir;
      const directories = [root(userDataDir), ...installBases(userDataDir).flatMap(base => [base, ...["arm64", "x64", "universal"].map(architecture => path.join(base, architecture))])];
      const stamp = directories.map(metadataIdentity).join(":");
      const previous = loadedInstalledPins.get(userDataDir), pending = previous?.pending || new Map();
      let names, installedNames = previous?.names || [];
      if (!previous || previous.stamp !== stamp) {
        names = [...new Set(directories.flatMap(directory => {
          try { return fs.readdirSync(directory, {withFileTypes: true}).slice(0, 500)
            .filter(item => item.isDirectory() && !["arm64", "x64", "universal"].includes(item.name) && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(item.name)).map(item => item.name); }
          catch { return []; }
        }))];
        installedNames = names;
        for (const name of pending.keys()) if (!names.includes(name)) pending.delete(name);
      } else {
        // A writer may create the version directory before its atomic receipt.
        names = [...pending.keys()].filter(name => metadataIdentity(path.join(installDir(userDataDir, name), "runtime.json")) !== pending.get(name));
      }
      loadedInstalledPins.set(userDataDir, {stamp, pending, names: installedNames});
      for (const name of names) {
        if (entries.has(name)) { pending.delete(name);continue; }
        const file = path.join(installDir(userDataDir, name), "runtime.json"), identity = metadataIdentity(file);
        try {
          const record = JSON.parse(fs.readFileSync(file, "utf8")), pin = record.catalogEntry;
          if (!validEntry(pin) || pin.version !== name || record.version !== name || !pin.projectPackage && record.upstreamRevision !== pin.upstreamRevision)
            throw Error("Runtime metadata does not match its version.");
          entries.set(name, Object.freeze(pin));pending.delete(name);
        } catch { pending.set(name, identity); }
      }
      loadedInstalledPins.set(userDataDir, {stamp, pending, names: installedNames});
    }
    if (!userDataDir) return;
    const stamp = metadataIdentity(catalogPath(userDataDir, id));
    if (loadedCaches.has(userDataDir) && loadedCaches.get(userDataDir) === stamp) return;
    const cached = readRuntimeCatalog({ userDataDir, managerId: id, validateEntry: validEntry, maxEntries: catalogLimit });
    if (cached && (!sourceUrl || cached.source === sourceUrl)) {
      for (const entry of cached.retainedEntries || []) {
        if (validEntry(entry) && !entries.has(entry.version)) entries.set(entry.version, Object.freeze(entry));
        if (entry.resolvedForGame === true && validEntry(entry)) resolvedVersions.add(entry.version);
      }
      mergeEntries(cached.entries);
      discoveryState = { status: "success", fetchedAt: cached.fetchedAt, source: cached.source || sourceUrl || null, error: null, mode: null };
      for (const sourceId of sourceIds) {
        const state = cached.sourceStates?.[sourceId];
        sourceStates[sourceId] = state
          ? { status: ["idle", "success", "error"].includes(state.status) ? state.status : "idle", fetchedAt: Number.isFinite(state.fetchedAt) ? state.fetchedAt : null,
            error: typeof state.error === "string" ? sanitizeErrorMessage(state.error).slice(0, 8192) : null,
            failedAt: Number.isFinite(state.failedAt) ? state.failedAt : null, mode: ["all", "latest"].includes(state.mode) ? state.mode : null }
          : { status: "success", fetchedAt: cached.fetchedAt, error: null, mode: null };
      }
      if (sourceIds.length === 1) discoveryState = { ...discoveryState, ...sourceStates[sourceIds[0]] };
    }
    loadedCaches.set(userDataDir, stamp);
  }
  function saveCatalog(userDataDir) {
    if (!userDataDir) return;
    writeRuntimeCatalog({ userDataDir, managerId: id, maxEntries: catalogLimit, entries: remoteEntries,
      retainedEntries: [...entries.values()].filter(entry => !versions.includes(entry.version) ||
        (entry.resolvedForGame === true && !remoteEntries.some(remote => remote.version === entry.version))),
      source: sourceUrl || null, fetchedAt: discoveryState.fetchedAt, sourceStates });
    loadedCaches.set(userDataDir, metadataIdentity(catalogPath(userDataDir, id)));
  }
  // Upstream releases state no macOS floor; the downloaded executable does.
  // When that floor stops an installation, the release keeps it, so the version
  // shows its requirement and is no longer chosen or downloaded on this Mac.
  function rememberFloor(userDataDir, pin, installedPin) {
    const version = canonicalVersion(pin.version), known = entries.get(version), minimumMacOS = installedPin.minimumMacOS;
    if (known && known.asset?.sha256 === pin.asset?.sha256 && !(known.minimumMacOS && versionAtLeast(known.minimumMacOS, minimumMacOS))) {
      entries.set(version, Object.freeze({ ...known, minimumMacOS }));
      remoteEntries = remoteEntries.map(entry => entry.version === version ? { ...entry, minimumMacOS } : entry);
      try { saveCatalog(userDataDir); } catch {}
    }
    return hostReason(installedPin);
  }
  // A listed package that fails this launcher's own package checks keeps the
  // reason with its release, so the same file is not offered or downloaded
  // again. A different file published for the version is offered as usual.
  function rememberUnusablePackage({ userDataDir, version, assetSha256, reason } = {}) {
    loadCatalog(userDataDir);
    const normalized = canonicalVersion(version), known = entries.get(normalized);
    if (!known || !/^[a-f0-9]{64}$/.test(assetSha256 || "") || known.asset?.sha256 !== assetSha256 || typeof reason !== "string" || !reason) return false;
    const unusablePackage = reason.slice(0, 1000);
    entries.set(normalized, Object.freeze({ ...known, unusablePackage }));
    remoteEntries = remoteEntries.map(entry => entry.version === normalized ? { ...entry, unusablePackage } : entry);
    saveCatalog(userDataDir);
    return true;
  }
  async function refreshCatalog(options = {}) {
    let { sourceId } = options;
    const remote = catalogSources?.filter(source => source.delivery !== "local-files").map(source => source.id) || sourceIds;
    if (sourceId === "default") sourceId = remote[0];
    const group = catalogSources?.filter(source => source.group?.id === sourceId);
    const selected = sourceId == null ? remote : group?.length ? group.map(source => source.id) : sourceIds.includes(sourceId) ? remote.filter(id => id === sourceId) : null;
    if (!selected) throw new Error("This runtime download source is unavailable.");
    loadCatalog(options.userDataDir);
    if (!selected.length) return getState({ userDataDir: options.userDataDir }).catalog;
    if (selected.length === 1) return refreshSource({ ...options, sourceId: selected[0] });
    const results = await Promise.allSettled(selected.map(sourceId => refreshSource({ ...options, sourceId })));
    if (results.every(result => result.status === "rejected")) throw results[0].reason;
    return getState({ userDataDir: options.userDataDir }).catalog;
  }
  async function refreshSource({ userDataDir, logger, signal, force = false, latestOnly = false, sourceId } = {}) {
    loadCatalog(userDataDir);
    sourceId ||= sourceIds[0];
    const mode = latestOnly === true ? "latest" : "all", previous = sourceStates[sourceId];
    if (!force && previous.mode === mode && previous.status === "success" && previous.fetchedAt && Date.now() - previous.fetchedAt < 6 * 3600000)
      return getState({ userDataDir }).catalog;
    const pending = discoveryPromises.get(sourceId);
    if (pending) {
      if (pending.mode === mode) return pending.promise;
      try { await pending.promise; } catch {}
      throwIfAborted(signal);
      return refreshSource({ userDataDir, logger, signal, force, latestOnly, sourceId });
    }
    if (userDataDir) { clearDisplayCache(userDataDir); listInstalled(userDataDir); }
    bundledRuntime?.clearCache?.();
    sourceStates[sourceId] = { ...previous, status: "loading", error: null, mode };
    discoveryState = { ...discoveryState, status: "loading", error: null, mode };
    const promise = (async () => {
      try {
        const discovered = await discoverCatalog({ logger, signal, latestOnly, sourceId, arch: installationArchitecture });
        throwIfAborted(signal);
        mergeEntries(discovered, sourceId);
        const fetchedAt = Date.now();
        sourceStates[sourceId] = { status: "success", fetchedAt, error: null, mode };
        discoveryState = { status: "success", fetchedAt, source: sourceUrl || null, error: null, mode };
        saveCatalog(userDataDir);
        return getState({ userDataDir }).catalog;
      } catch (error) {
        const failedAt = Date.now(), message = sanitizeErrorMessage(error.message || String(error));
        sourceStates[sourceId] = { ...previous, status: "error", error: message, failedAt };
        discoveryState = { ...discoveryState, status: "error", error: message, failedAt,
          ...(sourceIds.length === 1 ? { mode: previous.mode, fetchedAt: previous.fetchedAt } : {}) };
        throw error;
      } finally { discoveryPromises.delete(sourceId); }
    })();
    discoveryPromises.set(sourceId, { mode, promise });
    return promise;
  }
  function normalizeVersion(version) {
    const value = canonicalVersion(version);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) || value.endsWith(".") || value.includes(".."))
      throw new Error(`Unsupported ${label} version '${value}'.`);
    return value;
  }
  const installDir = (userDataDir, version) => {
    // CPU folders are storage layouts. A package offered to both CPUs has one
    // lookup order, so its Intel executable can be reused through Rosetta.
    const normalized = normalizeVersion(version), pin = entries.get(normalized), declaredArchitecture = pinArchitecture(pin);
    const directory = ["arm64", "x64", "universal"].includes(declaredArchitecture) ? path.join(path.dirname(root(userDataDir)), declaredArchitecture) : root(userDataDir);
    const selected = path.join(directory, normalized);
    const sharedPackage = !declaredArchitecture && /^[a-f0-9]{64}$/.test(pin?.asset?.sha256 || "");
    if (!sharedPackage && fs.existsSync(selected)) return selected;
    const observed = loadedInstalledPins.get(userDataDir);
    if (observed && !observed.names.includes(normalized)) return selected;
    for (const candidate of versionFolders(userDataDir, normalized)) {
      try {
        const metadata = path.join(candidate, "runtime.json");
        const record = JSON.parse(fs.readFileSync(metadata, "utf8")), declared = pinArchitecture(record) || pinArchitecture(record.catalogEntry);
        if (record.version !== normalized || sharedPackage && record.archiveSha256 !== pin.asset.sha256) continue;
        const runtimePath = record.source === "local" ? record.runtimePath : path.join(candidate, record.executableRelative || "");
        const target = declaredArchitecture && declaredArchitecture !== "universal" ? declaredArchitecture : installationArchitecture;
        if (declared === "universal" || declared === target) return candidate;
        const intelOnAppleSilicon = target === "arm64" &&
          (dependencies.hostArch || require("./host-capabilities").getHostCapabilities().hardwareArch) === "arm64";
        const samePackage = /^[a-f0-9]{64}$/.test(pin?.asset?.sha256 || "") && record.archiveSha256 === pin.asset.sha256;
        if (declared === "x64" && intelOnAppleSilicon && (!declaredArchitecture || declaredArchitecture === "universal" || samePackage)) return candidate;
        if (!declared || declaredArchitecture === "universal") {
          const architectures = Native.readMachOArchitectures(runtimePath, {allowLibrary: nativeLibrary});
          if (architectures.includes(target === "x64" ? "x86_64" : "arm64") || intelOnAppleSilicon && architectures.includes("x86_64")) return candidate;
        }
      } catch {}
    }
    return selected;
  };
  function normalizeSettings(settings) {
    const version = typeof settings?.defaultVersion === "string" ? settings.defaultVersion.trim() : "";
    return { defaultVersion: version && version !== "auto" ? version : null };
  }
  function clearDisplayCache(userDataDir) {
    includedFailures.clear();
    const directory = userDataDir && root(userDataDir);
    for (const key of displayCache.keys()) {
      if (!directory || key.startsWith(directory + path.sep)) displayCache.delete(key);
    }
  }
  function rememberDisplay(directory, key, install, error) {
    displayCache.delete(directory);
    if (displayCache.size >= DISPLAY_CACHE_LIMIT) displayCache.delete(displayCache.keys().next().value);
    displayCache.set(directory, { key, install, ...(error ? { error } : {}) });
  }
  function registrationFailure(userDataDir, version) {
    try { return displayCache.get(installDir(userDataDir, version))?.error; } catch { return null; }
  }
  function identity(file) {
    const stat = fs.statSync(file, { bigint: true });
    if (!stat.isFile()) throw new Error("Runtime metadata or executable is not a regular file.");
    return [stat.dev, stat.ino, stat.size, stat.mode, stat.mtimeNs, stat.ctimeNs].join(":");
  }
  function resolveRegistration({ userDataDir, version, verification = "full" } = {}) {
    let directory, cacheKey, normalized, recordPath, runtimePath, pin;
    try {
      if (!["full", "status"].includes(verification)) return null;
      loadCatalog(userDataDir);
      normalized = normalizeVersion(version);
      directory = installDir(userDataDir, normalized);
      if (!fs.existsSync(directory)) return null;
      recordPath = path.join(directory, "runtime.json");
      const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
      pin = record.catalogEntry && validEntry(record.catalogEntry) && record.catalogEntry.version === normalized
        ? record.catalogEntry : entries.get(normalized);
      if (!pin || record.version !== normalized) throw new Error("The runtime version record does not match the selected version.");
      if (record.source !== 'download' && !pin.projectPackage && record.upstreamRevision !== pin.upstreamRevision)
        throw new Error("The runtime source revision differs from its version record.");
      if (record.bundledExecution === "direct") return null;
      if (record.source !== 'download' && !/^[a-f0-9]{64}$/.test(record.binarySha256 || ""))
        throw new Error("The runtime version record has no valid executable SHA-256.");
      if (!["local", "download", "bundled"].includes(record.source)) throw new Error("The runtime version record has an unknown installation source.");
      if (hostReason(pin)) return null;
      runtimePath = record.source === "local" ? record.runtimePath : path.resolve(directory, record.executableRelative || "");
      cacheKey = JSON.stringify([identity(recordPath), runtimePath, identity(runtimePath), pin.upstreamRevision,
        record.source === "bundled" && record.bundledManifestSha256 ? identity(path.join(directory, "bundle-manifest.json")) : null]);
      const cached = displayCache.get(directory);
      // A known full failure cannot be cleared by a weaker display check.
      // Recheck fully so repairing an auxiliary file can also recover status.
      if (verification === "status" && cached?.error && cached.key === cacheKey) verification = "full";
      if (record.source === "download" && (!runtimePath.startsWith(directory + path.sep) ||
        !pin.projectPackage && (pin.asset?.sha256 ? record.archiveSha256 !== pin.asset.sha256
          : pin.asset?.integrity === "publisher-md5" ? record.archiveMd5 !== pin.asset.md5 || record.artifactVerification?.verified !== true ||
            record.artifactVerification.archiveSha256 !== record.archiveSha256 || !/^[a-f0-9]{64}$/.test(record.archiveSha256 || "")
          : pin.asset?.integrity !== "recorded-local" ||
            (pin.asset.assetId ? record.assetId !== pin.asset.assetId : record.artifactId !== pin.asset.artifactId ||
              (pin.asset.artifactId || pin.asset.bytes !== undefined ? record.archiveBytes !== pin.asset.bytes : record.assetUrl !== pin.asset.url)) ||
            !/^[a-f0-9]{64}$/.test(record.archiveSha256 || "")))) throw new Error("The runtime archive identity differs from its version record.");
      if (record.source === "bundled" && (!runtimePath.startsWith(directory + path.sep) ||
        !(legacyInstalledRuntime || bundledRuntime)?.verifyInstalled({ installDir: directory, record, pin, verification }))) {
        throw new Error("The bundled runtime failed verification.");
      }
      let project;
      if (projectPackages && pin.projectPackage && record.source === "download") {
        project = projectPackages.inspectInstalled(directory, pin, { verification, userDataDir });
        if (runtimePath !== project.executablePath) throw new Error("The runtime executable path differs from its package declaration.");
      }
      if (verification === "status" && cached?.install && cached.key === cacheKey) return cached.install;
      const native = inspectRuntime({ arch: ["arm64", "x64"].includes(Architecture.recordArchitecture(pin)) ? Architecture.recordArchitecture(pin) : installationArchitecture,
        hostArchitecture: dependencies.hostArch || require("./host-capabilities").getHostCapabilities().hardwareArch, runtimePath, runtimeRoot: record.source === 'local' ? undefined : directory, runtimeSource: pin.catalogSourceId, runtimeLabel: pin.versionLabel, runtimeCatalogEntry: pin, runtimeVersion: normalized,
        runtimeInstallationMetadata: record.installationMetadata,
        runtimeBinarySha256: record.binarySha256,
        upstreamRevision: pin.upstreamRevision, expectedSha256: record.source === 'download' ? undefined : record.binarySha256, allowLibrary: nativeLibrary });
      // resolveLocalRuntime already hashes the executable against this record.
      const installed = { ...record, ...native, ...(record.source === 'download' ? {binarySha256: native.sha256} : {}), version: normalized, runtimePath, installDir: directory,
        ...(project ? {
          root: project.root, payloadRoot:project.payloadRoot, manifest:project.manifest, declaration: project.declaration, resolveDependency: project.resolveDependency, dependencyLibraryPaths: project.dependencyLibraryPaths, dependencyReadRoots:project.dependencyReadRoots,
          sourceIdentity: require("./maclauncher-builds").sourceIdentity(pin.projectPackage, {manifest: project.manifest, receiptRevision: record.upstreamRevision}),
          environmentRelative: Object.fromEntries(Object.entries(project.manifest.environmentRelative || {}).map(([key, value]) => [key, path.join(path.relative(directory,project.payloadRoot),value)])),
          runtimeFiles: Object.fromEntries(Object.entries(project.manifest.runtimeFiles || {}).map(([key, value]) => [key, path.join(path.relative(directory,project.payloadRoot),value)]))
        } : {}),
        ...(record.installationMetadata === undefined ? {} : { installationMetadata: installationEvidence(record.installationMetadata) }) };
      if(project) require('./package-dependencies').attach(installed,project);
      rememberDisplay(directory, cacheKey, installed);
      return installed;
    } catch (error) {
      if (directory && (cacheKey || fs.existsSync(directory))) {
        const detail = error?.code === "ENOENT" && error.path === recordPath
          ? fs.existsSync(directory) ? "This runtime installation is incomplete: its version record is missing."
            : `No ${Architecture.architectureLabel(installationArchitecture)} copy is installed.`
          : error?.code === "ENOENT" && error.path === runtimePath ? `The runtime executable is missing: ${path.basename(runtimePath)}.`
          : sanitizeErrorMessage(error?.message || String(error));
        let displayLabel = `${label} ${normalized || version}`;
        try { displayLabel = formatVersionLabel?.(pin || entries.get(normalized), { version: normalized || version, ready: false }) || displayLabel; } catch {}
        rememberDisplay(directory, cacheKey, null, `${displayLabel}: ${detail}`);
      }
      return null;
    }
  }
  function resolveIncluded({ version, verification = "full" } = {}) {
    if (bundledExecution !== "direct") return null;
    let normalized, key;
    try {
      normalized = normalizeVersion(version);
      // Each CPU's manager uses that CPU's included resource only.
      const pin = entries.get(normalized), bundle = bundledRuntime.resolve({ version: normalized, upstreamRevision: pin.upstreamRevision, arch: installationArchitecture, verification });
      if (!bundle) { includedFailures.delete(normalized); return null; }
      key = JSON.stringify([identity(path.join(bundle.directory, "manifest.json")),
        identity(path.join(bundle.directory, "files", bundle.manifest.executableRelative))]);
      if (verification === "status" && includedFailures.get(normalized)?.key === key) return null;
      const included = bundledRuntime.resolveRuntime({ version: normalized, upstreamRevision: pin.upstreamRevision, arch: installationArchitecture, verification });
      if (!included || included.version !== normalized || included.upstreamRevision !== pin.upstreamRevision ||
        included.source !== "bundled" || included.bundledExecution !== "direct" || included.readOnly !== true || included.removable !== false ||
        included.installDir !== bundle.directory || included.bundledManifestSha256 !== bundle.manifestSha256)
        throw new Error("Direct runtime resolution differs from its selected sealed bundle.");
      includedFailures.delete(normalized);
      return included;
    } catch (error) {
      if (normalized) includedFailures.set(normalized, { key, error: error.message || String(error) });
      return null;
    }
  }
  // A status read of one version is shared within a read pass; a full
  // verification always reads again.
  function resolveInstalled(options = {}) {
    return options.verification === "status"
      ? ReadPass.remember(passOwner, passKey("installed", Object.entries(options).sort()), () => readInstalled(options))
      : readInstalled(options);
  }
  function readInstalled(options = {}) {
    loadCatalog(options.userDataDir);
    const pin = entries.get(canonicalVersion(options.version));
    const registered = resolveRegistration(options);
    if (registered) return registered;
    if (hostReason(pin)) return null;
    // A damaged/incomplete user-selected registration must remain visible and
    // removable. Never silently substitute the app's included version for it.
    if (options.userDataDir) {
      try { if (fs.existsSync(installDir(options.userDataDir, options.version))) return null; } catch { return null; }
    }
    return resolveIncluded(options);
  }
  function listInstalled(userDataDir) {
    loadCatalog(userDataDir);
    return installedVersions(userDataDir).map(version => resolveInstalled({ userDataDir, version })).filter(Boolean);
  }
  // The catalog describes downloads, not installed folders. Reuse the ordinary
  // local-directory observation rather than probing every catalog version's
  // possible legacy/CPU receipt paths whenever a settings view asks for rows.
  function installedVersions(userDataDir) {
    return [...new Set([...(loadedInstalledPins.get(userDataDir)?.names || []).filter(version => entries.has(version)),
      ...(bundledRuntime ? entries.keys() : [])])];
  }
  function listRuntimeRows(userDataDir) {
    return ReadPass.remember(passOwner, passKey("rows", userDataDir ?? null), () => readRuntimeRows(userDataDir));
  }
  function readRuntimeRows(userDataDir) {
    loadCatalog(userDataDir);
    return installedVersions(userDataDir).flatMap(version => {
      const installed = resolveInstalled({ userDataDir, version, verification: "status" });
      if (installed) return [{ ...installed, ready: true, status: "ready" }];
      const directory = userDataDir && installDir(userDataDir, version);
      if (!directory || !fs.existsSync(directory)) {
        const failure = includedFailures.get(version);
        return failure ? [{ version, source: "bundled", bundledExecution: "direct", readOnly: true, removable: false,
          ready: false, status: "damaged-bundled", upstreamRevision: entries.get(version).upstreamRevision, error: failure.error }] : [];
      }
      let record = null;
      try { record = JSON.parse(fs.readFileSync(path.join(directory, "runtime.json"), "utf8")); } catch {}
      const pin = validEntry(record?.catalogEntry) && record.catalogEntry.version === version && record.upstreamRevision === record.catalogEntry.upstreamRevision
        ? record.catalogEntry : entries.get(version);
      // Keep damaged registrations and failed builds removable through the same
      // version row. Launch/default resolution continues to require a valid record.
      return [{ version, installDir: directory, ready: false,
        status: hostReason(pin) ? "unsupported-host" : record ? "damaged" : "incomplete", source: record?.source || "incomplete",
        minimumMacOS: pin.minimumMacOS,
        runtimePath: typeof record?.runtimePath === "string" ? record.runtimePath : null,
        installedAt: typeof record?.installedAt === "string" ? record.installedAt : null,
        upstreamRevision: entries.get(version).upstreamRevision,
        error: hostReason(pin) || registrationFailure(userDataDir, version) || (record ? "The runtime executable or its version record changed. Remove this registration and install/register the selected version again."
          : "This runtime installation or build is incomplete. Remove it before retrying.") }];
    });
  }
  function publishRecord(directory, record) {
    ReadPass.forget();
    record = { ...record, architecture: Architecture.recordArchitecture(record) || Architecture.recordArchitecture(record.catalogEntry) || installationArchitecture };
    displayCache.delete(directory);
    fs.mkdirSync(directory, { recursive: true });
    const temp = path.join(directory, `.runtime-${crypto.randomUUID()}.json`);
    try {
      fs.writeFileSync(temp, JSON.stringify(record) + "\n", { flag: "wx" });
      fs.renameSync(temp, path.join(directory, "runtime.json"));
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  function registerLocal({ userDataDir, version, runtimePath, verifiedBuild } = {}) {
    loadCatalog(userDataDir);
    const normalized = normalizeVersion(version);
    let pin = entries.get(normalized);
    // An explicit local executable does not depend on a publisher catalog.
    // Unknown source provenance stays local; executable capabilities and hashes
    // still determine whether this registration can run and remains intact.
    const localOnly = !pin;
    pin ||= { version: normalized, upstreamRevision: verifiedBuild?.sourceRevision || "local", sourceKind: "local" };
    if (hostReason(pin)) throw new Error(hostReason(pin));
    const native = inspectRuntime({ arch: ["arm64", "x64"].includes(Architecture.recordArchitecture(pin)) ? Architecture.recordArchitecture(pin) : installationArchitecture,
      hostArchitecture: dependencies.hostArch || require("./host-capabilities").getHostCapabilities().hardwareArch,
      ...(["arm64", "x86_64", "x64"].includes(pin.architecture) ? {requiredArchitecture: pin.architecture, runtimeLabel: label} : {}),
      runtimePath, runtimeVersion: normalized, upstreamRevision: pin.upstreamRevision, allowLibrary: nativeLibrary });
    if (["arm64", "x86_64"].includes(pin.architecture) && !native.architectures.includes(pin.architecture)) {
      throw new Error(`${label} ${normalized} requires a ${pin.architecture} executable.`);
    }
    if (verifiedBuild && (verifiedBuild.sourceRevision !== pin.upstreamRevision ||
      !/^[a-f0-9]{64}$/.test(verifiedBuild.sourceTreeSha256 || "") ||
      (verifiedBuild.overlaySha256 != null && !/^[a-f0-9]{64}$/.test(verifiedBuild.overlaySha256)))) {
      throw new Error("The native build metadata does not match the selected source revision and SHA-256 values.");
    }
    if (localOnly) {
      const minimumMacOS = executableFloor(native.executablePath, installationArchitecture);
      pin = { ...pin, architecture: native.architectures?.includes("arm64") && native.architectures?.includes("x86_64") ? "universal"
        : Architecture.normalizeArchitecture(native.architectures?.[0]) || installationArchitecture,
        ...(minimumMacOS ? { minimumMacOS } : {}) };
      if (hostReason(pin)) throw new Error(hostReason(pin));
      entries.set(normalized, Object.freeze(pin));
    }
    const directory = installDir(userDataDir, normalized);
    if (fs.existsSync(path.join(directory, "runtime.json"))) {
      throw new Error(`${label} ${normalized} is already registered. Remove that registration before replacing it.`);
    }
    // Local build provenance is supplied by the user; recording a release pin does
    // not establish that an arbitrary executable was built from that source.
    publishRecord(directory, { version: normalized, upstreamRevision: pin.upstreamRevision,
      architecture: pinArchitecture(pin) || (native.architectures?.includes("arm64") && native.architectures?.includes("x86_64") ? "universal" : native.architectures?.length === 1 ? Architecture.normalizeArchitecture(native.architectures[0]) : installationArchitecture),
      catalogEntry: pin,
      runtimePath: native.executablePath, binarySha256: hashFile(native.executablePath),
      source: "local", provenanceVerified: Boolean(verifiedBuild),
      ...(verifiedBuild ? { verifiedBuild: { ...verifiedBuild } } : {}), installedAt: new Date().toISOString() });
    return resolveInstalled({ userDataDir, version: normalized });
  }
  function resolveSelection(...args) { return ReadPass.within(() => selectInstalled(...args)); }
  function selectInstalled(entry, settings, userDataDir, { verification = "full", version: selectedVersion, recommendedVersion, recommended, compatible } = {}) {
    loadCatalog(userDataDir);
    // An automatic version option leaves the game's own choice in place.
    const manual = [selectedVersion, entry?.runtimeData?.[id]?.version].find(value => selectRuntimeVersion({ manual: value }).version);
    const configured = settings?.runtimes?.[id], recommendation = recommendedVersion ?? recommended;
    const gameRecommendation = manual ? null : typeof recommendation === "function" ? recommendation() : recommendation;
    const remote = new Set(remoteEntries.map(pin => canonicalVersion(pin.version)));
    // A saved default that left the release list and is not installed gives way
    // to the manager default instead of blocking Play.
    const savedVersion = supportsDefault ? normalizeSettings(configured).defaultVersion : null;
    // Retained rows of removed releases stay known for installed copies only.
    const savedKey = savedVersion && canonicalVersion(savedVersion);
    const saved = savedVersion && (versions.includes(savedKey) || !remote.size ||
      entries.has(savedKey) && resolveInstalled({ userDataDir, version: savedKey, verification: "status" })) ? savedVersion : null;
    const choose = layer => {
      const localVersion = versionCompatibility && installedRuntimeVersion({ ...layer,
        version: layer.version ? canonicalVersion(layer.version) : null,
        installed: listRuntimeRows(userDataDir).filter(row => !compatible || compatible(row.catalogEntry || entries.get(row.version))),
        compatibility: typeof versionCompatibility === "function"
          ? (candidate, requested, row) => versionCompatibility(candidate, requested, row, entry) : versionCompatibility });
      const version = localVersion || (layer.version ? canonicalVersion(layer.version) : null), pin = version && entries.get(version);
      const registered = version && pin && resolveInstalled({ userDataDir, version, verification });
      return { layer, version, pin, install: registered && (!compatible || compatible(registered.catalogEntry || pin)) ? registered : null };
    };
    let chosen = choose(selectRuntimeVersion({ manual, recommended: gameRecommendation, defaultVersion: saved,
      fallback: manual || gameRecommendation || saved ? null : managerDefault(userDataDir, { verification, compatible }) }));
    // A saved default is a preference. When it is not installed and the
    // manager's own default finds an installed version its compatibility rule
    // accepts, Play uses that one and asks for no download. A version chosen
    // for the game stays exact, and Install installs exactly what was chosen.
    let preferredVersion = null;
    if (saved && !manual && !gameRecommendation && !chosen.install) {
      const local = choose(selectRuntimeVersion({ fallback: managerDefault(userDataDir, { verification, compatible }) }));
      if (local.install) { preferredVersion = chosen.version; chosen = local; }
    }
    const { layer, version, pin, install } = chosen;
    const automatic = !manual && (!saved || layer.source === "recommended" || preferredVersion != null);
    // A listed version that cannot be installed here is not planned: Play
    // states the reason instead of offering its download.
    if (version && pin && !install && assetReason(pin)) return { version: null, install: null, ready: false, requiresDownload: false, automatic,
      discoveryRequired: false, reason: assetReason(pin) };
    if (!version) return { version: null, install: null, ready: false, requiresDownload: true, automatic,
      discoveryRequired: remote.size === 0,
      reason: preferredArchitectures(remoteEntries).map(hostReason).find(Boolean) || `No ${label} versions are available to download.` };
    return { version, install, ready: Boolean(install), requiresDownload: !install, automatic, selectionSource: layer.source || "default", ...(preferredVersion ? { preferredVersion } : {}),
      discoveryRequired: !pin || !remote.has(version), reason: install ? null : !entries.has(version)
      ? `${label} ${version} is not available. Available versions: ${versions.join(", ")}.`
      : hostReason(entries.get(version)) || (compatible && !compatible(entries.get(version)) ? `${label} ${version} has an incompatible runtime profile.` : null) || includedFailures.get(version)?.error ||
        (userDataDir && listRuntimeRows(userDataDir).find(row => row.version === version && row.status === "unsupported-host")?.error) ||
        (pin.projectPackage?.unavailable && pin.installReason) || registrationFailure(userDataDir, version) ||
        `${label} ${version} is not installed for ${Architecture.architectureLabel(installationArchitecture)}.` };
  }
  // `archiveFile` is a local copy of the release archive added in Runtimes →
  // Components. It replaces the download and must match the catalog's SHA-256;
  // nothing is fetched for it, including package dependencies.
  async function installVersion({ userDataDir, version, signal, onProgress, logger, sourceDir, replace = false, archiveFile, confirmRuntimeInstall } = {}) {
    if (process.platform !== "darwin") throw new Error(`${label} installation requires macOS.`);
    loadCatalog(userDataDir);
    const normalized = normalizeVersion(version);
    const pin = entries.get(normalized);
    if (!pin) throw new Error(`Unsupported ${label} version '${normalized}'. Refresh available versions first.`);
    if (hostReason(pin)) throw new Error(hostReason(pin));
    const existing = resolveInstalled({ userDataDir, version: normalized });
    if (existing && !replace) return existing;
    if (assetReason(pin)) throw new Error(assetReason(pin));
    if (!versions.includes(normalized)) throw new Error("This runtime release is no longer in the current upstream catalog. Existing installed copies can be used or removed.");
    const destination = installDir(userDataDir, normalized);
    const replacing = fs.existsSync(destination);
    if (replacing && (!pin.asset || !fs.lstatSync(destination).isDirectory() || fs.lstatSync(destination).isSymbolicLink()))
      throw new Error(`Remove the incomplete ${label} ${normalized} registration before replacing it.`);
    throwIfAborted(signal);
    if (bundledExecution === "direct" && bundledRuntime.resolve({ version: normalized, upstreamRevision: pin.upstreamRevision, arch: installationArchitecture, verification: "full" })) {
      throw new Error(includedFailures.get(normalized)?.error || "The included runtime could not start. Reinstall MacLauncher or choose a compatible imported runtime.");
    }
    if (bundledRuntime) {
      const installed = await bundledRuntime.install({ manager, userDataDir, version: normalized, signal, onProgress, logger });
      throwIfAborted(signal);
      if (installed) {
        const verified = resolveInstalled({ userDataDir, version: normalized });
        if (installed.version !== normalized || !verified) throw new Error("Bundled runtime failed its selected version and integrity check.");
        return verified;
      }
    }
    if (pin.deprecated) throw new Error(pin.installReason || "This upstream runtime download is no longer available; choose a published release.");
    if (!pin.asset && buildRuntime && pin.localBuild !== false) {
      const built = await buildRuntime({ manager, userDataDir, version: normalized, sourceDir: sourceDir || buildSourcePath, logger, signal, onProgress });
      throwIfAborted(signal);
      const installed = resolveInstalled({ userDataDir, version: normalized });
      if (!built || built.version !== normalized || !installed) throw new Error("Native source build did not register the selected pinned runtime version.");
      return installed;
    }
    if (!pin.asset) throw new Error(pin.installReason || `${label} ${normalized} requires a local Mac build. A compatible runtime can be imported in Runtimes.`);
    if (archiveFile && !/^[a-f0-9]{64}$/.test(pin.asset.sha256 || "")) throw new Error(`${label} ${normalized} has no recorded SHA-256, so a local copy cannot be verified.`);
    const destinationRoot = path.dirname(destination);
    fs.mkdirSync(destinationRoot, { recursive: true });
    const staging = fs.mkdtempSync(path.join(destinationRoot, ".install-"));
    let preserveStaging = false, packageDependencies;
    try {
      const archivePath = path.join(staging, pin.asset.filename);
      onProgress?.({ downloaded: 0, total: pin.asset.bytes || null, detail: "Downloading…" });
      // A source that lists request headers with a file, such as an anonymous
      // registry pull token, may have listed ones that have since expired, so the
      // consented download asks the source for current ones.
      const requestHeaders = async () => {
        if (!pin.headers || !upstream) return pin.headers;
        const fresh = upstreamPins(await upstream.discover({ signal })).filter(row => row.headers && row.asset);
        const origin = url => new URL(url).origin;
        return (fresh.find(row => row.asset.url === pin.asset.url) || fresh.find(row => origin(row.asset.url) === origin(pin.asset.url)))?.headers || pin.headers;
      };
      const download = async destination => dependencies.downloadToFile ? dependencies.downloadToFile(pin.asset.url, destination, { signal, onProgress })
        : Upstream.download(Upstream.listedFile(pin.projectPackage ? {...pin.asset,bytes:undefined} : pin.asset), destination,
          { signal, onProgress, ...(pin.headers ? { headers: await requestHeaders() } : {}) });
      const fetched = archiveFile ? await require("../copy-file").cloneOrCopy(archiveFile, archivePath, { signal }).then(() => null) : await download(archivePath);
      const archiveBytes = fs.statSync(archivePath).size;
      const progressBytes = { downloaded: archiveBytes, total: archiveBytes };
      onProgress?.({ ...progressBytes, detail: "Checking download…" });
      if (!pin.projectPackage && pin.asset.bytes !== undefined && archiveBytes !== pin.asset.bytes) throw new Error(`${label} archive size does not match the selected release. No runtime was installed.`);
      const archiveSha256 = fetched?.sha256 || hashFile(archivePath);
      if (pin.asset.sha256 && archiveSha256 !== pin.asset.sha256) throw new Error(`${label} archive SHA-256 does not match the pinned release. No runtime was installed.`);
      const archiveMd5 = pin.asset.integrity === "publisher-md5" ? hashFile(archivePath, "md5") : null;
      if (archiveMd5 && archiveMd5 !== pin.asset.md5) throw new Error(`${label} archive MD5 does not match the publisher's legacy release metadata. No runtime was installed.`);
      // A legacy publisher digest alone is insufficient. The module must verify
      // the signed installer/author identity before any payload is extracted.
      const artifactVerification = verifyArtifact && !(projectPackages && pin.projectPackage) ? await verifyArtifact({ archivePath, archiveSha256, pin, signal, logger }) : null;
      if (pin.asset.integrity === "publisher-md5" && (artifactVerification?.verified !== true ||
        artifactVerification.archiveSha256 !== archiveSha256 || typeof artifactVerification.identity !== "string" || !artifactVerification.identity)) {
        throw new Error("The runtime's signed artifact identity could not be verified. No runtime was installed.");
      }
      throwIfAborted(signal);
      const unpacked = path.join(staging, "unpacked");
      fs.mkdirSync(unpacked);
      // Extraction happens only after checking a reviewed upstream artifact's digest.
      onProgress?.({ ...progressBytes, detail: "Extracting files…" });
      await (projectPackages && pin.projectPackage ? projectPackages.extract : dependencies.extractArchive || require("./release-files").extractArchive)(archivePath, unpacked, signal);
      if (pin.projectPackage) {
        const filename=path.join(unpacked,projectPackages?'runtime-package.json':'project-package.json');
        const declaration=JSON.parse(require('./bundled-native').readRegular(filename,require('./bundled-native').LIMITS.manifestBytes).bytes);
        packageDependencies=await require('./package-dependencies').prepare(declaration,{
          userDataDir,repository:buildsRepository || projectBuilds?.repository || 'procrastinine/maclauncher-builds',signal,logger,onProgress,
          ...(dependencies.packageDependencies || {}),
          ...(archiveFile ? { fetchCatalog: async ({ projectId }) => { throw new Error(`${label} ${normalized} needs the shared library ${projectId}, which is not on this Mac. Installing ${label} in Runtimes downloads it after consent.`); } } : {})});
      }
      onProgress?.({ ...progressBytes, detail: "Checking installation…" });
      const preparation = projectPackages && pin.projectPackage ? projectPackages.prepare : prepareInstall;
      const installationMetadata = preparation
        ? installationEvidence(await preparation({ unpacked, pin, userDataDir, signal, logger, onProgress, confirmRuntimeInstall, resolveDependency: packageDependencies?.resolveDependency, installedDependencies: packageDependencies?.installed })) : undefined;
      let installedPin = pin;
      if (installationMetadata?.minimumMacOS !== undefined) {
        const required = installationMetadata.minimumMacOS;
        if (typeof required !== "string" || !/^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/.test(required) || Number(required.split(".")[0]) === 0)
          throw new Error("Runtime preparation returned an invalid macOS requirement.");
        if (!pin.minimumMacOS || versionAtLeast(required, pin.minimumMacOS)) installedPin = { ...pin, minimumMacOS: required };
        if (hostReason(installedPin)) throw new Error(rememberFloor(userDataDir, pin, installedPin));
      }
      throwIfAborted(signal);
      const runtimePath = projectPackages && pin.projectPackage ? projectPackages.inspectInstalled(unpacked, pin, {userDataDir}).executablePath
        : (pin.resolveExecutable || resolveExecutable)(unpacked, pin, {userDataDir, installationMetadata});
      const target = ["arm64", "x64"].includes(Architecture.recordArchitecture(pin)) ? Architecture.recordArchitecture(pin) : installationArchitecture;
      const native = inspectRuntime({ arch: target,
        hostArchitecture: dependencies.hostArch || require("./host-capabilities").getHostCapabilities().hardwareArch,
        runtimePath, runtimeRoot: unpacked, runtimeSource: pin.catalogSourceId, runtimeLabel: pin.versionLabel, runtimeCatalogEntry: pin, runtimeVersion: normalized, runtimeInstallationMetadata: installationMetadata, upstreamRevision: pin.upstreamRevision, allowLibrary: nativeLibrary });
      const floor = executableFloor(native.executablePath, target);
      if (floor && !versionAtLeast(installedPin.minimumMacOS || "0", floor)) installedPin = { ...installedPin, minimumMacOS: floor };
      if (hostReason(installedPin)) throw new Error(rememberFloor(userDataDir, pin, installedPin));
      const executableRelative = path.relative(unpacked, native.executablePath);
      if (!executableRelative || executableRelative.startsWith("..") || path.isAbsolute(executableRelative)) throw new Error("Pinned runtime executable escaped the installation.");
      publishRecord(unpacked, { version: normalized, upstreamRevision: pin.upstreamRevision,
        architecture: native.architectures?.includes("arm64") && native.architectures?.includes("x86_64") ? "universal" : native.architectures?.length === 1 ? Architecture.normalizeArchitecture(native.architectures[0]) : pinArchitecture(pin) || installationArchitecture,
        catalogEntry: installedPin,
        binarySha256: hashFile(native.executablePath), executableRelative,
        archiveSha256, ...(archiveMd5 ? { archiveMd5 } : {}), ...(artifactVerification ? { artifactVerification } : {}),
        ...(installationMetadata === undefined ? {} : { installationMetadata }),
        assetUrl: pin.asset.url, assetId: pin.asset.assetId || null,
        ...(pin.asset.artifactId ? { artifactId: pin.asset.artifactId } : {}), archiveBytes,
        source: "download", provenanceVerified: Boolean(pin.asset.sha256 || artifactVerification?.verified),
        integritySource: pin.asset.integritySource || (pin.asset.sha256 ? "publisher-sha256" : archiveMd5 ? "publisher-md5-and-signature" : "recorded-local"), installedAt: new Date().toISOString() });
      throwIfAborted(signal);
      if (pin.projectPackage) require('./package-dependencies').relocateInstallation(unpacked,destination,userDataDir);
      const previous = path.join(staging, "previous");
      if (replacing) fs.renameSync(destination, previous);
      try {
        fs.renameSync(unpacked, destination);
        clearDisplayCache(userDataDir);
        const installed = resolveInstalled({ userDataDir, version: normalized });
        if (!installed) throw new Error(registrationFailure(userDataDir, normalized) || "Installed runtime failed its version and executable integrity check.");
        const finalPreparation = projectPackages && pin.projectPackage ? projectPackages.prepareInstalled : prepareInstalled;
        if (finalPreparation) try {
          const evidence = await finalPreparation({ installed, pin, architecture: target, userDataDir, signal, logger, onProgress });
          if (evidence) {
            const record = JSON.parse(fs.readFileSync(path.join(destination, 'runtime.json'), 'utf8'));
            record.installationMetadata = installationEvidence({ ...record.installationMetadata, ...evidence });
            publishRecord(destination, record);
            installed.installationMetadata = record.installationMetadata;
          }
        } catch (error) { require('../graphics-warning')(logger, '[runtime] Optional installed-library preparation: ' + error.message); }
        return installed;
      } catch (error) {
        if (replacing) {
          try { fs.rmSync(destination, { recursive: true, force: true }); fs.renameSync(previous, destination); }
          catch { preserveStaging = true; throw new Error(`Runtime replacement failed. The previous installation remains at ${previous}.`); }
        } else fs.rmSync(destination, { recursive: true, force: true });
        throw error;
      }
    } finally {
      try { if (!preserveStaging) fs.rmSync(staging, { recursive: true, force: true }); }
      finally { await packageDependencies?.release(); }
    }
  }
  function uninstallRuntime({ userDataDir, version, installDir: selected, logger } = {}) {
    // The selected row's own folder, so removing one copy never reaches another
    // CPU's, an earlier layout's or a replaced manager's copy of the version.
    const directory = typeof selected === "string" && versionFolders(userDataDir, normalizeVersion(version)).find(folder => folder === path.resolve(selected)) ||
      installDir(userDataDir, version);
    if (bundledRuntime?.isResourcePath?.(directory)) throw new Error("Included app resources cannot be removed as runtime installations.");
    if (!fs.existsSync(directory) && resolveIncluded({ version, verification: "status" }))
      throw new Error("This runtime is included in the app and cannot be removed separately.");
    displayCache.delete(directory);
    bundledRuntime?.clearCache?.(directory);
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    if (fs.existsSync(path.join(userDataDir,'runtimes','.dependencies'))) return require('./package-dependencies').collect(userDataDir,dependencies.packageDependencies).then(()=>true,error=>{logger?.warn?.('Shared dependency cleanup deferred: '+error.message);return true;});
    return true; // A local registration never owns or removes the external executable.
  }
  // Large upstream archives may omit an exact old game version from their
  // bounded list. A module can explicitly resolve that release on Play without
  // replacing the shared catalog or silently selecting a newer engine.
  function rememberResolvedVersion({ userDataDir, entry } = {}) {
    loadCatalog(userDataDir);
    if (!validEntry(entry)) throw new Error("Resolved runtime release has an invalid version or artifact identity.");
    const version = canonicalVersion(entry.version);
    if (resolvedVersions.size >= maxEntries && !resolvedVersions.has(version)) throw new Error("Resolved runtime release cache exceeds its bound.");
    entries.set(version, Object.freeze({ ...entry, version, resolvedForGame: true }));
    resolvedVersions.add(version);
    if (!versions.includes(version)) versions.push(version);
    if (userDataDir) {
      writeRuntimeCatalog({ userDataDir, managerId: id, maxEntries: catalogLimit, entries: remoteEntries,
        retainedEntries: [...entries.values()].filter(item => !remoteEntries.some(remote => remote.version === item.version)),
        source: discoveryState.source, fetchedAt: discoveryState.fetchedAt || Date.now(), sourceStates });
      loadedCaches.set(userDataDir, metadataIdentity(catalogPath(userDataDir, id)));
    }
    return entries.get(version);
  }
  function getState(options = {}) { return ReadPass.within(() => readState(options)); }
  function readState(options = {}) {
    const { settings, userDataDir } = options;
    loadCatalog(userDataDir);
    const cfg = normalizeSettings(settings);
    const sortVersion = pin => String(sourceFor(pin)?.versionOf?.(pin) || VersionOrder().catalogVersion(pin));
    const installed = (userDataDir || bundledExecution === "direct" ? listRuntimeRows(userDataDir) : [])
      .map(row => {
        const pin = row.catalogEntry || entries.get(row.version) || row, translator = row.translator || row.installationMetadata?.translator;
        const result = { ...row, sortVersion: translator ? require("./translator-label").componentVersion(translator) : sortVersion(pin) };
        if (translator && !result.sortVersion) delete result.sortVersion;
        if (translator && pin.component) result.sortHostVersion = sortVersion(pin);
        return result;
      });
    const verifiedMinimums = new Map(installed.map(item => [item.version, item.catalogEntry?.minimumMacOS || item.minimumMacOS]));
    const verifiedHostReason = pin => hostReason(verifiedMinimums.get(pin.version) ? { ...pin, minimumMacOS: verifiedMinimums.get(pin.version) } : pin);
    const bundleErrors = new Map();
    const bundleAvailability = new Map([...entries.values()].map(pin => {
      try { return [pin.version, bundledRuntime?.resolve({ managerId: id, version: pin.version, upstreamRevision: pin.upstreamRevision, arch: installationArchitecture }) || null]; }
      catch (error) { bundleErrors.set(pin.version, error.message || String(error)); return [pin.version, null]; }
    }));
    // Packaged apps ship built payloads rather than a Git checkout. Do not offer
    // a source Build action when its default input cannot exist in that app.
    const sourceAvailable = Boolean(buildRuntime) && (!buildSourcePath || fs.existsSync(path.join(buildSourcePath, ".git")));
    const includedVersions = installed.filter(item => item.bundledExecution === "direct").map(item => item.version);
    // Download rows come from explicit discovery or its persisted snapshot.
    // Installed registrations and automatic Play pins remain separate.
    const displayVersions = [...preferredArchitectures(remoteEntries)].filter(pin => sourceFor(pin)?.filterEntry?.(pin) !== false).sort((a, b) => {
      const sourceOrder = sourceIds.indexOf(entrySource(a)) - sourceIds.indexOf(entrySource(b));
      if (sourceOrder) return sourceOrder;
      const source = sourceFor(a);
      return source?.compareEntries ? source.compareEntries(a, b) : compareRuntimeVersions(sortVersion(a), sortVersion(b));
    }).map(pin => pin.version);
    const visibleVersions = displayVersions.filter(version => !entries.get(version).deprecated || installed.some(row => row.version === version));
    const installable = visibleVersions.filter(version => versions.includes(version)).map(version => entries.get(version)).filter(pin => !pin.deprecated && !includedVersions.includes(pin.version) && !bundleErrors.has(pin.version) &&
      !verifiedHostReason(pin) && !assetReason(pin) &&
      (pin.asset || bundleAvailability.get(pin.version) || (sourceAvailable && pin.localBuild !== false)));
    const sourceOnly = installable.length > 0 && installable.every(pin => !pin.asset && !bundleAvailability.get(pin.version));
    const sources = sourceUrl || [...entries.values()].map(pin => pin.sourceUrl || pin.asset?.url).find(Boolean) || null;
    const versionLabels = Object.fromEntries(visibleVersions.map(version => {
      const pin = entries.get(version);
      return [version, formatVersionLabel?.(pin, installed.find(row => row.version === version), options) || (/^(?:MCLv[1-9]\d*-\d{4}|.+-MCLv[1-9]\d*)$/.test(version) ? version : pin.versionLabel || version)];
    }));
    if (formatVersionLabel) for (const row of installed) {
      const label = formatVersionLabel(row.catalogEntry || entries.get(row.version), row, options);
      if (label) versionLabels[row.version] = label;
    }
    const state = { supportsDefault, defaultVersion: cfg.defaultVersion || managerDefault(userDataDir), defaultSource: cfg.defaultVersion ? "saved" : "manager", installed, installing: null, variants: [], versionLabels,
      catalog: { ...discoveryState, sourceStates: structuredClone(sourceStates), versions: visibleVersions, source: sources, sourceUrl: sourceUrl || null, ...(sourceLabel ? { sourceLabel } : {}), ...(sourceName ? { label: sourceName } : {}), ...(sourceDescription ? { description: sourceDescription } : {}),

        installable: installable.length > 0,
        ...(importLocal ? { importable: true, importVersionRequired: true, importLabel: "Import local build…",
          importInputKinds: ["file", "directory"],
          importDescription: "Select the matching version, then choose its macOS executable or app. The original files stay in place; removing the registration leaves them unchanged. Imported builds must match the selected version and its native dependencies." } : {}),
        installableVersions: installable.map(pin => pin.version),
        buildableVersions: sourceAvailable ? visibleVersions.filter(version => versions.includes(version) && !entries.get(version).asset && entries.get(version).localBuild !== false && !entries.get(version).deprecated && !hostReason(entries.get(version))) : [],
        versionRequirements: Object.fromEntries([...entries.values()].map(pin => {
          const bundle = bundleAvailability.get(pin.version);
          const registration = installed.find(item => item.version === pin.version);
          const minimumMacOS = registration?.catalogEntry?.minimumMacOS || registration?.minimumMacOS || bundle?.minimumMacOS || pin.minimumMacOS || null;
          const available = installed.some(item => item.version === pin.version && item.ready);
          // A manager can describe what a listed version contains before it
          // is downloaded, such as component versions.
          let contents = null;
          if (!available) try { contents = versionContents?.(pin, options) || null; } catch {}
          return [pin.version, { minimumMacOS, architecture: pinArchitecture(pin), installReason: hostReason({ ...pin, minimumMacOS: minimumMacOS || undefined }) || assetReason(pin) || pin.installReason || null,
            ...(contents ? { contents } : {}),
            included: includedVersions.includes(pin.version), available,
            ...(preview(pin) ? { prerelease: true } : {}),
            ...(Array.isArray(pin.hostArchitectures) && pin.hostArchitectures.length ? { hostArchitectures: pin.hostArchitectures.map(Architecture.normalizeArchitecture).filter(Boolean) } : {}),
            requiresDownload: !bundle && Boolean(pin.asset || (projectPackages || pin.projectPackage) && !pin.deprecated),
            requiresBuild: !bundle && !pin.asset && sourceAvailable && pin.localBuild !== false && !pin.deprecated,
            installLabel: includedVersions.includes(pin.version) ? "Included" : !pin.asset && !bundle && sourceAvailable && pin.localBuild !== false ? "Build" : "Install" }];
        })),
        installLabel: sourceOnly ? "Build" : "Install",
        installHelpUrl: buildHelpUrl || null,
        includedVersions,
        installReason: bundleErrors.size ? [...bundleErrors].map(([version, error]) => `${version}: ${error}`).join(" · ")
          : sourceOnly ? buildRequirements || "Source builds require Apple Command Line Tools and the runtime's build dependencies."
          : buildRuntime && !sourceAvailable && !installable.length ? "No runtime is included for this Mac. A compatible local runtime or source checkout can be imported in Runtimes."
          : installable.length || includedVersions.length ? null : "A compatible local runtime can be imported in Runtimes.",
        supportsLatestOnly: false, latestAvailableVersion: null, latestInstalledVersion: null, updateAvailable: false } };
    state.catalog.versionLabels = versionLabels;
    if (projectPackages || buildsRepository) state.catalog = require("./runtime-sources").projectSources(state.catalog, [...entries.values()],
      { projectId: id, repository: projectBuilds?.repository || buildsRepository, upstreamUrl: upstreamUrl || (projectBuilds ? sourceUrl : undefined), upstreamLabel,
        upstreamDownloads: projectBuilds?.upstreamMacDownloads === true });
    if (!projectPackages && !buildsRepository && upstreamUrl) state.catalog.sourceLinks = [{ label: upstreamLabel || "upstream code", url: upstreamUrl }];
    if (catalogSources) {
      const Sources = require("./runtime-sources");
      state.catalog.sources = Sources.groupSources(state.catalog, catalogSources.map(source => Sources.sourceCatalog(state.catalog, {
        id: source.id, label: source.label, source: source.url, description: source.description, secondary: source.secondary,
        delivery: source.delivery, registrationLabel: source.registrationLabel, group: source.group, variantLabel: source.variantLabel,
        versions: state.catalog.versions.filter(version => entrySource(entries.get(version) || {}) === source.id) })));
    }
    return { ...state, sections: [{ id: "default", label: `${label} versions`, ...state }] };
  }
  manager = {
    upstream: upstream || null,
    id, label, versionCompatibility, bundledExecution, distributionRequired, normalizeSettings, resolveSelection, getState, offersBuild,
    distributionVersions: [],
    delivery: Object.freeze({ included: bundledRuntime ? bundledExecution : "none", catalog: "remote", sourceBuild: typeof buildRuntime === "function" }),
    refreshCatalog,
    applySettingsUpdate: (action, payload, settings) => supportsDefault && action === "setDefault"
      ? { ...normalizeSettings(settings), defaultVersion: payload?.version ? normalizeVersion(payload.version) : null } : settings,
    installRuntime: async ({ downloads, onProgress, signal, ...options } = {}) => {
      loadCatalog(options.userDataDir);
      // An explicit version is a request; the saved default applies as a
      // default, so one that left the release list gives way after discovery.
      const requested = typeof options.version === "string" && options.version.trim() && options.version.trim() !== "auto" ? options.version : null;
      if (options.exactVersion === true && !requested) throw new Error("An exact runtime installation requires a version.");
      const settings = options.settings?.runtimes ? options.settings : { runtimes: { [id]: options.settings } };
      // Install installs the saved default itself, not the installed version
      // that Play would use in its place.
      const chosen = () => {
        const selection = resolveSelection({}, settings, options.userDataDir, { version: requested });
        const selected = selection.preferredVersion ? resolveSelection({}, settings, options.userDataDir, { version: selection.preferredVersion }) : selection;
        if (options.exactVersion === true && selected.version !== normalizeVersion(requested)) throw new Error("The exact runtime version is unavailable.");
        return selected;
      };
      let selection = chosen();
      let version = selection.version;
      let pin = entries.get(version), refreshed = false;
      if (!options.archiveFile && !selection.ready && (selection.discoveryRequired || projectPackages && pin && !pin.projectPackage)) {
        // This is an explicit install, including consented Play preparation.
        // Resolve its binary before considering an upstream source recipe.
        refreshed = true;
        await refreshCatalog({ userDataDir: options.userDataDir, logger: options.logger, signal, force: true });
        selection = chosen();
        version = selection.version;
        pin = entries.get(version);
      }
      if (!pin || !version) throw new Error(selection.reason || `No ${label} versions are available to download.`);
      const isBuild = !pin.asset && pin.localBuild !== false && Boolean(buildRuntime) && !bundledRuntime?.resolve({ managerId: id, version, upstreamRevision: pin.upstreamRevision, arch: installationArchitecture });
      return runDownloadTask(downloads,
        buildRuntimeDownloadMeta({ label: isBuild ? `Build ${label}` : label, managerId: id, sectionId: "default", version,
          kind: isBuild ? "runtime-build" : "runtime" }),
        task => {
          const run = version => installVersion({ ...options, version,
            signal: task.signal && signal ? AbortSignal.any([task.signal, signal]) : task.signal || signal,
            onProgress: task.onProgress });
          // A cached row whose file the publisher has since removed reads the
          // current list once and installs what it now offers.
          return run(version).catch(async error => {
            if (options.exactVersion === true || refreshed || ![404, 410].includes(error?.statusCode)) throw error;
            await refreshCatalog({ userDataDir: options.userDataDir, logger: options.logger, signal, force: true });
            const current = chosen().version;
            if (!current || !entries.has(current)) throw error;
            return run(current);
          });
        }, { onProgress });
    },
    uninstallRuntime, trashFirst: true,
    ...(importLocal ? { importRuntime: ({ userDataDir, version, runtimePath } = {}) => {
      if (!version || version === "auto") throw new Error("Select the version matching the local build before importing it.");
      return registerLocal({ userDataDir, version, runtimePath });
    } } : {}),
    updateSettingsAfterInstall: (settings, installed) => !supportsDefault ? undefined : normalizeSettings(settings).defaultVersion
      ? settings : { ...settings, defaultVersion: installed.version },
    updateSettingsAfterUninstall: (settings, _payload, { userDataDir } = {}) => {
      if (!supportsDefault) return undefined;
      const cfg = normalizeSettings(settings);
      const installed = listInstalled(userDataDir);
      return installed.some(item => item.version === cfg.defaultVersion)
        ? settings : { ...settings, defaultVersion: installed[0]?.version || null };
    },
    core: { normalizeVersion, registerLocal, resolveInstalled, resolveRegistered: resolveRegistration, listInstalled, installVersion, clearDisplayCache, rememberResolvedVersion, rememberUnusablePackage,
      listCatalog: ({ userDataDir } = {}) => { loadCatalog(userDataDir); return versions.map(version => entries.get(version)); },
      listDiscoveredCatalog: ({ userDataDir } = {}) => { loadCatalog(userDataDir); return remoteEntries.slice(); },
      getInstallDir: ({ userDataDir, version }) => { loadCatalog(userDataDir); return installDir(userDataDir, version); },
      // Installed version folders, without reading or verifying their contents.
      listInstallDirs: ({ userDataDir } = {}) => {
        loadCatalog(userDataDir);
        return installedVersions(userDataDir).map(version => ({ version, directory: installDir(userDataDir, version) }));
      },
      get catalog() { return [...entries.values()]; } }
  };
  if (!customRuntime) { manager.customRuntime = false; return manager; }
  Custom.configure(manager, { defaultsPath: () => ["defaultVersion"], providers: [{ core: manager.core,
    lists: { listInstalled: "default" }, resolves: { resolveInstalled: "default", resolveRegistered: "default" },
    versions: ["normalizeVersion"], directories: ["getInstallDir"] }], inspect(runtimePath, { verification } = {}) {
    const packaged = inspectRuntime === Native.resolveLocalRuntime && Custom.inspectManifest(runtimePath, { managerId: id, allowLibrary: nativeLibrary, verification });
    if (packaged) {
      const pin = [...entries.values()].find(row => row.version === packaged.runtimeVersion && row.upstreamRevision === packaged.upstreamRevision);
      return { ...packaged, ...(pin ? { catalogEntry: pin } : {}) };
    }
    let executablePath = runtimePath, root = path.dirname(runtimePath);
    if (fs.statSync(runtimePath).isDirectory()) {
      root = runtimePath;
      executablePath = runtimePath.toLowerCase().endsWith(".app")
        ? require("./app-bundle").resolveAppBundleExecutablePath(runtimePath)
        : resolveExecutable(runtimePath, {});
    }
    if (!executablePath) throw new Error("The selected runtime has no executable.");
    const inspected = inspectRuntime === Native.resolveLocalRuntime
      ? Custom.inspectExecutable(executablePath, { allowLibrary: nativeLibrary })
      : inspectRuntime({ runtimePath: executablePath, runtimeVersion: "custom", upstreamRevision: "custom" });
    return { ...inspected, appPath: runtimePath, installDir: root, root, payloadRoot: root,
      requiresRosetta: inspected.needsRosetta, binarySha256: inspected.sha256 };
  } });
  Custom.instrumentManagers([manager]);
  return manager;
}

// An alpha, beta, release candidate, development or nightly build. It is never
// the automatic default and is marked as a pre-release in version lists.
function previewPin(pin) {
  return Boolean(pin.prerelease || ["development", "nightly", "prerelease"].includes(pin.channel) || /(?:^|[._-])(?:alpha|beta|rc|pre|preview|dev|nightly)\d*(?:[._-]|$)/i.test(pin.version));
}

// Rows of an upstream source as catalog rows, one per listed file.
function upstreamPins(rows) {
  return rows.flatMap(row => {
    const base = { ...(row.details && typeof row.details === "object" ? row.details : {}), version: row.version, upstreamRevision: String(row.revision || row.version),
      ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}), ...(row.publishedAt ? { publishedAt: row.publishedAt } : {}),
      ...(row.prerelease ? { prerelease: true } : {}), ...(row.channel ? { channel: row.channel } : {}),
      ...(row.label ? { versionLabel: row.label } : {}), ...(row.installReason ? { installReason: row.installReason } : {}) };
    if (!row.files.length) return [{ ...base, ...(row.architecture ? { architecture: row.architecture } : {}),
      installReason: row.installReason || "This release offers no download for this Mac." }];
    return row.files.map(listed => ({ ...base, ...(listed.architecture || row.architecture ? { architecture: listed.architecture || row.architecture } : {}),
      asset: Upstream.asset(listed) }));
  });
}
function createPinnedNativeManager(options) {
  const manager = require("./architecture-manager").createArchitectureManager(options, createSingleArchitectureManager);
  const install = manager.installRuntime;
  // Tools can install directly after consent. Record their automatic copies
  // at the facade so the identity includes its measured architecture variant.
  manager.installRuntime = async function (payload = {}, ...args) {
    const automatic = payload.automatic === true;
    const state = automatic ? manager.getState({ userDataDir: payload.userDataDir,
      settings: payload.settings?.runtimes?.[manager.id] || payload.settings, runtimeSettings: payload.settings?.runtimes }) : null;
    const installedBefore = state ? (state.sections || [{ ...state, id: "default" }]).flatMap(section =>
      (section.installed || []).map(row => ({ ...row, sectionId: section.id || "default" }))) : [];
    const result = await install.call(this, payload, ...args);
    if (automatic && result) require("../../../core/runtime-install-origins").recordPlayInstall({ userDataDir: payload.userDataDir, manager,
      plan: { version: payload.version, automatic: true, installOptions: payload }, result, entry: payload.entry,
      settings: payload.settings?.runtimes ? payload.settings : { runtimes: { [manager.id]: payload.settings } }, installedBefore, logger: payload.logger });
    return result;
  };
  return manager;
}
// A plain description of what a manager's downloads do, shown with each of
// its Runtimes sections.
function withDescription(manager, description) {
  const getState = manager.getState;
  return { ...manager, getState(...args) {
    const state = getState.apply(this, args);
    return state && { ...state, sections: (state.sections || []).map(section => ({ description, ...section })) };
  } };
}

module.exports = { createPinnedNativeManager, hashFile, compareRuntimeVersions, upstreamPins, withDescription };
