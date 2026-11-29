const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const Compat = require("../src/modules/shared/web/preload/nwjs-compat");
const Construct = require("../src/modules/construct/electron");
const Tyrano = require("../src/modules/tyrano/electron");
const { createRpgmakerElectronRuntime } = require("../src/modules/shared/mvmz/rpgmaker-electron");

test("RPG plugin CommonJS imports resolve the writable runtime content rather than the canonical original", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mvmz-runtime-content-")), source = path.join(root, "original"), view = path.join(root, "view");
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    fs.rmSync(root, { recursive: true, force: true });
  });
  for (const [directory, value] of [[source, "original"], [view, "private"]]) {
    fs.mkdirSync(path.join(directory, "js/plugins"), { recursive: true });
    fs.writeFileSync(path.join(directory, "js/plugins/value.cjs"), `module.exports = ${JSON.stringify(value)};`);
    fs.writeFileSync(path.join(directory, "index.html"), "fixture");
  }
  globalThis.window = { __maclauncher_cheatsRuntimeInstalled: {}, StorageManager: {
    __maclauncher_patched: true, isLocalMode() { return true; }, save() {}, localFileDirectoryPath() { return ""; }
  } };
  globalThis.document = { currentScript: { src: "http://127.0.0.1:32000/js/plugins/caller.js" } };
  createRpgmakerElectronRuntime({ engineId: "mv" }).install({ config: { gameDir: source, contentRootDir: view,
    indexHtml: path.join(view, "index.html") }, webFrame: { executeJavaScript: () => Promise.resolve() } });
  assert.equal(window.require("./value.cjs"), "private");
});

test("browser UMD libraries use browser globals while required Node modules keep CommonJS", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "electron-browser-scope-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const nodeModule = path.join(root, "module.cjs"); fs.writeFileSync(nodeModule, "module.exports = { answer: 42 };\n");
  const target = vm.createContext({ module: { exports: {} }, exports: {}, jQuery: {}, require: () => { throw Error("jquery is a browser script"); } });
  const library = `(function(root, factory) {
    if (typeof module === "object" && module.exports) factory(require("jquery"));
    else factory(root.jQuery);
  })(this, function(jquery) { jquery.pluginInstalled = true; });`;
  assert.throws(() => vm.runInContext(library, target), /browser script/);
  Compat.prepareBrowserGlobals(target);
  vm.runInContext(library, target);
  assert.equal(target.jQuery.pluginInstalled, true);
  assert.deepEqual(require(nodeModule), { answer: 42 });
});

test("Construct, Tyrano and RPG adapters share the NW window IPC facade", () => {
  for (const adapter of [Construct, Tyrano, createRpgmakerElectronRuntime({ engineId: "mv" }), createRpgmakerElectronRuntime({ engineId: "mz" })]) {
    const sent = [], exposed = {}, versions = {};
    const context = { config: { manifest: { name: "authored-game" }, nwjsVersion: "0.117.0" }, process: { versions },
      ipcRenderer: { send: (...args) => sent.push(args) }, exposeInMainWorld: (name, value) => { exposed[name] = value; } };
    const setup = adapter.setup(context), shim = setup.requireOverrides["nw.gui"];
    assert.equal(setup.requireOverrides.nw, shim); assert.equal(exposed.nw, shim);
    assert.equal(shim.App.manifest, context.config.manifest);
    assert.equal(shim.Window.get(), shim.Window.get());
    shim.Window.get().show(); shim.Window.get().resizeTo(256, 240); shim.Window.get().close();
    assert.deepEqual(sent, [["maclauncher:window:show"], ["maclauncher:window:resizeTo", 256, 240, { mode: "outer" }], ["maclauncher:debug:closeWindow"]]);
    assert.equal(versions.nw, "0.117.0");
  }
});

