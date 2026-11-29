const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const Patcher = require("../src/modules/shared/web/cheats/patcher");

// The Tools patcher and runtime of MacLauncher 0.8.3, the last release with the
// right-edge Tools tab. Its patches have the same hooks, file names and folder
// as every earlier version.
const EARLIER_REVISION = "89e4b651beccffe9c5a6427fde7c7768f9846357";
const repoRoot = path.join(__dirname, "..");

function temporary(t, prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeFile(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

// Loads the earlier patcher with its own runtime, cheats and schema files, and
// the current shared writers, which kept their interface.
function loadEarlierPatcher(t) {
  const root = temporary(t, "maclauncher-earlier-patcher-");
  const show = file => execFileSync("git", ["-C", repoRoot, "show", `${EARLIER_REVISION}:${file}`], { maxBuffer: 16 << 20 });
  for (const file of [
    "src/modules/shared/web/cheats/patcher.js",
    "src/modules/shared/mvmz/cheats/runtime.js",
    "src/modules/shared/mvmz/cheats/runtime-source.js",
    "src/modules/shared/mvmz/cheats/cheats.js",
    "src/modules/shared/mvmz/cheats/schema.json"
  ]) {
    writeFile(path.join(root, path.relative("src/modules", file)), show(file));
  }
  for (const shared of ["writable-input", "atomic-file"]) {
    const target = path.join(repoRoot, "src/modules/shared", `${shared}.js`);
    writeFile(path.join(root, "shared", `${shared}.js`), `module.exports = require(${JSON.stringify(target)});\n`);
  }
  return require(path.join(root, "shared/web/cheats/patcher.js"));
}

function snapshot(root) {
  const out = new Map();
  const walk = dir => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name), rel = path.relative(root, full);
      if (fs.statSync(full).isDirectory()) {
        out.set(rel + "/", "dir");
        walk(full);
      } else {
        out.set(rel, fs.readFileSync(full));
      }
    }
  };
  walk(root);
  return out;
}

const MV_MAIN = [
  "//=============================================================================",
  "// main.js",
  "//=============================================================================",
  "",
  "PluginManager.setup($plugins);",
  "",
  "window.onload = function() {",
  "    SceneManager.run(Scene_Boot);",
  "};",
  ""
].join("\n");

const MZ_MAIN = [
  "//=============================================================================",
  "// main.js v1.8.0",
  "//=============================================================================",
  "",
  "const scriptUrls = [",
  '    "js/libs/pixi.js",',
  '    "js/rmmz_core.js",',
  '    "js/rmmz_managers.js",',
  '    "js/plugins.js"',
  "];",
  'const effekseerWasmUrl = "js/libs/effekseer.wasm";',
  ""
].join("\n");

const games = [
  { name: "MV", engine: "mv", main: MV_MAIN },
  // The line after the hook is indented, and a plugin record shares the folder.
  { name: "MV with CRLF line breaks", engine: "mv", record: true,
    main: "PluginManager.setup($plugins);\r\n    SceneManager.run(Scene_Boot);\r\n" },
  { name: "MZ", engine: "mz", main: MZ_MAIN },
  { name: "MZ with a trailing comma and a plugin record", engine: "mz", record: true,
    main: MZ_MAIN.replace('"js/plugins.js"', '"js/plugins.js",') }
];

function makeGame(t, game) {
  const indexDir = temporary(t, "maclauncher-tools-game-");
  writeFile(path.join(indexDir, "index.html"), "<!doctype html><title>Game</title>\n");
  writeFile(path.join(indexDir, "js", "main.js"), game.main);
  writeFile(path.join(indexDir, "js", "plugins.js"), 'var $plugins = [{"name":"Community_Basic","status":true}];\n');
  writeFile(path.join(indexDir, "js", "plugins", "Community_Basic.js"), "// plugin\n");
  if (game.record) {
    writeFile(path.join(indexDir, "js", "plugins", "maclauncher", "clipboard.maclauncher.json"), '{"installedBy":"maclauncher"}\n');
  }
  return { detected: { engine: game.engine, indexDir }, original: snapshot(indexDir) };
}

