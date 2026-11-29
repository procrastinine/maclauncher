const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { denied } = require('./helpers/environment.cjs');
const { createElectronGameHost } = require("../src/modules/shared/web/runtime/electron-host");
const { parseArguments, runElectronGame } = require("../src/runtime/electron-game");

const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };
const settle = () => new Promise(resolve => setImmediate(resolve));

function fakeElectron({ loadURL, constructError, response = 0, visibility } = {}) {
  let nextId = 1;
  const windows = [];
  const sessions = new Map();
  const dialogs = [];
  const externalUrls = [];
  class BrowserWindow extends EventEmitter {
    constructor(config) {
      super();
      if (constructError) throw constructError;
      this.config = config;
      this.destroyed = false;
      this.calls = [];
      this.resizable = true;
      this.size = [config.width, config.height];
      const wc = new EventEmitter();
      Object.assign(wc, {
        id: nextId++, userAgent: "Electron Test", devtools: false,
        setWindowOpenHandler: handler => { wc.windowOpenHandler = handler; },
        getUserAgent: () => wc.userAgent,
        setUserAgent: value => { wc.userAgent = value; },
        isDestroyed: () => this.destroyed,
        isDevToolsOpened: () => wc.devtools,
        openDevTools: config => { wc.devtools = true; wc.devtoolsConfig = config; },
        focusDevTools: () => { wc.devtoolsFocused = true; },
        reloadIgnoringCache: () => this.calls.push(["reload"]),
        send: (...args) => this.calls.push(["send", ...args]),
        ipc: new EventEmitter(),
        focus: () => { wc.focused = (wc.focused || 0) + 1; },
        closeDevTools: () => { wc.devtools = false; },
        capturePage: async () => ({ isEmpty: () => false, toPNG: () => Buffer.from("png"), toJPEG: () => Buffer.from("jpeg") }),
        session: { clearCache: async () => { wc.cacheCleared = true; } }
      });
      wc.setWebRTCIPHandlingPolicy = value => {wc.rtcPolicy = value;};
      this.wc = wc;
      if (visibility) {
        this.getNativeWindowHandle = () => visibility.handle;
        wc.getBackgroundThrottling = () => visibility.policy;
        wc.setBackgroundThrottling = value => { visibility.policy = value; visibility.calls.push(value); };
      }
      windows.push(this);
    }
    get webContents() {
      // Real Electron no longer exposes webContents once a window is destroyed.
      if (this.destroyed) throw new Error("Object has been destroyed");
      return this.wc;
    }
    async loadURL(url) {
      this.url = url;
      if (loadURL) await loadURL(this, url);
    }
    isDestroyed() { return this.destroyed; }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit("closed");
    }
    close() {
      this.calls.push(["close"]);
      let prevented = false;
      this.emit("close", { preventDefault: () => { prevented = true; } });
      if (!prevented) this.destroy();
    }
    show() { this.calls.push(["show"]); }
    hide() { this.calls.push(["hide"]); }
    focus() { this.calls.push(["focus"]); }
    maximize() { this.calls.push(["maximize"]); }
    minimize() { this.calls.push(["minimize"]); }
    restore() { this.calls.push(["restore"]); }
    isFullScreen() { return Boolean(this.fullScreen); }
    setFullScreen(value) { this.fullScreen = value; this.calls.push(["fullScreen", value]); }
    setAlwaysOnTop(value) { this.calls.push(["alwaysOnTop", value]); }
    isResizable() { return this.resizable; }
    setResizable(value) { this.resizable = value; this.calls.push(["resizable", value]); }
    setSize(...args) { this.size = args; this.calls.push(["size", ...args]); }
    setContentSize(...args) { this.size = args; this.calls.push(["contentSize", ...args]); }
    getSize() { return this.size; }
    getContentSize() { return this.size; }
    getBounds() { return { x: 100, y: 80, width: this.size[0], height: this.size[1] }; }
    setPosition(...args) { this.calls.push(["position", ...args]); }
    isKiosk() { return Boolean(this.kiosk); }
    setKiosk(value) { this.kiosk = value; this.calls.push(["kiosk", value]); }
    isAlwaysOnTop() { return false; }
    isMaximized() { return false; }
    isMinimized() { return false; }
    isVisible() { return true; }
    isFocused() { return true; }
    blur() { this.calls.push(["blur"]); }
    unmaximize() { this.calls.push(["unmaximize"]); }
    center() { this.calls.push(["center"]); }
    setMinimumSize(...args) { this.calls.push(["minimumSize", ...args]); }
    flashFrame(value) { this.calls.push(["flash", value]); }
    setProgressBar(value) { this.calls.push(["progress", value]); }
    static getFocusedWindow() { return BrowserWindow.focusedWindow; }
  }
  const app = new EventEmitter();
  const badges = [];
  Object.assign(app, {
    isPackaged: true, whenReady: async () => {}, setName() {},
    getPath: () => os.tmpdir(), setPath() {}, quit() {},
    commandLine: { appendSwitch() {} }, dock: { setBadge: value => badges.push(value) }
  });
  const clipboardData = { text: "", html: "", rtf: "", image: null };
  const image = bytes => ({ bytes, isEmpty: () => !bytes, toPNG: () => Buffer.from(`png:${bytes}`), toJPEG: () => Buffer.from(`jpeg:${bytes}`) });
  const clipboard = {
    readText: () => clipboardData.text, readHTML: () => clipboardData.html, readRTF: () => clipboardData.rtf,
    readImage: () => clipboardData.image || image(""),
    write: data => { Object.assign(clipboardData, { text: "", html: "", rtf: "", image: null }, data); },
    clear: () => Object.assign(clipboardData, { text: "", html: "", rtf: "", image: null }),
    availableFormats: () => [clipboardData.text && "text/plain", clipboardData.html && "text/html", "application/x-other"].filter(Boolean)
  };
  const nativeImage = { createFromDataURL: url => image(url), createFromBuffer: buffer => image(buffer.toString("base64")) };
  const screen = { getAllDisplays: () => [{ id: 7, bounds: { x: 0, y: 0, width: 1512, height: 982 },
    workArea: { x: 0, y: 32, width: 1512, height: 950 }, scaleFactor: 2, internal: true, rotation: 0, touchSupport: "unknown" }] };
  const opened = [], revealed = [];
  let menu = { previous: true };
  const electron = {
    app, BrowserWindow, ipcMain: new EventEmitter(),
    ...(visibility ? {systemPreferences: visibility.systemPreferences} : {}),
    dialog: { showMessageBox: async (...args) => { dialogs.push(args); return { response }; } },
    shell: { openExternal: async url => externalUrls.push(url), openPath: async file => { opened.push(file); return ""; },
      showItemInFolder: file => revealed.push(file) },
    clipboard, nativeImage, screen, nativeTheme: { shouldUseDarkColors: false },
    Menu: {
      getApplicationMenu: () => menu,
      setApplicationMenu: next => { menu = next; },
      buildFromTemplate: template => ({ template })
    },
    session: {
      fromPartition: (partitionId, options) => {
        if (!sessions.has(partitionId)) {
          const current = { partitionId, options, listener: null, listenerChanges: [] };
          current.setProxy = async options => {current.proxy = options;};
          current.webRequest = { onBeforeRequest: listener => {
            current.listener = listener;
            current.listenerChanges.push(listener);
          } };
          sessions.set(partitionId, current);
        }
        return sessions.get(partitionId);
      }
    }
  };
  return { electron, windows, sessions, dialogs, externalUrls, clipboardData, opened, revealed, badges };
}

