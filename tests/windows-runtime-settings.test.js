const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const manifest = require("../src/modules/crossover/main").manifest;
const { composeRuntimeProviders } = require("../src/modules/shared/runtime/providers");
const { createRuntimeSettingsStore, resolveRuntimeSettingsSchema, buildRuntimeSettingsDefaults } = require("../src/core/runtime-settings");

test("Windows metadata registers a managed Wine choice without changing the game type or local CrossOver settings", () => {
  assert.equal(manifest.id, "crossover");
  assert.equal(manifest.gameType, "windows");
  assert.equal(manifest.runtime.default, "sikarugir");
  assert.equal(manifest.settingsDefaults.defaultRuntime, "sikarugir");
  assert.deepEqual(manifest.runtime.supported, ["sikarugir", "crossover", "winecx"]);
  assert.equal(manifest.runtime.manager.winecx, "winecx");
  assert.equal(manifest.runtime.managerUi.winecx.tabLabel, "WineCX");
  assert.equal(manifest.runtime.managerUi.winecx.management, "managed");
  assert.equal(manifest.runtime.manager.sikarugir, "sikarugir");
  assert.equal(manifest.runtime.manager.crossover, "crossover");
  assert.equal(manifest.runtime.managerUi.sikarugir.tabLabel, "Sikarugir");
  assert.equal(manifest.runtime.managerUi.sikarugir.management, "managed");
  assert.equal(manifest.runtime.managerUi.crossover.tabLabel, "CrossOver");
  assert.equal(manifest.runtime.managerUi.crossover.groupId, "crossover");
  assert.equal(manifest.runtime.managerUi.crossover.sectionLabel, "CrossOver");
  assert.equal(manifest.runtime.managerUi.sikarugir.groupId, "sikarugir");
  assert.equal(manifest.runtime.managerUi.sikarugir.sectionLabel, "Sikarugir");
  assert.equal(manifest.ui.actions.some(action => action.id === "runtimeStatus"), false);
  assert.ok(manifest.ui.actions.some(action => action.id === "revealWindowsFiles"));
  const wine = buildRuntimeSettingsDefaults(resolveRuntimeSettingsSchema(manifest, "sikarugir"));
  assert.equal(wine.graphicsBackend, "auto");
  assert.equal(wine.vulkanBackend, "auto");
  assert.equal(wine.cncDdraw, false);
  assert.equal(wine.windowsVersion, "win10");
  assert.equal("environment" in wine, false, "translator environments replace the Wine variable list");
  const synchronization = manifest.runtime.entries.sikarugir.settings.fields.find(field => field.key === "synchronization");
  // The selected Wine narrows these to the modes its wineserver supports.
  assert.deepEqual(synchronization.options.map(option => option.value), ["auto", "msync", "esync", "off"]);
  assert.equal(synchronization.optionsAction, "listWineSynchronizations");
  const crossover = buildRuntimeSettingsDefaults(resolveRuntimeSettingsSchema(manifest, "crossover"));
  assert.equal(crossover.bottleTemplate, "win10_64");
  assert.equal(crossover.synchronization, "auto");
  assert.equal(crossover.vulkanBackend, "auto", "every Wine source has the same settings");
  assert.equal("cncDdraw" in crossover, false, "DirectDraw compatibility is listed where the source includes CNC-DDraw");
  const winecx = buildRuntimeSettingsDefaults(resolveRuntimeSettingsSchema(manifest, "winecx"));
  assert.equal(winecx.windowsVersion, "win10");
  assert.equal("environmentReference" in winecx, false, "WineCX has no external environment kind");
});

test("Wine settings and choices that need Apple Silicon or a newer macOS are not listed on a Mac that cannot use them", () => {
  const { withHostSettings } = require("../src/modules/shared/runtime/host-settings");
  const fields = (info, id) => info.runtime.entries[id].settings.fields;
  const values = (info, id, key) => fields(info, id).find(field => field.key === key).options.map(option => option.value);
  const intel = withHostSettings(manifest, { platform: "darwin", hardwareArch: "x64", macOSVersion: "13.6" });
  for (const id of ["crossover", "sikarugir", "winecx"]) {
    assert.equal(fields(intel, id).some(field => ["dlss", "graphicsBridgeVersion"].includes(field.key)), false);
    assert.deepEqual(values(intel, id, "graphicsBackend"), ["auto", "dxvk", "wined3d"]);
  }
  for (const id of ["crossover", "sikarugir", "winecx"]) assert.deepEqual(values(intel, id, "vulkanBackend"), ["auto", "moltenvk"]);
  const sonoma = withHostSettings(manifest, { platform: "darwin", hardwareArch: "arm64", macOSVersion: "14.5" });
  // The selected installation narrows the list further through listGraphicsBackends.
  for (const id of ["crossover", "sikarugir", "winecx"]) assert.deepEqual(values(sonoma, id, "graphicsBackend"), ["auto", "d3dmetal", "dxmt", "dxvk", "wined3d"]);
  assert.ok(fields(sonoma, "sikarugir").some(field => field.key === "dlss"));
  for (const host of [{ platform: "darwin", hardwareArch: "arm64", macOSVersion: "26.4" }, { platform: "darwin" }, { platform: "linux", hardwareArch: "x64" }])
    assert.deepEqual(withHostSettings(manifest, host).runtime.entries, manifest.runtime.entries);
});