test("NW window compatibility does not invent a runtime version when none is known", () => {
  for (const nwjsVersion of [undefined, "", "not-a-version"]) {
    const sent = [], versions = { electron: "44.0.0" }, target = {};
    const setup = Compat.setupNwjsCompatibility({ config: { nwjsVersion }, process: { versions },
      ipcRenderer: { send: (...args) => sent.push(args) } }, target);
    assert.deepEqual(versions, { electron: "44.0.0" });
    setup.requireOverrides["nw.gui"].Window.get().show();
    assert.deepEqual(sent, [["maclauncher:window:show"]]);
  }
  const versions = { nw: "0.103.1", "node-webkit": "0.103.1" };
  Compat.setupNwjsCompatibility({ config: { nwjsVersion: "0.115.0" }, process: { versions }, ipcRenderer: { send() {} } }, {});
  assert.deepEqual(versions, { nw: "0.103.1", "node-webkit": "0.103.1" });
});

function fakeIpc(replies = {}) {
  const sent = [], synced = [], handlers = new Map();
  return {
    sent, synced, handlers,
    send: (...args) => sent.push(args),
    sendSync: (channel, ...args) => {
      synced.push([channel, ...args]);
      const reply = replies[channel];
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply(...args) : reply;
    },
    on: (channel, listener) => handlers.set(channel, listener),
    deliver: (channel, ...args) => handlers.get(channel)?.({}, ...args)
  };
}

test("NW.js close listeners receive close requests, and close(true) or App.quit closes the window", () => {
  const listeners = new Map();
  const target = { addEventListener: (event, listener) => listeners.set(event, listener) };
  const ipc = fakeIpc();
  const shim = Compat.setupNwjsCompatibility({ config: {}, ipcRenderer: ipc }, target).requireOverrides["nw.gui"];
  const win = shim.Window.get();
  let self;
  const onClose = function() { self = this; win.close(true); };
  assert.equal(win.on("close", onClose), win);
  assert.deepEqual(ipc.sent, [["maclauncher:window:interceptClose", true]]);
  assert.equal(listeners.has("beforeunload"), false, "a reload is not a close request");
  ipc.deliver("maclauncher:window:closeRequested");
  assert.equal(self, win);
  assert.deepEqual(ipc.sent.at(-1), ["maclauncher:debug:closeWindow", true]);
  win.removeListener("close", onClose);
  assert.deepEqual(ipc.sent.at(-1), ["maclauncher:window:interceptClose", false]);
  ipc.deliver("maclauncher:window:closeRequested");
  assert.deepEqual(ipc.sent.at(-1), ["maclauncher:debug:closeWindow", true], "a late request with no listener closes");
  win.close();
  assert.deepEqual(ipc.sent.at(-1), ["maclauncher:debug:closeWindow"]);
  shim.App.quit();
  assert.deepEqual(ipc.sent.at(-1), ["maclauncher:debug:closeWindow", true]);
  const count = ipc.sent.length;
  target.__maclauncher_reloading = true; shim.App.quit();
  assert.equal(ipc.sent.length, count, "App.quit during a launcher reload keeps the window");
});

test("the hosted window.prompt blocks on sendSync and returns the host's answer, or null on cancel", () => {
  const { installHostedBrowserApis, PROMPT_CHANNEL } = require("../src/modules/shared/web/preload/hosted-browser");
  const answers = ["Alice", null, undefined, 42];
  const ipc = fakeIpc({ [PROMPT_CHANNEL]: () => answers.shift() });
  const target = { prompt: () => { throw new Error("prompt() is and will not be supported."); } };
  installHostedBrowserApis({ ipcRenderer: ipc, target, logger: { warn() {} } });
  assert.equal(target.prompt("Your name?", "Hero"), "Alice");
  assert.equal(target.prompt("Cancelled"), null);
  assert.equal(target.prompt(), null);
  assert.equal(target.prompt("Not text", null), null);
  assert.deepEqual(ipc.synced, [[PROMPT_CHANNEL, "Your name?", "Hero"], [PROMPT_CHANNEL, "Cancelled", ""],
    [PROMPT_CHANNEL, "", ""], [PROMPT_CHANNEL, "Not text", "null"]]);
  const failing = { };
  installHostedBrowserApis({ ipcRenderer: fakeIpc({ [PROMPT_CHANNEL]: new Error("no handler") }), target: failing, logger: { warn() {} } });
  assert.equal(failing.prompt("x"), null);
});

