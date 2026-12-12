const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const Dmg = require("../src/modules/shared/runtime/dmg");
const Custom = require("../src/modules/shared/runtime/custom-runtime");
const { createManager } = require("../src/modules/shared/runtime/translator-managers");
const { image, X64 } = require("./fixtures/macho-image");

const write = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); };
const rtf = text => `{\\rtf1\\ansi\\deff0 {\\fonttbl {\\f0 Helvetica;}}\\f0 ${text}\\par}`;
// An evaluation environment volume: redist with D3DMetal and Apple's notices.
function volume(directory, version, licence) {
  const framework = path.join(directory, "redist/lib/external/D3DMetal.framework");
  write(path.join(framework, "Versions/A/D3DMetal"), image({ cpu: X64, fileType: 6, installName: "@rpath/D3DMetal.framework/Versions/A/D3DMetal" }));
  write(path.join(framework, "Versions/A/Resources/version.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`);
  fs.symlinkSync("A", path.join(framework, "Versions/Current"));
  fs.symlinkSync("Versions/Current/Resources", path.join(framework, "Resources"));
  fs.symlinkSync("Versions/Current/D3DMetal", path.join(framework, "D3DMetal"));
  write(path.join(directory, "License.rtf"), rtf(licence));
  write(path.join(directory, "Read Me.rtf"), rtf("Read me"));
}
function setup(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "translator-gptk-licence-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const volumes = new Map(), userDataDir = path.join(root, "profile");
  // Each disk image is a distinct file whose volume is a prepared folder.
  const disk = (name, version, licence) => {
    const file = path.join(root, `${name}.dmg`), directory = path.join(root, "volumes", name);
    write(file, `${name} image bytes`); volume(directory, version, licence); volumes.set(file, directory);
    return file;
  };
  // A downloaded copy of an image mounts the same volume as the image itself.
  const same = file => [...volumes].find(([image]) => fs.existsSync(image) && fs.readFileSync(image).equals(fs.readFileSync(file)))?.[1];
  t.mock.method(Dmg, "withMountedDmg", async (file, _signal, _options, use) => use(volumes.get(file) || same(file)));
  const manager = createManager("d3dmetal");
  const imports = () => { try { return fs.readdirSync(path.join(userDataDir, "runtimes/imports")); } catch { return []; } };
  // Each consent also records the files imported so far.
  const register = (runtimePath, consent) => {
    const plans = [];
    return { plans, result: Custom.register(manager, { userDataDir, runtimePath, sectionId: "default", logger: { warn() {} },
      confirmRuntimeInstall: async plan => {
        plans.push({ ...plan, copied: imports().flatMap(name => fs.readdirSync(path.join(userDataDir, "runtimes/imports", name))) });
        return consent;
      } }) };
  };
  const accepted = () => { try { return Object.keys(JSON.parse(fs.readFileSync(path.join(userDataDir, "runtimes/accepted-licences.json"), "utf8")).accepted); } catch { return []; } };
  return { disk, manager, register, imports, accepted, userDataDir, volumes };
}
const agree = { approved: true, licenseAccepted: true };

test("one nested toolkit import adds and removes both CrossArch and D3DMetal", async t => {
  const f = setup(t), { userDataDir } = f;
  const toolkit = path.join(path.dirname(userDataDir), "Game_Porting_Toolkit_4.0_beta_4.dmg");
  const outer = path.join(path.dirname(userDataDir), "outer");
  write(toolkit, "toolkit image");
  f.volumes.set(toolkit, outer);
  const inner = path.join(outer, "Evaluation environment for Windows games.dmg");
  write(inner, "evaluation image");
  const evaluation = f.volumes.get(f.disk("evaluation", "4.0b4", "Evaluation terms"));
  f.volumes.set(inner, evaluation);
  const root = path.join(evaluation, "redist/lib");
  const framework = path.join(root, "external/CrossArchitecture.framework");
  const { hybrid } = require("./helpers/pe-fixture");
  write(path.join(framework, "CrossArchitecture"), image({ minimumOS: 0x001b0000 }));
  write(path.join(framework, "Resources/Info.plist"),
    '<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>1.0</string></dict></plist>');
  write(path.join(root, "wine/aarch64-windows/libcrossarchitecture.dll"), hybrid(0x8664));
  write(path.join(root, "wine/aarch64-unix/libcrossarchitecture.so"), image());
  write(path.join(root, "wine/aarch64-windows/d3d11.dll"), hybrid(0xaa64));

  const registration = f.register(toolkit, agree);
  await registration.result;
  assert.equal(registration.plans.length, 1);
  assert.deepEqual(registration.plans[0].copied, []);
  assert.match(registration.plans[0].detail, /Evaluation terms/);
  assert.equal(f.imports().length, 1);
  const manager = createManager("d3dmetal");
  const rows = () => manager.getState({ userDataDir }).installed.filter(row => row.version === toolkit);
  const [row] = rows();
  assert.equal(row.ready, true);
  assert.match(row.componentSummary, /CrossArch 1\.0/);
  assert.equal(row.translator.version, "4.0b4");
  assert.equal(row.translator.crossArch.minimumMacOS, "27.0.0");
  assert.ok(row.translator.files.some(file => file.path.endsWith("/d3d11.dll")));
  assert.ok(!row.translator.files.some(file => /crossarchitecture/i.test(file.path)));
  await manager.uninstallRuntime({ userDataDir, version: toolkit });
  assert.deepEqual(rows(), []);
  assert.equal(fs.readFileSync(toolkit, "utf8"), "toolkit image");
});

test("declining Apple's licence cancels the import and keeps nothing", async t => {
  const f = setup(t), toolkit = f.disk("toolkit", "4.0b3", "Apple licence one");
  const { plans, result } = f.register(toolkit, false);
  await assert.rejects(result, error => error.name === "AbortError");
  assert.equal(plans.length, 1);
  assert.equal(plans[0].licenseRequired, true);
  assert.match(plans[0].detail, /Apple licence one/);
  assert.doesNotMatch(plans[0].detail, /\\rtf1/, "the licence is shown as text");
  assert.deepEqual(plans[0].copied, [], "the licence is shown before anything is copied from the disk image");
  assert.deepEqual(f.imports(), [], "neither the import nor its staging folder remains");
  assert.deepEqual(f.accepted(), []);
  assert.deepEqual(Custom.forManager(f.manager).records(f.userDataDir), []);
});

test("an accepted licence imports the toolkit and is not shown again", async t => {
  const f = setup(t), toolkit = f.disk("toolkit", "4.0b3", "Apple licence one"), again = f.disk("again", "4.0b4", "Apple licence one");
  const first = f.register(toolkit, agree);
  await first.result;
  assert.equal(first.plans.length, 1);
  assert.equal(f.accepted().length, 1);
  assert.equal(Custom.forManager(f.manager).records(f.userDataDir).length, 1);
  const [imported] = f.imports();
  assert.ok(fs.existsSync(path.join(f.userDataDir, "runtimes/imports", imported, "License.rtf")), "Apple's licence stays with the import");
  // The same licence in the same or another disk image is not shown again.
  const repeated = f.register(toolkit, false), other = f.register(again, false);
  await repeated.result; await other.result;
  assert.deepEqual([...repeated.plans, ...other.plans], []);
  assert.equal(Custom.forManager(f.manager).records(f.userDataDir).length, 2);
});

test("a changed licence is shown again before the import is kept", async t => {
  const f = setup(t), toolkit = f.disk("toolkit", "4.0b3", "Apple licence one"), changed = f.disk("changed", "4.1", "Apple licence two");
  await f.register(toolkit, agree).result;
  const declined = f.register(changed, false);
  await assert.rejects(declined.result, error => error.name === "AbortError");
  assert.match(declined.plans[0].detail, /Apple licence two/);
  assert.equal(f.imports().length, 1);
  const accepted = f.register(changed, agree);
  await accepted.result;
  assert.equal(accepted.plans.length, 1);
  assert.equal(f.accepted().length, 2);
  assert.equal(f.imports().length, 2);
});

test("MacLauncher Builds lists toolkits from one release and installs one after Apple's licence, keeping Apple's notices", async t => {
  const f = setup(t), { userDataDir } = f, crypto = require("node:crypto"), Github = require("../src/modules/shared/runtime/github-releases");
  const toolkit = f.disk("toolkit", "4.0b4", "Apple terms"), bytes = fs.readFileSync(toolkit);
  const name = "Evaluation_environment_for_Windows_games_4.0_beta_4.dmg", downloads = [], requested = [];
  t.mock.method(Github, "fetchGithubReleases", async () => assert.fail("the repository's release list is not read"));
  t.mock.method(Github, "fetchGithubTags", async () => assert.fail("the repository's tag list is not read"));
  t.mock.method(Github, "resolveGithubTagCommit", async () => "a".repeat(40));
  t.mock.method(Github, "fetchGithubRelease", async ({ owner, repo, tag }) => {
    requested.push(`${owner}/${repo}@${tag}`);
    return { tag_name: tag, html_url: "https://github.com/procrastinine/maclauncher-builds/releases/tag/" + tag, assets: [
      { name, size: bytes.length, digest: "sha256:" + crypto.createHash("sha256").update(bytes).digest("hex"),
        browser_download_url: "https://github.com/procrastinine/maclauncher-builds/releases/download/" + tag + "/" + name },
      { name: "notes.txt", size: 1, browser_download_url: "https://github.com/procrastinine/maclauncher-builds/releases/download/" + tag + "/notes.txt" }] };
  });
  const manager = createManager("d3dmetal", { dependencies: { hostArch: "arm64", systemVersionSync: () => "27.0",
    hostCapabilities: { platform: "darwin", hardwareArch: "arm64", macOSVersion: "27.0", rosettaAvailable: true },
    downloadToFile: async (url, destination) => { downloads.push(url); fs.copyFileSync(toolkit, destination); } } });
  await manager.refreshCatalog({ userDataDir, force: true });
  assert.deepEqual(requested, ["procrastinine/maclauncher-builds@game-porting-toolkit"]);
  const pin = manager.core.catalog.find(item => item.catalogSourceId === "builds");
  assert.equal(pin.asset.filename, name);
  assert.equal(manager.getState({ userDataDir }).catalog.versionLabels[pin.version], "4.0 beta 4");
  const install = consent => {
    const plans = [];
    return { plans, result: manager.installRuntime({ userDataDir, version: pin.version, architecture: "arm64",
      confirmRuntimeInstall: async plan => { plans.push(plan); return consent; } }) };
  };
  const declined = install(false);
  await assert.rejects(declined.result, error => error.name === "AbortError");
  assert.match(declined.plans[0].detail, /Apple terms/);
  assert.equal(manager.getState({ userDataDir }).installed.filter(row => row.version === pin.version).length, 0);
  const accepted = install(agree), installed = await accepted.result;
  assert.equal(accepted.plans.length, 1);
  assert.equal(downloads.length, 2);
  for (const notice of ["License.rtf", "Read Me.rtf"])
    assert.ok(fs.existsSync(path.join(installed.installDir, notice)), `${notice} stays with the installed copy`);
  const [row] = manager.getState({ userDataDir }).installed.filter(item => item.version === pin.version);
  assert.equal(row.ready, true);
  assert.equal(row.translator.version, "4.0 beta 4", "the release name the catalog listed");
  assert.ok(row.translator.files.some(file => /D3DMetal$/.test(file.path)));
});
