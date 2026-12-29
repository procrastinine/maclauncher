const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const registry = require("../src/modules/registry");
const Detection = require("../src/modules/daisy/detect");
const Conversion = require("../src/modules/daisy/conversion");
const { runtimeProvider, actions } = require("../src/modules/daisy/main");
const { entitlements, prepareSandbox } = require("../src/modules/daisy/sandbox");
const { createManager } = require("../src/modules/daisy/runtime/manager");
const { peFixture } = require("./helpers/pe-fixture");
const { writeZipArchive } = require("./helpers/zip-fixture");

function temporary(t) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "daisy-")));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}
function write(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes, { mode: 0o755 });
  return file;
}
function elf(machine = 62, wide = true, { entry = 4096, plugin = false } = {}) {
  const bytes = Buffer.alloc(256);
  bytes.set([127, 69, 76, 70, wide ? 2 : 1, 1, 1]);
  const size = wide ? 64 : 52;
  bytes.writeUInt16LE(3, 16);
  bytes.writeUInt16LE(machine, 18);
  bytes.writeUInt32LE(1, 20);
  bytes.writeUInt32LE(entry, 24);
  bytes.writeUInt32LE(size, wide ? 32 : 28);
  bytes.writeUInt16LE(size, wide ? 52 : 40);
  bytes.writeUInt16LE(wide ? 56 : 32, wide ? 54 : 42);
  bytes.writeUInt16LE(1, wide ? 56 : 44);
  bytes.writeUInt32LE(1, size);
  if (plugin) bytes.write("VSTPluginMain\0", 160);
  return bytes;
}
function pe({ is64, plugin, executable = true } = {}) {
  const { bytes, peOffset, optional, directories, raw, section } = peFixture({ is64 });
  bytes.writeUInt16LE(plugin ? 0x2002 : 2, peOffset + 22);
  bytes.writeUInt16LE(2, optional + 68);
  if (plugin) {
    bytes.fill(0, raw);
    bytes.writeUInt32LE(executable ? 0x20000000 : 0, section + 36);
    bytes.writeUInt32LE(0x2000, directories);
    bytes.writeUInt32LE(128, directories + 4);
    for (const [offset, value] of [[20, 1], [24, 1], [28, 0x2028], [32, 0x202c], [36, 0x2030], [40, 0x2100], [44, 0x2040]])
      bytes.writeUInt32LE(value, raw + offset);
    bytes.write(plugin + "\0", raw + 64);
  }
  return bytes;
}
function bundle(folder, name, cpu, type = "APPL") {
  const app = path.join(folder, name);
  const wide = cpu !== 7, header = Buffer.alloc(wide ? 32 : 28);
  header.writeUInt32LE(wide ? 0xfeedfacf : 0xfeedface);
  header.writeUInt32LE(cpu, 4);
  header.writeUInt32LE(type === "APPL" ? 2 : 8, 12);
  write(path.join(app, "Contents", "MacOS", "Game"), header);
  write(path.join(app, "Contents", "Info.plist"), JSON.stringify({ CFBundleExecutable: "Game", CFBundlePackageType: type }));
  return app;
}
const support = entry => registry.getModule(entry.moduleId || entry.engine).filterRuntimeSupport(entry);

test("DAISY is a managed offline choice until an install or a refresh", t => {
  const manager = createManager(), userDataDir = temporary(t);
  const selected = manager.resolveSelection({ runtimeId: "daisy" }, {}, userDataDir);
  assert.equal(selected.ready, false);
  assert.equal(selected.discoveryRequired, true);
  assert.equal(selected.requiresDownload, true);
  assert.equal(manager.getState({ userDataDir }).catalog.status, "idle");
});