for (const game of games) {
  test(`${game.name}: an earlier version's patch reads as outdated and Unpatch restores the original exactly`, t => {
    const Earlier = loadEarlierPatcher(t);
    for (const toolsButtonVisible of [null, false]) {
      const { detected, original } = makeGame(t, game);
      assert.equal(Earlier.patchGame(detected, { appVersion: "0.8.3", toolsButtonVisible }).patched, true);
      const status = Patcher.getPatchStatus(detected);
      assert.equal(status.patched, false);
      assert.equal(status.partial, true, "never reported as not patched");
      assert.equal(status.outdated, true);
      assert.ok(status.details.outdatedFiles.includes("runtime.js"));

      const removed = Patcher.unpatchGame(detected);
      assert.equal(removed.patched || removed.partial, false);
      assert.deepEqual(snapshot(detected.indexDir), original);

      // Patching again after Remove gives a current patch, which Unpatch also
      // removes exactly.
      const repatched = Patcher.patchGame(detected, { appVersion: "test", toolsButtonVisible });
      assert.equal(repatched.patched, true);
      assert.equal(repatched.outdated, false);
      Patcher.unpatchGame(detected);
      assert.deepEqual(snapshot(detected.indexDir), original);
    }
  });

  test(`${game.name}: Patch over an earlier version's patch updates it and Unpatch restores the original exactly`, t => {
    const Earlier = loadEarlierPatcher(t);
    const { detected, original } = makeGame(t, game);
    Earlier.patchGame(detected, { appVersion: "0.8.3" });
    const updated = Patcher.patchGame(detected, { appVersion: "test" });
    assert.equal(updated.patched, true);
    assert.equal(updated.outdated, false);
    assert.equal(Patcher.unpatchGame(detected).partial, false);
    assert.deepEqual(snapshot(detected.indexDir), original);
  });

  test(`${game.name}: leftovers of an earlier patch read as Partial and Unpatch removes them`, t => {
    const Earlier = loadEarlierPatcher(t);
    const pluginsDir = detected => path.join(detected.indexDir, "js", "plugins");
    const leftovers = [
      ["the main.js hook alone", detected => {
        fs.rmSync(path.join(pluginsDir(detected), "MacLauncher_Tools.js"));
        for (const name of ["runtime.js", "cheats.js", "schema.json", "patch.json"]) {
          fs.rmSync(path.join(pluginsDir(detected), "maclauncher", name));
        }
      }],
      ["the plugin and runtime files alone", detected => {
        const mainPath = path.join(detected.indexDir, "js", "main.js");
        fs.writeFileSync(mainPath, game.main);
      }],
      ["the plugin file alone", detected => {
        fs.writeFileSync(path.join(detected.indexDir, "js", "main.js"), game.main);
        for (const name of ["runtime.js", "cheats.js", "schema.json", "patch.json"]) {
          fs.rmSync(path.join(pluginsDir(detected), "maclauncher", name));
        }
      }]
    ];
    for (const [label, leave] of leftovers) {
      const { detected, original } = makeGame(t, game);
      Earlier.patchGame(detected, { appVersion: "0.8.3" });
      leave(detected);
      const status = Patcher.getPatchStatus(detected);
      assert.equal(status.patched, false, label);
      assert.equal(status.partial, true, `${label} reads as Partial`);
      Patcher.unpatchGame(detected);
      assert.deepEqual(snapshot(detected.indexDir), original, label);
    }
  });
}

test("Unpatch removes a plugins folder that the patch created, and keeps one the game had", t => {
  const indexDir = temporary(t, "maclauncher-tools-noplugins-");
  writeFile(path.join(indexDir, "js", "main.js"), MV_MAIN);
  const original = snapshot(indexDir);
  const detected = { engine: "mv", indexDir };
  Patcher.patchGame(detected, { appVersion: "test" });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(indexDir, "js/plugins/maclauncher/patch.json"), "utf8")).createdDirs,
    ["maclauncher", "plugins"]);
  // Updating the patch keeps the record of what the first patch created.
  Patcher.patchGame(detected, { appVersion: "test", toolsButtonVisible: false });
  Patcher.unpatchGame(detected);
  assert.deepEqual(snapshot(indexDir), original);
});