function fixture(t, { hosted, hooks, fakeOptions } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "electron-host-"));
  let host;
  t.after(async () => {try {await host?.dispose();} finally {fs.rmSync(temp, {recursive: true, force: true});}});
  const root = path.join(temp, "game");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "index.html"), "<html>Game</html>");
  const entry = { moduleId: "sample", gameType: "web", gameId: "game-1", gamePath: root,
    indexHtml: path.join(root, "index.html"), name: "Sample Game" };
  const info = {
    id: "sample", label: "Sample", supports: { cheats: true },
    runtime: { default: "electron", supported: ["electron", "nwjs"],
      hosted: { id: "electron", fallback: "nwjs", ...hosted },
      entries: { electron: { label: "Electron" }, nwjs: { label: "NW.js" } } }
  };
  const launches = [];
  const mod = {
    cheats: { normalize: value => ({ enabled: value?.enabled === true }) },
    launchRuntime: async (...args) => { launches.push(args); return { pid: 123 }; }
  };
  const registry = { getModule: () => mod, getModuleInfo: () => info };
  const fake = fakeElectron(fakeOptions);
  const servers = [];
  const createStaticServer = async (rootDir, options) => {
    const server = { rootDir, options, port: 32000 + servers.length, closed: 0,
      close: async () => { server.closed++; } };
    servers.push(server);
    return server;
  };
  const userDataDir = path.join(temp, "user-data");
  host = createElectronGameHost({ electron: fake.electron, userDataDir, logger: quietLogger,
    registry, createStaticServer, isSmoke: true, devtoolsEnabled: false,
    resolveRendererNetwork: async () => ({ libraryPath: path.join(temp, "renderer-network.node") }), ...hooks });
  return { ...fake, host, entry, root, temp, userDataDir, servers, info, mod, launches };
}

test("failed host fixture setup retains temporary cleanup ownership", async t => {
  const after = [], directories = [], mkdtemp = fs.mkdtempSync;
  t.mock.method(fs, "mkdtempSync", function(prefix, ...args) {
    const directory = mkdtemp.call(this, prefix, ...args);directories.push(directory);return directory;
  });
  t.after(() => {for (const directory of directories) fs.rmSync(directory, {recursive: true, force: true});});
  assert.throws(() => fixture({after: fn => after.push(fn)}, {hooks: {electron: null}}), TypeError);
  for (const cleanup of after) await cleanup();
  assert.equal(directories.length, 1);
  assert.equal(fs.existsSync(directories[0]), false);
});

function preloadValue(win, key) {
  const prefix = `--maclauncher-${key}=`;
  const value = win.config.webPreferences.additionalArguments.find(arg => arg.startsWith(prefix))?.slice(prefix.length);
  return value == null ? null : decodeURIComponent(value);
}

function requestPolicy(netSession, url) {
  let result;
  netSession.listener({ url }, value => { result = value; });
  return result;
}

test("central online policy permits web requests while child-process restrictions remain enabled", async t => {
  const f = fixture(t);
  const result = await f.host.createGameWindow(f.entry, {
    context: { networkAllowed: true, runtimeSettings: { enableProtections: true } }
  });
  assert.equal(result.win.config.webPreferences.session.listener, null);
  assert.equal(preloadValue(result.win, "network-allowed"), "1");
  assert.equal(preloadValue(result.win, "unrestricted"), "0");
  assert.equal(f.servers.length, 1);
});

test("host asset read roots come from the module and are passed only to its static server", { skip: denied('loopback') }, async t => {
  const f = fixture(t), source = path.join(f.temp, "original-assets"); fs.mkdirSync(source);
  f.mod.getContentReadRoots = (entry, context) => {
    assert.equal(entry, f.entry); assert.equal(context.userDataDir, f.userDataDir); return [source];
  };
  const result = await f.host.createGameWindow(f.entry, { context: { settings: {}, userDataDir: f.userDataDir } });
  assert.deepEqual(f.servers[0].options.readRoots, [source]);
  assert.equal(preloadValue(result.win, "content-root"), f.root);
  assert.ok(!result.win.config.webPreferences.additionalArguments.some(value => value.includes(source)));
});

test("host attaches native owned-output visibility before loading and retires the subscription with the window", { skip: denied('loopback') }, async t => {
  const token = "0123456789abcdef0123456789abcdef", name = "org.maclauncher.browser-frame-visibility." + token;
  const oldToken = process.env.RESHADE_BROWSER_FRAME_TOKEN, oldState = process.env.RESHADE_BROWSER_FRAME_STATE;
  process.env.RESHADE_BROWSER_FRAME_TOKEN = token;process.env.RESHADE_BROWSER_FRAME_STATE = "/private/browser-channel";
  t.after(() => {
    if (oldToken === undefined) delete process.env.RESHADE_BROWSER_FRAME_TOKEN; else process.env.RESHADE_BROWSER_FRAME_TOKEN = oldToken;
    if (oldState === undefined) delete process.env.RESHADE_BROWSER_FRAME_STATE; else process.env.RESHADE_BROWSER_FRAME_STATE = oldState;
  });
  const handle = Buffer.alloc(8);handle.writeBigUInt64LE(0xabcdn);
  let observer, unsubscribed = 0;
  const visibility = {handle, policy: true, calls: [], systemPreferences: {
    subscribeLocalNotification: (event, callback) => {assert.equal(event, name);observer = callback;return 7;},
    unsubscribeLocalNotification: id => {assert.equal(id, 7);unsubscribed++;}
  }};
  const f = fixture(t, {hooks: {platform: "darwin"}, fakeOptions: {visibility,
    loadURL: async () => {
      assert.equal(typeof observer, "function");assert.deepEqual(visibility.calls, []);
      observer(name, {schema: 1, pid: process.pid, nativeView: "abcd", active: true});
    }}});
  const {win} = await f.host.createGameWindow(f.entry);
  assert.deepEqual(visibility.calls, [false]);
  observer(name, {schema: 1, pid: process.pid, nativeView: "abcd", active: false});
  assert.deepEqual(visibility.calls, [false, true]);
  win.close();await settle();assert.equal(unsubscribed, 1);
  await f.host.dispose();assert.equal(unsubscribed, 1);
});