test("DAISY preserves the Mac runtime order and needs Intel-only input on Apple silicon", t => {
  const folder = temporary(t);
  const game = registry.detectGame(bundle(folder, "Legacy.app", 7));
  assert.deepEqual(support(game), registry.getModuleInfo("generic-app").runtime.unavailableHere?.["32silicon"]
    ? ["mac32", "daisy"] : ["mac32", "32silicon", "daisy"]);
  assert.equal(Detection.inspectInput(game).format, "Mac");
  const intel = registry.detectGame(bundle(folder, "Intel.app", 0x01000007));
  assert.equal(Detection.inputFor(intel, "arm64").format, "Mac");
  assert.equal(Detection.inputFor(intel, "x64"), null);
  const native = registry.detectGame(bundle(folder, "Native.app", 0x0100000c));
  assert.equal(Detection.inputFor(native, "arm64"), null);
  native.runtimeData.mac32.executableArchitectures = ["arm64", "x86_64"];
  assert.equal(Detection.inputFor(native, "arm64"), null);
  assert.equal(Detection.inputFor({ ...game, runtimeData: { mac32: { ...game.runtimeData.mac32, executableArchitectures: ["ppc"] } } }), null);
});

test("a legacy Intel and PowerPC app reaches the stock converter as a temporary Intel copy",
  { skip: process.platform !== "darwin" }, async t => {
  const home = temporary(t), userDataDir = path.join(home, "Launcher");
  t.mock.method(os, "homedir", () => home);
  const app = bundle(home, "Old.app", 7), exe = path.join(app, "Contents/MacOS/Game");
  const intel = fs.readFileSync(exe), fat = Buffer.alloc(8192 + 28);
  intel.writeUInt32LE(3, 8);
  // FAT_MAGIC, two aligned fat_arch records, then little- and big-endian Mach headers.
  [0xcafebabe, 2, 7, 3, 4096, 28, 12, 18, 0, 8192, 28, 12].forEach((v, i) => fat.writeUInt32BE(v, i * 4));
  intel.copy(fat, 4096);
  [0xfeedface, 18, 0, 2].forEach((v, i) => fat.writeUInt32BE(v, 8192 + i * 4));
  write(exe, fat);
  const entry = { ...registry.detectGame(app), gameId: "universal" };
  const converter = write(path.join(home, "Kit", "convert.sh"), "DAISY_APPS");
  let copy;
  t.mock.method(require("../src/modules/shared/runtime/tool-command"), "runToolCommand", async (_, args, { env }) => {
    copy = args.at(-1);
    assert.deepEqual(args.slice(-3, -1), ["/bin/bash", converter]);
    assert.ok(copy.startsWith(userDataDir + path.sep));
    assert.deepEqual(fs.readFileSync(path.join(copy, "Contents/MacOS/Game")), intel);
    assert.equal(env.DAISY_GAMES, undefined);
    throw new Error("Reached stock converter");
  });
  await assert.rejects(Conversion.prepare(entry, { userDataDir, confirmRuntimeInstall: async () => true },
    { version: "1.3", install: { converter } }), /Reached stock converter/);
  assert.equal(fs.existsSync(copy), false);
  assert.deepEqual(fs.readFileSync(exe), fat);
});

test("the selected Windows PE and its engine take precedence over siblings and offline changes", t => {
  const root = temporary(t);
  for (const is64 of [true, false]) {
    const file = write(path.join(root, is64 ? "Game64.exe" : "Game32.exe"), pe({ is64 }));
    const game = registry.detectGame(file);
    const input = Detection.inspectInput(game);
    assert.equal(input.executablePath, file);
    assert.equal(input.path, root);
    assert.equal(support(game).at(-1), "daisy");
    assert.ok(support({ ...game, moduleId: "mv" }).includes("daisy"));
    fs.unlinkSync(file);
    assert.ok(support(game).includes("daisy"));
    assert.throws(() => Detection.inspectInput(game), /missing or has changed/);
    game.runtimeData.crossover.executableArchitecture = "arm64";
    assert.equal(Detection.inputFor(game), null);
  }
});

