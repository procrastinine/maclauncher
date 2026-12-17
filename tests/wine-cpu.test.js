const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { image, X64 } = require("./fixtures/macho-image");
const { hybrid, importing } = require("./helpers/pe-fixture");
const Sources = require("../src/modules/crossover/sources");
const Translators = require("../src/modules/shared/runtime/wine-translators");
const Cpu = require("../src/modules/shared/runtime/wine-cpu");
const Description = require("../src/modules/shared/runtime/translator-description");
const Environments = require("../src/modules/shared/runtime/wine-environment");
const { wineLayout } = require("../src/modules/shared/runtime/wine-layout");
const { projectRuntimeRoles } = require("../src/core/runtime-roles");
const { createManager } = require("../src/modules/shared/runtime/translator-managers");
const { register } = require("../src/modules/shared/runtime/custom-runtime");

function put(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}
function version(name, value) {
  put(path.join(name, "Resources/Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict>' +
    '<key>CFBundleShortVersionString</key><string>' + value + '</string></dict></plist>');
}
function toolkit(base, name = "kit", release = "4.0b4") {
  const root = path.join(base, name, "redist"), lib = path.join(root, "lib");
  const graphics = path.join(lib, "external/D3DMetal.framework"), cpu = path.join(lib, "external/CrossArchitecture.framework");
  put(path.join(graphics, "D3DMetal"), image()); version(graphics, release);
  put(path.join(lib, "wine/aarch64-windows/d3d11.dll"), hybrid(0xaa64));
  put(path.join(lib, "wine/x86_64-windows/d3d11.dll"), importing([]).bytes);
  const dll = put(path.join(lib, "wine/aarch64-windows/libcrossarchitecture.dll"), hybrid(0x8664));
  const unix = put(path.join(lib, "wine/aarch64-unix/libcrossarchitecture.so"), image({ runPaths: ["@loader_path/../../external"] }));
  const framework = put(path.join(cpu, "CrossArchitecture"), image({ minimumOS: 0x001b0000 }));
  version(cpu, "1.0");
  return { root, lib, dll, unix, framework };
}
function setup(t, runtime = "metalsharp-wine") {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wine-cpu-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const userDataDir = path.join(base, "profile"), wineRoot = path.join(base, "wine"), source = Sources.get(runtime);
  const unix = path.join(wineRoot, "lib/wine/aarch64-unix");
  put(path.join(unix, "ntdll.so"), image());
  put(path.join(unix, "wine"), image({ fileType: 2, installName: null }));
  const fex = source.source.included.find(item => item.engine === "fex");
  const part = name => path.join(wineRoot, fex.parts.find(p => p.name === name).path);
  const fexDll = put(part("arm64ec-client"), hybrid(0x8664)), helper = put(part("arm64ec-helper"), image());
  const x86 = put(part("wow64-helper"), image());
  const kit = toolkit(base);
  const install = { wineRoot, executablePath: path.join(wineRoot, "bin/wine") }, layout = wineLayout(install);
  const apple = { ...Description.describeTranslator(kit.root, { engine: "d3dmetal" }), sourceId: "apple-gptk",
    managerId: "translator-d3dmetal", runtimeVersion: kit.root, id: "translator-d3dmetal:kit" };
  const context = { userDataDir, runtimeSettings: { translatorCpuX64: "source:apple-crossarch" } };
  const input = { included: [], choices: [apple, { ...apple, component: "d3d12", id: apple.id + ":d3d12" }], layout, runtime };
  const resolve = (args = {}, data = input) => Cpu.resolve(data, source, context, { executableArchitecture: "x86_64", macOSVersion: "27.0", ...args });
  return { base, userDataDir, install, source, layout, fex, fexDll, helper, x86, kit, apple, context, input, resolve };
}

test("a single GPTK folder registration keeps the CPU pair separate from D3DMetal and its OS floor", async t => {
  const { userDataDir, kit } = setup(t), manager = createManager("d3dmetal");
  const record = await register(manager, { userDataDir, runtimePath: kit.lib });
  assert.equal(record.installDir, kit.lib);
  assert.equal(record.translator.version, "4.0b4");
  assert.equal(record.translator.macosFloor, "13.0.0");
  assert.deepEqual(record.translator.crossArch, { directory: ".", version: "1.0", minimumMacOS: "27.0.0" });
  assert.ok(!record.translator.files.some(file => /crossarchitecture/i.test(file.path)));
  const compact = Description.installationDescription(record.translator);
  assert.deepEqual(Description.restoreInstallationDescription(kit.lib, compact).crossArch, record.translator.crossArch);
  assert.match(manager.customRuntime.rowDetails(record).componentSummary, /CrossArch 1\.0.*ARM64 Wine.*27/);
  const options = { engine: "d3dmetal", userDataDir };
  await Description.prepareTranslator(kit.root, options);
  assert.equal(Description.cachedTranslator(kit.root, options).crossArch.directory, "lib");
  fs.unlinkSync(kit.unix);
  assert.equal(Description.cachedTranslator(kit.root, options), null);
  const partial = await Description.prepareTranslator(kit.root, options);
  assert.equal(partial.crossArch, undefined);
  assert.equal(partial.version, "4.0b4");
  put(kit.unix, image({ cpu: X64 }));
  assert.equal(Description.describeTranslator(kit.root, options).crossArch, undefined);
  put(kit.unix, image({ platform: 2 }));
  assert.equal(Description.describeTranslator(kit.root, options).crossArch, undefined, "an iOS slice cannot serve Wine");
  put(kit.unix, image());
  put(kit.dll, importing([]).bytes);
  assert.equal(Description.describeTranslator(kit.root, options).crossArch, undefined);
  put(kit.dll, hybrid(0x8664));
  fs.unlinkSync(kit.framework);
  fs.symlinkSync(put(path.join(userDataDir, "unrelated"), image()), kit.framework);
  assert.equal(Description.describeTranslator(kit.root, options).crossArch, undefined);
});

for (const runtime of ["metalsharp-wine", "highball-wine"]) test(runtime + " exposes both x64 translators only for its ARM64 loader", async t => {
  const { layout, fex, fexDll, helper, x86, source, input, context, resolve } = setup(t, runtime);
  const cpu = resolve();
  assert.equal(cpu.used.engine, "crossarch");
  assert.equal(cpu.used.managerId, "translator-d3dmetal");
  const roles = projectRuntimeRoles({ plan: { cpu }, source, settings: context.runtimeSettings, sources: require("../src/runtime-sources").loadSources() });
  assert.deepEqual(roles.roleKeys, ["translatorCpuX64"]);
  assert.deepEqual(roles.translatorCpuX64.map(r => r.value), ["automatic", "source:" + fex.id, "source:apple-crossarch"]);
  assert.equal(resolve({ executableArchitecture: "x86" }), null);
  assert.equal(resolve({ executableArchitecture: "arm64" }), null);
  assert.equal(resolve({}, { ...input, layout: { ...layout, architecture: "x86_64" } }), null);
  const older = resolve({ macOSVersion: "26.5" });
  assert.equal(older.fallback, true);
  assert.equal(older.used.engine, "fex");
  assert.equal(older.options.length, 1);
  assert.equal(resolve({}, { ...input, choices: [] }).fallback, true);
  context.wineEnvironment = { kind: "sikarugir-wrapper" };
  assert.equal(resolve(), null);
  delete context.wineEnvironment;
  context.runtimeSettings.translatorCpuX64 = "";
  assert.equal(resolve().used.client, path.basename(fexDll));
  context.runtimeSettings.translatorCpuX64 = "source:" + fex.id;
  assert.equal(resolve().selected.client, path.basename(fexDll));
  fs.unlinkSync(x86);
  assert.equal(resolve().used.engine, "fex", "the x64 pair does not depend on the WoW64 helper");
  put(helper, image({ cpu: X64 }));
  assert.equal(resolve(), null);
});

test("CrossArch selection and FEX restoration affect only the private AMD64 value", async t => {
  const { userDataDir, context, resolve, kit } = setup(t);
  const directory = path.join(userDataDir, "games/fixture/runtimes/metalsharp-wine");
  const prefixPath = path.join(directory, "prefixes/win10");
  const registry = value => put(path.join(prefixPath, "system.reg"),
    '[Software\\\\Microsoft\\\\Wow64\\\\x86] 123\n@="libwow64fex.dll"\n[Software\\\\Microsoft\\\\Wow64\\\\amd64] 124\n@="' + value + '"\n');
  registry("libarm64ecfex.dll");
  const owned = Environments.privateEnvironment(userDataDir, directory, "prefixes/win10");
  const commands = [], run = async args => commands.push(args);
  const apple = resolve();
  const viewRoot = path.join(userDataDir, "graphics/view/wine");
  await Cpu.prepare(apple, viewRoot, (source, target) => fs.symlinkSync(source, target));
  for (const file of [kit.dll, kit.unix, kit.framework])
    assert.equal(fs.realpathSync(path.join(viewRoot, path.relative(kit.root, file))), file);
  assert.deepEqual(fs.readdirSync(path.join(viewRoot, "lib/wine/aarch64-windows")), ["libcrossarchitecture.dll"]);
  assert.deepEqual(fs.readdirSync(path.join(viewRoot, "lib/external")), ["CrossArchitecture.framework"]);
  await assert.rejects(Cpu.applyRegistry(apple, { ...owned }, run), /External Windows/);
  await Cpu.applyRegistry(apple, null, run);
  await Cpu.applyRegistry(apple, owned, run);
  registry("libcrossarchitecture.dll");
  await Cpu.applyRegistry(apple, owned, run);
  context.runtimeSettings.translatorCpuX64 = "automatic";
  await Cpu.applyRegistry(resolve(), owned, run);
  assert.deepEqual(commands, ["libcrossarchitecture.dll", "libarm64ecfex.dll"].map(value =>
    ["reg.exe", "add", "HKLM\\Software\\Microsoft\\Wow64\\amd64", "/ve", "/t", "REG_SZ", "/d", value, "/reg:64", "/f"]));
});

test("an outdated registration cannot load a removed or redirected CPU module", t => {
  const { kit, resolve, base } = setup(t);
  assert.equal(resolve().used.engine, "crossarch");
  fs.unlinkSync(kit.unix);
  assert.equal(resolve().used.engine, "fex");
  fs.symlinkSync(put(path.join(base, "other-helper"), image()), kit.unix);
  assert.equal(resolve().fallback, true);
});

test("an ARM64 driver missing the D3DMetal window interface keeps CrossArch and rejects the renderer at Play", async t => {
  const { context, install, layout, input, resolve } = setup(t);
  const driver = path.join(layout.unixRoot, "winemac.so");
  put(driver, image({ symbols: ["__wine_unix_call_funcs"] }));
  context.runtimeSettings.translatorRenderer = "source:apple-gptk";
  context.runtimeSettings.translatorD3D11 = "source:apple-gptk";
  const options = { managers: [], executableArchitecture: "x86_64", host: { macOSVersion: "27.0" }, choices: input.choices };
  const inventory = await Translators.optionsInventory(install, input.runtime, context, options);
  const plan = Translators.optionsPlan(inventory, context, "x86_64");
  const menu = Translators.optionLists(install, input.runtime, context, { ...options, plan, inventory });
  assert.ok(!menu.translatorRendererOptions.some(option => option.value.includes("apple-gptk")));
  assert.equal(resolve().used.engine, "crossarch");
  const launch = await Translators.resolve(install, input.runtime, context, options);
  assert.equal(launch.cpu.used.engine, "crossarch");
  assert.deepEqual(Cpu.management(launch.cpu), { managerId: "translator-d3dmetal", label: "Manage GPTK…" });
  assert.equal(launch.components.d3d11.fallback, true);
  assert.notEqual(launch.components.d3d11.used?.engine, "d3dmetal");
  assert.match(launch.compatibility[input.choices[0].id].reason, /macdrv_functions/);
  assert.ok(!launch.compatibility[input.choices[1].id].compatible);
  put(driver, image({ symbols: ["__wine_unix_call_funcs", "macdrv_functions"] }));
  const updated = await Translators.optionsInventory(install, input.runtime, context, options);
  assert.ok(!updated.compatibility?.[input.choices[0].id]);
  const available = Translators.optionLists(install, input.runtime, context, { ...options, inventory: updated });
  assert.ok(available.translatorRendererOptions.some(option => option.value === "source:apple-gptk"));
});

test("a toolkit's CrossArch facts are read again only after one of its files changes", t => {
  const GPTK = require("../src/modules/shared/runtime/gptk");
  const { kit } = setup(t), observed = [], again = [];
  const first = GPTK.inspectCrossArch(kit.root, file => observed.push(file));
  assert.equal(first.version, "1.0");
  assert.deepEqual(GPTK.inspectCrossArch(kit.root, file => again.push(file)), first);
  assert.deepEqual(again, observed, "a reused result still reports the files it depends on");
  version(path.join(kit.lib, "external/CrossArchitecture.framework"), "1.0.1");
  assert.equal(GPTK.inspectCrossArch(kit.root).version, "1.0.1");
  fs.rmSync(kit.dll);
  assert.equal(GPTK.inspectCrossArch(kit.root), undefined);
});

test("multiple registered toolkits offer distinct builds and the selected CPU is part of the inspector identity", t => {
  const { input, context, resolve, apple, base, source, install } = setup(t);
  const other = toolkit(base, "new-kit", "4.0b5");
  input.choices.push({ ...apple, root: other.root, id: "translator-d3dmetal:second", version: "4.0b5" });
  assert.equal(resolve().used.root, other.root);
  apple.preferred = true;
  assert.equal(resolve().used.root, apple.root);
  const choices = projectRuntimeRoles({ plan: { cpu: resolve() }, source, settings: context.runtimeSettings, sources: require("../src/runtime-sources").loadSources() }).translatorCpuX64;
  const builds = choices.filter(row => row.kind === "build");
  assert.deepEqual(builds.map(b => b.version), ["4.0b4", "4.0b5"]);
  const original = Translators.planInputs(context.runtimeSettings, install);
  context.runtimeSettings.translatorCpuX64 = builds[1].value;
  assert.equal(resolve().used.root, other.root);
  assert.equal(Translators.samePlanInputs(original, context.runtimeSettings, install), false);
  input.choices.splice(0, 2);
  const remaining = projectRuntimeRoles({ plan: { cpu: resolve() }, source, settings: context.runtimeSettings,
    sources: require("../src/runtime-sources").loadSources() }).translatorCpuX64;
  assert.deepEqual(remaining.find(row => row.value === builds[1].value), builds[1]);
});

test("CrossArch launches carry the Rosetta settings of an Intel Wine under Rosetta", () => {
  const WineSettings = require("../src/modules/shared/runtime/wine-settings");
  const rosetta = { DOTNET_EnableWriteXorExecute: "0", ROSETTA_ADVERTISE_AVX: "1" };
  assert.deepEqual(WineSettings.environment({}, { needsRosetta: true }), rosetta);
  assert.deepEqual(WineSettings.environment({}, { cpu: "crossarch" }), rosetta);
  assert.deepEqual(WineSettings.environment({}, { cpu: "fex" }), {});
  assert.deepEqual(WineSettings.environment({}), {});
  assert.equal(WineSettings.environment({ advertiseAvx: "off" }, { cpu: "crossarch" }).ROSETTA_ADVERTISE_AVX, "0");
  assert.equal(WineSettings.environment({ environmentReference: JSON.stringify({ kind: "sikarugir-wrapper", path: "/Applications/Game.app" }) }, { cpu: "crossarch" }).ROSETTA_ADVERTISE_AVX, undefined);
});