test("helper and bootstrap can be required without loading Electron or main", () => {
  const hostPath = require.resolve("../src/modules/shared/web/runtime/electron-host");
  const runtimePath = require.resolve("../src/runtime/electron-game");
  const result = spawnSync(process.execPath, ["-e", `
    const Module = require('node:module');
    const original = Module._load;
    Module._load = function(id, ...args) {
      if (id === 'electron' || /main\\/main/.test(id)) throw new Error('Forbidden import: ' + id);
      return original.call(this, id, ...args);
    };
    require(${JSON.stringify(hostPath)});
    require(${JSON.stringify(runtimePath)});
  `], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("core context preserves hosted configuration, metadata save override, cheats and UA", async t => {
  const { host, entry, root, userDataDir, servers } = fixture(t, {
    hosted: { saveDirectory: true, userAgent: { suffix: "NW.js/{nwjsVersion}", hint: "NW.js/" } }
  });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ window: { width: 960, height: 540, title: "Game title" } }));
  entry.saveDirOverride = path.join(root, "Custom Saves");
  entry.defaultSaveDir = path.join(root, "Default Saves");
  entry.cheats = { enabled: true };
  const httpCache = path.join(require("../src/modules/shared/game-data").resolveGamePartitionDir(userDataDir, entry.gameId), "Cache");
  fs.mkdirSync(path.join(httpCache, "Cache_Data"), { recursive: true });
  fs.writeFileSync(path.join(httpCache, "Cache_Data", "data_1"), "cached asset copy");
  const cheatsFilePath = path.join(userDataDir, "cheats.json");
  const { win, saveDir, origin } = await host.createGameWindow(entry, { runtimeId: "electron", context: {
    settings: {}, moduleSettings: {}, runtimeSettings: { enableProtections: false },
    toolsButtonVisible: false, cheatsFilePath, nwjsVersion: "0.99.1", gameArguments: ["--windowed", "A name", ""]
  } });
  assert.equal(win.config.width, 960);
  assert.equal(preloadValue(win, "game-data-dir"), path.join(userDataDir, "games", entry.gameId));
  assert.equal(win.config.height, 540);
  assert.equal(win.config.title, "Game title");
  assert.equal(win.config.useContentSize, true);
  assert.equal(win.config.webPreferences.nodeIntegration, true);
  assert.equal(win.config.webPreferences.contextIsolation, false);
  assert.equal(win.config.webPreferences.sandbox, false);
  assert.equal(win.config.webPreferences.devTools, true);
  assert.equal(win.config.webPreferences.preload, path.resolve(__dirname, "../src/modules/shared/web/preload/game.js"));
  assert.equal(win.config.webPreferences.session.partitionId, "persist:maclauncher-game-unrestricted-game-1");
  assert.equal(win.config.webPreferences.session.listener, null);
  assert.deepEqual(win.config.webPreferences.session.options, { cache: false });
  assert.equal(fs.existsSync(httpCache), false);
  assert.equal(saveDir, entry.saveDirOverride);
  assert.equal(preloadValue(win, "save-dir"), entry.saveDirOverride);
  assert.equal(preloadValue(win, "content-root"), root);
  assert.equal(preloadValue(win, "cheats-file"), cheatsFilePath);
  assert.deepEqual(JSON.parse(preloadValue(win, "cheats")), { enabled: true });
  assert.equal(preloadValue(win, "tools-button"), "0");
  assert.equal(preloadValue(win, "unrestricted"), "1");
  assert.equal(preloadValue(win, "nwjs-version"), "0.99.1");
  assert.deepEqual(JSON.parse(Buffer.from(preloadValue(win, "game-arguments"), "base64").toString("utf8")), ["--windowed", "A name", ""]);
  assert.equal(win.webContents.userAgent, "Electron Test NW.js/0.99.1");
  assert.deepEqual(win.webContents.windowOpenHandler(), { action: "deny" });
  assert.deepEqual(host.policies.get(win.webContents.id), { enableProtections: false, allowExternal: true });
  assert.equal(win.url, `${origin}/index.html`);
  assert.equal(servers[0].rootDir, root);
  assert.equal(servers[0].options.logger, quietLogger);
  win.close();
  await settle();
  assert.equal(servers[0].closed, 1);
  assert.equal(host.policies.size, 0);
});

test("save injection follows metadata rather than module IDs and UA hints avoid duplicates", { skip: denied('loopback') }, async t => {
  const { host, entry, info, windows } = fixture(t, { hosted: { userAgent: { suffix: "NW.js/1", hint: "Electron" } } });
  entry.moduleId = "mv";
  entry.saveDirOverride = "/save";
  const { win, saveDir } = await host.createGameWindow(entry);
  assert.equal(saveDir, null);
  assert.equal(preloadValue(win, "save-dir"), null);
  assert.equal(win.webContents.userAgent, "Electron Test");
  info.runtime.hosted.saveDirectory = true;
  entry.moduleId = "different-module";
  await host.createGameWindow(entry);
  assert.equal(preloadValue(windows[1], "save-dir"), "/save");
});

test("legacy hooks receive the original entry, settings and runtime", async t => {
  const settings = { modules: {} }, calls = [];
  const { host, entry } = fixture(t, { hooks: {
    loadSettings: () => settings,
    resolveModuleSettings: (value, id) => { calls.push(["module", value, id]); return {}; },
    resolveRuntimeSettingsForEntry: (value, cfg, info, id) => {
      calls.push(["runtime", value, cfg, info.id, id]); return { enableProtections: false };
    },
    resolveRuntimeSupportForEntry: () => ["electron"],
    normalizeCheatsForModule: (id, value) => { calls.push(["cheats", id, value]); return { enabled: true }; },
    writeCheatsFile: (id, moduleId, value) => { calls.push(["write", id, moduleId, value]); return "/cheats.json"; },
    resolveToolsButtonVisible: () => false,
    resolvePreferredNwjsVersion: () => "1.2.3",
    resolveUserAgentSuffix: (raw, context) => { calls.push(["ua", raw, context]); return "Custom UA"; },
    onWindowCreated: (win, value) => calls.push(["window", win, value]),
    applyDockIdentity: value => calls.push(["dock", value])
  } });
  const { win } = await host.createGameWindow(entry);
  assert.deepEqual(calls.find(call => call[0] === "runtime").slice(1), [entry, settings, "sample", "electron"]);
  assert.deepEqual(calls.find(call => call[0] === "write").slice(1), ["game-1", "sample", { enabled: true }]);
  assert.equal(calls.find(call => call[0] === "window")[2], entry);
  assert.equal(calls.find(call => call[0] === "dock")[1], entry);
  assert.equal(win.webContents.userAgent, "Electron Test Custom UA");
  assert.equal(preloadValue(win, "cheats-file"), "/cheats.json");
});

test("container and staged roots encode each index URL segment", { skip: denied('loopback') }, async t => {
  const { host, entry, temp, root, servers } = fixture(t);
  const container = path.join(temp, "game.container");
  fs.writeFileSync(container, "container");
  const subdir = path.join(root, "a folder #?");
  fs.mkdirSync(subdir);
  const indexHtml = path.join(subdir, "index #?%.html");
  fs.writeFileSync(indexHtml, "index");
  entry.gamePath = container;
  entry.indexHtml = indexHtml;
  const staged = await host.createGameWindow(entry, { context: {}, runtimeSettings: {} });
  assert.equal(servers[0].rootDir, subdir);
  assert.equal(staged.win.url, `${staged.origin}/index%20%23%3F%25.html`);
  assert.equal(preloadValue(staged.win, "game-dir"), container);
  assert.equal(preloadValue(staged.win, "content-root"), subdir);
  entry.contentRootDir = root;
  const nested = await host.createGameWindow(entry);
  assert.equal(servers[1].rootDir, root);
  assert.equal(nested.win.url, `${nested.origin}/a%20folder%20%23%3F/index%20%23%3F%25.html`);
});

test("the core static server actually serves the encoded staged index and closes on disposal", { skip: denied('loopback') }, async t => {
  const { createStaticServer } = require("../src/core/static-server");
  const { host, entry, root } = fixture(t, { hooks: { createStaticServer } });
  const indexHtml = path.join(root, "index #?%.html");
  fs.writeFileSync(indexHtml, "<html>Encoded game index</html>");
  entry.indexHtml = indexHtml;
  const { win, server } = await host.createGameWindow(entry);
  const response = await fetch(win.url, { headers: { Connection: "close" } });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<html>Encoded game index</html>");
  await host.dispose();
  assert.equal(server.server.listening, false);
});

test("escaping and symlinked indexes are rejected before creating a server or window", async t => {
  const { host, entry, temp, root, servers, windows } = fixture(t);
  const outside = path.join(temp, "outside.html");
  fs.writeFileSync(outside, "outside");
  entry.indexHtml = outside;
  await assert.rejects(host.createGameWindow(entry), /inside the content root/);
  const link = path.join(root, "linked.html");
  fs.symlinkSync(outside, link);
  entry.indexHtml = link;
  await assert.rejects(host.createGameWindow(entry), /inside the content root/);
  assert.equal(servers.length, 0);
  assert.equal(windows.length, 0);
});