test("window.open sends other sites to the default browser and keeps the game's pages in the browser", () => {
  const { installHostedBrowserApis } = require("../src/modules/shared/web/preload/hosted-browser");
  const nativeCalls = [];
  const allowed = new Set(["https://example.com/a", "mailto:team@example.com"]);
  const ipc = fakeIpc({ "maclauncher:shell:openExternal": url => allowed.has(url) });
  const target = { location: { href: "http://127.0.0.1:32000/index.html", origin: "http://127.0.0.1:32000" },
    open: (...args) => { nativeCalls.push(args); return "native"; } };
  installHostedBrowserApis({ ipcRenderer: ipc, target });
  const opened = target.open("https://example.com/a", "_blank");
  assert.equal(typeof opened.focus, "function");
  assert.equal(opened.closed, false); opened.close(); assert.equal(opened.closed, true);
  assert.equal(target.open("https://blocked.example/"), null);
  assert.ok(target.open("mailto:team@example.com"));
  assert.equal(target.open("help.html", "_blank"), "native");
  assert.deepEqual(ipc.synced.map(call => call[1]), ["https://example.com/a", "https://blocked.example/", "mailto:team@example.com"]);
  assert.deepEqual(nativeCalls, [["help.html", "_blank", undefined]]);
});

test("NW.js window members report and change the host window", () => {
  const state = { fullScreen: true, kiosk: false, alwaysOnTop: true, devToolsOpen: true };
  const ipc = fakeIpc({ "maclauncher:window:getState": () => state });
  let zoom = 0;
  const target = { screenX: 40, screenY: 50, outerWidth: 816, outerHeight: 652, innerWidth: 816, innerHeight: 624,
    document: { title: "Game" }, addEventListener() {} };
  const shim = Compat.setupNwjsCompatibility({ config: {}, ipcRenderer: ipc,
    webFrame: { getZoomLevel: () => zoom, setZoomLevel: value => { zoom = value; } } }, target).requireOverrides["nw.gui"];
  const win = shim.Window.get();
  assert.equal(win.window, target);
  assert.deepEqual([win.x, win.y, win.width, win.height, win.title], [40, 50, 816, 652, "Game"]);
  assert.deepEqual([win.isFullscreen, win.isKioskMode, win.isAlwaysOnTop, win.isDevToolsOpen()], [true, false, true, true]);
  win.x = 10; win.height = 700; win.title = "Renamed"; win.zoomLevel = 2; win.menu = { type: "menubar" };
  assert.deepEqual([target.document.title, zoom, win.zoomLevel, win.menu.type], ["Renamed", 2, 2, "menubar"]);
  win.closeDevTools(); win.blur(); win.unmaximize(); win.show(false); win.show();
  win.enterKioskMode(); win.leaveKioskMode(); win.toggleKioskMode();
  win.moveBy(5, -5); win.resizeBy(4, 8); win.setInnerWidth(640); win.setInnerHeight(480);
  win.setMinimumSize(320, 240); win.setMaximumSize(1920, 1080); win.setPosition("center");
  win.requestAttention(true); win.setProgressBar(0.5); win.setVisibleOnAllWorkspaces(true); win.setBadgeLabel(3);
  win.reload();
  assert.deepEqual(ipc.sent, [
    ["maclauncher:window:moveTo", 10, 50], ["maclauncher:window:resizeTo", 816, 700, { mode: "outer" }],
    ["maclauncher:debug:closeDevTools"], ["maclauncher:window:blur"], ["maclauncher:window:unmaximize"],
    ["maclauncher:window:hide"], ["maclauncher:window:show"],
    ["maclauncher:window:setKiosk", true], ["maclauncher:window:setKiosk", false], ["maclauncher:window:toggleKiosk"],
    ["maclauncher:window:moveTo", 45, 45], ["maclauncher:window:resizeTo", 820, 660, { mode: "outer" }],
    ["maclauncher:window:resizeTo", 640, 624, { mode: "content" }], ["maclauncher:window:resizeTo", 816, 480, { mode: "content" }],
    ["maclauncher:window:setMinimumSize", 320, 240], ["maclauncher:window:setMaximumSize", 1920, 1080], ["maclauncher:window:center"],
    ["maclauncher:window:requestAttention", true], ["maclauncher:window:setProgressBar", 0.5],
    ["maclauncher:window:setVisibleOnAllWorkspaces", true], ["maclauncher:window:setBadgeLabel", "3"],
    ["maclauncher:game:reload"]
  ]);
  assert.equal(target.__maclauncher_reloading, true);
});

