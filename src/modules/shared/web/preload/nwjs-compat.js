const fs = require("node:fs");
const path = require("node:path");

// Legacy NW.js exports retain their browser script context in the Electron
// game process. Node modules loaded with require keep their own CommonJS scope.
function prepareBrowserGlobals(target = globalThis) {
  try { target.module = undefined; } catch {}
  try { target.exports = undefined; } catch {}
}

function createEmitter(owner, { onFirst, onLast } = {}) {
  const listeners = new Map();
  const add = (event, callback, once) => {
    if (typeof callback !== "function") return owner;
    const name = String(event);
    const list = listeners.get(name) || [];
    if (!list.length) onFirst?.(name);
    list.push({ callback, once });
    listeners.set(name, list);
    return owner;
  };
  const remove = (event, callback) => {
    const name = String(event);
    const list = listeners.get(name);
    if (!list) return owner;
    const index = list.findIndex(item => item.callback === callback);
    if (index >= 0) list.splice(index, 1);
    if (!list.length) { listeners.delete(name); onLast?.(name); }
    return owner;
  };
  return {
    on: (event, callback) => add(event, callback, false),
    addListener: (event, callback) => add(event, callback, false),
    once: (event, callback) => add(event, callback, true),
    removeListener: remove,
    off: remove,
    removeAllListeners: event => {
      for (const name of event === undefined ? [...listeners.keys()] : [String(event)]) {
        if (listeners.delete(name)) onLast?.(name);
      }
      return owner;
    },
    listeners: event => (listeners.get(String(event)) || []).map(item => item.callback),
    listenerCount: event => (listeners.get(String(event)) || []).length,
    emit: (event, ...args) => {
      const list = listeners.get(String(event));
      if (!list?.length) return false;
      for (const item of [...list]) {
        if (item.once) remove(event, item.callback);
        try { item.callback.apply(owner, args); } catch (error) { console.error(error); }
      }
      return true;
    }
  };
}

// Defines the members on object, keeping its getters and setters.
function define(object, members) {
  Object.defineProperties(object, Object.getOwnPropertyDescriptors(members));
  return object;
}

function withEvents(object, hooks) {
  return define(object, createEmitter(object, hooks));
}

const EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const CLIPBOARD_TYPES = new Set(["text", "html", "rtf", "png", "jpeg"]);