test("Java stays first and only executable JARs offer DAISY", t => {
  const file = path.join(temporary(t), "Example.jar");
  writeZipArchive(file, [{ name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\nMain-Class: Example\r\n\r\n" }]);
  const game = registry.detectGame(file);
  assert.deepEqual(support(game), ["java", "daisy"]);
  assert.equal(Detection.inspectInput(game).path, file);
  assert.equal(Detection.inputFor({ ...game, moduleData: { jarPath: file } }), null);
});

test("Linux ELF detection covers supported little-endian programs and excludes data, objects and shared libraries", t => {
  const root = temporary(t);
  for (const [machine, wide] of [[3, false], [62, true], [183, true], [40, false], [243, true], [21, true], [8, false], [8, true]]) {
    const file = write(path.join(root, "test-" + machine + wide), elf(machine, wide));
    const entry = registry.detectGame(file);
    assert.equal(entry.moduleData.format, "Linux ELF");
    assert.equal(Detection.inspectInput(entry).path, file);
    assert.deepEqual(support(entry), ["daisy"]);
  }
  const invalid = [elf(7), elf(62, true, { entry: 0 }), elf().subarray(0, 64), Object.assign(elf(), { 5: 2 }), Object.assign(elf(), { 16: 1 })];
  for (const [i, bytes] of invalid.entries())
    assert.equal(registry.explainDetection(write(path.join(root, "bad-" + i), bytes)).detected, null);
  const image = elf(); image.set([65, 73, 2], 8);
  assert.equal(registry.detectGame(write(path.join(root, "Game.AppImage"), image)).moduleData.format, "AppImage");
});

test("Linux folder imports record one program and report ambiguous choices", t => {
  const root = temporary(t), file = write(path.join(root, "usr", "bin", "game"), elf());
  assert.equal(Detection.inspectInput(registry.detectGame(root)).executablePath, file);
  write(path.join(root, "usr", "bin", "second"), elf());
  assert.throws(() => registry.detectGame(root), { code: "DETECTION_CONFLICT" });
});

test("a loose program in Downloads never copies or converts its neighbors", { skip: process.platform !== "darwin" }, async t => {
  const home = temporary(t), userDataDir = path.join(home, "Launcher");
  t.mock.method(os, "homedir", () => home);
  const exe = write(path.join(home, "Downloads", "Only.exe"), pe({ is64: true }));
  write(path.join(home, "Downloads", "Other.exe"), pe({ is64: false }));
  const entry = { ...registry.detectGame(exe), gameId: "loose" };
  const converter = write(path.join(home, "convert.sh"), "DAISY_APPS");
  const tool = t.mock.method(require("../src/modules/shared/runtime/tool-command"), "runToolCommand", async (_, args, { env }) => {
    const file = args.at(-1);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ["Only.exe"]);
    assert.deepEqual(fs.readFileSync(file), fs.readFileSync(exe));
    assert.equal(env.DAISY_EXE, undefined);
    throw new Error("Stop at conversion");
  });
  await assert.rejects(Conversion.prepare(entry, { userDataDir, confirmRuntimeInstall: async () => true },
    { version: "1", install: { converter } }), /Stop at conversion/);
  assert.equal(tool.mock.callCount(), 1);
});

test("conversion stages only the app, preserves DAISY's data path, reuses output and protects existing data", async t => {
  const home = temporary(t), userDataDir = path.join(home, "Launcher");
  t.mock.method(os, "homedir", () => home);
  const folder = path.join(home, "Games", "One"), exe = write(path.join(folder, "One.exe"), pe({ is64: false }));
  const entry = { ...registry.detectGame(exe), gameId: "one" };
  const converter = write(path.join(home, "convert.sh"), "DAISY_APPS DAISY_EXE");
  const selection = { version: "1", install: { converter } };
  const data = path.join(home, "Library", "Application Support", "DAISY", "Games", "One");
  const other = path.join(path.dirname(data), "Another");
  fs.mkdirSync(other, { recursive: true });
  const context = { userDataDir, confirmRuntimeInstall: t.mock.fn(async () => true) };
  const tool = t.mock.method(require("../src/modules/shared/runtime/tool-command"), "runToolCommand", async (_, args, { env }) => {
    assert.equal(args.at(-1), folder);
    assert.equal(env.DAISY_EXE, exe);
    assert.equal(env.HOME, home);
    assert.equal(env.DAISY_GAMES, undefined);
    assert.ok(args.some(value => value.endsWith("=" + other)));
    assert.ok(env.DAISY_APPS.startsWith(userDataDir + path.sep));
    assert.ok(env.DAISY_PLUGINS.startsWith(userDataDir + path.sep));
    fs.mkdirSync(data, { recursive: true });
    const app = bundle(env.DAISY_APPS, "One.app", Conversion.targetArchitecture() === "arm64" ? 0x0100000c : 0x01000007);
    write(path.join(app, "Contents", "Resources", "daisy-root"), data + "\n");
  });
  const first = await Conversion.prepare(entry, context, selection);
  assert.equal(first.directory, data);
  assert.equal(first.app, path.join(userDataDir, "games", "one", "runtimes", "daisy", "output", "Apps", "One.app"));
  assert.deepEqual(await Conversion.prepare(entry, context, selection), first);
  assert.equal(context.confirmRuntimeInstall.mock.callCount(), 1);
  assert.equal(tool.mock.callCount(), 1);
  tool.mock.mockImplementation(async () => { throw new Error("Conversion failed"); });
  await assert.rejects(Conversion.prepare(entry, context, { ...selection, version: "2" }), /Conversion failed/);
  assert.equal(Conversion.gameDirectory(entry, context), data);
  assert.ok(fs.existsSync(first.executablePath));
});

test("package detection checks headers and preserves ordinary script handling", t => {
  const root = temporary(t);
  for (const [name, bytes, expected] of [
    ["game.deb", "!<arch>\ndebian-binary", "Debian package"], ["game.rpm", Buffer.concat([Buffer.from("edabeedb", "hex"), Buffer.alloc(96)]), "RPM package"],
    ["game.snap", "hsqs", "SquashFS"], ["game.flatpakref", "[Flatpak Ref]\nName=example.Game\n", "Flatpak reference"],
    ["game.flatpak", "metadata\0ostree.endianness\0", "Flatpak"], ["game.run", "#!/bin/sh\n# Makeself", "Linux installer"],
    ["install.sh", "#!/bin/sh\n# Makeself", "Linux installer"], ["game.tar.xz", Buffer.from("fd377a585a00", "hex"), "Tar archive"],
    ["game.msi", Buffer.from("d0cf11e0a1b11ae1", "hex"), "Windows Installer"]
  ]) assert.equal(registry.detectGame(write(path.join(root, name), bytes)).moduleData.format, expected, name);
  assert.equal(registry.detectGame(write(path.join(root, "game.sh"), "#!/bin/sh\nexit 0")).moduleId, "generic-app");
  assert.equal(registry.explainDetection(write(path.join(root, "fake.deb"), "text")).detected, null);
});

test("archive detection checks loose plug-ins, Linux executables and ordinary dependencies without extracting them", t => {
  const root = temporary(t);
  for (const [index, [name, data, format]] of [
    ["Audio/Gain.dll", pe({ plugin: "VSTPluginMain" }), "Plug-in archive"],
    ["Audio/Gain.so", elf(62, true, { plugin: true, entry: 0 }), "Plug-in archive"],
    ["Linux/program", elf(), "Program archive"],
    ["Helper.dll", pe({ plugin: "Utility" }), undefined]
  ].entries()) {
    const file = path.join(root, index + ".zip");
    writeZipArchive(file, [{ name, data }]);
    assert.equal(registry.explainDetection(file).detected?.moduleData?.format, format, name);
  }
  assert.equal(fs.readdirSync(root).length, 4);
});

test("audio plug-ins are convertible and have no Play or graphics controls", t => {
  const root = temporary(t), files = [
    write(path.join(root, "Filter.dll"), pe({ plugin: "VSTPluginMain" })),
    write(path.join(root, "Gain.vst3"), pe({ plugin: "GetPluginFactory", is64: true })),
    write(path.join(root, "Synth.so"), elf(62, true, { entry: 0, plugin: true })),
    bundle(root, "Mac.vst", 7, "BNDL"), bundle(root, "Mac.component", 7, "BNDL")
  ];
  const vst3 = path.join(root, "Vendor.vst3");
  write(path.join(vst3, "Contents", "x86_64-win", "Effect.vst3"), pe({ plugin: "GetPluginFactory", is64: true }));
  for (const file of [...files, vst3, root]) {
    const game = registry.detectGame(file);
    assert.equal(Detection.inspectInput(game).plugin, true, file);
    assert.equal(game.moduleData.inspectionOnly, true);
    assert.deepEqual(support(game), ["daisy"]);
    assert.equal(runtimeProvider.canLaunchRuntime("daisy", game), false);
    assert.equal(runtimeProvider.graphicsLayer(game), false);
  }
  for (const [name, data] of [["ordinary.dll", pe({ plugin: "Utility" })], ["data.dll", pe({ plugin: "main", executable: false })], ["ordinary.so", elf(62, true, { entry: 0 })]])
    assert.equal(registry.explainDetection(write(path.join(root, name), data)).detected, null);
});

test("Convert obtains consent, resumes the export and reveals only the local plug-ins", async t => {
  const home = temporary(t), userDataDir = path.join(home, "Launcher");
  t.mock.method(os, "homedir", () => home);
  const file = write(path.join(home, "Music", "Gain.dll"), pe({ plugin: "VSTPluginMain" }));
  const entry = { ...registry.detectGame(file), gameId: "gain", runtimeId: "daisy" };
  const manager = require("../src/modules/daisy/runtime/manager");
  const install = { converter: write(path.join(home, "Kit", "convert.sh"), "DAISY_APPS DAISY_PLUGINS"),
    installDir: path.join(home, "Kit") };
  const events = [], revealed = [];
  let approved = false, ready = false;
  t.mock.method(manager, "resolveSelection", () => ready ? { ready, install, version: "1.3" }
    : { ready, discoveryRequired: true, requiresDownload: true });
  t.mock.method(manager, "installRuntime", async options => {
    assert.equal(options.automatic, true);
    assert.equal(options.entry.gameId, entry.gameId);
    events.push("install");
    ready = true;
  });
  const context = { userDataDir, ui: { shell: { openPath: async folder => { revealed.push(folder); return ""; } } },
    confirmRuntimeInstall: async plan => { events.push(plan.managerId); return approved; },
    onToolProcessSpawn: async (child, options) => {
      assert.equal(options.stopOnLauncherExit, true);
      events.push("tool");
    } };
  t.mock.method(require("../src/modules/shared/runtime/tool-command"), "runToolCommand", async (_, args, { env, onSpawn }) => {
    assert.equal(args.at(-1), file);
    assert.equal(env.DAISY_GAMES, undefined);
    assert.ok(env.DAISY_PLUGINS.startsWith(userDataDir + path.sep));
    await onSpawn({ pid: process.pid });
    fs.mkdirSync(path.join(env.DAISY_PLUGINS, "VST3", "Gain.vst3"), { recursive: true });
  });
  await assert.rejects(actions.convertPlugin(entry, {}, context), /canceled/);
  assert.deepEqual(events, ["daisy"]);
  assert.deepEqual(revealed, []);
  approved = true;
  await actions.convertPlugin(entry, {}, context);
  await actions.revealPlugins(entry, {}, context);
  const target = path.join(userDataDir, "games/gain/runtimes/daisy/output/Plug-Ins");
  assert.deepEqual(events, ["daisy", "daisy", "install", "tool"]);
  assert.deepEqual(revealed, [target, target]);
  assert.ok(!fs.existsSync(path.join(home, "Library/Audio/Plug-Ins")));
});

test("the native graphics architecture is independent of the game CPU and network access keeps DAISY's sandbox", () => {
  const entry = { moduleId: "daisy", gamePath: "/Game", moduleData: { format: "Linux ELF" } };
  assert.equal(runtimeProvider.resolveGraphicsInputs(entry).architecture, Conversion.targetArchitecture());
  const base = { "com.apple.security.app-sandbox": true, "com.apple.security.network.server": true,
    "com.apple.security.network.client": true, "com.apple.security.temporary-exception.files.home-relative-path.read-write": ["/Library/Application Support/DAISY/Games/Example/"] };
  const policy = { read: ["/Applications/Example.app/Contents/Resources/Effects/"], write: ["/home/game/effects/"], home: "/home" };
  const isolated = entitlements(base, { ...policy, networkAllowed: false });
  assert.equal(isolated["com.apple.security.app-sandbox"], true);
  for (const key of ["client", "server"]) assert.equal(isolated["com.apple.security.network." + key], undefined);
  assert.equal(entitlements(base, { ...policy, networkAllowed: true })["com.apple.security.network.client"], true);
  assert.deepEqual(isolated["com.apple.security.temporary-exception.files.home-relative-path.read-write"],
    ["/Library/Application Support/DAISY/Games/Example/", "/game/effects/"]);
  assert.deepEqual(isolated["com.apple.security.temporary-exception.files.absolute-path.read-only"], policy.read);
});

test("the generated app uses Retina and native shader helpers inherit the game sandbox", {
  skip: process.platform !== "darwin"
}, async t => {
  const { execFileSync } = require("node:child_process");
  const tool = (name, ...args) => execFileSync("/usr/bin/" + name, args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  const profile = temporary(t), output = path.join(profile, "games/test/runtimes/daisy/output");
  const app = bundle(path.join(output, "Apps"), "Converted.app", 7);
  const executablePath = path.join(app, "Contents/MacOS/Game");
  const helper = path.join(app, "Contents/Helpers/shtool");
  const info = path.join(app, "Contents/Info.plist");
  fs.mkdirSync(path.dirname(helper));
  for (const file of [helper, executablePath]) fs.copyFileSync("/usr/bin/true", file);
  tool("plutil", "-convert", "xml1", info);
  tool("plutil", "-replace", "NSHighResolutionCapable", "-bool", "NO", info);
  const rights = write(path.join(profile, "settings.plist"), JSON.stringify({
    "com.apple.security.app-sandbox": true, "com.apple.security.network.client": true
  }));
  tool("plutil", "-convert", "xml1", rights);
  tool("codesign", "--force", "--deep", "--sign", "-", "--entitlements", rights, app);
  const read = file => tool("codesign", "-d", "--entitlements", "-", "--xml", file);
  assert.match(read(helper), /security.network.client/);
  const prepare = networkAllowed => prepareSandbox({ gameId: "test" }, { userDataDir: profile, networkAllowed },
    { app, executablePath, lowResolution: tool("plutil", "-extract", "NSHighResolutionCapable", "raw", info).trim() === "false" });
  assert.equal(await prepare(false), true);
  assert.equal(tool("plutil", "-extract", "NSHighResolutionCapable", "raw", info).trim(), "true");
  assert.doesNotMatch(read(executablePath), /security.network.client/);
  assert.deepEqual([...read(helper).matchAll(/<key>([^<]+)<\/key>/g)].map(match => match[1]).sort(),
    ["com.apple.security.app-sandbox", "com.apple.security.inherit"]);
  const time = fs.statSync(helper, { bigint: true }).mtimeNs;
  await prepare(true);
  assert.match(read(executablePath), /security.network.client/);
  assert.equal(fs.statSync(helper, { bigint: true }).mtimeNs, time);
  tool("codesign", "--verify", "--deep", app);
});

test("canceled conversion starts no tool and Reveal cannot traverse a symlink", async t => {
  const folder = temporary(t), userDataDir = path.join(folder, "profile");
  const file = write(path.join(folder, "game"), elf());
  const game = { ...registry.detectGame(file), gameId: "game", runtimeId: "daisy" };
  const converter = write(path.join(folder, "convert.sh"), "exit 1");
  const context = { userDataDir, confirmRuntimeInstall: async () => false };
  await assert.rejects(Conversion.prepare(game, context, { version: "1", install: { converter } }), /canceled/);
  const root = path.join(userDataDir, "games/game/runtimes/daisy");
  assert.equal(fs.existsSync(path.join(root, "conversion.log")), false);
  fs.symlinkSync(folder, path.join(root, "output"));
  assert.throws(() => actions.revealPlugins(game, {}, context), /Choose Convert/);
  await assert.rejects(actions.convertPlugin(game, {}, context), /audio plug-in/);
});