test("managed Wine defaults survive storage and combine with per-engine and per-game overrides", t => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "windows-runtime-settings-"));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const store = createRuntimeSettingsStore({ userDataDir });
  const defaults = store.writeDefaults("sikarugir", manifest, {
    graphicsBackend: "dxvk", vulkanBackend: "moltenvk", locale: "ja_JP.UTF-8", windowsVersion: "win7",
    synchronization: "msync", cncDdraw: true, executable: "bin/Game.exe", bepInExWinhttp: true,
    dllOverrides: "winhttp=n,b\nd3d11=n,b",
    arguments: "--title=a,b\nwindowed", wineDebug: "-all,+seh", graphicsBridgeVersion: "1.0.21"
  });
  assert.deepEqual(defaults.dllOverrides, ["winhttp=n,b", "d3d11=n,b"]);
  assert.deepEqual(defaults.arguments, ["--title=a,b", "windowed"]);
  const restored = createRuntimeSettingsStore({ userDataDir });
  assert.deepEqual(restored.readDefaults("sikarugir", manifest), defaults);
  const native = { id: "rgss", manifest: { id: "rgss", runtime: { default: "mkxpz", supported: ["mkxpz"] } } };
  const info = composeRuntimeProviders(native, [{ runtimeId: "sikarugir", managerId: "sikarugir",
    runtime: manifest.runtime.entries.sikarugir, supportsEntry: () => true, launchRuntime: () => {} }]).manifest;
  assert.equal(info.runtime.default, "mkxpz");
  const selected = restored.resolveForEntry({ moduleId: "rgss", runtimeId: "sikarugir", runtimeSettings: {
    sikarugir: { graphicsBackend: "wined3d", bepInExWinhttp: false, arguments: ["-fullscreen"] }
  } }, { modules: { rgss: { runtimeSettings: { sikarugir: { synchronization: "off" } } } } }, info, "sikarugir");
  assert.equal(selected.graphicsBackend, "wined3d");
  assert.equal(selected.synchronization, "off");
  // The BepInEx override loads a Unity mod loader, so an RPG Maker XP/VX host neither lists nor applies it.
  assert.equal(selected.bepInExWinhttp, undefined);
  assert.equal(info.runtime.entries.sikarugir.settings.fields.some(field => field.key === "bepInExWinhttp"), false);
  const unity = composeRuntimeProviders({ id: "unity", manifest: { id: "unity", runtime: { default: "unity", supported: ["unity"],
    capabilities: ["bepinex", "temporal-integration"] } } },
    [{ runtimeId: "sikarugir", managerId: "sikarugir", runtime: manifest.runtime.entries.sikarugir, supportsEntry: () => true, launchRuntime: () => {} }]).manifest;
  assert.deepEqual(unity.runtime.entries.sikarugir.settings.fields.map(field => field.key), manifest.runtime.entries.sikarugir.settings.fields.map(field => field.key));
  assert.equal(selected.cncDdraw, true);
  assert.equal(selected.locale, "ja_JP.UTF-8");
  assert.equal(selected.windowsVersion, "win7");
  assert.equal(selected.graphicsBridgeVersion, "1.0.21");
  assert.deepEqual(selected.arguments, ["-fullscreen"]);
  assert.deepEqual(selected.dllOverrides, ["winhttp=n,b", "d3d11=n,b"]);
  assert.deepEqual(restored.readDefaults("sikarugir", manifest), defaults);
  assert.equal(fs.existsSync(path.join(userDataDir, "runtimes", "crossover", "settings.json")), false);
});

test("Windows runtime status follows the selected provider and reports its readable snapshot label", async t => {
  const module = require("../src/modules/crossover/main");
  const wine = require("../src/modules/crossover/sikarugir/runtime/manager");
  const crossover = require("../src/modules/crossover/runtime/manager");
  const settings = { runtimes: { sikarugir: { defaultVersion: "selected-snapshot" } } };
  const runtimeSettings = { graphicsBackend: "dxmt" };
  // Status describes the translators each selected Wine root loads; empty roots
  // supply none, and applications installed on this Mac stay out of the list.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "windows-status-"));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  crossover.__test.writeRegistry(userDataDir, { applications: [], ignoredPaths: crossover.__test.AUTOMATIC_PATHS });
  const wineRoot = path.join(userDataDir, "selected"), crossoverRoot = path.join(userDataDir, "local");
  for (const root of [wineRoot, crossoverRoot]) fs.mkdirSync(root);
  const calls = [];
  t.mock.method(wine, "resolveSelection", (entry, selectedSettings, directory, options) => {
    calls.push("sikarugir");
    assert.equal(selectedSettings, settings);
    assert.equal(directory, userDataDir);
    assert.deepEqual(options, { ...runtimeSettings, verification: "status" });
    return { ready: true, version: "selected-snapshot", versionLabel: "11.0 · support 1.0.21",
      install: { executablePath: path.join(wineRoot, "bin/wine"), engineRoot: wineRoot, installDir: wineRoot, engineVersion: "11.0_1" } };
  });
  t.mock.method(crossover, "resolveSelection", () => {
    calls.push("crossover");
    return { ready: true, version: "local-app", install: { executablePath: path.join(crossoverRoot, "bin/wine"), crossoverRoot, upstreamVersion: "26.3" } };
  });
  const entry = { runtimeId: "crossover" };
  const context = { settings, userDataDir, runtimeSettings, runtimeId: "sikarugir" };
  const selected = await module.actions.runtimeStatus(entry, {}, context);
  assert.equal(selected.version, "selected-snapshot");
  assert.equal(Object.hasOwn(selected, "install"), false, "status leaves installation paths with the runtime");
  assert.equal(selected.versionLabel, "11.0 · support 1.0.21");
  const local = await module.actions.runtimeStatus(entry, {}, { ...context, runtimeId: "crossover" });
  assert.equal(local.version, "local-app");
  assert.equal(local.versionLabel, "26.3");
  assert.deepEqual(calls, ["sikarugir", "crossover"]);
  assert.deepEqual(runtimeSettings, { graphicsBackend: "dxmt" }, "display verification stays out of the game's settings");
});