test("NW.js window events come from the page and the host, and capturePage returns the image", () => {
  const listeners = new Map();
  const target = { outerWidth: 800, outerHeight: 600, addEventListener: (event, listener) => listeners.set(event, listener) };
  const ipc = fakeIpc();
  const shim = Compat.setupNwjsCompatibility({ config: {}, ipcRenderer: ipc }, target).requireOverrides["nw.gui"];
  const win = shim.Window.get(), events = [];
  win.on("focus", () => events.push("focus")).on("resize", (w, h) => events.push(["resize", w, h]));
  win.once("enter-fullscreen", () => events.push("enter-fullscreen"));
  listeners.get("focus")(); listeners.get("resize")();
  ipc.deliver("maclauncher:window:event", "enter-fullscreen"); ipc.deliver("maclauncher:window:event", "enter-fullscreen");
  assert.deepEqual(events, ["focus", ["resize", 800, 600], "enter-fullscreen"]);
  const captured = [];
  win.capturePage(data => captured.push(data), { format: "png", datatype: "raw" });
  win.capturePage(data => captured.push(data));
  assert.deepEqual(ipc.sent.slice(-2), [["maclauncher:window:capturePage", 1, "png"], ["maclauncher:window:capturePage", 2, "jpeg"]]);
  ipc.deliver("maclauncher:window:capturePageResult", 2, new Uint8Array([1, 2]));
  ipc.deliver("maclauncher:window:capturePageResult", 1, new Uint8Array([3]));
  assert.deepEqual(captured, ["data:image/jpeg;base64,AQI=", "Aw=="]);
});

test("NW.js App, Shell, Clipboard and Screen members match NW.js", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nw-app-data-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appDataDir = path.join(root, "partition");
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 }, work_area: { x: 0, y: 25, width: 1512, height: 957 }, scaleFactor: 2 };
  const ipc = fakeIpc({
    "maclauncher:clipboard:read": (type, raw) => type === "text" ? "copied" : type === "png" && raw ? "AAAA" : null,
    "maclauncher:clipboard:write": () => true, "maclauncher:clipboard:clear": () => true,
    "maclauncher:clipboard:availableTypes": () => ["text", "html"], "maclauncher:screen:getAll": () => [display]
  });
  const shim = Compat.setupNwjsCompatibility({ config: { appDataDir, contentRootDir: root, gameArguments: ["test"] }, ipcRenderer: ipc }, {})
    .requireOverrides["nw.gui"];
  assert.equal(shim.App.dataPath, appDataDir);
  assert.equal(fs.statSync(appDataDir).isDirectory(), true);
  assert.equal(shim.App.startPath, root);
  assert.deepEqual([shim.App.fullArgv, shim.App.filteredArgv, shim.App.getProxyForURL("https://a")], [["test"], [], "DIRECT"]);
  shim.App.clearCache(); shim.App.closeAllWindows();
  shim.Shell.openItem("/tmp/readme.txt"); shim.Shell.showItemInFolder("save/file1.rpgsave");
  assert.deepEqual(ipc.sent, [["maclauncher:app:clearCache"], ["maclauncher:debug:closeWindow"],
    ["maclauncher:shell:openItem", "/tmp/readme.txt"], ["maclauncher:shell:showItemInFolder", path.resolve("save/file1.rpgsave")]]);
  const clipboard = shim.Clipboard.get();
  assert.equal(clipboard, shim.Clipboard.get());
  assert.equal(clipboard.get(), "copied");
  assert.equal(clipboard.get("html"), null);
  assert.equal(clipboard.get("png", true), "AAAA");
  assert.deepEqual(clipboard.get([{ type: "text" }]), [{ type: "text", data: "copied" }]);
  assert.equal(clipboard.get("unknown-type"), null);
  clipboard.set("hello"); clipboard.set("<b>x</b>", "html"); clipboard.set([{ type: "text", data: 7 }, { type: "rtf", data: "{\\rtf1}" }]);
  clipboard.clear();
  assert.deepEqual(clipboard.readAvailableTypes(), ["text", "html"]);
  assert.deepEqual(ipc.synced.filter(call => call[0] === "maclauncher:clipboard:write").map(call => call[1]), [
    [{ type: "text", data: "hello", raw: false }], [{ type: "html", data: "<b>x</b>", raw: false }],
    [{ type: "text", data: "7", raw: false }, { type: "rtf", data: "{\\rtf1}", raw: false }]]);
  assert.equal(ipc.synced.some(call => call[1] === "unknown-type"), false);
  assert.equal(shim.Screen.Init(), shim.Screen);
  assert.deepEqual(shim.Screen.screens, [display]);
});

