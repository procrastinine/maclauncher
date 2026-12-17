// Required first: it replaces the network before modules load.
const Harness = require("./helpers/future-upstream.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { entries: TOOL_FIXTURES } = require("./helpers/ilspy-catalog-fixture.cjs");
const TOOL_VERSION = "9.1.0.7988";
const Tool = require("../src/modules/fna/decompiler");
const Native = require("../src/modules/shared/runtime/local-native");
const { inspectGameAssembly } = require("../src/modules/fna/detect");
const { writeAssembly } = require("./helpers/fna-assembly");
const FNA_VERSION = "fixture-fna", FNA_DOTNET = "8.0.32";
const HostManager = require("../src/modules/fna/runtime/manager");
const { DownloadManager } = require("../src/modules/shared/runtime/download-manager");

// NuGet serves the package bytes for the catalog row, whose digest is theirs.
const PACKAGE = "package fixture";
function serve(t, context, served = () => PACKAGE) {
  const pin = { ...TOOL_FIXTURES[TOOL_VERSION], sha256: require("node:crypto").createHash("sha256").update(PACKAGE).digest("hex") };
  require("../src/modules/shared/runtime/ilspy-catalog").saveCatalog(context.userDataDir, [pin]);
  Harness.network.routes = { [pin.url]: served }; t.after(() => { Harness.network.routes = null; });
  return pin;
}
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maclauncher-fna-decompiler-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const catalog = require("../src/modules/shared/runtime/ilspy-catalog");
  catalog.saveCatalog(path.join(root, "userData"), [TOOL_FIXTURES[TOOL_VERSION]]);
  const source = path.join(root, "original.exe"); writeAssembly(source, { flags: 3 });
  return { root, source, entry: { gameId: "test-game", gamePath: source, moduleData: inspectGameAssembly(source) },
    context: { userDataDir: path.join(root, "userData"), settings: { runtimes: { ilspy: { defaultVersion: TOOL_VERSION } } } } };
}

test("FNA decompiler reuses verified tool files offline and rejects tool tampering", async t => {
  const { context } = fixture(t), pin = TOOL_FIXTURES[TOOL_VERSION];
  const root = path.join(context.userDataDir, "runtimes", "fna-tools", "ilspy", TOOL_VERSION), files = path.join(root, "files");
  fs.mkdirSync(files, { recursive: true });
  for (const name of ["ilspycmd.dll", "ilspycmd.deps.json", "ilspycmd.runtimeconfig.json", "ICSharpCode.Decompiler.dll"]) fs.writeFileSync(path.join(files, name), "reviewed fixture " + name);
  fs.writeFileSync(path.join(root, "tool.json"), JSON.stringify({ version: pin.version, archiveSha256: pin.sha256,
    sourceRevision: pin.sourceRevision, files: Tool.__test.inventory(files), root: "/untrusted", entryPath: "/untrusted.exe" }));
  const installed = await Tool.ensureTool(context, pin.version);
  assert.equal(installed.entryPath, path.join(files, "ilspycmd.dll")); assert.equal(installed.root, root);
  fs.writeFileSync(path.join(files, "ICSharpCode.Decompiler.dll"), "modified");
  assert.equal(Tool.resolveTool({ userDataDir: context.userDataDir, version: TOOL_VERSION }), null);
});

test("FNA decompiler checks package identity before extraction and publishes nothing on failure", async t => {
  const { context } = fixture(t); let extracted = false;
  context.confirmRuntimeInstall = async () => true;
  serve(t, context, () => "different package");
  await assert.rejects(Tool.ensureTool(context, TOOL_VERSION, { extractPackage() { extracted = true; } }), /checksum/);
  assert.equal(extracted, false);
  const parent = path.join(context.userDataDir, "runtimes", "fna-tools", "ilspy");
  assert.deepEqual(fs.readdirSync(parent), []);
});