test("offline restrictions permit local HTTP and WS only on registered ports", { skip: denied('loopback') }, async t => {
  const { host, entry } = fixture(t);
  const { win, origin } = await host.createGameWindow(entry);
  const netSession = win.config.webPreferences.session;
  const port = new URL(origin).port;
  assert.equal(win.webContents.rtcPolicy, "disable_non_proxied_udp");
  assert.equal(netSession.proxy.mode, "fixed_servers");
  assert.match(netSession.proxy.proxyBypassRules, /<-loopback>/);
  assert.ok(netSession.proxy.proxyBypassRules.includes(`127.0.0.1:${port}`));
  assert.notEqual(netSession.proxy.proxyRules, `127.0.0.1:${port}`, "proxy sink is independent of game asset server lifetime");
  for (const url of [origin, `http://localhost:${port}/a`, `ws://127.0.0.1:${port}/socket`,
    `wss://localhost:${port}/socket`, `ws://[::1]:${port}/socket`, "data:text/plain,hello", "blob:null/id",
    "devtools://devtools/a", "chrome-devtools://a", "chrome://a", "chrome-extension://id/a"]) {
    assert.deepEqual(requestPolicy(netSession, url), {}, url);
  }
  for (const url of ["https://example.com/a", "ws://localhost:1234/socket", "wss://127.0.0.1:1234/a",
    "ws://localhost/a", `ws://remote.example:${port}/a`, "file:///tmp/game", "invalid"]) {
    assert.deepEqual(requestPolicy(netSession, url), { cancel: true }, url);
  }
  win.close();
  await settle();
  assert.equal(netSession.listener, null);
});

test("a failed first preload closes the window and rejects startup", { skip: denied('loopback') }, async t => {
  const { host, entry, windows, servers } = fixture(t, {fakeOptions: {loadURL: async win => {
    win.webContents.emit("preload-error", {}, "/owned/preload", new Error("Native network policy unavailable"));
  }}});
  await assert.rejects(host.createGameWindow(entry), /preload could not be initialized.*Native network policy unavailable/);
  assert.equal(windows[0].isDestroyed(), true);
  assert.equal(servers[0].closed, 1);
});

test("shared sessions retain active ports and detach restrictions after the last window", { skip: denied('loopback') }, async t => {
  const { host, entry, servers } = fixture(t);
  const first = await host.createGameWindow(entry);
  const second = await host.createGameWindow(entry);
  const netSession = first.win.config.webPreferences.session;
  assert.equal(netSession, second.win.config.webPreferences.session);
  assert.equal(netSession.listenerChanges.length, 1);
  first.win.close();
  await settle();
  assert.deepEqual(requestPolicy(netSession, first.origin), { cancel: true });
  assert.deepEqual(requestPolicy(netSession, second.origin), {});
  await host.dispose();
  assert.equal(netSession.listener, null);
  assert.deepEqual(servers.map(server => server.closed), [1, 1]);
  await assert.rejects(host.createGameWindow(entry), /disposed/);
});

test("main can share its policy map and retain policies owned by other windows", { skip: denied('loopback') }, async t => {
  const policies = new Map([[999, { allowExternal: false }]]);
  const { host, entry } = fixture(t, { hooks: { policies } });
  assert.equal(host.policies, policies);
  const { win } = await host.createGameWindow(entry);
  assert.deepEqual(policies.get(win.webContents.id), { allowExternal: false, enableProtections: true });
  await host.dispose();
  assert.deepEqual([...policies], [[999, { allowExternal: false }]]);
});

test("dispose waits for a server already closing and repeated calls share cleanup", { skip: denied('loopback') }, async t => {
  let releaseClose;
  const closePromise = new Promise(resolve => { releaseClose = resolve; });
  const { host, entry } = fixture(t, { hooks: {
    createStaticServer: async () => ({ port: 32001, close: () => closePromise })
  } });
  const { win } = await host.createGameWindow(entry);
  win.close();
  let disposed = false;
  const first = host.dispose();
  const second = host.dispose();
  assert.equal(first, second);
  first.then(() => { disposed = true; });
  await settle();
  assert.equal(disposed, false);
  releaseClose();
  await second;
  assert.equal(disposed, true);
});

test("partition setup and BrowserWindow construction failures close allocated servers", { skip: denied('loopback') }, async t => {
  const failedPartition = fixture(t);
  failedPartition.entry.gameId = null;
  await assert.rejects(failedPartition.host.createGameWindow(failedPartition.entry), /partition/);
  assert.equal(failedPartition.servers[0].closed, 1);
  assert.equal(failedPartition.windows.length, 0);
  const failedWindow = fixture(t, { fakeOptions: { constructError: new Error("Window failed") } });
  await assert.rejects(failedWindow.host.createGameWindow(failedWindow.entry), /Window failed/);
  assert.equal(failedWindow.servers[0].closed, 1);
  assert.equal([...failedWindow.sessions.values()][0].listener, null);
  assert.equal(failedWindow.host.policies.size, 0);
});

test("load rejection cleans the window, policy, restriction and server without a failure event", { skip: denied('loopback') }, async t => {
  const { host, entry, windows, sessions, servers, dialogs } = fixture(t, {
    fakeOptions: { loadURL: async () => { throw new Error("Load rejected"); } }
  });
  await assert.rejects(host.createGameWindow(entry), /Load rejected/);
  assert.equal(windows[0].isDestroyed(), true);
  assert.equal(host.policies.size, 0);
  assert.equal([...sessions.values()][0].listener, null);
  assert.equal(servers[0].closed, 1);
  assert.equal(dialogs.length, 0);
});

test("failed main-frame loads offer fallback once with a context for that runtime", { skip: denied('loopback') }, async t => {
  const processRuns = [], contexts = [];
  const { host, entry, dialogs, launches, servers } = fixture(t, {
    hooks: { isSmoke: false,
      buildModuleLaunchContext: (value, settings, options) => {
        const context = { settings, ...options, runtimeSettings: { enableProtections: false }, spawnDetachedChecked() {} };
        contexts.push([value, context]); return context;
      },
      onProcessRun: (...args) => processRuns.push(args)
    },
    fakeOptions: { response: 1, loadURL: async win => {
      win.webContents.emit("did-fail-load", {}, -7, "Load failed", "url", true);
      win.webContents.emit("render-process-gone", {}, { reason: "crashed" });
      throw new Error("Load failed");
    } }
  });
  await assert.rejects(host.createGameWindow(entry), /Load failed/);
  assert.equal(dialogs.length, 1);
  assert.deepEqual(dialogs[0][1].buttons, ["Close", "Launch with NW.js"]);
  assert.equal(launches.length, 1);
  assert.equal(launches[0][0], "nwjs");
  assert.equal(launches[0][2], contexts[0][1]);
  assert.equal(launches[0][2].runtimeId, "nwjs");
  assert.deepEqual(processRuns[0], [entry, { pid: 123 }, "nwjs"]);
  assert.equal(host.policies.size, 0);
  assert.equal(servers[0].closed, 1);
});

