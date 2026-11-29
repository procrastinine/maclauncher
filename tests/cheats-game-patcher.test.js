const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const Patcher = require("../src/modules/shared/web/cheats/patcher");
const Runtime = require("../src/modules/shared/mvmz/cheats/runtime");
const { buildCheatsRuntimeSource } = require("../src/modules/shared/mvmz/cheats/runtime-source");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents, "utf8");
}

test("patchGame MV writes bootstrap with tools override", () => {
  const root = makeTempDir("maclauncher-mv-");
  try {
    const indexDir = root;
    const mainJs = path.join(indexDir, "js", "main.js");
    writeFile(mainJs, "PluginManager.setup($plugins);\n");

    const detected = { engine: "mv", indexDir };
    const status = Patcher.patchGame(detected, {
      toolsButtonVisible: false,
      appVersion: "test"
    });

    assert.equal(status.patched, true);

    const bootstrapPath = path.join(indexDir, "js", "plugins", "MacLauncher_Tools.js");
    const bootstrap = fs.readFileSync(bootstrapPath, "utf8");
    assert.match(bootstrap, /var TOOLS_BUTTON_OVERRIDE = false;/);

    const mainText = fs.readFileSync(mainJs, "utf8");
    assert.match(mainText, /maclauncher:cheats-patch/);

    const unpatched = Patcher.unpatchGame(detected);
    assert.equal(unpatched.patched, false);
    assert.equal(fs.existsSync(bootstrapPath), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("MV/MZ tools list slicing defaults to larger scrollable batches", () => {
  const rows = Array.from({ length: 250 }, (_value, index) => index + 1);
  const helpers = Runtime.__test;

  assert.equal(helpers.TOOLS_LIST_INITIAL_LIMIT, 100);
  assert.equal(helpers.TOOLS_LIST_INCREMENT, 100);
  assert.equal(helpers.normalizeToolsListLimit(undefined), 100);
  assert.equal(helpers.normalizeToolsListLimit(0), 100);
  assert.equal(helpers.normalizeToolsListLimit("150"), 150);
  assert.equal(helpers.sliceToolsListRows(rows)[99], 100);
  assert.equal(helpers.sliceToolsListRows(rows, 175).length, 175);
});

test("MV/MZ tools source preserves focus for rerendered search fields", () => {
  const sourcePath = path.join(
    __dirname,
    "..",
    "src",
    "modules",
    "shared",
    "mvmz",
    "cheats",
    "runtime.js"
  );
  const source = fs.readFileSync(sourcePath, "utf8");

  assert.match(source, /data-mcg-focus/);
  assert.match(source, /inventory-search/);
  assert.match(source, /teleport-search/);
  assert.match(source, /data-search/);
  assert.doesNotMatch(source, /shown\s*>=\s*30/);
  assert.doesNotMatch(source, /shown\s*>=\s*25/);
  assert.doesNotMatch(source, /out\.length\s*>=\s*30/);
});

test("patchGame MZ inserts tools bootstrap and can unpatch", () => {
  const root = makeTempDir("maclauncher-mz-");
  try {
    const indexDir = root;
    const mainJs = path.join(indexDir, "js", "main.js");
    writeFile(
      mainJs,
      ["const scriptUrls = [", '  "js/plugins.js",', "];", ""].join("\n")
    );

    const detected = { engine: "mz", indexDir };
    const status = Patcher.patchGame(detected, { appVersion: "test" });

    assert.equal(status.patched, true);

    const bootstrapPath = path.join(indexDir, "js", "plugins", "MacLauncher_Tools.js");
    const bootstrap = fs.readFileSync(bootstrapPath, "utf8");
    assert.match(bootstrap, /var TOOLS_BUTTON_OVERRIDE = null;/);

    const mainText = fs.readFileSync(mainJs, "utf8");
    assert.match(mainText, /js\/plugins\/MacLauncher_Tools\.js/);

    const unpatched = Patcher.unpatchGame(detected);
    assert.equal(unpatched.patched, false);

    const mainAfter = fs.readFileSync(mainJs, "utf8");
    assert.equal(mainAfter.includes("MacLauncher_Tools.js"), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an outdated Tools copy reports as needing an update until Patch replaces it", () => {
  const root = makeTempDir("maclauncher-mv-outdated-");
  try {
    writeFile(path.join(root, "js", "main.js"), "PluginManager.setup($plugins);\n");
    const detected = { engine: "mv", indexDir: root };
    const current = Patcher.patchGame(detected, { toolsButtonVisible: false, appVersion: "test" });
    assert.equal(current.patched, true, "a fresh patch with a Tools button choice is current");
    assert.equal(current.outdated, false);
    assert.deepEqual(current.warnings, []);

    // An older copy with the same timestamp: only its content differs.
    const runtimePath = path.join(root, "js", "plugins", "maclauncher", "runtime.js");
    const stat = fs.statSync(runtimePath);
    fs.writeFileSync(runtimePath, fs.readFileSync(runtimePath, "utf8").replace('class="gear"', 'class="handle"'));
    fs.utimesSync(runtimePath, stat.atime, stat.mtime);
    const outdated = Patcher.getPatchStatus(detected);
    assert.equal(outdated.patched, false);
    assert.equal(outdated.partial, true);
    assert.equal(outdated.outdated, true);
    assert.deepEqual(outdated.details.outdatedFiles, ["runtime.js"]);
    assert.equal(outdated.warnings.length, 1);

    const bootstrapPath = path.join(root, "js", "plugins", "MacLauncher_Tools.js");
    fs.appendFileSync(bootstrapPath, "// older bootstrap\n");
    assert.deepEqual(Patcher.getPatchStatus(detected).details.outdatedFiles, ["runtime.js", "MacLauncher_Tools.js"]);

    const repatched = Patcher.patchGame(detected, { toolsButtonVisible: true, appVersion: "test" });
    assert.equal(repatched.patched, true);
    assert.equal(repatched.outdated, false);
    assert.equal(fs.readFileSync(runtimePath, "utf8"), buildCheatsRuntimeSource());
    assert.match(fs.readFileSync(bootstrapPath, "utf8"), /var TOOLS_BUTTON_OVERRIDE = true;/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