test("ILSpy download consent precedes installation and cancellation leaves no tool files", async t => {
  const { context } = fixture(t), plans = [], requests = Harness.network.requests.length;
  await assert.rejects(Tool.ensureTool(context, TOOL_VERSION), { code: "ABORT_ERR" });
  context.confirmRuntimeInstall = async plan => { plans.push(plan); return { approved: false }; };
  await assert.rejects(Tool.ensureTool(context, TOOL_VERSION), { code: "ABORT_ERR" });
  assert.equal(Harness.network.requests.length, requests, "Without consent nothing is downloaded");
  assert.equal(plans.length, 1); assert.equal(plans[0].label, "ILSpy"); assert.equal(plans[0].version, TOOL_VERSION);
  assert.equal(plans[0].confirmLabel, "Download and Continue");
  assert.equal(fs.existsSync(path.join(context.userDataDir, "runtimes", "fna-tools")), false);
});

test("C# decompilation resumes after a managed ILSpy install and reuses it offline", async t => {
  const { root, entry, context } = fixture(t), events = [], pin = serve(t, context, () => { events.push("download"); return PACKAGE; });
  context.confirmRuntimeInstall = async plan => { events.push("consent"); assert.equal(plan.version, pin.version); return true; };
  const toolDependencies = {
    extractPackage: (_archive, files) => {
      for (const name of ["ilspycmd.dll", "ilspycmd.deps.json", "ilspycmd.runtimeconfig.json", "ICSharpCode.Decompiler.dll"]) {
        fs.writeFileSync(path.join(files, name), "package fixture " + name);
      }
    }
  };
  const dependencies = {
    ensureHost: async () => ({ install: { executablePath: path.join(root, "dotnet") }, profile: { root, dotnetVersion: FNA_DOTNET } }),
    ensureTool: (ctx, version) => Tool.ensureTool(ctx, version, toolDependencies),
    runCommand: async (_cmd, args, options) => {
      events.push("decompile"); assert.ok(args.includes(Tool.resolveTool({ userDataDir: context.userDataDir, version: TOOL_VERSION }).entryPath));
      fs.writeFileSync(path.join(options.cwd, "Game.cs"), "source");
    }
  };
  const result = await Tool.decompile(entry, {}, context, dependencies);
  assert.deepEqual(events, ["consent", "download", "decompile"]);
  assert.equal(result.toolVersion, pin.version); assert.equal(fs.readFileSync(path.join(result.outputRoot, "Game.cs"), "utf8"), "source");
  context.confirmRuntimeInstall = () => assert.fail("Installed ILSpy cannot prompt");
  await Tool.decompile(entry, {}, context, dependencies);
  assert.deepEqual(events, ["consent", "download", "decompile", "decompile"], "Installed ILSpy is not downloaded again");
});

test("ILSpy reuses FNA's host and acquires only a CLR when FNA is absent", async t => {
  const { context, root } = fixture(t), Host = require("../src/modules/shared/runtime/dotnet-tool-host");
  const requirement = { framework: "net8.0", minimumRuntime: "8.0.0" };
  fs.writeFileSync(path.join(root, "fna-runtime.json"), JSON.stringify({ dotnetVersion: FNA_DOTNET }));
  let ready = true;
  t.mock.method(HostManager, "getState", () => ({ installed: ready ? [{ version: "fixture-fna", ready: true, executablePath: path.join(root, "dotnet") }] : [] }));
  t.mock.method(HostManager, "resolveSelection", () => ({ ready, version: FNA_VERSION,
    ...(ready ? { install: { executablePath: "/host/dotnet" }, profile: { root: "/host", dotnetVersion: FNA_DOTNET } } : {}) }));
  t.mock.method(HostManager, "installRuntime", () => assert.fail("A tool must not build the entire FNA host"));
  const install = t.mock.method(Host, "ensure", async (_context, requirement) => {
    assert.deepEqual(requirement, { framework: "net8.0", minimumVersion: "8.0.0" });
    return { ready: true, version: FNA_DOTNET };
  });
  assert.equal((await Tool.ensureHost(context, requirement)).runtimeIdentity.managerId, "fna");
  assert.equal(install.mock.callCount(), 0);
  ready = false;
  assert.equal((await Tool.ensureHost(context, requirement)).version, FNA_DOTNET);
  assert.equal(install.mock.callCount(), 1);
});