test("subframe failures and clean exits keep the host running; crashes clean up", { skip: denied('loopback') }, async t => {
  const { host, entry, dialogs, servers } = fixture(t, { hooks: { isSmoke: false } });
  const { win } = await host.createGameWindow(entry);
  win.webContents.emit("did-fail-load", {}, -7, "Subframe", "url", false);
  win.webContents.emit("render-process-gone", {}, { reason: "clean-exit" });
  await settle();
  assert.equal(dialogs.length, 0);
  assert.equal(servers[0].closed, 0);
  win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 9 });
  await settle();
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0][1].detail, /crashed.*exit 9/);
  assert.equal(win.isDestroyed(), true);
  assert.equal(servers[0].closed, 1);
});

test("IPC controls and external shell opening are scoped to the owned sender", { skip: denied('loopback') }, async t => {
  const { host, entry, electron, externalUrls } = fixture(t);
  host.installIpc();
  host.installIpc();
  assert.equal(electron.ipcMain.listenerCount("maclauncher:window:show"), 1);
  const protectedGame = await host.createGameWindow(entry);
  const unrestrictedGame = await host.createGameWindow(entry, { runtimeSettings: { enableProtections: false } });
  const sender = { sender: unrestrictedGame.win.webContents };
  const unrelated = { sender: { id: sender.sender.id } };
  electron.ipcMain.emit("maclauncher:window:hide", unrelated);
  assert.equal(unrestrictedGame.win.calls.length, 0);
  electron.ipcMain.emit("maclauncher:window:hide", sender);
  electron.ipcMain.emit("maclauncher:game:reload", sender);
  electron.ipcMain.emit("maclauncher:window:moveTo", sender, 10.2, -20.8);
  electron.ipcMain.emit("maclauncher:window:moveTo", sender, "bad", 10);
  unrestrictedGame.win.resizable = false;
  electron.ipcMain.emit("maclauncher:window:resizeTo", sender, 100, 480.6, { mode: "outer" });
  electron.ipcMain.emit("maclauncher:window:resizeTo", sender, Infinity, 10);
  assert.deepEqual(unrestrictedGame.win.calls.slice(0, 3), [["hide"], ["reload"], ["position", 10, -21]]);
  assert.ok(unrestrictedGame.win.calls.some(call => JSON.stringify(call) === JSON.stringify(["size", 200, 481])));
  assert.equal(unrestrictedGame.win.resizable, false);
  electron.ipcMain.emit("maclauncher:shell:openExternal", { sender: protectedGame.win.webContents }, "https://example.com");
  electron.ipcMain.emit("maclauncher:shell:openExternal", unrelated, "https://unrelated.example");
  for (const url of ["invalid", "javascript:alert(1)", "custom:thing", "https://example.com", "mailto:test@example.com", "file:///tmp/a"]) {
    electron.ipcMain.emit("maclauncher:shell:openExternal", sender, url);
  }
  await settle();
  assert.deepEqual(externalUrls, ["https://example.com", "mailto:test@example.com", "file:///tmp/a"]);
  await host.dispose();
  assert.equal(electron.ipcMain.listenerCount("maclauncher:window:show"), 0);
});

test("legacy fullscreen IPC updates only its owned game window", { skip: denied('loopback') }, async t => {
  const { host, entry, electron } = fixture(t);
  host.installIpc();
  const first = await host.createGameWindow(entry);
  const second = await host.createGameWindow(entry);
  const sender = { sender: first.win.webContents };
  electron.ipcMain.emit("maclauncher:window:setFullScreen", { sender: { id: sender.sender.id } }, true);
  assert.equal(first.win.isFullScreen(), false);
  electron.ipcMain.emit("maclauncher:window:setFullScreen", sender, true);
  assert.equal(first.win.isFullScreen(), true);
  assert.equal(second.win.isFullScreen(), false);
  electron.ipcMain.emit("maclauncher:window:toggleFullScreen", sender);
  assert.equal(first.win.isFullScreen(), false);
  electron.ipcMain.emit("maclauncher:window:setFullScreen", sender, true);
  electron.ipcMain.emit("maclauncher:window:setFullScreen", sender, false);
  assert.deepEqual(first.win.calls, [["fullScreen", true], ["fullScreen", false], ["fullScreen", true], ["fullScreen", false]]);
  await host.dispose();
  assert.equal(electron.ipcMain.listenerCount("maclauncher:window:setFullScreen"), 0);
});

test("Mac devtools shortcut and Tools menu target hosted windows", { skip: denied('loopback') }, async t => {
  const { host, entry, electron } = fixture(t, { hooks: { platform: "darwin", devtoolsEnabled: true } });
  const { win } = await host.createGameWindow(entry);
  let prevented = 0;
  win.webContents.emit("before-input-event", { preventDefault: () => prevented++ }, { key: "i", type: "keyDown", meta: true, alt: true });
  assert.equal(prevented, 1);
  assert.deepEqual(win.webContents.devtoolsConfig, { mode: "detach" });
  const previous = electron.Menu.getApplicationMenu();
  host.installMenu();
  const menu = electron.Menu.getApplicationMenu();
  const tools = menu.template.find(item => item.label === "Tools").submenu;
  assert.equal(tools[0].accelerator, "CmdOrCtrl+Shift+T");
  electron.BrowserWindow.focusedWindow = win;
  tools[0].click();
  assert.deepEqual(win.calls.at(-1), ["send", "maclauncher:tools:toggle"]);
  electron.BrowserWindow.focusedWindow = { webContents: { id: -1 } };
  const count = win.calls.length;
  tools[1].click();
  assert.equal(win.calls.length, count);
  await host.dispose();
  assert.equal(electron.Menu.getApplicationMenu(), previous);
});

test("the game's menu is built again once its name applies, so About, Hide and Quit carry it", { skip: denied('loopback') }, async t => {
  const order = [];
  const { host, entry, electron } = fixture(t, { hooks: { platform: "darwin",
    applyDockIdentity: async value => { order.push(`identity ${value.name}`); } } });
  const original = electron.Menu.getApplicationMenu(), build = electron.Menu.buildFromTemplate;
  electron.Menu.buildFromTemplate = template => { order.push("menu"); return build(template); };
  host.installMenu();
  const first = electron.Menu.getApplicationMenu();
  await host.createGameWindow(entry);
  assert.deepEqual(order, ["menu", "identity Sample Game", "menu"]);
  assert.notEqual(electron.Menu.getApplicationMenu(), first);
  assert.ok(electron.Menu.getApplicationMenu().template.some(item => item.role === "appMenu"));
  await host.dispose();
  assert.equal(electron.Menu.getApplicationMenu(), original, "Dispose restores the menu from before the host's first menu");
});