test("NW.js menus, extra windows and Chrome app calls that games make at startup do not throw", t => {
  const warnings = [];
  t.mock.method(console, "warn", message => warnings.push(String(message)));
  const target = { location: { href: "http://127.0.0.1:32000/index.html", origin: "http://127.0.0.1:32000" }, process, require };
  const ipc = fakeIpc();
  const nw = Compat.setupNwjsCompatibility({ config: { manifest: { name: "game" } }, ipcRenderer: ipc }, target).requireOverrides.nw;
  const menubar = new nw.Menu({ type: "menubar" });
  menubar.createMacBuiltin("Game", { hideEdit: true });
  const item = new nw.MenuItem({ label: "Save", click() {} });
  menubar.append(item); menubar.insert(new nw.MenuItem({ label: "First" }), 0); menubar.remove(item);
  assert.deepEqual(menubar.items.map(value => value.label), ["First"]);
  assert.equal(item.on("click", () => {}), item);
  assert.doesNotThrow(() => new nw.Tray({ title: "Game" }).remove());
  assert.doesNotThrow(() => nw.App.registerGlobalHotKey(new nw.Shortcut({ key: "F11" })));
  assert.equal(nw.Window.open("https://example.com/news", {}, () => assert.fail("no second NW.js window")), undefined);
  assert.equal(nw.Window.open("editor.html", {}, () => assert.fail("no second NW.js window")), undefined);
  assert.deepEqual(ipc.sent, [["maclauncher:shell:openExternal", "https://example.com/news"]]);
  let all; nw.Window.getAll(windows => { all = windows; });
  assert.deepEqual(all, [nw.Window.get()]);
  assert.equal(nw.process.platform, process.platform);
  assert.equal(nw.global, target);
  assert.equal(nw.require("node:path"), path);
  target.chrome.runtime.reload();
  assert.deepEqual(ipc.sent.at(-1), ["maclauncher:game:reload"]);
  assert.deepEqual(target.chrome.runtime.getManifest(), { name: "game" });
  let fonts; target.chrome.fontSettings.getFontList(list => { fonts = list; });
  assert.deepEqual(fonts, []);
  nw.Window.get().setShadow(true); nw.Window.get().setShadow(false);
  assert.equal(warnings.filter(message => message.includes("Window.setShadow")).length, 1);
  assert.ok(warnings.some(message => message.includes("Window.open")));
});

test("legacy fullscreen calls reach the host without aborting game startup", () => {
  const sent = [];
  const setup = Compat.setupNwjsCompatibility({ config: {}, ipcRenderer: { send: (...args) => sent.push(args) } }, {});
  const win = setup.requireOverrides["nw.gui"].Window.get();
  win.enterFullscreen(); win.leaveFullscreen(); win.toggleFullscreen();
  assert.deepEqual(sent, [["maclauncher:window:setFullScreen", true], ["maclauncher:window:setFullScreen", false], ["maclauncher:window:toggleFullScreen"]]);
});

test("NW compatibility exposes the game's argument array without sharing mutable configuration", () => {
  const gameArguments = ["--windowed", "A name", "", "line\nbreak"];
  const setup = Compat.setupNwjsCompatibility({ config: { gameArguments }, ipcRenderer: { send() {} } }, {});
  const argv = setup.requireOverrides["nw.gui"].App.argv;
  assert.deepEqual(argv, gameArguments);
  argv.push("changed");
  assert.equal(gameArguments.length, 4);
});