function setupNwjsCompatibility(context, target = globalThis) {
  const ipc = context.ipcRenderer;
  const config = context.config || {};
  const nodeProcess = context.process || target.process;
  const send = (channel, ...args) => ipc.send(channel, ...args);
  const query = (channel, fallback, ...args) => {
    try {
      const value = ipc.sendSync(channel, ...args);
      return value === undefined || value === null ? fallback : value;
    } catch { return fallback; }
  };
  const reported = new Set();
  // Features that the hosted window cannot provide do nothing and are logged once each.
  const unsupported = (name, result) => {
    if (!reported.has(name)) {
      reported.add(name);
      try { console.warn(`[MacLauncher] nw ${name} is not available in MacLauncher's Electron and has no effect.`); } catch {}
    }
    return result;
  };
  const windowState = () => query("maclauncher:window:getState", {});
  const number = value => { const n = Number(value); return Number.isFinite(n) ? n : null; };
  const reload = () => {
    try { target.__maclauncher_reloading = true; } catch {}
    send("maclauncher:game:reload");
  };
  const openExternal = url => {
    if (typeof url !== "string") return;
    send("maclauncher:shell:openExternal", url);
  };

  // DOM-backed and host-forwarded window events. "close" follows NW.js: with a
  // listener registered, a close request reaches the listeners instead of
  // closing the window, and close(true) closes it.
  const domEvents = { focus: "focus", blur: "blur", resize: "resize", loaded: "load" };
  const wiredDom = new Set();
  let hostEventsWired = false;
  const gameWindow = {};
  const wireEvent = name => {
    if (name === "close") {
      send("maclauncher:window:interceptClose", true);
      return;
    }
    const domName = domEvents[name];
    if (domName && !wiredDom.has(domName)) {
      wiredDom.add(domName);
      target.addEventListener?.(domName, () => {
        if (name === "resize") emitter.emit("resize", target.outerWidth, target.outerHeight);
        else emitter.emit(name);
      });
    }
    if (!domName && !hostEventsWired) {
      hostEventsWired = true;
      ipc.on?.("maclauncher:window:event", (_event, eventName, ...args) => emitter.emit(String(eventName), ...args));
    }
  };
  const emitter = createEmitter(gameWindow, {
    onFirst: wireEvent,
    onLast: name => { if (name === "close") send("maclauncher:window:interceptClose", false); }
  });
  ipc.on?.("maclauncher:window:closeRequested", () => {
    // A request that arrives after the last listener left closes the window.
    if (!emitter.emit("close")) send("maclauncher:debug:closeWindow", true);
  });

  const captures = new Map();
  let captureId = 0;
  let captureWired = false;
  const capturePage = (callback, options) => {
    const settings = typeof options === "string" ? { format: options } : options || {};
    const format = settings.format === "png" ? "png" : "jpeg";
    const datatype = ["raw", "buffer", "datauri"].includes(settings.datatype) ? settings.datatype : "datauri";
    if (!captureWired) {
      captureWired = true;
      ipc.on?.("maclauncher:window:capturePageResult", (_event, id, bytes) => {
        const pending = captures.get(id);
        if (!pending) return;
        captures.delete(id);
        if (!bytes) return;
        const buffer = Buffer.from(bytes);
        const base64 = buffer.toString("base64");
        const data = pending.datatype === "buffer" ? buffer
          : pending.datatype === "raw" ? base64 : `data:image/${pending.format};base64,${base64}`;
        try { pending.callback?.(data); } catch (error) { console.error(error); }
        emitter.emit("capturepagedone", data);
      });
    }
    const id = ++captureId;
    captures.set(id, { callback: typeof callback === "function" ? callback : null, format, datatype });
    send("maclauncher:window:capturePage", id, format);
  };

  let menu = null;
  define(gameWindow, {
    get window() { return target; },
    get x() { return number(target.screenX) ?? 0; },
    set x(value) { gameWindow.moveTo(value, gameWindow.y); },
    get y() { return number(target.screenY) ?? 0; },
    set y(value) { gameWindow.moveTo(gameWindow.x, value); },
    get width() { return number(target.outerWidth) ?? 0; },
    set width(value) { gameWindow.resizeTo(value, gameWindow.height); },
    get height() { return number(target.outerHeight) ?? 0; },
    set height(value) { gameWindow.resizeTo(gameWindow.width, value); },
    get title() { return String(target.document?.title ?? ""); },
    set title(value) { try { target.document.title = String(value); } catch {} },
    // The host keeps its own application menu; a menu assigned here is kept but not shown.
    get menu() { return menu; },
    set menu(value) { menu = value ?? null; },
    get isFullscreen() { return windowState().fullScreen === true; },
    get isKioskMode() { return windowState().kiosk === true; },
    get isAlwaysOnTop() { return windowState().alwaysOnTop === true; },
    get isTransparent() { return false; },
    get zoomLevel() { try { return number(context.webFrame?.getZoomLevel?.()) ?? 0; } catch { return 0; } },
    set zoomLevel(value) {
      const level = number(value);
      if (level == null) return;
      try { context.webFrame?.setZoomLevel?.(level); emitter.emit("zoom", level); } catch {}
    },
    showDevTools: () => send("maclauncher:debug:openDevTools"),
    closeDevTools: () => send("maclauncher:debug:closeDevTools"),
    isDevToolsOpen: () => windowState().devToolsOpen === true,
    focus: () => send("maclauncher:debug:focusWindow"),
    blur: () => send("maclauncher:window:blur"),
    show: value => send(value === false ? "maclauncher:window:hide" : "maclauncher:window:show"),
    hide: () => send("maclauncher:window:hide"),
    maximize: () => send("maclauncher:window:maximize"),
    unmaximize: () => send("maclauncher:window:unmaximize"),
    minimize: () => send("maclauncher:window:minimize"),
    restore: () => send("maclauncher:window:restore"),
    enterFullscreen: () => send("maclauncher:window:setFullScreen", true),
    leaveFullscreen: () => send("maclauncher:window:setFullScreen", false),
    toggleFullscreen: () => send("maclauncher:window:toggleFullScreen"),
    enterKioskMode: () => send("maclauncher:window:setKiosk", true),
    leaveKioskMode: () => send("maclauncher:window:setKiosk", false),
    toggleKioskMode: () => send("maclauncher:window:toggleKiosk"),
    close: force => (force === true ? send("maclauncher:debug:closeWindow", true) : send("maclauncher:debug:closeWindow")),
    reload,
    reloadIgnoringCache: reload,
    reloadDev: reload,
    moveTo: (x, y) => send("maclauncher:window:moveTo", Number(x), Number(y)),
    moveBy: (dx, dy) => send("maclauncher:window:moveTo", gameWindow.x + (Number(dx) || 0), gameWindow.y + (Number(dy) || 0)),
    resizeTo: (width, height) => send("maclauncher:window:resizeTo", Number(width), Number(height), { mode: "outer" }),
    resizeBy: (dw, dh) => send("maclauncher:window:resizeTo", gameWindow.width + (Number(dw) || 0),
      gameWindow.height + (Number(dh) || 0), { mode: "outer" }),
    setInnerWidth: width => send("maclauncher:window:resizeTo", Number(width), number(target.innerHeight) ?? 0, { mode: "content" }),
    setInnerHeight: height => send("maclauncher:window:resizeTo", number(target.innerWidth) ?? 0, Number(height), { mode: "content" }),
    setMinimumSize: (width, height) => send("maclauncher:window:setMinimumSize", Number(width), Number(height)),
    setMaximumSize: (width, height) => send("maclauncher:window:setMaximumSize", Number(width), Number(height)),
    setAlwaysOnTop: value => send("maclauncher:window:setAlwaysOnTop", Boolean(value)),
    setResizable: value => send("maclauncher:window:setResizable", Boolean(value)),
    setVisibleOnAllWorkspaces: value => send("maclauncher:window:setVisibleOnAllWorkspaces", Boolean(value)),
    canSetVisibleOnAllWorkspaces: () => true,
    setPosition: position => {
      if (position === "center" || position === "mouse") send("maclauncher:window:center");
    },
    requestAttention: value => send("maclauncher:window:requestAttention", value === true || Number(value) > 0),
    setProgressBar: value => send("maclauncher:window:setProgressBar", Number(value)),
    setBadgeLabel: value => send("maclauncher:window:setBadgeLabel", value == null ? "" : String(value)),
    capturePage,
    print: () => { try { target.print?.(); } catch {} },
    eval: (frame, script) => {
      const scope = frame?.contentWindow || target;
      return scope.eval(String(script));
    },
    setShowInTaskbar: () => unsupported("Window.setShowInTaskbar"),
    setShadow: () => unsupported("Window.setShadow"),
    setTransparent: () => unsupported("Window.setTransparent"),
    getPrinters: callback => { unsupported("Window.getPrinters"); if (typeof callback === "function") callback([]); },
    captureScreenshot: () => unsupported("Window.captureScreenshot"),
    evalNWBin: () => unsupported("Window.evalNWBin"),
    evalNWBinModule: () => unsupported("Window.evalNWBinModule"),
    ...emitter
  });

  const app = withEvents({});
  define(app, {
    argv: [...(config.gameArguments || [])],
    fullArgv: [...(config.gameArguments || [])],
    filteredArgv: [],
    manifest: config.manifest || null,
    get startPath() { return config.contentRootDir || config.gameDir || nodeProcess?.cwd?.() || ""; },
    // NW.js keeps its browser profile in dataPath; the hosted game's profile is
    // its storage partition in the game's launcher data.
    get dataPath() {
      const dir = config.appDataDir || "";
      if (dir) try { fs.mkdirSync(dir, { recursive: true }); } catch {}
      return dir;
    },
    quit: () => { if (!target.__maclauncher_reloading) send("maclauncher:debug:closeWindow", true); },
    closeAllWindows: () => send("maclauncher:debug:closeWindow"),
    clearCache: () => send("maclauncher:app:clearCache"),
    clearAppCache: () => {},
    getProxyForURL: () => "DIRECT",
    setProxyConfig: () => unsupported("App.setProxyConfig"),
    setCrashDumpDir: () => {},
    crashBrowser: () => unsupported("App.crashBrowser"),
    crashRenderer: () => unsupported("App.crashRenderer"),
    addOriginAccessWhitelistEntry: () => unsupported("App.addOriginAccessWhitelistEntry"),
    removeOriginAccessWhitelistEntry: () => unsupported("App.removeOriginAccessWhitelistEntry"),
    registerGlobalHotKey: () => unsupported("App.registerGlobalHotKey"),
    unregisterGlobalHotKey: () => unsupported("App.unregisterGlobalHotKey"),
    enableComponent: (_component, callback) => { unsupported("App.enableComponent"); if (typeof callback === "function") callback(""); },
    updateComponent: (_component, callback) => { unsupported("App.updateComponent"); if (typeof callback === "function") callback(false); }
  });

  const clipboardItems = (data, type, raw) => Array.isArray(data)
    ? data.filter(item => item && typeof item === "object").map(item => ({ type: item.type ?? "text", data: item.data, raw: item.raw === true }))
    : [{ type: type ?? "text", data, raw: raw === true }];
  const clipboard = {
    get: (type = "text", raw = false) => {
      if (Array.isArray(type)) {
        return type.map(item => ({ type: item?.type ?? "text", data: clipboard.get(item?.type ?? "text", item?.raw === true) }));
      }
      const name = String(type);
      if (!CLIPBOARD_TYPES.has(name)) return unsupported(`Clipboard type ${name}`, null);
      const value = query("maclauncher:clipboard:read", null, name, raw === true);
      return typeof value === "string" ? value : name === "text" ? "" : null;
    },
    set: (data, type, raw) => {
      const items = clipboardItems(data, type, raw).filter(item => CLIPBOARD_TYPES.has(String(item.type)));
      if (items.length) query("maclauncher:clipboard:write", false, items.map(item => ({ ...item, type: String(item.type),
        data: item.data == null ? "" : String(item.data) })));
    },
    clear: () => { query("maclauncher:clipboard:clear", false); },
    readAvailableTypes: () => {
      const types = query("maclauncher:clipboard:availableTypes", []);
      return Array.isArray(types) ? types : [];
    }
  };

  const Screen = withEvents({});
  define(Screen, {
    Init: () => Screen,
    get screens() {
      const screens = query("maclauncher:screen:getAll", []);
      return Array.isArray(screens) ? screens : [];
    },
    chooseDesktopMedia: (_sources, callback) => {
      unsupported("Screen.chooseDesktopMedia");
      if (typeof callback === "function") callback(false);
      return false;
    },
    DesktopCaptureMonitor: withEvents({
      started: false, start: () => unsupported("Screen.DesktopCaptureMonitor"), stop: () => {}, registerStream: () => ""
    })
  });

  class Menu {
    constructor(options) { this.type = options?.type; this.items = []; }
    append(item) { this.items.push(item); }
    insert(item, index) { this.items.splice(Math.max(0, Math.min(this.items.length, Number(index) || 0)), 0, item); }
    remove(item) { const index = this.items.indexOf(item); if (index >= 0) this.items.splice(index, 1); }
    removeAt(index) { this.items.splice(Number(index) || 0, 1); }
    popup() {}
    createMacBuiltin() {}
  }
  class MenuItem {
    constructor(options) {
      Object.assign(this, { type: "normal", label: "", enabled: true, checked: false }, options || {});
      withEvents(this);
    }
  }
  class Tray {
    constructor(options) { Object.assign(this, options || {}); withEvents(this); unsupported("Tray"); }
    remove() {}
  }
  class Shortcut {
    constructor(options) { Object.assign(this, options || {}); withEvents(this); }
  }

  const shim = {
    App: app,
    Menu,
    MenuItem,
    Tray,
    Shortcut,
    Screen,
    Clipboard: { get: () => clipboard },
    Window: {
      get: () => gameWindow,
      getAll: callback => { if (typeof callback === "function") callback([gameWindow]); },
      // Additional NW.js windows need NW.js itself. An external page opens in
      // the default browser under the game's network rules.
      open: (url, _options, _callback) => {
        try {
          const resolved = new URL(String(url ?? ""), target.location?.href);
          if (EXTERNAL_PROTOCOLS.has(resolved.protocol) && resolved.origin !== target.location?.origin) {
            openExternal(resolved.href);
            return undefined;
          }
        } catch {}
        return unsupported("Window.open", undefined);
      }
    },
    Shell: {
      openExternal,
      // Relative paths resolve against the game's working directory, its content root.
      openItem: file => { if (typeof file === "string" && file) send("maclauncher:shell:openItem", path.resolve(file)); },
      showItemInFolder: file => { if (typeof file === "string" && file) send("maclauncher:shell:showItemInFolder", path.resolve(file)); }
    },
    get process() { return nodeProcess; },
    get global() { return target.global || target; },
    require: (...args) => (target.require || require)(...args)
  };
  if (typeof context.exposeInMainWorld === "function") context.exposeInMainWorld("nw", shim);
  else target.nw = shim;

  // NW.js runs pages as a Chrome app: RPG Maker MZ reloads with chrome.runtime.reload().
  try {
    const chrome = target.chrome && typeof target.chrome === "object" ? target.chrome : (target.chrome = {});
    if (!chrome.runtime) chrome.runtime = {};
    if (typeof chrome.runtime.reload !== "function") chrome.runtime.reload = reload;
    if (typeof chrome.runtime.getManifest !== "function") chrome.runtime.getManifest = () => config.manifest || {};
    if (!chrome.fontSettings) {
      chrome.fontSettings = {
        getFontList: callback => { unsupported("chrome.fontSettings.getFontList"); if (typeof callback === "function") callback([]); }
      };
    }
  } catch {}

  const configured = config.nwjsVersion;
  const version = typeof configured === "string" && /^\d+\.\d+\.\d+$/.test(configured.trim()) ? configured.trim() : null;
  try {
    const versions = nodeProcess?.versions;
    if (versions && version) { versions.nw ??= version; versions["node-webkit"] ??= version; }
  } catch {}
  return { requireOverrides: { "nw.gui": shim, nw: shim } };
}

module.exports = { prepareBrowserGlobals, setupNwjsCompatibility };