test("standalone bootstrap requires a game and launches through core without persisting the entry", async () => {
  assert.throws(() => parseArguments(["--runtime=electron"]), /game is required/);
  assert.deepEqual(parseArguments(["--game=/tmp/Game #?", "--runtime=electron", "--user-data=/tmp/data"]),
    { gamePath: "/tmp/Game #?", runtimeId: "electron", userDataDir: "/tmp/data" });
  const fake = fakeElectron();
  const entry = { gameId: "stored", gamePath: "/tmp/game" }, settings = { modules: {} };
  const calls = [];
  const launcher = {
    loadSettings: () => settings,
    resolveEntry: async (...args) => { calls.push(["resolve", ...args]); return entry; },
    getLaunchContext: () => ({ settings }),
    launchEntry: async (value, options) => {
      calls.push(["launch", value, options]);
      return launchHosted(value, options.runtimeId, { settings });
    }
  };
  let launchHosted;
  const host = {
    installIpc: () => calls.push(["ipc"]), installMenu: () => calls.push(["menu"]),
    dispose: async () => calls.push(["dispose"]),
    createGameWindow: async (...args) => { calls.push(["window", ...args]); return { win: {} }; }
  };
  const result = await runElectronGame({
    argv: ["--game=/tmp/game", "--runtime=electron", "--user-data=/tmp/user-data",
      `--maclauncher-game-arguments=${Buffer.from(JSON.stringify(["--windowed", "A name", ""])).toString("base64")}`],
    electron: fake.electron, logger: quietLogger,
    createLauncher: options => { launchHosted = options.launchHosted; assert.equal(options.userDataDir, "/tmp/user-data"); return launcher; },
    createElectronGameHost: options => { assert.equal(options.electron, fake.electron); return host; }
  });
  assert.equal(result.entry, entry);
  assert.deepEqual(calls.find(call => call[0] === "resolve"), ["resolve", "/tmp/game", { runtimeId: "electron", persist: false }]);
  assert.deepEqual(calls.find(call => call[0] === "launch"), ["launch", entry, { runtimeId: "electron", settings, gameArguments: ["--windowed", "A name", ""] }]);
  assert.deepEqual(calls.find(call => call[0] === "window"), ["window", entry, { runtimeId: "electron", context: { settings } }]);
  fake.electron.app.emit("before-quit");
  assert.deepEqual(calls.at(-1), ["dispose"]);
});

test("standalone bootstrap disposes IPC and windows after core launch errors", async () => {
  const fake = fakeElectron();
  let disposed = 0;
  await assert.rejects(runElectronGame({
    argv: ["--game=/tmp/game"], electron: fake.electron,
    createLauncher: () => ({ loadSettings: () => ({}), resolveEntry: async () => { throw new Error("Detection failed"); } }),
    createElectronGameHost: () => ({ installIpc() {}, installMenu() {}, dispose: async () => { disposed++; } })
  }), /Detection failed/);
  assert.equal(disposed, 1);
  assert.equal(fake.electron.app.listenerCount("window-all-closed"), 0);
  assert.equal(fake.electron.app.listenerCount("before-quit"), 0);
});

test("the packaged bootstrap route starts the runtime module when it is required", () => {
  const bootstrapPath = require.resolve("../src/main/bootstrap");
  const result = spawnSync(process.execPath, ["-e", `
    const { EventEmitter } = require('node:events');
    const Module = require('node:module');
    const original = Module._load;
    const app = new EventEmitter();
    Object.assign(app, { setName() {}, setPath() {}, getPath: () => '/tmp',
      whenReady: async () => {}, quit() {}, exit: code => process.exit(code),
      commandLine: { appendSwitch() {} } });
    let launchHosted;
    Module._load = function(id, ...args) {
      if (id === 'electron') return { app };
      if (id === './main') throw new Error('Launcher UI must not initialize');
      if (id === '../core/launcher') return { createLauncher: options => {
        launchHosted = options.launchHosted;
        return { loadSettings: () => ({}), resolveEntry: async (_path, options) => {
          if (options.persist !== false) throw new Error('Runtime persisted entry');
          return { name: 'Game' };
        }, getLaunchContext: () => ({}), launchEntry: async entry => launchHosted(entry, 'electron', {}) };
      } };
      if (id === '../modules/shared/web/runtime/electron-host') return { createElectronGameHost: () => ({
        installIpc() {}, installMenu() {}, dispose: async () => {},
        createGameWindow: async () => { process.stdout.write('HOST_STARTED'); return { win: {} }; }
      }) };
      return original.call(this, id, ...args);
    };
    process.argv.push('--maclauncher-runtime-host', '--game=/tmp/game', '--runtime=electron');
    require(${JSON.stringify(bootstrapPath)});
  `], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "HOST_STARTED");
});

const { preferredPort } = require("../src/core/static-server");
const { createPromptDialogs } = require("../src/modules/shared/web/runtime/prompt-dialog");
const PROMPT = "maclauncher:dialog:prompt";
const promptWindow = (windows, parent) => windows.filter(win => win.config.parent === parent).at(-1);
const decodedPage = win => decodeURIComponent(win.url.slice(win.url.indexOf(",") + 1));

test("window.prompt opens a sandboxed modal sheet of the game window and returns the entered text", { skip: denied('loopback') }, async t => {
  const { host, entry, electron, windows, sessions } = fixture(t, { hooks: { platform: "darwin" } });
  host.installIpc();
  const { win } = await host.createGameWindow(entry);
  const event = { sender: win.webContents };
  electron.ipcMain.emit(PROMPT, event, "Name <the> \"hero\"?", "Ralph & co");
  await settle();
  const modal = promptWindow(windows, win);
  assert.ok(modal, "a prompt window is created for the game window");
  assert.equal(Object.hasOwn(event, "returnValue"), false, "the game page stays blocked until the dialog closes");
  assert.equal(modal.config.modal, true);
  assert.equal(modal.config.show, false);
  const prefs = modal.config.webPreferences;
  assert.deepEqual([prefs.nodeIntegration, prefs.contextIsolation, prefs.sandbox, prefs.devTools], [false, true, true, false]);
  assert.equal(prefs.preload, path.resolve(__dirname, "../src/modules/shared/web/preload/prompt-dialog.js"));
  assert.equal(prefs.session, sessions.get("maclauncher-prompt-dialog"));
  assert.deepEqual(requestPolicy(prefs.session, "https://example.com/"), { cancel: true });
  const page = decodedPage(modal);
  assert.match(modal.url, /^data:text\/html;charset=utf-8,/);
  assert.match(page, /Content-Security-Policy" content="default-src 'none'; style-src 'sha256-[^']+'; script-src 'sha256-[^']+'/);
  assert.ok(page.includes("<h1>Sample Game</h1>"), "the dialog names the game");
  assert.ok(page.includes("Name &lt;the&gt; &quot;hero&quot;?"));
  assert.ok(page.includes('value="Ralph &amp; co"'));
  modal.webContents.ipc.emit("maclauncher:prompt:ready", {}, 131.2);
  assert.deepEqual(modal.calls.slice(-2), [["contentSize", 420, 132], ["show"]]);
  modal.webContents.ipc.emit("maclauncher:prompt:submit", {}, "Alice");
  await settle();
  assert.equal(event.returnValue, "Alice");
  assert.equal(modal.isDestroyed(), true);
  assert.deepEqual(win.calls.at(-1), ["focus"], "focus returns to the game");
  assert.equal(win.webContents.focused, 1);
});

test("a cancelled, closed or failed prompt returns null and never leaves the game blocked", { skip: denied('loopback') }, async t => {
  const loads = { fail: false };
  const { host, entry, electron, windows } = fixture(t, { hooks: { platform: "linux" }, fakeOptions: {
    loadURL: async win => { if (win.config.parent && loads.fail) throw new Error("dialog failed to load"); }
  } });
  host.installIpc();
  const { win } = await host.createGameWindow(entry);
  const ask = (sender = win.webContents) => { const event = { sender }; electron.ipcMain.emit(PROMPT, event, "Question", ""); return event; };

  const cancelled = ask(); await settle();
  promptWindow(windows, win).webContents.ipc.emit("maclauncher:prompt:ready", {}, 100);
  assert.ok(promptWindow(windows, win).calls.some(call => call[0] === "position"), "elsewhere the dialog is centered over the game");
  promptWindow(windows, win).webContents.ipc.emit("maclauncher:prompt:cancel", {});
  await settle(); assert.equal(cancelled.returnValue, null);

  const closedByControl = ask(); await settle();
  const second = ask(); await settle();
  assert.equal(second.returnValue, null, "one prompt at a time per game window");
  promptWindow(windows, win).close();
  await settle(); assert.equal(closedByControl.returnValue, null);

  const failedFrame = ask(); await settle();
  promptWindow(windows, win).webContents.emit("did-fail-load", {}, -2, "failed", "data:", true);
  await settle(); assert.equal(failedFrame.returnValue, null);

  const crashed = ask(); await settle();
  promptWindow(windows, win).webContents.emit("render-process-gone", {}, { reason: "crashed" });
  await settle(); assert.equal(crashed.returnValue, null);

  loads.fail = true;
  const failedLoad = ask(); await settle(); await settle();
  assert.equal(failedLoad.returnValue, null);
  loads.fail = false;

  const unowned = ask({ id: 999 });
  assert.equal(unowned.returnValue, null);

  const gameClosed = ask(); await settle();
  const modal = promptWindow(windows, win);
  win.destroy();
  await settle();
  assert.equal(gameClosed.returnValue, null);
  assert.equal(modal.isDestroyed(), true);
});

