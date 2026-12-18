// Required first: it replaces the network before modules load.
const Harness = require("./helpers/future-upstream.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { writeZipArchive } = require("./helpers/zip-fixture");
const { createManagedPythonTool } = require("../src/modules/shared/runtime/managed-python-tool");
const Upstream = require("../src/modules/shared/runtime/upstream");
const { confirmToolInstall } = require("../src/modules/shared/runtime/tool-install");
const { prepareForLaunch } = require("../src/core/runtime-preparation");
const { createManager } = require("../src/modules/nxnative/runtime/manager");
const NativeTools = require("../src/modules/nxnative/runtime/native-tools");
const Custom = require("../src/modules/shared/runtime/custom-runtime");

const VERSION = "git-" + "a".repeat(40), OTHER = "git-" + "b".repeat(40);
const NEWEST = "c".repeat(40), PAIR = "d".repeat(40);
// `upstream` serves the GitHub commit list and commit archives to the
// manager's own source list instead of a fixture index.
function fixture(t, { upstream = false, toolsManager = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nxnative-selection-")), events = [];
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const archive = path.join(root, "source.zip");
  writeZipArchive(archive, [{ name: "source/main.py", data: "print('fixture')\n" }, { name: "source/LICENSE", data: "Fixture license" }]);
  const row = { version: VERSION, url: "https://example.com/nxnative.zip", bytes: fs.statSync(archive).size,
    sha256: crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex"), archivePrefix: "source" };
  // The source list and archive the publisher serves.
  const list = "https://example.com/nxnative/versions.json";
  Harness.network.routes = { [list]: () => { events.push("discover"); return [{ version: row.version, files: [{ name: "nxnative.zip", url: row.url, bytes: row.bytes, digest: row.sha256 }] }]; },
    [row.url]: () => { events.push("download-source"); return fs.readFileSync(archive); } };
  if (upstream) {
    const commit = (sha, date) => ({ sha, html_url: `https://github.com/seedds/nxnative/commit/${sha}`,
      commit: { message: "Upstream work", committer: { date } }, parents: [] });
    // Git archives mark executables 100755 and leave other files without a mode.
    const commitArchive = revision => {
      const file = path.join(root, revision + ".zip");
      writeZipArchive(file, [{ name: `nxnative-${revision}/scripts/build_ipa_from_nsp.py`, data: "print('fixture')\n", mode: 0o100755 },
        { name: `nxnative-${revision}/dm/tools/nso2elf.py`, data: "", mode: 0o100644 }, { name: `nxnative-${revision}/dm/host/front_mac.m`, data: "" },
        { name: `nxnative-${revision}/dm/tools/nx_extract`, data: "fixture executable", mode: 0o100755 }]);
      return fs.readFileSync(file);
    };
    Harness.network.routes = { "https://api.github.com/repos/seedds/nxnative/commits": () => { events.push("discover");return [commit(NEWEST, "2026-12-16T12:00:00Z")]; },
      [`https://codeload.github.com/seedds/nxnative/zip/${NEWEST}`]: () => { events.push("download-newest");return commitArchive(NEWEST); },
      [`https://codeload.github.com/seedds/nxnative/zip/${PAIR}`]: () => { events.push("download-pair");return commitArchive(PAIR); } };
  }
  t.after(() => { Harness.network.routes = null; });
  const source = createManagedPythonTool({ id: "nxnative", label: "nxnative", scriptName: "main.py",
    requiredFiles: ["main.py", "LICENSE"], sourceUrl: "https://github.com/seedds/nxnative",
    upstream: Upstream.index({ locations: [list], parse: ([document]) => JSON.parse(document.text) }) });
  let native = null, previous = null, built = null;
  const tools = { getState: () => ({ installed: native ? [{ version: native.version, ready: true }] : [] }),
    resolveSelection(_entry, settings, _userDataDir, options = {}) {
    const stored = settings?.runtimes?.["nxnative-tools"];
    const version = options.version || (stored && Object.hasOwn(stored, "defaultVersion") ? stored.defaultVersion : "tools-1");
    return { version, sourceRequirement: native ? { repository: "https://github.com/seedds/nxnative.git", ...native.built } : null,
      install: version && native?.version === version ? native : null,
      ready: Boolean(version && native?.version === version), reason: version ? "Native tools are not installed." : "Choose native tools." };
  }, async installRuntime(options) {
    const selected = tools.resolveSelection(null, options.settings);
    if (!selected.version) throw Error(selected.reason);
    if (!selected.ready) {
      await confirmToolInstall(options, { managerId: "nxnative-tools", version: selected.version, requiresDownload: true });
      events.push("install-tools:" + selected.version);
      native = { version: selected.version, root: path.join(root, selected.version), installDir: path.join(root, selected.version), built };
    }
    return native;
  } };
  const legacy = { ui: {}, customRuntime: { inspect() { throw Error("Not a custom runtime"); } },
    getState: () => ({ installed: previous ? [previous] : [], catalog: { versions: [], versionRequirements: {} } }),
    resolveSelection(_entry, _settings, _userDataDir, options = {}) {
      const version = options.version || previous?.version;
      return { version: version || null, install: version === previous?.version ? previous : null,
        ready: Boolean(version && version === previous?.version), reason: "Legacy runtime is not installed." };
    }, async installRuntime(options) { events.push("install-legacy:" + options.version);return { version: options.version }; } };
  const manager = createManager({ ...(upstream ? {} : { sourceManager: source }), legacyManager: legacy, toolsManager: toolsManager || tools });
  const context = { userDataDir: path.join(root, "profile"), settings: {}, runtimeId: "nxnative",
    confirmRuntimeInstall: async plan => { events.push("consent:" + plan.managerId + ":" + (plan.version || "discovery"));return true; } };
  return { root, manager, source: manager.sourceManager, context, events, row, tools,
    setNative: value => { native = value; }, setLegacy: value => { previous = value; },
    // The source revision the next installed native tools were built from.
    setBuiltFrom: (revision, committedAt) => { built = { nativeSourceRevision: revision, nativeSourceCommittedAt: committedAt }; } };
}

test("nxnative cold Play consents before source discovery, installs native tools and reuses the exact result offline", async t => {
  const f = fixture(t), entry = { moduleId: "nxnative", runtimeId: "nxnative", runtimeData: {} };
  const cold = f.manager.resolveSelection(entry, f.context.settings, f.context.userDataDir);
  assert.equal(cold.version, null);assert.equal(cold.discoveryRequired, true);assert.notEqual(cold.selectionRequired, true);
  assert.deepEqual(f.events, []);
  const mod = { id: "nxnative", runtimeManagers: [f.manager] }, info = { runtime: { manager: { nxnative: "nxnative" } } };
  const registry = { listModuleIds: () => ["nxnative"], getModule: () => mod, listSharedRuntimeManagers: () => [] };
  let installed;
  const prepare = context => prepareForLaunch({ entry, mod, info, context, registry,
    runAction: () => assert.fail("No extra preparation action is required"),
    install: async (manager, payload) => { installed = await manager.installRuntime({ ...context, ...payload,
      confirmRuntimeInstall: plan => plan.managerId === manager.id && (plan.version == null || plan.version === payload.version) ? true : context.confirmRuntimeInstall(plan) }); } });
  assert.equal(await prepare({ ...f.context, confirmRuntimeInstall: async () => false }), false);
  assert.deepEqual(f.events, [], "declined Play neither discovers nor installs");
  assert.equal(await prepare(f.context), true);
  assert.deepEqual(f.events, ["consent:nxnative:discovery", "install-tools:tools-1", "discover", "download-source"],
    "the native tools come first and the source downloads with the Play's one approval");
  assert.equal(installed.version, VERSION);assert.equal(installed.sourceInstall.version, VERSION);
  assert.equal(installed.install.version, "tools-1");assert.equal(installed.toolsVersion, "tools-1");
  assert.equal(installed.toolsManagerId, "nxnative-tools");
  assert.deepEqual(installed.runtimeUses.map(row => [row.managerId, row.version]), [["nxnative", VERSION], ["nxnative-tools", "tools-1"]]);
  const before = [...f.events], selected = f.manager.resolveSelection(entry, {}, f.context.userDataDir);
  assert.equal(selected.ready, true);assert.equal(selected.version, VERSION);
  const reused = await f.manager.installRuntime({ ...f.context, version: VERSION,
    confirmRuntimeInstall: () => assert.fail("Installed source and tools are reused without consent or network") });
  assert.equal(reused.sourceInstall.root, installed.sourceInstall.root);assert.deepEqual(f.events, before);
  assert.deepEqual(f.manager.updateSettingsAfterInstall({}, installed), { defaultVersion: VERSION });
  assert.deepEqual(f.manager.updateSettingsAfterInstall({ defaultVersion: null }, installed), { defaultVersion: VERSION });
});

test("nxnative installed sources needing tools remain selectable and preserve the independent native-tools default", async t => {
  const f = fixture(t);
  await f.source.installRuntime(f.context);
  f.events.length = 0;
  const settings = { runtimes: { "nxnative-tools": { defaultVersion: "tools-kept" } } };
  const pending = f.manager.resolveSelection({}, settings, f.context.userDataDir);
  assert.equal(pending.version, null);assert.equal(pending.ready, false);assert.equal(pending.discoveryRequired, true,
    "without native tools the source they were built from is not known yet");
  await f.manager.installRuntime({ ...f.context, settings });
  assert.deepEqual(f.events, ["consent:nxnative-tools:tools-kept", "install-tools:tools-kept"]);
  assert.equal(f.manager.resolveSelection({}, settings, f.context.userDataDir).ready, true);
  const clearedTools = { runtimes: { "nxnative-tools": { defaultVersion: null } } };
  assert.equal(f.manager.resolveSelection({}, clearedTools, f.context.userDataDir).ready, false);
  await assert.rejects(f.manager.installRuntime({ ...f.context, settings: clearedTools }), /Choose native tools/);
});

test("nxnative preserves manual, real recommendation, global and explicit-clear layers before fallbacks", async t => {
  const f = fixture(t), settings = { runtimes: { nxnative: { defaultVersion: VERSION } } };
  const select = (entry = {}, cfg = settings, options = {}) => f.manager.resolveSelection(entry, cfg, f.context.userDataDir, options);
  assert.equal(select({ runtimeData: { nxnative: { version: OTHER } } }, settings, { recommendedVersion: VERSION }).version, OTHER);
  assert.equal(select({}, settings, { recommendedVersion: OTHER }).version, OTHER);
  assert.equal(select({}, settings, { recommended: OTHER }).version, OTHER);
  let recommendations = 0;
  const recommendedVersion = () => { recommendations++;return OTHER; };
  assert.equal(select({}, settings, { version: VERSION, recommendedVersion }).version, VERSION);
  assert.equal(recommendations, 0, "manual selection does not evaluate a game recommendation");
  assert.equal(select({}, settings, { recommendedVersion }).version, OTHER);
  assert.ok(recommendations > 0, "automatic selection evaluates the game recommendation");
  assert.equal(select().version, VERSION);
  assert.equal(select({}, settings, { version: "latest" }).version, VERSION, "automatic installation retains the saved global");
  const cleared = { runtimes: { nxnative: { defaultVersion: null } } };
  assert.notEqual(select({}, cleared).selectionRequired, true);assert.equal(select({}, cleared).discoveryRequired, true);
  assert.equal(select({}, cleared, { recommendedVersion: OTHER }).version, OTHER);
  assert.deepEqual(f.events, []);
  const result = await f.manager.installRuntime({ ...f.context, version: "legacy-exact", recommendedVersion: OTHER, settings });
  assert.equal(result.version, "legacy-exact");assert.deepEqual(settings.runtimes.nxnative, { defaultVersion: VERSION });
  assert.deepEqual(f.events, ["install-legacy:legacy-exact"]);
});

test("nxnative retains committed local legacy and cached-source fallbacks without catalog seeds", async t => {
  const f = fixture(t);
  f.setLegacy({ version: "legacy-ready", ready: true, root: path.join(f.root, "legacy") });
  assert.equal(f.manager.resolveSelection({}, {}, f.context.userDataDir).version, "legacy-ready");
  assert.equal(f.manager.resolveSelection({}, {}, f.context.userDataDir).ready, true);
  assert.deepEqual(f.events, []);
  f.setLegacy(null);
  await f.manager.refreshCatalog(f.context);
  const selected = f.manager.resolveSelection({}, {}, f.context.userDataDir);
  assert.equal(selected.version, null);assert.equal(selected.ready, false);assert.equal(selected.discoveryRequired, true,
    "a listed commit is not chosen before the native tools name their source");
  assert.equal(f.manager.resolveSelection({}, { runtimes: { nxnative: { defaultVersion: VERSION } } }, f.context.userDataDir).version, VERSION);
  assert.deepEqual(f.events, ["discover"]);
});

test("nxnative state inventories retain independent native-tools preferences across backend and action contexts", async t => {
  const f = fixture(t), sourceInstall = { version: VERSION, root: path.join(f.root, "source") };
  const own = { defaultVersion: VERSION }, runtimes = { nxnative: own, "nxnative-tools": { defaultVersion: "tools-kept" } };
  const settings = { runtimes, accounts: { privateValue: "not part of runtime state context" } };
  t.mock.method(f.source, "getState", () => ({ installed: [{ ...sourceInstall, ready: true, actions: [{ id: "inspect" }] }],
    catalog: { versions: [VERSION], versionRequirements: {} }, sections: [{ id: "default" }] }));
  t.mock.method(f.source, "resolve", () => sourceInstall);
  f.setNative({ version: "tools-kept", root: path.join(f.root, "tools") });
  const state = cfg => f.manager.getState({ userDataDir: f.context.userDataDir, settings: own, runtimeSettings: cfg.runtimes });
  assert.equal(state(settings).installed[0].ready, f.manager.resolveSelection({}, settings, f.context.userDataDir).ready);
  assert.equal(state(settings).installed[0].ready, true);
  const cleared = { runtimes: { ...runtimes, "nxnative-tools": { defaultVersion: null } } };
  assert.equal(state(cleared).installed[0].ready, f.manager.resolveSelection({}, cleared, f.context.userDataDir).ready);
  assert.equal(state(cleared).installed[0].ready, false);

  const info = { id: "nxnative" }, events = [];
  f.manager.performInstalledAction = async () => "inspected";
  const nativeManager = { id: "nxnative-tools", getState: () => ({ installed: [], catalog: { versions: [] } }),
    applySettingsUpdate: (_action, payload) => ({ defaultVersion: payload.version }) };
  const settingsFile = path.join(f.context.userDataDir, "settings.json");
  fs.mkdirSync(f.context.userDataDir, { recursive: true });fs.writeFileSync(settingsFile, JSON.stringify(settings));
  let unrelatedSave = false;
  const runtimeCoordinator = { async applySettings(_base, patch) {
    const current = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    const next = unrelatedSave ? { ...current, audio: { volume: 0.5 } } : { ...current, runtimes: { ...current.runtimes, ...patch.runtimes } };
    fs.writeFileSync(settingsFile, JSON.stringify(next));
  } };
  const registry = { listModuleIds: () => [info.id], listModules: () => [info], getModule: () => ({ runtimeManagers: [f.manager, nativeManager] }),
    getModuleInfo: () => info, getModuleDir: () => f.root, listSharedRuntimeManagers: () => [], getRuntimeManagerUi: () => null };
  const operations = require("../src/core/backend-operations").createBackendOperations({ userDataDir: f.context.userDataDir, registry,
    runtimeCoordinator, emit: (event, payload) => events.push({ event, payload }) });
  const original = f.manager.getState;
  const received = [];
  t.mock.method(f.manager, "getState", options => {
    received.push(options);
    return original(options);
  });
  await operations.runtimeStates(settings);
  const published = require("../src/core/runtime-state-snapshot.mjs").restoreRuntimeState(
    events.find(row => row.event === "runtimeState").payload.state);
  assert.equal(published.sections[0].installed[0].ready, true);
  assert.equal(received[0].settings, own, "the manager's own settings ABI stays intact");
  assert.equal(received[0].runtimeSettings, runtimes, "only the runtime preference map is forwarded");
  assert.equal(Object.hasOwn(received[0], "accounts"), false);
  received.length = 0;
  const result = await require("../src/core/runtime-manager-service").runRuntimeManagerAction({ manager: f.manager,
    action: "installedAction", payload: { version: VERSION, installedActionId: "inspect" }, userDataDir: f.context.userDataDir,
    readSettings: () => own, prerequisiteContext: { settings } });
  assert.equal(result, "inspected");
  assert.ok(received.some(options => options.settings === own && options.runtimeSettings === runtimes), "action workers receive the same preference context");
  events.length = 0;
  await operations.runtimeAction("nxnative-tools", "setDefault", { version: null });
  assert.equal(events.filter(row => row.event === "runtimeChanged").length, 1, "changed runtime preferences invalidate dependent inventories");
  events.length = 0;
  await operations.runtimeStates(JSON.parse(fs.readFileSync(settingsFile, "utf8")));
  assert.equal(events.find(row => row.event === "runtimeState" && row.payload.id === "nxnative").payload.state.installed[0].ready, false);
  events.length = 0;unrelatedSave = true;
  await operations.runtimeAction("nxnative-tools", "setDefault", { version: null });
  assert.equal(events.some(row => row.event === "settingsChanged"), true);
  assert.equal(events.some(row => row.event === "runtimeChanged"), false, "an unrelated settings save does not invalidate every runtime");
  assert.deepEqual(f.events, [], "state checks do not discover, download or install source/tools");
});

test("nxnative installs the source commit its native tools were built from ahead of newer commits", async t => {
  const f = fixture(t, { upstream: true }), entry = { moduleId: "nxnative", runtimeId: "nxnative", runtimeData: {} };
  const paired = "git-" + PAIR, newest = "git-" + NEWEST, userDataDir = f.context.userDataDir;
  f.setBuiltFrom(PAIR, "2026-12-01T08:00:00Z");
  await f.manager.refreshCatalog(f.context);
  assert.equal(f.manager.resolveSelection(entry, {}, userDataDir).version, null, "the newest commit is not chosen without native tools");
  f.events.length = 0;
  const installed = await f.manager.installRuntime(f.context);
  assert.deepEqual(f.events.filter(event => !event.startsWith("consent:")), ["install-tools:tools-1", "discover", "download-pair"],
    "the paired commit is listed and downloaded although the newest commits do not include it");
  assert.equal(installed.version, paired);assert.equal(installed.pairedVersion, paired);
  assert.deepEqual(f.manager.updateSettingsAfterInstall({}, installed), {}, "the paired source is not saved as a default");
  const selected = f.manager.resolveSelection(entry, {}, userDataDir);
  assert.equal(selected.version, paired);assert.equal(selected.ready, true);
  const state = f.manager.getState({ userDataDir, settings: {} });
  assert.equal(state.defaultVersion, paired);assert.ok(state.catalog.versions.includes(paired) && state.catalog.versions.includes(newest));
  assert.match(state.catalog.versionLabels[paired], /^2026-12-01 · d{12}$/);

  // A saved default and a game's own choice come before the paired source.
  const saved = { runtimes: { nxnative: { defaultVersion: newest } } };
  assert.equal(f.manager.resolveSelection(entry, saved, userDataDir).version, newest);
  assert.equal(f.manager.getState({ userDataDir, settings: saved.runtimes.nxnative }).defaultVersion, newest);
  assert.equal(f.manager.resolveSelection({ runtimeData: { nxnative: { version: newest } } }, {}, userDataDir).version, newest);
  const chosen = await f.manager.installRuntime({ ...f.context, version: newest });
  assert.equal(chosen.version, newest);assert.deepEqual(f.manager.updateSettingsAfterInstall({}, chosen), { defaultVersion: newest });

  // Executables in the commit archive stay executable, and verification
  // notices a lost execute bit.
  const files = installed.sourceInstall.filesRoot, tool = path.join(files, "dm/tools/nx_extract");
  assert.equal(fs.statSync(tool).mode & 0o777, 0o755);assert.equal(fs.statSync(path.join(files, "scripts/build_ipa_from_nsp.py")).mode & 0o777, 0o755);
  assert.equal(fs.statSync(path.join(files, "dm/tools/nso2elf.py")).mode & 0o777, 0o644);
  assert.equal(fs.statSync(path.join(files, "dm/host/front_mac.m")).mode & 0o777, 0o644);
  assert.ok(f.source.resolve({ userDataDir, version: paired }));
  fs.chmodSync(tool, 0o644);
  assert.equal(f.source.resolve({ userDataDir, version: paired, verification: "status" }), null);
});

// A native-tools package registered from its own folder: the manifest, runtime
// profile and source record sit at the top level, without a payload folder.
function toolsPackage(root, name, requirement) {
  const directory = path.join(root, name);
  const write = (relative, bytes, mode) => {
    const file = path.join(directory, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });fs.writeFileSync(file, bytes);fs.chmodSync(file, mode);
    return { path: relative, size: bytes.length, mode, sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      ...(mode & 0o111 ? { architectures: ["arm64"] } : {}) };
  };
  const profile = { schemaVersion: 1, id: NativeTools.ID, version: "MCLv10", nativeSourceRevision: requirement.nativeSourceRevision,
    nativeSourceCommittedAt: "2026-12-17T02:44:44.000Z", architecture: "arm64", minimumMacOS: "13.0", executableRelative: "bin/nxnative",
    runtimeFiles: { cli: "runtime/nxnative.py", host: "bin/nxnative-host" }, sourceRequirement: requirement };
  // Bounded arm64 Mach-O executable headers, inspected as bytes and never run.
  const executable = Buffer.alloc(32);
  executable.writeUInt32LE(0xfeedfacf);executable.writeUInt32LE(0x0100000c, 4);executable.writeUInt32LE(2, 12);
  const files = [write("bin/nxnative", executable, 0o755), write("bin/nxnative-host", executable, 0o755),
    write("runtime/nxnative.py", Buffer.from("print('fixture')\n"), 0o644), write("runtime.json", Buffer.from(JSON.stringify(profile)), 0o644),
    write("source.json", Buffer.from("{}"), 0o644)];
  write("manifest.json", Buffer.from(JSON.stringify({ schemaVersion: 1, managerId: NativeTools.ID, version: "MCLv10",
    upstreamRevision: requirement.nativeSourceRevision, platform: "darwin", arch: "arm64", minimumMacOS: "13.0",
    executableRelative: "bin/nxnative", files, dependencies: [] })), 0o644);
  return directory;
}

test("an automatically chosen registered native-tools package exposes its source requirement to source selection", async t => {
  const tools = NativeTools.createManager({ systemVersionSync: () => "27.0" });
  Custom.instrumentManagers([tools]);
  const f = fixture(t, { toolsManager: tools }), entry = { moduleId: "nxnative", runtimeId: "nxnative", runtimeData: {} };
  const userDataDir = f.context.userDataDir, requirement = { repository: "https://github.com/seedds/nxnative.git",
    nativeSourceRevision: VERSION.slice(4), adapter: NativeTools.ADAPTER, shaderChain: "61b12039b76a" };
  const directory = toolsPackage(f.root, "package", requirement);
  await f.source.installRuntime(f.context);
  await tools.registerCustomRuntime({ userDataDir, runtimePath: directory, settings: {} });
  // With runtimes.nxnative-tools unset, the registration is the automatic choice.
  const selected = f.manager.resolveSelection(entry, {}, userDataDir);
  assert.equal(selected.ready, true, selected.reason);
  assert.equal(selected.version, VERSION, "the source the registered tools were built from");assert.equal(selected.toolsVersion, directory);
  const native = tools.resolveSelection(entry, {}, userDataDir);
  assert.equal(native.version, directory);assert.equal(native.ready, true, native.reason);
  assert.deepEqual(native.sourceRequirement, { nativeSourceCommittedAt: "2026-12-17T02:44:44.000Z", ...requirement });
  // A registration meets the same source-selection checks as an installed package.
  const other = toolsPackage(f.root, "other", { ...requirement, adapter: "another-adapter" });
  await tools.registerCustomRuntime({ userDataDir, runtimePath: other, settings: {} });
  const refused = tools.resolveSelection(entry, {}, userDataDir, { version: other });
  assert.equal(refused.ready, false);assert.match(refused.reason, /does not support separately selected upstream sources/);
});