test("concurrent game actions with separate download managers share one ILSpy installation", async t => {
  const { context } = fixture(t);
  let prompts = 0, downloads = 0;
  const pin = serve(t, context, () => { downloads++; return PACKAGE; });
  const firstContext = { ...context, downloads: new DownloadManager(), confirmRuntimeInstall: async () => { prompts++; return true; } };
  const secondContext = { ...firstContext, downloads: new DownloadManager() };
  const dependencies = {
    extractPackage: (_archive, files) => {
      for (const name of ["ilspycmd.dll", "ilspycmd.deps.json", "ilspycmd.runtimeconfig.json", "ICSharpCode.Decompiler.dll"]) fs.writeFileSync(path.join(files, name), name);
    }
  };
  const [first, second] = await Promise.all([Tool.ensureTool(firstContext, pin.version, dependencies), Tool.ensureTool(secondContext, pin.version, dependencies)]);
  assert.equal(prompts, 1); assert.equal(downloads, 1); assert.equal(first.entryPath, second.entryPath);
  assert.equal(firstContext.downloads.list().length, 0); assert.equal(secondContext.downloads.list().length, 0);
});

test("FNA decompiles original managed IL independently of its execution architecture", async t => {
  const { root, source, entry, context } = fixture(t), original = Native.hashFile(source); let call;
  const host = { install: { executablePath: path.join(root, "dotnet") }, profile: { root, dotnetVersion: FNA_DOTNET } };
  const tool = { entryPath: path.join(root, "ilspycmd.dll"), version: TOOL_VERSION, sourceRevision: TOOL_FIXTURES[TOOL_VERSION].sourceRevision,
    archiveSha256: TOOL_FIXTURES[TOOL_VERSION].sha256 };
  const dependencies = { ensureHost: async () => host, ensureTool: async () => tool, runCommand: async (...args) => {
    call = args; fs.writeFileSync(path.join(args[2].cwd, "Game.cs"), "decompiled source");
  } };
  const result = await Tool.decompile(entry, {}, context, dependencies);
  assert.equal(call[0], host.install.executablePath); assert.equal(call[1].includes("--disable-updatecheck"), true);
  assert.equal(call[1].includes("--ignore-decompilation-errors"), false);
  assert.equal(call[1].at(-1), source); assert.equal(call[2].env.DOTNET_ROOT, root);
  assert.equal(fs.readFileSync(path.join(result.outputRoot, "Game.cs"), "utf8"), "decompiled source");
  assert.equal(result.assemblySha256, original); assert.equal(Native.hashFile(source), original);
  fs.writeFileSync(path.join(result.outputRoot, "Game.cs"), "user edits");
  await Tool.decompile(entry, {}, context, dependencies);
  const history = fs.readdirSync(path.dirname(result.outputRoot)).find(name => name.includes(".previous-"));
  assert.equal(fs.readFileSync(path.join(path.dirname(result.outputRoot), history, "Game.cs"), "utf8"), "user edits");
  assert.equal(Tool.reveal(entry, context).outputRoot, result.outputRoot);
  for (const [version, supported] of [["11.0.0.9374", false], ["11.0.0.9375", true], ["11.3.0.10298", true]]) {
    await Tool.decompile(entry, {}, context, { ...dependencies, ensureTool: async () => ({ ...tool, version }) });
    assert.equal(call[1].includes("--ignore-decompilation-errors"), supported, version);
  }
});

test("FNA decompiler validates versions before downloads and retains existing source on failure", async t => {
  const { root, source, entry, context } = fixture(t); let fetched = false;
  await assert.rejects(Tool.decompile(entry, { version: "unknown" }, context, { ensureHost: async () => { fetched = true; } }), /Unsupported ILSpy/);
  assert.equal(fetched, false);
  const output = path.join(context.userDataDir, "games", entry.gameId, "modules", "fna", "decompiled", TOOL_VERSION); fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, "Game.cs"), "prior source");
  await assert.rejects(Tool.decompile(entry, {}, context, {
    ensureHost: async () => ({ install: { executablePath: path.join(root, "dotnet") }, profile: { root, dotnetVersion: FNA_DOTNET } }),
    ensureTool: async () => ({ entryPath: "tool.dll", version: TOOL_VERSION }), runCommand: async () => { throw Error("Decompiler failed"); }
  }), /Decompiler failed/);
  assert.equal(fs.readFileSync(path.join(output, "Game.cs"), "utf8"), "prior source");
  assert.deepEqual(fs.readdirSync(path.dirname(output)), [TOOL_VERSION]);
  assert.equal(fs.existsSync(source), true);
});
