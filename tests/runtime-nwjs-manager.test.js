// Required first: it replaces the network before modules load.
const Harness = require("./helpers/future-upstream.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const GameData = require("../src/modules/shared/game-data");
const Manager = require("../src/modules/shared/web/runtime/nwjs-manager");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createInstall(userDataDir, { version, platformKey = "osx-x64", variant = "sdk" }) {
  const installDir = path.join(
    userDataDir,
    "runtimes",
    "nwjs",
    version,
    platformKey,
    variant
  );
  const exePath = path.join(installDir, "nwjs.app", "Contents", "MacOS", "nwjs");
  fs.mkdirSync(path.dirname(exePath), { recursive: true });
  fs.writeFileSync(exePath, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  fs.writeFileSync(path.join(installDir, "nwjs.app", "Contents", "Info.plist"),
    '<plist version="1.0"><dict><key>CFBundleExecutable</key><string>nwjs</string></dict></plist>');
  return { installDir, exePath, version, platformKey, variant };
}

test("normalizeSettings preserves explicit global version choices", () => {
  const normalized = Manager.normalizeSettings({
    defaultVersion: " v1.2.3 ",
    defaultVariant: "NORMAL"
  });
  assert.deepEqual(normalized, {
    defaultVersion: "v1.2.3",
    defaultVariant: "sdk",
    greenworksDefaultVersion: null
  });

  const fallback = Manager.normalizeSettings({});
  assert.equal(fallback.defaultVersion, null);
  assert.equal(fallback.defaultVariant, "sdk");
  assert.equal(fallback.greenworksDefaultVersion, null);
});

// The NW.js version index answers for every listed URL in these tests.
async function listed(t, payload, options = {}) {
  Harness.network.routes = { "https://nwjs.io/versions.json": payload };
  t.after(() => { Harness.network.routes = null; });
  return Manager.core.fetchAvailableVersions(options);
}

test("NW.js lists every published SDK release; the macOS floor comes from the downloaded app", async t => {
  const result = await listed(t, [{ version: "v0.119.2", files: ["osx-arm64", "osx-x64"], flavors: ["sdk"] },
    { version: "v0.80.0", files: ["osx-x64"], flavors: ["sdk"] }], { arch: "x64" });
  assert.deepEqual(result.installableVersions, ["0.119.2", "0.80.0"]);
  assert.deepEqual(result.versionRequirements, {});
  assert.deepEqual(result.rows[0].files.map(file => [file.architecture, file.url]), [
    ["arm64", "https://dl.nwjs.io/v0.119.2/nwjs-sdk-v0.119.2-osx-arm64.zip"], ["x64", "https://dl.nwjs.io/v0.119.2/nwjs-sdk-v0.119.2-osx-x64.zip"]]);
});

test("global version actions preserve the exact explicit choice", () => {
  const settings = { defaultVersion: "0.1.0", defaultVariant: "sdk" };
  const next = Manager.applySettingsUpdate(
    "setDefault",
    { version: "v0.2.0", variant: "normal" },
    settings
  );
  assert.equal(next.defaultVersion, "v0.2.0");

  const greenworks = Manager.applySettingsUpdate(
    "setDefault",
    { sectionId: "greenworks", version: "0.103.1" },
    settings
  );
  assert.equal(greenworks.greenworksDefaultVersion, "0.103.1");
  assert.equal(settings.defaultVersion, "0.1.0");

  const unchanged = Manager.applySettingsUpdate("noop", {}, settings);
  assert.deepEqual(unchanged, settings);
});

test("installRootDir uses the nwjs runtime root", () => {
  const userDataDir = makeTempDir("maclauncher-runtime-");
  try {
    const root = Manager.core.installRootDir(userDataDir);
    assert.equal(root, path.join(userDataDir, "runtimes", "nwjs"));
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("listInstalled and resolveBestInstalled find installs", () => {
  const userDataDir = makeTempDir("maclauncher-runtime-");
  try {
    const install = createInstall(userDataDir, { version: "0.80.0", variant: "sdk" });
    const installed = Manager.core.listInstalled(userDataDir);
    assert.equal(installed.length, 1);
    assert.equal(installed[0].version, "0.80.0");
    assert.equal(installed[0].variant, "sdk");

    const resolved = Manager.core.resolveBestInstalled({
      userDataDir,
      version: "0.80.0",
      variant: "sdk",
      platform: "darwin",
      arch: "x64"
    });
    assert.equal(resolved.executablePath, install.exePath);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("ordinary and patched NW.js honor an explicit installed host without catalog or consent", async t => {
  const userDataDir = makeTempDir("maclauncher-nwjs-auto-"); t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const gamePath = path.join(userDataDir, "game"); fs.mkdirSync(gamePath);
  const selectedOlder = createInstall(userDataDir, { version: "0.107.0" });
  const newest = createInstall(userDataDir, { version: "0.115.0" });
  const broken = createInstall(userDataDir, { version: "0.116.0" });
  fs.rmSync(path.join(broken.installDir, "nwjs.app", "Contents", "Info.plist"));
  createInstall(userDataDir, { version: "0.120.0", platformKey: "other-platform" });
  t.mock.method(global, "fetch", () => assert.fail("Installed Automatic selection must stay offline"));
  const settings = { runtimes: { nwjs: { defaultVersion: "0.107.0" } } }, originalSettings = structuredClone(settings);
  const Ordinary = require("../src/modules/shared/web/runtime/nwjs-launcher"), Patched = require("../src/modules/shared/web/runtime/nwjs-patched-launcher");
  const { prepareForLaunch } = require("../src/core/runtime-preparation"), Web = require("../src/modules/web/main");
  for (const runtimeId of ["nwjs", "nwjs-patched"]) {
    const entry = { moduleId: "web", runtimeId, gamePath, contentRootDir: gamePath, runtimeData: { [runtimeId]: {} } };
    const selected = await Manager.resolveSelection(entry, settings, userDataDir);
    assert.equal(selected.version, "0.107.0"); assert.equal(selected.ready, true); assert.equal(selected.install.installDir, selectedOlder.installDir);
    const context = { runtimeId, userDataDir, settings, confirmRuntimeInstall: () => assert.fail("Ready host needs no consent") };
    assert.equal(await prepareForLaunch({ entry, mod: Web, info: Web.manifest, context,
      registry: { listModuleIds: () => [Web.id], getModule: () => Web }, install: () => assert.fail("Ready host must not reinstall") }), true);
  }
  assert.deepEqual(Ordinary.resolveRuntimeConfig(settings.runtimes.nwjs, {}, { userDataDir, sourceRoot: gamePath }), { version: "0.107.0", variant: "sdk" });
  assert.deepEqual(Patched.resolveRuntimeConfig({ managerSettings: settings.runtimes.nwjs, userDataDir, sourceRoot: gamePath }), { version: "0.107.0", variant: "sdk", greenworksVersion: null });
  assert.equal((await Manager.resolveSelection({ runtimeId: "nwjs", gamePath }, { runtimes: {} }, userDataDir)).version, "0.115.0", "Without an explicit layer, the committed compatible installed fallback remains");
  const explicit = await Manager.resolveSelection({ runtimeId: "nwjs", gamePath, runtimeData: { nwjs: { version: "0.107.0" } } }, settings, userDataDir);
  assert.equal(explicit.version, "0.107.0"); assert.equal(explicit.ready, true);
  const damaged = await Manager.resolveSelection({ runtimeId: "nwjs", gamePath, runtimeData: { nwjs: { version: "0.116.0" } } }, settings, userDataDir);
  assert.equal(damaged.version, "0.116.0"); assert.equal(damaged.ready, false);
  assert.deepEqual(settings, originalSettings);
});

test("Greenworks steers NW.js only for a game detection recorded it in, and never overrides a choice", async t => {
  const userDataDir = makeTempDir("maclauncher-nwjs-abi-auto-"); t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const gamePath = path.join(userDataDir, "game"), greenworks = path.join(gamePath, "node_modules", "greenworks");
  fs.mkdirSync(greenworks, { recursive: true }); fs.writeFileSync(path.join(greenworks, "greenworks.js"), "module.exports = {};");
  createInstall(userDataDir, { version: "0.103.1" }); createInstall(userDataDir, { version: "0.115.0" });
  const Preparation = require("../src/modules/shared/web/runtime/greenworks-preparation");
  const saved = { runtimes: { nwjs: { defaultVersion: "0.115.0", greenworksDefaultVersion: "0.80.0" } } };
  const recorded = Preparation.withGreenworksDetection(() => ({ gamePath, contentRootDir: gamePath }))();
  assert.deepEqual(recorded.moduleData.greenworksTargets, ["node_modules/greenworks"]);
  const plain = path.join(userDataDir, "plain"); fs.mkdirSync(plain); fs.writeFileSync(path.join(plain, "index.html"), "<html></html>");
  assert.deepEqual(Preparation.withGreenworksDetection(() => ({ gamePath: plain, contentRootDir: plain }))().moduleData.greenworksTargets, [],
    "detection records that a game has no Greenworks, so Play never searches it");
  for (const runtimeId of ["nwjs", "nwjs-patched"]) {
    // The record decides: a game detected without Greenworks gets no Steam role, whatever its files hold.
    const steamFree = { runtimeId, gamePath, moduleData: { greenworksTargets: [] } };
    assert.equal((await Manager.resolveSelection(steamFree, saved, userDataDir)).version, "0.115.0", "A game without recorded Steam integration uses the saved default");
    assert.equal((await Manager.resolveSelection(steamFree, { runtimes: {} }, userDataDir)).version, "0.115.0", "and Automatic is the newest installed NW.js");
    assert.equal(Preparation.resolveGreenworksRequirement({ entry: steamFree, managerSettings: saved.runtimes.nwjs, sourceRoot: gamePath, userDataDir }).needsGreenworks, false);
    // A library record from before detection recorded Greenworks is checked like a new game, so its Steam support stays.
    const legacy = { runtimeId, gamePath };
    assert.equal((await Manager.resolveSelection(legacy, saved, userDataDir)).version, "0.115.0", "an older record keeps the saved default");
    assert.equal((await Manager.resolveSelection(legacy, { runtimes: {} }, userDataDir)).version, "0.103.1", "an older Steam record still prefers its Greenworks host");
    assert.equal(Preparation.resolveGreenworksRequirement({ entry: legacy, managerSettings: {}, runtimeData: { version: "0.103.1" }, sourceRoot: gamePath, userDataDir }).needsGreenworks, true);
    const entry = { ...recorded, runtimeId };
    assert.equal((await Manager.resolveSelection(entry, saved, userDataDir)).version, "0.115.0", "The saved default precedes the Greenworks preference");
    const chosen = await Manager.resolveSelection({ ...entry, runtimeData: { [runtimeId]: { version: "0.115.0" } } }, saved, userDataDir);
    assert.equal(chosen.version, "0.115.0"); assert.equal(chosen.ready, true);
    const without = Preparation.resolveGreenworksRequirement({ entry, managerSettings: saved.runtimes.nwjs, runtimeData: { version: "0.115.0" }, sourceRoot: gamePath, userDataDir });
    assert.equal(without.needsGreenworks, false, "A version without a Greenworks ABI starts the game without the bridge");
    const automatic = await Manager.resolveSelection(entry, { runtimes: {} }, userDataDir);
    assert.equal(automatic.version, "0.103.1", "Without a choice, a detected Greenworks game prefers an installed Greenworks host");
    const requirement = Preparation.resolveGreenworksRequirement({ entry, managerSettings: {}, runtimeData: { version: automatic.version }, sourceRoot: gamePath, userDataDir });
    assert.equal(requirement.greenworksVersion, "0.103.1");
  }
});

test("a Greenworks game whose Steam bridge cannot be prepared still plans and starts", async t => {
  const userDataDir = makeTempDir("maclauncher-nwjs-nosteam-"); t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const gamePath = path.join(userDataDir, "game"), greenworks = path.join(gamePath, "greenworks");
  fs.mkdirSync(greenworks, { recursive: true }); fs.writeFileSync(path.join(greenworks, "greenworks.js"), "module.exports = {};");
  createInstall(userDataDir, { version: "0.103.1" });
  const Preparation = require("../src/modules/shared/web/runtime/greenworks-preparation");
  const entry = { ...Preparation.withGreenworksDetection(() => ({ gamePath, contentRootDir: gamePath }))(), runtimeId: "nwjs", gameId: "g" };
  const warnings = [], context = { runtimeId: "nwjs", userDataDir, settings: { runtimes: {} }, logger: { warn: line => warnings.push(line), info() {} } };
  // No Greenworks package, no SDK and no application ID: nothing about Steam is usable.
  assert.deepEqual(await Preparation.getRuntimeRequirements(entry, context), []);
  const requirement = Preparation.resolveGreenworksRequirement({ entry, managerSettings: {}, sourceRoot: gamePath, userDataDir });
  assert.equal(requirement.needsGreenworks, true);
  assert.equal(await Preparation.prepareGreenworks({ entry, context, requirement, version: "0.103.1", sourceRoot: gamePath, architecture: "arm64" }), null);
  assert.ok(warnings.some(line => line.startsWith("[steam] Starting without Greenworks")), warnings.join("\n"));
});

test("broken NW.js framework aliases remain visible as damaged and cannot be selected", t => {
  const userDataDir = makeTempDir("maclauncher-runtime-");
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  createInstall(userDataDir, { version: "0.116.0" });
  const broken = createInstall(userDataDir, { version: "0.117.0" });
  const versions = path.join(broken.installDir, "nwjs.app", "Contents", "Frameworks", "nwjs Framework.framework", "Versions");
  fs.mkdirSync(versions, { recursive: true });
  fs.symlinkSync(path.join(userDataDir, "deleted-extraction", "A"), path.join(versions, "Current"));
  const installed = Manager.core.listInstalled(userDataDir);
  const damaged = installed.find(entry => entry.version === "0.117.0");
  assert.equal(damaged.ready, false);
  assert.match(damaged.reason, /symlink is broken/);
  assert.equal(Manager.core.resolveBestInstalled({ userDataDir, version: "0.117.0", platform: "darwin", arch: "x64" }), null);
  const state = Manager.getState({ userDataDir, settings: {} });
  assert.equal(state.catalog.latestInstalledVersion, "0.116.0");
  assert.equal(Manager.core.resolveBestInstalled({ userDataDir, platform: "darwin", arch: "x64" }).version, "0.116.0");
  assert.equal(Manager.resolveRuntimeConfig({ userDataDir, arch: "x64" }).version, "0.116.0");
  assert.equal(Manager.resolveRuntimeConfig({ userDataDir, arch: "x64", managerSettings: { defaultVersion: "0.116.0" } }).version, "0.116.0");
});


test("normalizeVersion and normalizeVariant validate input", () => {
  assert.throws(() => Manager.core.normalizeVersion("bad"));
  assert.throws(() => Manager.core.normalizeVariant("beta"));
  assert.equal(Manager.core.normalizeVariant("normal"), "sdk");
});

test("installing NW.js or Greenworks preserves the selected global defaults", () => {
  const settings = { defaultVersion: "0.79.0", defaultVariant: "sdk" };
  const next = Manager.updateSettingsAfterInstall(settings, {
    version: "0.80.0",
    variant: "normal"
  });
  assert.equal(next.defaultVersion, "0.79.0");
  assert.equal(next.defaultVariant, "sdk");
  const paired = { defaultVersion: "0.117.0", greenworksDefaultVersion: "0.80.0" };
  assert.equal(Manager.updateSettingsAfterInstall(paired, { version: "0.103.1" }, { sectionId: "greenworks" }), paired);
});

test("uninstalling NW.js preserves saved preferences and committed installed fallback", () => {
  const userDataDir = makeTempDir("maclauncher-runtime-");
  try {
    createInstall(userDataDir, { version: "0.79.0", variant: "sdk" });
    createInstall(userDataDir, { version: "0.80.0", variant: "sdk" });

    const settings = { defaultVersion: "0.81.0", defaultVariant: "sdk" };
    const next = Manager.updateSettingsAfterUninstall(settings, {}, { userDataDir });
    assert.equal(next, settings);
    assert.equal(Manager.resolveRuntimeConfig({ userDataDir, arch: "x64" }).version, "0.80.0", "Committed installed fallback remains without a version layer");
    assert.equal(next.defaultVariant, "sdk");
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("uninstalling Greenworks does not create a global host or bridge pin", () => {
  const userDataDir = makeTempDir("maclauncher-runtime-");
  try {
    const installDir = path.join(userDataDir, "runtimes", "greenworks", "0.103.1");
    fs.mkdirSync(installDir, { recursive: true });
    fs.writeFileSync(path.join(installDir, "greenworks.js"), 'module.exports = require("./lib/greenworks-osx.node");');
    fs.mkdirSync(path.join(installDir, "lib"));
    const native = Buffer.alloc(32);
    native.writeUInt32LE(0xfeedfacf); native.writeUInt32LE(0x01000007, 4);
    native.writeUInt32LE(8, 12);
    fs.writeFileSync(path.join(installDir, "lib", "greenworks-osx.node"), native);

    const settings = { greenworksDefaultVersion: "0.80.0" };
    const next = Manager.updateSettingsAfterUninstall(
      settings,
      { sectionId: "greenworks" },
      { userDataDir }
    );
    assert.equal(next, settings);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("cleanupGameData removes runtime data for a game", () => {
  const userDataDir = makeTempDir("maclauncher-runtime-");
  try {
    const gameId = "game-nwjs";
    const runtimeRoot = GameData.resolveGameRuntimeDir(userDataDir, gameId, "nwjs");
    const patchedRuntimeRoot = GameData.resolveGameRuntimeDir(userDataDir, gameId, "nwjs-patched");
    fs.mkdirSync(path.join(runtimeRoot, "wrappers", "wrapper"), { recursive: true });
    fs.mkdirSync(path.join(runtimeRoot, "profiles", "profile"), { recursive: true });
    fs.mkdirSync(path.join(patchedRuntimeRoot, "wrappers", "wrapper"), { recursive: true });
    fs.mkdirSync(path.join(patchedRuntimeRoot, "profiles", "profile"), { recursive: true });

    const removed = Manager.cleanupGameData({ userDataDir, gameId });
    assert.equal(removed, true);
    assert.ok(!fs.existsSync(runtimeRoot));
    assert.ok(!fs.existsSync(patchedRuntimeRoot));
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("getState exposes sections and variants", () => {
  const userDataDir = makeTempDir("maclauncher-runtime-");
  try {
    const state = Manager.getState({ settings: {}, userDataDir });
    assert.ok(Array.isArray(state.sections));
    assert.equal(state.sections[0].id, "default");
    assert.equal(state.sections[1].id, "greenworks");
    assert.ok(Array.isArray(state.variants));
    assert.equal(state.variants.length, 0);
    assert.equal(state.catalog.status, "idle");
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("NW.js refresh enumerates stable history and reports host SDK availability", async t => {
  const payload = { versions: [
    { version: "v0.80.0", files: ["osx-x64"], flavors: ["sdk"] },
    { version: "v0.118.0-beta1", files: ["osx-arm64"], flavors: ["sdk"] },
    { version: "v0.117.0", files: ["osx-arm64", "osx-x64"], flavors: ["sdk"] },
    { version: "v0.12.3", files: ["osx-x64"], flavors: ["normal"] }
  ] };
  const all = await listed(t, payload, { arch: "arm64" });
  assert.deepEqual(all.versions, ["0.117.0", "0.80.0", "0.12.3"]);
  assert.deepEqual(all.installableVersions, ["0.117.0", "0.80.0"]);
  assert.equal(all.availabilityByVersion["0.117.0"].mode, "native");
  assert.equal(all.availabilityByVersion["0.80.0"].mode, "rosetta");
  assert.equal(all.availabilityByVersion["0.12.3"].mode, "unavailable");
  assert.match(all.versionRequirements["0.12.3"].installReason, /no SDK/);
  const latest = await Manager.core.fetchAvailableVersions({ latestOnly: true });
  assert.deepEqual(latest.versions, ["0.117.0"]);
});

test("NW.js full refresh cannot reuse a reduced cache or alter the selected runtime", async () => {
  const original = Manager.core.fetchAvailableVersions;
  const calls = [];
  const userDataDir = makeTempDir("maclauncher-nwjs-catalog-");
  const settings = { defaultVersion: "0.80.0", defaultVariant: "sdk" };
  try {
    Manager.core.fetchAvailableVersions = async options => {
      calls.push(options.latestOnly);
      return { versions: options.latestOnly ? ["0.117.0"] : ["0.117.0", "0.80.0"] };
    };
    await Manager.refreshCatalog({ force: true, latestOnly: true });
    const full = await Manager.refreshCatalog();
    assert.deepEqual(calls, [true, false]);
    assert.deepEqual(full.versions, ["0.117.0", "0.80.0"]);
    await Manager.refreshCatalog();
    assert.equal(calls.length, 2);
    const state = Manager.getState({ settings, userDataDir });
    assert.equal(state.defaultVersion, "0.80.0");
    assert.ok(state.sections.every(section => section.supportsDefault === true));
    assert.equal(state.catalog.latestAvailableVersion, "0.117.0");
    assert.equal(state.catalog.mode, "all");
    assert.ok(state.sections.every(section => section.catalog.supportsLatestOnly === false));
    assert.deepEqual(settings, { defaultVersion: "0.80.0", defaultVariant: "sdk" });
  } finally {
    Manager.core.fetchAvailableVersions = original;
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("NW.js per-CPU download lists declare the CPU of their builds", async () => {
  const original = Manager.core.fetchAvailableVersions;
  const userDataDir = makeTempDir("maclauncher-nwjs-cpu-");
  try {
    Manager.core.fetchAvailableVersions = async () => ({ versions: ["0.117.0", "0.80.0"], installableVersions: ["0.117.0", "0.80.0"],
      versionRequirements: {}, architectureCatalogs: { arm64: { versions: ["0.117.0"], versionRequirements: {} },
        x64: { versions: ["0.117.0", "0.80.0"], versionRequirements: {} } } });
    await Manager.refreshCatalog({ force: true, latestOnly: false });
    const catalogs = Manager.getState({ settings: {}, userDataDir }).sections[0].catalog.architectureCatalogs;
    assert.equal(catalogs.arm64.versionRequirements["0.117.0"].architecture, "arm64");
    assert.equal(catalogs.x64.versionRequirements["0.117.0"].architecture, "x64");
    assert.equal(catalogs.x64.versionRequirements["0.80.0"].architecture, "x64");
    // The launcher CPU's list also holds the versions it installs through Rosetta, without claiming them.
    if (process.arch === "arm64") assert.equal(catalogs.arm64.versionRequirements["0.80.0"]?.architecture, undefined);
  } finally {
    Manager.core.fetchAvailableVersions = original;
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("NW.js full refresh waits for a reduced request then fetches history", async () => {
  const original = Manager.core.fetchAvailableVersions;
  const calls = [];
  let releaseLatest;
  try {
    Manager.core.fetchAvailableVersions = options => {
      calls.push(options.latestOnly);
      if (options.latestOnly) return new Promise(resolve => { releaseLatest = resolve; });
      return Promise.resolve({ versions: ["0.117.0", "0.80.0"] });
    };
    const latest = Manager.refreshCatalog({ force: true, latestOnly: true });
    const full = Manager.refreshCatalog({ force: true });
    assert.deepEqual(calls, [true]);
    releaseLatest({ versions: ["0.117.0"] });
    await latest;
    assert.deepEqual((await full).versions, ["0.117.0", "0.80.0"]);
    assert.deepEqual(calls, [true, false]);
  } finally {
    Manager.core.fetchAvailableVersions = original;
  }
});

test("NW.js failed refresh can be retried immediately", async () => {
  const original = Manager.core.fetchAvailableVersions;
  let calls = 0;
  try {
    Manager.core.fetchAvailableVersions = async () => {
      calls += 1;
      if (calls === 1) throw new Error("metadata unavailable");
      return { versions: ["0.117.0", "0.80.0"] };
    };
    await assert.rejects(Manager.refreshCatalog({ force: true }), /metadata unavailable/);
    assert.deepEqual((await Manager.refreshCatalog()).versions, ["0.117.0", "0.80.0"]);
    assert.equal(calls, 2);
  } finally {
    Manager.core.fetchAvailableVersions = original;
  }
});

test("NW.js Auto plans the available host with ordinary consent only when no compatible installation exists", async t => {
  const userDataDir = makeTempDir("maclauncher-nwjs-auto-download-"); t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const gamePath = path.join(userDataDir, "game"); fs.mkdirSync(gamePath);
  let catalogReads = 0;
  t.mock.method(Manager.core, "fetchAvailableVersions", async () => ++catalogReads === 1
    ? { versions: [], installableVersions: [] }
    : { versions: ["0.117.0", "0.116.0"], installableVersions: ["0.116.0"], availabilityByVersion: { "0.117.0": { unavailable: true } } });
  await Manager.refreshCatalog({ force: true });
  const { prepareForLaunch } = require("../src/core/runtime-preparation"), Web = require("../src/modules/web/main"), events = [];
  const entry = { moduleId: "web", runtimeId: "nwjs", gamePath, contentRootDir: gamePath, runtimeData: {} };
  const context = { userDataDir, runtimeId: "nwjs", settings: { runtimes: {} },
    confirmRuntimeInstall: async plan => { events.push(["consent", plan.version]); return false; } };
  assert.equal(await prepareForLaunch({ entry, mod: Web, info: Web.manifest, context,
    registry: { listModuleIds: () => [Web.id], getModule: () => Web }, install: () => assert.fail("Declined host must not install") }), false);
  assert.equal(catalogReads, 1); assert.deepEqual(events, [["consent", null]]);
  assert.equal(fs.existsSync(path.join(userDataDir, "runtimes")), false);
  assert.deepEqual(entry.runtimeData, {});
  const installed=[];
  t.mock.method(Manager.core,"installVersion",async options=>{installed.push(options.version);return createInstall(userDataDir,{version:options.version,platformKey:process.arch==="arm64"?"osx-arm64":"osx-x64"});});
  context.confirmRuntimeInstall=async plan=>{events.push(["consent",plan.version]);return true;};
  const approved={entry,mod:Web,info:Web.manifest,context,registry:{listModuleIds:()=>[Web.id],getModule:()=>Web},
    install:(manager,payload)=>manager.installRuntime({userDataDir,...payload})};
  assert.equal(await prepareForLaunch(approved),true);
  assert.equal(catalogReads,2);assert.deepEqual(installed,["0.116.0"],"The available cached host is chosen after consented discovery");
  assert.deepEqual(events,[["consent",null],["consent",null]]);
  const reads=catalogReads,consents=events.length;assert.equal(await prepareForLaunch(approved),true);
  assert.equal(catalogReads,reads);assert.equal(events.length,consents);assert.deepEqual(entry.runtimeData,{});
});