test("a prompt dialog that never reports ready closes with null", async () => {
  const fake = fakeElectron();
  const parent = new fake.electron.BrowserWindow({ width: 800, height: 600 });
  const prompts = createPromptDialogs({ BrowserWindow: fake.electron.BrowserWindow, session: fake.electron.session,
    logger: quietLogger, loadTimeoutMs: 5 });
  const answer = await prompts.show(parent, "Never shown", "x");
  assert.equal(answer, null);
  assert.equal(fake.windows[1].isDestroyed(), true);
  assert.equal(await prompts.show(parent, "Again", ""), null, "a finished prompt frees the game window for the next one");
});

test("NW.js close requests go to the page while it listens; close(true), navigation and a hung page end that", { skip: denied('loopback') }, async t => {
  const { host, entry, electron } = fixture(t);
  host.installIpc();
  const { win } = await host.createGameWindow(entry);
  const sender = { sender: win.webContents };
  electron.ipcMain.emit("maclauncher:window:interceptClose", sender, true);
  win.close();
  assert.equal(win.isDestroyed(), false);
  assert.deepEqual(win.calls.at(-1), ["send", "maclauncher:window:closeRequested"]);
  win.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
  win.close();
  assert.equal(win.isDestroyed(), false, "an in-page navigation keeps the listener");
  win.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  electron.ipcMain.emit("maclauncher:window:interceptClose", sender, true);
  win.close();
  assert.equal(win.isDestroyed(), false, "the new page registered its own listener");
  const other = await host.createGameWindow(entry);
  const otherSender = { sender: other.win.webContents };
  electron.ipcMain.emit("maclauncher:window:interceptClose", otherSender, true);
  other.win.webContents.emit("unresponsive");
  other.win.close();
  assert.equal(other.win.isDestroyed(), true, "a hung page cannot keep its window open");
  win.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  win.close();
  assert.equal(win.isDestroyed(), true, "a new page has no listener until it registers one");
  const third = await host.createGameWindow(entry);
  electron.ipcMain.emit("maclauncher:window:interceptClose", { sender: third.win.webContents }, true);
  electron.ipcMain.emit("maclauncher:debug:closeWindow", { sender: third.win.webContents }, true);
  assert.equal(third.win.isDestroyed(), true);
});

test("NW.js clipboard requests use Electron's promise clipboard of ClipboardItems from Electron 44", { skip: denied('loopback') }, async t => {
  const f = fixture(t);
  // Electron 44 and later: no readHTML, readRTF, readImage or availableFormats.
  let entries = [];
  class ClipboardItem {
    constructor(items) { this.items = items; this.types = Object.keys(items); }
    async getType(type) {
      if (!this.types.includes(type)) throw new Error("missing " + type);
      const value = await this.items[type];
      return typeof value === "string" ? new Blob([value], { type }) : value;
    }
  }
  const writes = [];
  f.electron.ClipboardItem = ClipboardItem;
  f.electron.clipboard = {
    readText: async () => { const item = entries.find(entry => entry.types.includes("text/plain")); return item ? await (await item.getType("text/plain")).text() : ""; },
    writeText: async text => { entries = [new ClipboardItem({ "text/plain": text })]; },
    read: async () => entries,
    write: async items => { writes.push(items); entries = items; },
    has: async mime => entries.some(entry => entry.types.includes(mime)),
    clear: () => { entries = []; }
  };
  f.host.installIpc();
  const { win } = await f.host.createGameWindow(f.entry, { runtimeSettings: { enableProtections: false } });
  const request = async (channel, ...args) => {
    const event = { sender: win.webContents };
    f.electron.ipcMain.emit(channel, event, ...args);
    for (let i = 0; i < 10 && !Object.hasOwn(event, "returnValue"); i++) await settle();
    return event.returnValue;
  };
  entries = [new ClipboardItem({ "text/plain": "copied", "text/html": "<b>x</b>", "text/rtf": "{\\rtf1 x}" })];
  assert.equal(await request("maclauncher:clipboard:read", "text"), "copied");
  assert.equal(await request("maclauncher:clipboard:read", "html"), "<b>x</b>");
  assert.equal(await request("maclauncher:clipboard:read", "rtf"), "{\\rtf1 x}");
  assert.equal(await request("maclauncher:clipboard:read", "png"), null);
  assert.deepEqual(await request("maclauncher:clipboard:availableTypes"), ["text", "html", "rtf"]);

  assert.equal(await request("maclauncher:clipboard:write", [{ type: "text", data: "hello" }, { type: "html", data: "<i>h</i>" },
    { type: "png", data: "data:image/png;base64,AA==" }]), true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].length, 1, "one ClipboardItem holds every format, written at once");
  assert.ok(writes[0][0] instanceof ClipboardItem);
  assert.deepEqual(writes[0][0].types, ["text/plain", "text/html", "image/png"]);
  assert.equal(await request("maclauncher:clipboard:read", "text"), "hello");
  const png = Buffer.from("png:data:image/png;base64,AA==");
  assert.equal(await request("maclauncher:clipboard:read", "png", true), png.toString("base64"));
  assert.equal(await request("maclauncher:clipboard:read", "png"), "data:image/png;base64," + png.toString("base64"));
  assert.match(await request("maclauncher:clipboard:read", "jpeg"), /^data:image\/jpeg;base64,/, "a PNG on the clipboard is converted for a JPEG request");
  assert.deepEqual(await request("maclauncher:clipboard:availableTypes"), ["text", "html", "png", "jpeg"]);
  assert.equal(await request("maclauncher:clipboard:write", [{ type: "unknown", data: "x" }]), false);
  assert.equal(writes.length, 1, "nothing is written for formats outside the list");

  // A clipboard call that never settles releases the page with null.
  const pending = { sender: win.webContents };
  f.electron.clipboard.read = () => new Promise(() => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  f.electron.ipcMain.emit("maclauncher:clipboard:read", pending, "html");
  await settle();
  assert.equal(Object.hasOwn(pending, "returnValue"), false);
  t.mock.timers.tick(5000);
  assert.equal(pending.returnValue, null);
  t.mock.timers.reset();
});

test("NW.js window, shell, clipboard and screen requests reach only the owned game window", { skip: denied('loopback') }, async t => {
  const f = fixture(t);
  f.host.installIpc();
  const protectedGame = await f.host.createGameWindow(f.entry);
  const { win } = await f.host.createGameWindow(f.entry, { runtimeSettings: { enableProtections: false } });
  const request = (channel, ...args) => { const event = { sender: win.webContents }; f.electron.ipcMain.emit(channel, event, ...args); return event.returnValue; };
  const unowned = { sender: { id: win.webContents.id } };
  f.electron.ipcMain.emit("maclauncher:window:getState", unowned);
  assert.equal(unowned.returnValue, null);
  win.wc.devtools = true;
  assert.deepEqual(request("maclauncher:window:getState"), { fullScreen: false, kiosk: false, alwaysOnTop: false,
    maximized: false, minimized: false, visible: true, focused: true, devToolsOpen: true });
  request("maclauncher:debug:closeDevTools");
  request("maclauncher:window:setKiosk", true); request("maclauncher:window:toggleKiosk");
  request("maclauncher:window:blur"); request("maclauncher:window:unmaximize"); request("maclauncher:window:center");
  request("maclauncher:window:setMinimumSize", 320.4, 240); request("maclauncher:window:setMinimumSize", "bad", 240);
  request("maclauncher:window:requestAttention", true); request("maclauncher:window:setProgressBar", "bad");
  request("maclauncher:window:setBadgeLabel", "2");
  assert.equal(win.wc.devtools, false);
  assert.deepEqual(win.calls, [["kiosk", true], ["kiosk", false], ["blur"], ["unmaximize"], ["center"],
    ["minimumSize", 320, 240], ["flash", true], ["progress", -1]]);
  assert.deepEqual(f.badges, ["2"]);

  // Clipboard replies wait for the clipboard call before the page continues.
  const requestLater = async (channel, ...args) => {
    const event = { sender: win.webContents };
    f.electron.ipcMain.emit(channel, event, ...args);
    for (let i = 0; i < 5 && !Object.hasOwn(event, "returnValue"); i++) await settle();
    return event.returnValue;
  };
  f.clipboardData.text = "copied";
  f.clipboardData.html = "<b>x</b>";
  assert.equal(await requestLater("maclauncher:clipboard:read", "text"), "copied");
  assert.equal(await requestLater("maclauncher:clipboard:read", "html"), "<b>x</b>");
  assert.equal(await requestLater("maclauncher:clipboard:read", "png"), null);
  assert.deepEqual(await requestLater("maclauncher:clipboard:availableTypes"), ["text", "html"]);
  assert.equal(await requestLater("maclauncher:clipboard:write", [{ type: "text", data: "hello" }, { type: "png", data: "data:image/png;base64,AA==" }]), true);
  assert.equal(f.clipboardData.text, "hello");
  assert.equal(await requestLater("maclauncher:clipboard:read", "png", true), Buffer.from("png:data:image/png;base64,AA==").toString("base64"));
  assert.match(await requestLater("maclauncher:clipboard:read", "jpeg"), /^data:image\/jpeg;base64,/);
  assert.equal(await requestLater("maclauncher:clipboard:write", [{ type: "unknown", data: "x" }]), false);
  assert.equal(request("maclauncher:clipboard:clear"), true);
  assert.equal(f.clipboardData.text, "");
  assert.deepEqual(request("maclauncher:screen:getAll"), [{ id: 7, bounds: { x: 0, y: 0, width: 1512, height: 982 },
    work_area: { x: 0, y: 32, width: 1512, height: 950 }, scaleFactor: 2, isBuiltIn: true, rotation: 0, touchSupport: 0 }]);

  assert.equal(request("maclauncher:shell:openExternal", "https://example.com/"), true);
  assert.equal(request("maclauncher:shell:openExternal", "javascript:alert(1)"), false);
  const blocked = { sender: protectedGame.win.webContents };
  f.electron.ipcMain.emit("maclauncher:shell:openExternal", blocked, "https://blocked.example/");
  assert.equal(blocked.returnValue, false, "a game without network access opens no external page");
  f.host.policies.set(protectedGame.win.webContents.id, { allowExternal: true, enableProtections: true });
  const protectedFile = { sender: protectedGame.win.webContents };
  f.electron.ipcMain.emit("maclauncher:shell:openExternal", protectedFile, "file:///Applications/Tool.app");
  assert.equal(protectedFile.returnValue, false, "Block child processes also blocks file addresses");
  assert.equal(request("maclauncher:shell:openItem", "/tmp/readme.txt"), true);
  assert.equal(request("maclauncher:shell:openItem", "relative.txt"), false);
  const protectedItem = { sender: protectedGame.win.webContents };
  f.electron.ipcMain.emit("maclauncher:shell:openItem", protectedItem, "/tmp/tool.command");
  assert.equal(protectedItem.returnValue, false, "Block child processes also blocks opening files");
  assert.equal(request("maclauncher:shell:showItemInFolder", "/tmp/save/file1.rpgsave"), true);
  request("maclauncher:app:clearCache");
  request("maclauncher:window:capturePage", 4, "png");
  await settle();
  assert.deepEqual(f.externalUrls, ["https://example.com/"]);
  assert.deepEqual(f.opened, ["/tmp/readme.txt"]);
  assert.deepEqual(f.revealed, ["/tmp/save/file1.rpgsave"]);
  assert.equal(win.wc.cacheCleared, true);
  assert.deepEqual(win.calls.at(-1), ["send", "maclauncher:window:capturePageResult", 4, Buffer.from("png")]);
  win.emit("enter-full-screen");
  assert.deepEqual(win.calls.at(-1), ["send", "maclauncher:window:event", "enter-fullscreen"]);
});

test("window.open keeps the game's pages in a sandboxed window that closes with the game and sends other sites to the browser", { skip: denied('loopback') }, async t => {
  const f = fixture(t);
  const protectedGame = await f.host.createGameWindow(f.entry);
  const handler = protectedGame.win.webContents.windowOpenHandler;
  const local = handler({ url: `${protectedGame.origin}/help.html` });
  assert.equal(local.action, "allow");
  assert.deepEqual(local.overrideBrowserWindowOptions.webPreferences, { nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: false });
  assert.deepEqual(handler({ url: "https://example.com/" }), { action: "deny" });
  assert.deepEqual(handler({ url: "file:///etc/hosts" }), { action: "deny" });
  const child = new f.electron.BrowserWindow({ width: 900, height: 700 });
  protectedGame.win.webContents.emit("did-create-window", child);
  assert.equal(child.webContents.rtcPolicy, "disable_non_proxied_udp", "the child follows the game's network isolation");
  assert.deepEqual(child.webContents.windowOpenHandler({ url: `${protectedGame.origin}/more.html` }), { action: "deny" });
  protectedGame.win.close();
  assert.equal(child.isDestroyed(), true);
  const online = await f.host.createGameWindow(f.entry, { runtimeSettings: { enableProtections: false } });
  assert.deepEqual(online.win.webContents.windowOpenHandler({ url: "https://example.com/news" }), { action: "deny" });
  await settle();
  assert.deepEqual(f.externalUrls, ["https://example.com/news"]);
});

test("a hosted game keeps its origin across launches and receives its profile directory as App.dataPath", async t => {
  const f = fixture(t);
  const { win, origin } = await f.host.createGameWindow(f.entry);
  assert.equal(f.servers[0].options.port, preferredPort("game-1"));
  assert.equal(origin, `http://127.0.0.1:${f.servers[0].port}`);
  assert.equal(preloadValue(win, "app-data-dir"), require("../src/modules/shared/game-data").resolveGamePartitionDir(f.userDataDir, "game-1"));
});

test("the launcher's in-process game host uses the host's game IPC rather than copies of it", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.match(source, /electronGameHost\.installIpc\(\)/);
  assert.doesNotMatch(source, /ipcMain\.on\("maclauncher:(window|debug|shell):/);
});
