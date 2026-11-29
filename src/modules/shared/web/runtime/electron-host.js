const fs = require("node:fs");
const path = require("node:path");
const CleanupUtils = require("../../../../main/cleanup-utils");
const GameData = require("../../game-data");
const { createRuntimeSettingsStore } = require("../../../../core/runtime-settings");
const { writeJsonAtomic } = require("../../../../core/json-files");
const { createPromptDialogs } = require("./prompt-dialog");
const { PROMPT_CHANNEL } = require("../preload/hosted-browser");

const EXTERNAL_PROTOCOLS = ["http:", "https:", "mailto:", "file:"];
const CLIPBOARD_FORMATS = { "text/plain": "text", "text/html": "html", "text/rtf": "rtf", "image/png": "png", "image/jpeg": "jpeg" };
// Longest wait for a reply that depends on an asynchronous call, such as the clipboard.
const ASYNC_REPLY_MS = 5000;
// Host window events that NW.js windows emit under their NW.js names.
const FORWARDED_WINDOW_EVENTS = [["maximize", "maximize"], ["unmaximize", "unmaximize"], ["minimize", "minimize"],
  ["restore", "restore"], ["enter-full-screen", "enter-fullscreen"], ["leave-full-screen", "leave-fullscreen"]];

function moduleIdFor(entry) {
  const id = String(entry?.moduleId || "").trim();
  const engine = String(entry?.engine || "").trim();
  return ((id === "web" || id === "unknown") && engine ? engine : id || engine) || "unknown";
}

function hostedInfoFor(info) {
  const hosted = info?.runtime?.hosted;
  return typeof hosted === "string" ? { id: hosted.trim() } : hosted || {};
}

function assertInside(root, file) {
  const relative = path.relative(root, file);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("Game index.html must be inside the content root.");
  }
  return relative;
}

function contentPaths(entry) {
  const indexHtml = path.resolve(entry.indexHtml);
  const rootDir = path.resolve(entry.contentRootDir ||
    (fs.statSync(entry.gamePath).isDirectory() ? entry.gamePath : path.dirname(indexHtml)));
  const relativeIndex = assertInside(rootDir, indexHtml);
  if (!fs.statSync(rootDir).isDirectory() || !fs.statSync(indexHtml).isFile()) {
    throw new Error("Missing game content directory or index.html.");
  }
  assertInside(fs.realpathSync(rootDir), fs.realpathSync(indexHtml));
  return { rootDir, indexHtml, relativeIndex };
}

function windowConfig(rootDir) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  } catch {}
  const dimension = value => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(200, Math.min(8000, number)) : null;
  };
  return {
    width: dimension(pkg?.window?.width) || 1100,
    height: dimension(pkg?.window?.height) || 700,
    title: typeof pkg?.window?.title === "string" ? pkg.window.title.trim() : ""
  };
}

/**
 * Electron is supplied by the caller; requiring this module never loads Electron.
 * Prefer a core launch context in createGameWindow(entry, { runtimeId, context }).
 * Legacy callers may instead supply the individual settings/launch hooks below.
 * Pass an existing policies Map when the launcher owns its IPC handlers; only
 * standalone callers need installIpc() and installMenu(). Registry fallback is
 * deliberately deferred because the registry also discovers this helper.
 * Persistent partitions and saves survive disposal; window/server resources do not.
 */
function createElectronGameHost({ electron, userDataDir, logger = console, registry, policies = new Map(), ...hooks } = {}) {
  if (!electron?.BrowserWindow || !electron?.session) throw new TypeError("Missing Electron window/session APIs.");
  if (typeof userDataDir !== "string" || !userDataDir) throw new TypeError("Missing userDataDir.");
  const { app, BrowserWindow, dialog, ipcMain, Menu, shell, session } = electron;
  const modules = registry || require("../../../registry");
  const runtimeSettingsStore = createRuntimeSettingsStore({ userDataDir });
  const windows = new Map();
  const resources = new Set();
  const restrictions = new WeakMap();
  const ipcListeners = new Map();
  // Per game window: its name, NW.js close handling and windows the game opened.
  const windowStates = new WeakMap();
  const platform = hooks.platform || process.platform;
  const isDebug = hooks.isDebug ?? hooks.debug ?? (process.env.MACLAUNCHER_DEBUG === "1");
  const isSmoke = hooks.isSmoke ?? process.argv.includes("--maclauncher-smoke");
  const devtoolsEnabled = hooks.devtoolsEnabled ??
    (process.env.MACLAUNCHER_DEVTOOLS === "1" ||
      (process.env.MACLAUNCHER_DEVTOOLS == null && (isDebug || !app?.isPackaged)));
  const devtoolsAuto = hooks.devtoolsAuto ?? (devtoolsEnabled && process.env.MACLAUNCHER_DEVTOOLS_AUTO === "1");
  let disposed = false;
  let disposePromise;
  let uninstallMenu;
  const prompts = createPromptDialogs({ BrowserWindow, session, nativeTheme: electron.nativeTheme, platform, logger,
    titleFor: win => windowStates.get(win)?.title || "" });

  function resolveRuntimeSettings(entry, settings, info, runtimeId) {
    return hooks.resolveRuntimeSettingsForEntry
      ? hooks.resolveRuntimeSettingsForEntry(entry, settings, info, runtimeId)
      : runtimeSettingsStore.resolveForEntry(entry, settings, info, runtimeId);
  }

  function runtimeLabel(id, info) {
    return hooks.resolveRuntimeLabel?.(id, info) || info?.runtime?.entries?.[id]?.label ||
      info?.runtime?.labels?.[id] || id || "Runtime";
  }

  function preferredNwjsVersion(settings) {
    if (hooks.resolvePreferredNwjsVersion) return hooks.resolvePreferredNwjsVersion(settings, userDataDir);
    const manager = modules.listSharedRuntimeManagers?.().find(item => item.id === "nwjs");
    return manager?.resolveRuntimeConfig?.({ userDataDir })?.version || null;
  }

  async function applyRestrictions(netSession, origin) {
    const allowed = new URL(origin);
    let restriction = restrictions.get(netSession);
    if (!restriction) {
      // Browser networking is delegated to Chromium's own sandboxed service.
      // A local non-forwarding proxy also confines transports such as WebRTC
      // which are not represented by webRequest's HTTP request callbacks.
      const sink = require("node:net").createServer(socket => socket.destroy());
      const ready = new Promise((resolve, reject) => {
        sink.once("error", reject);
        sink.listen(0, "127.0.0.1", () => { sink.removeListener("error", reject);resolve(); });
      });
      restriction = { ports: new Set(), sink, ready };
      restrictions.set(netSession, restriction);
      netSession.webRequest.onBeforeRequest((details, callback) => {
        try {
          const url = new URL(details.url);
          if (["data:", "blob:", "devtools:", "chrome-devtools:", "chrome:", "chrome-extension:"].includes(url.protocol)) {
            return callback({});
          }
          if (["http:", "https:", "ws:", "wss:"].includes(url.protocol)) {
            const port = url.port || (["https:", "wss:"].includes(url.protocol) ? "443" : "80");
            const local = ["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname);
            if (local && restriction.ports.has(port)) return callback({});
          }
          logger.warn?.(`[offline] blocked ${details.url}`);
        } catch {}
        callback({ cancel: true });
      });
    }
    try {await restriction.ready;}
    catch (error) {if (restrictions.get(netSession) === restriction) restrictions.delete(netSession);throw error;}
    restriction.ports.add(allowed.port);
    const applyProxy = () => netSession.setProxy({mode: "fixed_servers",
      proxyRules: `127.0.0.1:${restriction.sink.address().port}`,
      proxyBypassRules: ["<-loopback>", ...[...restriction.ports].map(port => `127.0.0.1:${port}`)].join(";")});
    try {await applyProxy();}
    catch (error) {
      restriction.ports.delete(allowed.port);
      if (!restriction.ports.size) {restriction.sink.close();restrictions.delete(netSession);netSession.webRequest.onBeforeRequest(null);}
      throw error;
    }
    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      restriction.ports.delete(allowed.port);
      if (!restriction.ports.size) {
        netSession.webRequest.onBeforeRequest(null);
        restrictions.delete(netSession);
        restriction.sink.close();
      } else void applyProxy().catch(error => logger.warn?.("[offline] proxy update failed", error));
    };
  }

  function openDevTools(win, source) {
    if (hooks.openDevToolsForWindow) return hooks.openDevToolsForWindow(win, source);
    if (win.isDestroyed()) return;
    const wc = win.webContents;
    try {
      if (wc.isDevToolsOpened()) return wc.focusDevTools?.();
      wc.openDevTools({ mode: "detach" });
      const timer = setTimeout(() => {
        if (!win.isDestroyed() && !wc.isDestroyed?.() && !wc.isDevToolsOpened()) {
          try { wc.openDevTools({ mode: "right" }); } catch {}
        }
      }, 150);
      timer.unref?.();
      win.once("closed", () => clearTimeout(timer));
    } catch (error) {
      logger.warn?.(`[devtools] open failed (${source}) ${String(error?.message || error)}`);
    }
  }

  function attachWindowBehavior(win, entry) {
    const wc = win.webContents;
    if (hooks.attachWebContentsLogging) hooks.attachWebContentsLogging(wc, `game:${entry.name}`);
    else {
      wc.on("console-message", event => {
        const message = String(event?.message ?? event?.text ?? "");
        if (/Electron Security Warning \(Insecure Content-Security-Policy\)|Canvas2D: .*willReadFrequently|CanvasTextAlign.*not a valid enum value|not a valid enum value.*CanvasTextAlign/i.test(message)) return;
        logger.info?.(`[game:${entry.name}] ${message} (${event?.sourceId ?? event?.sourceURL}:${event?.line ?? event?.lineNumber})`);
      });
      wc.on("render-process-gone", (_event, details) => logger.error?.(`[game:${entry.name}] render-process-gone`, details));
      wc.on("unresponsive", () => logger.warn?.(`[game:${entry.name}] unresponsive`));
    }
    if (hooks.attachDevToolsShortcut) hooks.attachDevToolsShortcut(win);
    else if (devtoolsEnabled) wc.on("before-input-event", (event, input) => {
      if (input.type && input.type !== "keyDown") return;
      if (String(input.key || "").toLowerCase() !== "i") return;
      if (!(platform === "darwin" ? input.meta && input.alt : input.control && input.shift)) return;
      event.preventDefault();
      openDevTools(win, "before-input-event");
    });
    if (hooks.attachDevToolsAutoOpen) hooks.attachDevToolsAutoOpen(win, "game");
    else if (devtoolsAuto) {
      let opened = false;
      const openOnce = () => {
        if (opened) return;
        opened = true;
        openDevTools(win, "game:auto");
      };
      wc.once("did-finish-load", openOnce);
      wc.once("did-fail-load", openOnce);
    }
  }

  // Pages on other sites open in the default browser only when the game has
  // network access, the same rule as for links the game opens itself.
  function openExternalFor(win, url) {
    if (typeof url !== "string") return false;
    let protocol;
    try { protocol = new URL(url).protocol; } catch { return false; }
    if (!EXTERNAL_PROTOCOLS.includes(protocol)) {
      logger.warn?.(`[shell] blocked openExternal protocol ${protocol}`);
      return false;
    }
    const policy = policies.get(win.webContents.id);
    if (!policy?.allowExternal) {
      logger.warn?.(`[shell] blocked openExternal ${url} because the game has no network access`);
      return false;
    }
    // Opening a file can start a program, so file addresses follow Block child processes.
    if (protocol === "file:" && policy.enableProtections !== false) {
      logger.warn?.(`[shell] blocked openExternal ${url} because child processes are blocked`);
      return false;
    }
    Promise.resolve(shell?.openExternal(url)).catch(error => logger.error?.("[shell] openExternal failed", String(error?.message || error)));
    return true;
  }

  // window.open: the game's own pages open in a plain browser window without
  // Node that closes with the game; other sites go to the default browser.
  function attachWindowOpening(win, state, origin, networkAllowed) {
    const routeOpen = (owner, details) => {
      let url;
      try { url = new URL(details?.url); } catch { return { action: "deny" }; }
      if (owner === win && url.origin === origin) {
        return { action: "allow", overrideBrowserWindowOptions: {
          width: 900, height: 700, autoHideMenuBar: true, backgroundColor: "#ffffff",
          webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: devtoolsEnabled }
        } };
      }
      if (["http:", "https:", "mailto:"].includes(url.protocol)) openExternalFor(win, url.href);
      else logger.warn?.(`[game] blocked a new window for ${url.protocol}`);
      return { action: "deny" };
    };
    win.webContents.setWindowOpenHandler(details => routeOpen(win, details));
    win.webContents.on("did-create-window", child => {
      state.children.add(child);
      child.once?.("closed", () => state.children.delete(child));
      try {
        if (!networkAllowed) child.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
        child.webContents.setWindowOpenHandler(details => routeOpen(child, details));
      } catch {}
    });
    win.once("closed", () => {
      for (const child of state.children) try { if (!child.isDestroyed()) child.destroy(); } catch {}
      state.children.clear();
    });
  }

  // NW.js close handling: while the page has a "close" listener, a close
  // request goes to the page, and the window closes on close(true) or App.quit.
  function attachNwjsWindowEvents(win, state) {
    const wc = win.webContents;
    win.on("close", event => {
      if (disposed || state.forceClose || !state.interceptClose || !state.responsive) return;
      try { if (wc.isDestroyed?.() || wc.isCrashed?.()) return; } catch { return; }
      event.preventDefault();
      try { wc.send("maclauncher:window:closeRequested"); } catch {}
    });
    wc.on("did-start-navigation", (details, _url, isInPlace, isMainFrame) => {
      const mainFrame = details?.isMainFrame ?? isMainFrame;
      const sameDocument = details?.isSameDocument ?? isInPlace;
      if (mainFrame && !sameDocument) state.interceptClose = false;
    });
    wc.on("render-process-gone", () => { state.interceptClose = false; });
    wc.on("unresponsive", () => { state.responsive = false; });
    wc.on("responsive", () => { state.responsive = true; });
    const forward = (source, sourceEvent, nwEvent) => source.on(sourceEvent, () => {
      try { if (!win.isDestroyed()) wc.send("maclauncher:window:event", nwEvent); } catch {}
    });
    for (const [sourceEvent, nwEvent] of FORWARDED_WINDOW_EVENTS) forward(win, sourceEvent, nwEvent);
    for (const name of ["devtools-opened", "devtools-closed"]) forward(wc, name, name);
  }

  async function createGameWindow(entry, options = {}) {
    if (disposed) throw new Error("Electron game host is disposed.");
    const moduleId = moduleIdFor(entry);
    const mod = modules.getModule(moduleId);
    const info = modules.getModuleInfo(moduleId);
    const hosted = hostedInfoFor(info);
    const runtimeId = hosted.id || options.runtimeId || entry.runtimeId || info?.runtime?.default ||
      info?.runtime?.supported?.[0] || "electron";
    const label = runtimeLabel(runtimeId, info);
    if (entry.gameType && entry.gameType !== "web") throw new Error(`${label} is not supported for ${info?.label || moduleId}.`);
    if (!entry.indexHtml) throw new Error(`Missing index.html; ${label} requires a web game.`);
    const { rootDir, indexHtml, relativeIndex } = contentPaths(entry);
    let context = options.context;
    const settings = context?.settings ?? options.settings ?? await hooks.loadSettings?.() ?? {};
    if (!context && hooks.getLaunchContext) context = await hooks.getLaunchContext(entry, settings, { ...options, runtimeId });
    context ||= {};
    const moduleSettings = context.moduleSettings ?? hooks.resolveModuleSettings?.(settings, moduleId) ?? settings.modules?.[moduleId] ?? {};
    const runtimeSettings = options.runtimeSettings ?? context.runtimeSettings ?? resolveRuntimeSettings(entry, settings, info, runtimeId);
    const enableProtections = runtimeSettings?.enableProtections !== false;
    const networkAllowed = typeof context.networkAllowed === "boolean" ? context.networkAllowed
      : runtimeSettings?.networkIsolation !== true && enableProtections === false;
    const networkIsolation = typeof context.networkAllowed === "boolean" ? !networkAllowed
      : runtimeSettings?.networkIsolation === true;
    const runtimeSupport = hooks.resolveRuntimeSupportForEntry
      ? hooks.resolveRuntimeSupportForEntry(mod, info, entry, moduleSettings)
      : mod?.filterRuntimeSupport?.(entry, [...(info?.runtime?.supported || [])], moduleSettings) ?? info?.runtime?.supported ?? [];
    const fallbackRuntimeId = runtimeSupport.includes(hosted.fallback) ? hosted.fallback : null;
    const rawSaveDir = entry.saveDirOverride || entry.defaultSaveDir;
    const saveDir = hosted.saveDirectory === true && typeof rawSaveDir === "string" && rawSaveDir ? rawSaveDir : null;
    const cheats = hooks.normalizeCheatsForModule
      ? hooks.normalizeCheatsForModule(moduleId, entry.cheats)
      : info?.supports?.cheats ? mod?.cheats?.normalize?.(entry.cheats) : null;
    let cheatsFilePath = context.cheatsFilePath ?? null;
    if (cheats && !cheatsFilePath) {
      if (hooks.writeCheatsFile) cheatsFilePath = await hooks.writeCheatsFile(entry.gameId, moduleId, cheats);
      else if (entry.gameId) {
        cheatsFilePath = GameData.resolveGameCheatsPath(userDataDir, entry.gameId);
        fs.mkdirSync(path.dirname(cheatsFilePath), { recursive: true });
        writeJsonAtomic(cheatsFilePath, cheats);
      }
    }
    const toolsButtonVisible = options.toolsButtonVisible ?? context.toolsButtonVisible ??
      hooks.resolveToolsButtonVisible?.(entry, settings) ??
      (Boolean(cheats) && (entry.moduleData?.toolsButtonVisibleOverride ?? moduleSettings.toolsButtonVisible ?? true));
    const nwjsVersion = context.nwjsVersion ?? preferredNwjsVersion(settings);
    const additionalArguments = [
      ...(saveDir ? [`--maclauncher-save-dir=${encodeURIComponent(saveDir)}`] : []),
      `--maclauncher-module=${encodeURIComponent(moduleId)}`,
      `--maclauncher-runtime=${encodeURIComponent(runtimeId)}`,
      `--maclauncher-game-dir=${encodeURIComponent(entry.gamePath)}`,
      ...(entry.gameId ? [`--maclauncher-game-data-dir=${encodeURIComponent(GameData.resolveGameDir(userDataDir, entry.gameId))}`] : []),
      `--maclauncher-content-root=${encodeURIComponent(rootDir)}`,
      `--maclauncher-index-html=${encodeURIComponent(indexHtml)}`,
      ...(context.gameArguments?.length ? [`--maclauncher-game-arguments=${Buffer.from(JSON.stringify(context.gameArguments), "utf8").toString("base64")}`] : []),
      `--maclauncher-tools-button=${toolsButtonVisible ? "1" : "0"}`,
      `--maclauncher-unrestricted=${enableProtections ? "0" : "1"}`,
      `--maclauncher-network-allowed=${networkAllowed ? "1" : "0"}`,
      ...(nwjsVersion ? [`--maclauncher-nwjs-version=${encodeURIComponent(nwjsVersion)}`] : []),
      ...(cheats && cheatsFilePath ? [
        `--maclauncher-cheats=${encodeURIComponent(JSON.stringify(cheats))}`,
        `--maclauncher-cheats-file=${encodeURIComponent(cheatsFilePath)}`
      ] : [])
    ];
    let server;
    let win;
    let webContentsId;
    let cleanupRestriction;
    let cleanupBrowserVisibility;
    let cleanupPromise;
    let preloadFailure;
    const resource = { cleanup, closeWindow };
    function closeWindow() {
      if (win && !win.isDestroyed()) win.destroy();
    }
    function cleanup() {
      if (cleanupPromise) return cleanupPromise;
      if (webContentsId != null) {
        policies.delete(webContentsId);
        windows.delete(webContentsId);
      }
      cleanupBrowserVisibility?.();
      try { cleanupRestriction?.(); } catch (error) { logger.warn?.("[offline] cleanup failed", error); }
      cleanupPromise = Promise.resolve().then(() => server?.close())
        .catch(error => logger.warn?.("[server] close failed", error))
        .finally(() => resources.delete(resource));
      return cleanupPromise;
    }
    let offerFallback;
    try {
      const StaticServer = require("../../../../core/static-server");
      const createServer = hooks.createStaticServer || StaticServer.createStaticServer;
      const readRoots = typeof mod?.getContentReadRoots === "function" ? mod.getContentReadRoots(entry, context) : [];
      const assetOrigin = process.env.MACLAUNCHER_GAME_ASSET_ORIGIN;
      if (networkIsolation) {
        const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(assetOrigin || "");
        if (!match || Number(match[1]) > 65535)
          throw new Error("The isolated game asset server is unavailable. Launch the game again.");
        server = { port: Number(match[1]), close: async () => {} };
      } else server = await createServer(rootDir, { logger, readRoots, port: StaticServer.preferredPort(entry.gameId) });
      resources.add(resource);
      if (disposed) throw new Error("Electron game host is disposed.");
      const origin = `http://127.0.0.1:${server.port}`;
      if (!networkAllowed) {
        const Network = require("./renderer-network");
        const helper = await (hooks.resolveRendererNetwork || Network.resolveRendererNetwork)();
        additionalArguments.push(...Network.rendererArguments(helper, server.port));
      }
      const url = `${origin}/${relativeIndex.split(path.sep).map(encodeURIComponent).join("/")}`;
      const partitionId = CleanupUtils.stablePartitionId(entry.gameId, enableProtections ? "protected" : "unrestricted");
      const partition = CleanupUtils.ensurePartitionSymlink({ userDataDir, gameId: entry.gameId, partitionId, logger });
      if (!partition.ok) throw new Error("Failed to prepare per-game storage partition.");
      // NW.js's App.dataPath names its browser profile; the hosted game's is this partition.
      additionalArguments.push(`--maclauncher-app-data-dir=${encodeURIComponent(partition.targetDir)}`);
      // Assets come from the local server, so an HTTP disk cache would only hold a second copy
      // of the game's files.
      require("../../../../core/backcompat/web-http-cache").removeFormerHttpCache(partition.targetDir, logger);
      const netSession = session.fromPartition(partitionId, { cache: false });
      if (!networkAllowed) cleanupRestriction = await applyRestrictions(netSession, origin);
      const config = windowConfig(rootDir);
      if (hooks.applyDockIdentity) {
        await hooks.applyDockIdentity(entry);
        // The app menu's About, Hide and Quit items take the application name
        // when the menu is built, so a menu built before the game's name applied
        // is built again.
        if (uninstallMenu) { uninstallMenu(); installMenu(); }
      }
      win = new BrowserWindow({
        width: config.width, height: config.height, useContentSize: true,
        title: config.title || entry.name, backgroundColor: "#000000",
        webPreferences: {
          session: netSession, preload: path.resolve(__dirname, "../preload/game.js"),
          nodeIntegration: true, contextIsolation: false, sandbox: false, devTools: true,
          additionalArguments
        }
      });
      win.__maclauncherWindowType = "game";
      const windowState = { title: config.title || entry.name || "", interceptClose: false, forceClose: false,
        responsive: true, children: new Set() };
      windowStates.set(win, windowState);
      if (!networkAllowed) win.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
      cleanupBrowserVisibility = require("./browser-source-visibility").attachBrowserSourceVisibility(win, {
        systemPreferences: electron.systemPreferences, platform, logger
      });
      webContentsId = win.webContents.id;
      windows.set(webContentsId, win);
      policies.set(webContentsId, { allowExternal: networkAllowed, enableProtections });
      win.once("closed", cleanup);
      attachWindowOpening(win, windowState, origin, networkAllowed);
      attachWindowBehavior(win, entry);
      attachNwjsWindowEvents(win, windowState);

      let fallbackPromise;
      offerFallback = (title, detail) => {
        if (fallbackPromise) return fallbackPromise;
        fallbackPromise = Promise.resolve().then(async () => {
          try {
            if (isSmoke || disposed || win.isDestroyed()) return;
            const message = {
              type: "error", buttons: fallbackRuntimeId ? ["Close", `Launch with ${runtimeLabel(fallbackRuntimeId, info)}`] : ["Close"],
              defaultId: fallbackRuntimeId ? 1 : 0, cancelId: 0, message: title, detail: String(detail || "")
            };
            const result = await dialog?.showMessageBox(win, message);
            if (result?.response === 1 && fallbackRuntimeId && mod?.launchRuntime && !disposed) {
              const fallbackOptions = { toolsButtonVisible, cheatsFilePath, runtimeId: fallbackRuntimeId };
              const buildContext = hooks.getLaunchContext || hooks.buildModuleLaunchContext;
              const launchContext = buildContext ? await buildContext(entry, settings, fallbackOptions) : {
                ...context, settings, moduleSettings, userDataDir, logger, ...fallbackOptions,
                runtimeSettings: resolveRuntimeSettings(entry, settings, info, fallbackRuntimeId)
              };
              const child = await mod.launchRuntime(fallbackRuntimeId, entry, launchContext);
              if (child) hooks.onProcessRun?.(entry, child, fallbackRuntimeId);
            }
          } catch (error) {
            logger.error?.("[fallback] failed", String(error?.message || error));
          } finally {
            try { if (!win.isDestroyed()) win.close(); } catch {}
            try { closeWindow(); } catch {}
            await cleanup();
          }
        });
        return fallbackPromise;
      };
      win.webContents.on("render-process-gone", (_event, details) => {
        const reason = String(details?.reason || "");
        if (reason && reason !== "clean-exit") void offerFallback("Game process exited unexpectedly.",
          `Reason: ${reason}${details?.exitCode != null ? ` · exit ${details.exitCode}` : ""}`);
      });
      win.webContents.on("preload-error", (_event, _preload, error) => {
        preloadFailure = new Error(`The game preload could not be initialized: ${String(error?.message || error)}`);
        logger.error?.("[game] preload failed", String(error?.message || error));
        // An incomplete first preload must never continue into publisher code.
        closeWindow();
      });
      win.webContents.on("did-fail-load", (_event, code, description, validatedUrl, isMainFrame) => {
        if (isMainFrame) void offerFallback("Failed to load the game.", `${code} · ${description}\n${validatedUrl || ""}`.trim());
      });
      try {
        const ua = win.webContents.getUserAgent?.() || "";
        const raw = String(hosted.userAgent?.suffix || "").trim();
        const suffix = context.userAgentSuffix ?? (hooks.resolveUserAgentSuffix
          ? hooks.resolveUserAgentSuffix(raw, { settings, userDataDir, nwjsVersion })
          : raw.includes("{nwjsVersion}") && !nwjsVersion ? "" : raw.split("{nwjsVersion}").join(nwjsVersion || ""));
        const hint = String(hosted.userAgent?.hint || "").trim();
        if (suffix && !ua.includes(hint || suffix)) win.webContents.setUserAgent(`${ua} ${suffix}`.trim());
      } catch {}
      if (isDebug) openDevTools(win, "debug");
      hooks.onWindowCreated?.(win, entry);
      await win.loadURL(url);
      if (preloadFailure) throw preloadFailure;
      return { win, server, saveDir, origin };
    } catch (error) {
      try {
        if (offerFallback && win && !win.isDestroyed()) await offerFallback("Failed to load the game.", String(error?.message || error));
      } finally {
        try { closeWindow(); } catch {}
        await cleanup();
      }
      throw error;
    }
  }

  function senderWindow(event) {
    const win = windows.get(event?.sender?.id);
    return win && !win.isDestroyed() && win.webContents === event.sender ? win : null;
  }

  function resizeWindow(win, width, height, options) {
    const w = Number(width), h = Number(height);
    if (!Number.isFinite(w) || !Number.isFinite(h)) return;
    const nextW = Math.max(200, Math.round(w)), nextH = Math.max(200, Math.round(h));
    const outer = options?.mode === "outer";
    const wasResizable = win.isResizable();
    if (!wasResizable) win.setResizable(true);
    try {
      if (outer) win.setSize(nextW, nextH);
      else win.setContentSize(nextW, nextH);
      try {
        const [actualW, actualH] = outer ? win.getSize() : win.getContentSize();
        if (actualW !== nextW || actualH !== nextH) {
          if (outer) win.setContentSize(nextW, nextH);
          else win.setSize(nextW, nextH);
        }
      } catch {}
    } finally {
      if (!wasResizable) win.setResizable(false);
    }
  }

  function uninstallIpc() {
    for (const [channel, listener] of ipcListeners) ipcMain.removeListener(channel, listener);
    ipcListeners.clear();
  }

  // Electron 44 replaced the synchronous clipboard helpers (readHTML, readRTF, readImage,
  // availableFormats, write({ text, html, rtf, image })) with promises modeled on the W3C
  // Clipboard API: read() and write() of ClipboardItems keyed by MIME type. Earlier Electron
  // versions keep the helpers, so both forms are supported.
  const CLIPBOARD_MIME = { text: "text/plain", html: "text/html", rtf: "text/rtf", png: "image/png", jpeg: "image/jpeg" };
  const legacyClipboard = clipboard => typeof clipboard?.readHTML === "function" && typeof clipboard?.readImage === "function";
  const imageData = (name, bytes, raw) => {
    const base64 = Buffer.from(bytes).toString("base64");
    return raw === true ? base64 : `data:image/${name};base64,${base64}`;
  };

  async function clipboardItems(clipboard) {
    const items = await clipboard.read();
    return Array.isArray(items) ? items : [];
  }

  async function readClipboard(type, raw) {
    const { clipboard, nativeImage } = electron;
    if (!clipboard) return null;
    const name = String(type || "text");
    if (!CLIPBOARD_MIME[name]) return null;
    if (legacyClipboard(clipboard)) {
      if (name === "text") return clipboard.readText();
      if (name === "html") return clipboard.readHTML();
      if (name === "rtf") return clipboard.readRTF();
      const image = clipboard.readImage();
      if (!image || image.isEmpty()) return null;
      return imageData(name, name === "png" ? image.toPNG() : image.toJPEG(90), raw);
    }
    if (name === "text" && typeof clipboard.readText === "function") return String((await clipboard.readText()) ?? "");
    const items = await clipboardItems(clipboard);
    const pick = mimes => {
      for (const mime of mimes) {
        const item = items.find(entry => Array.isArray(entry?.types) && entry.types.includes(mime));
        if (item) return { item, mime };
      }
      return null;
    };
    if (name === "text" || name === "html" || name === "rtf") {
      const found = pick([CLIPBOARD_MIME[name]]);
      if (!found) return name === "text" ? "" : null;
      const value = await found.item.getType(found.mime);
      return typeof value === "string" ? value : await value.text();
    }
    // An image is read in either format and converted to the one requested.
    const found = pick(name === "png" ? ["image/png", "image/jpeg"] : ["image/jpeg", "image/png"]);
    if (!found) return null;
    const blob = await found.item.getType(found.mime);
    const bytes = Buffer.from(await blob.arrayBuffer());
    if (found.mime === CLIPBOARD_MIME[name]) return imageData(name, bytes, raw);
    const image = nativeImage?.createFromBuffer?.(bytes);
    if (!image || image.isEmpty()) return null;
    return imageData(name, name === "png" ? image.toPNG() : image.toJPEG(90), raw);
  }

  async function writeClipboard(items) {
    const { clipboard, nativeImage, ClipboardItem } = electron;
    if (!clipboard || !Array.isArray(items)) return false;
    const data = {};
    for (const item of items.slice(0, 8)) {
      const type = String(item?.type || "text");
      const value = typeof item?.data === "string" ? item.data : "";
      if (type === "text") data.text = value;
      else if (type === "html") data.html = value;
      else if (type === "rtf") data.rtf = value;
      else if ((type === "png" || type === "jpeg") && nativeImage) {
        const image = item.raw === true ? nativeImage.createFromBuffer(Buffer.from(value, "base64")) : nativeImage.createFromDataURL(value);
        if (image && !image.isEmpty()) data.image = image;
      }
    }
    if (!Object.keys(data).length) return false;
    if (legacyClipboard(clipboard)) {
      clipboard.write(data);
      return true;
    }
    if (typeof ClipboardItem !== "function") return false;
    // Only these MIME types are written, from text and decoded image bytes, never from
    // keys supplied by the page.
    const entry = {};
    if (data.text !== undefined) entry["text/plain"] = data.text;
    if (data.html !== undefined) entry["text/html"] = data.html;
    if (data.rtf !== undefined) entry["text/rtf"] = data.rtf;
    if (data.image) entry["image/png"] = new Blob([data.image.toPNG()], { type: "image/png" });
    await clipboard.write([new ClipboardItem(entry)]);
    return true;
  }

  async function clipboardTypes() {
    const { clipboard } = electron;
    if (!clipboard) return [];
    const formats = legacyClipboard(clipboard)
      ? clipboard.availableFormats?.() || []
      : (await clipboardItems(clipboard)).flatMap(item => Array.isArray(item?.types) ? item.types : []);
    const types = new Set(formats.map(format => CLIPBOARD_FORMATS[format]).filter(Boolean));
    // NW.js reports both image formats for an image on the clipboard.
    if (types.has("png") || types.has("jpeg")) { types.add("png"); types.add("jpeg"); }
    return [...types];
  }

  function displays() {
    const rect = value => ({ x: value?.x ?? 0, y: value?.y ?? 0, width: value?.width ?? 0, height: value?.height ?? 0 });
    return (electron.screen?.getAllDisplays?.() || []).map(display => ({
      id: display.id, bounds: rect(display.bounds), work_area: rect(display.workArea), scaleFactor: display.scaleFactor ?? 1,
      isBuiltIn: Boolean(display.internal), rotation: display.rotation ?? 0, touchSupport: display.touchSupport === "available" ? 1 : 0
    }));
  }

  function capturePage(win, id, format) {
    const wc = win.webContents;
    const reply = bytes => { try { if (!win.isDestroyed()) wc.send("maclauncher:window:capturePageResult", id, bytes); } catch {} };
    Promise.resolve(wc.capturePage()).then(image => {
      reply(image && !image.isEmpty() ? (format === "png" ? image.toPNG() : image.toJPEG(90)) : null);
    }).catch(error => {
      logger.warn?.("[game] capturePage failed", String(error?.message || error));
      reply(null);
    });
  }

  function installIpc() {
    if (disposed) throw new Error("Electron game host is disposed.");
    if (ipcListeners.size) return uninstallIpc;
    const stateOf = win => windowStates.get(win) || {};
    const size = value => { const number = Number(value); return Number.isFinite(number) && number >= 0 ? Math.round(number) : null; };
    const setSizeLimit = method => (win, width, height) => {
      const w = size(width), h = size(height);
      if (w != null && h != null) win[method]?.(w, h);
    };
    // Each handler returns the reply for ipcRenderer.sendSync; a request from a
    // window this host does not own gets null.
    const actions = {
      "maclauncher:debug:openDevTools": win => openDevTools(win, "ipc"),
      "maclauncher:debug:closeDevTools": win => { win.webContents.closeDevTools?.(); },
      "maclauncher:debug:focusWindow": win => { win.show(); win.focus(); },
      "maclauncher:debug:closeWindow": (win, force) => {
        if (force === true) stateOf(win).forceClose = true;
        win.close();
      },
      "maclauncher:game:reload": win => win.webContents.reloadIgnoringCache(),
      ...Object.fromEntries(["show", "hide", "maximize", "unmaximize", "minimize", "restore", "blur", "center"]
        .map(action => [`maclauncher:window:${action}`, win => { win[action]?.(); }])),
      "maclauncher:window:moveTo": (win, x, y) => {
        if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) win.setPosition(Math.round(Number(x)), Math.round(Number(y)));
      },
      "maclauncher:window:resizeTo": resizeWindow,
      "maclauncher:window:setAlwaysOnTop": (win, flag) => win.setAlwaysOnTop(Boolean(flag)),
      "maclauncher:window:setResizable": (win, flag) => win.setResizable(Boolean(flag)),
      "maclauncher:window:setFullScreen": (win, flag) => win.setFullScreen(Boolean(flag)),
      "maclauncher:window:toggleFullScreen": win => win.setFullScreen(!win.isFullScreen()),
      "maclauncher:window:setKiosk": (win, flag) => win.setKiosk?.(Boolean(flag)),
      "maclauncher:window:toggleKiosk": win => win.setKiosk?.(!win.isKiosk?.()),
      "maclauncher:window:setMinimumSize": setSizeLimit("setMinimumSize"),
      "maclauncher:window:setMaximumSize": setSizeLimit("setMaximumSize"),
      "maclauncher:window:setVisibleOnAllWorkspaces": (win, flag) => win.setVisibleOnAllWorkspaces?.(Boolean(flag)),
      "maclauncher:window:requestAttention": (win, flag) => win.flashFrame?.(Boolean(flag)),
      "maclauncher:window:setProgressBar": (win, value) => {
        const progress = Number(value);
        win.setProgressBar?.(Number.isFinite(progress) ? progress : -1);
      },
      "maclauncher:window:setBadgeLabel": (_win, label) => { app?.dock?.setBadge?.(String(label ?? "")); },
      "maclauncher:window:interceptClose": (win, flag) => { stateOf(win).interceptClose = flag !== false; },
      "maclauncher:window:getState": win => ({
        fullScreen: Boolean(win.isFullScreen?.()), kiosk: Boolean(win.isKiosk?.()), alwaysOnTop: Boolean(win.isAlwaysOnTop?.()),
        maximized: Boolean(win.isMaximized?.()), minimized: Boolean(win.isMinimized?.()), visible: Boolean(win.isVisible?.()),
        focused: Boolean(win.isFocused?.()), devToolsOpen: Boolean(win.webContents.isDevToolsOpened?.())
      }),
      "maclauncher:window:capturePage": (win, id, format) => { capturePage(win, id, format); },
      "maclauncher:app:clearCache": win => {
        Promise.resolve(win.webContents.session?.clearCache?.()).catch(error => logger.warn?.("[game] clearCache failed", String(error?.message || error)));
      },
      "maclauncher:shell:openExternal": openExternalFor,
      // Opening a file can start a program, so it follows Block child processes.
      "maclauncher:shell:openItem": (win, file) => {
        if (typeof file !== "string" || !path.isAbsolute(file)) return false;
        if (policies.get(win.webContents.id)?.enableProtections !== false) {
          logger.warn?.(`[shell] blocked openItem ${file} because child processes are blocked`);
          return false;
        }
        Promise.resolve(shell?.openPath?.(file)).then(error => { if (error) logger.warn?.(`[shell] openItem failed ${error}`); })
          .catch(error => logger.warn?.("[shell] openItem failed", String(error?.message || error)));
        return true;
      },
      "maclauncher:shell:showItemInFolder": (_win, file) => {
        if (typeof file !== "string" || !path.isAbsolute(file)) return false;
        shell?.showItemInFolder?.(file);
        return true;
      },
      "maclauncher:clipboard:clear": () => { electron.clipboard?.clear?.(); return true; },
      "maclauncher:screen:getAll": () => displays()
    };
    // Replies that depend on an asynchronous clipboard call. The page waits for them, as for
    // NW.js's synchronous Clipboard methods, for at most a few seconds.
    const asyncActions = {
      "maclauncher:clipboard:read": (_win, type, raw) => readClipboard(type, raw),
      "maclauncher:clipboard:write": (_win, items) => writeClipboard(items),
      "maclauncher:clipboard:availableTypes": () => clipboardTypes()
    };
    for (const [channel, action] of Object.entries(actions)) {
      const listener = (event, ...args) => {
        const win = senderWindow(event);
        let result = null;
        if (win) {
          try {
            const value = action(win, ...args);
            if (value !== undefined && !(value instanceof Promise)) result = value;
          } catch (error) {
            logger.warn?.(`[ipc] ${channel} failed`, String(error?.message || error));
          }
        }
        try { event.returnValue = result; } catch {}
      };
      ipcMain.on(channel, listener);
      ipcListeners.set(channel, listener);
    }
    for (const [channel, action] of Object.entries(asyncActions)) {
      const listener = (event, ...args) => {
        const win = senderWindow(event);
        let replied = false;
        const reply = value => {
          if (replied) return;
          replied = true;
          clearTimeout(timer);
          try { event.returnValue = value === undefined ? null : value; } catch {}
        };
        const timer = setTimeout(() => {
          logger.warn?.(`[ipc] ${channel} took longer than ${ASYNC_REPLY_MS} ms`);
          reply(null);
        }, ASYNC_REPLY_MS);
        if (!win) { reply(null); return; }
        Promise.resolve().then(() => action(win, ...args)).then(reply, error => {
          logger.warn?.(`[ipc] ${channel} failed`, String(error?.message || error));
          reply(null);
        });
      };
      ipcMain.on(channel, listener);
      ipcListeners.set(channel, listener);
    }
    // window.prompt blocks the game page until the dialog closes, as in a browser.
    const promptListener = (event, message, value) => {
      const reply = result => { try { event.returnValue = typeof result === "string" ? result : null; } catch {} };
      const win = senderWindow(event);
      if (!win) return reply(null);
      prompts.show(win, message, value).then(reply, () => reply(null));
    };
    ipcMain.on(PROMPT_CHANNEL, promptListener);
    ipcListeners.set(PROMPT_CHANNEL, promptListener);
    return uninstallIpc;
  }

  function installMenu() {
    if (disposed) throw new Error("Electron game host is disposed.");
    if (uninstallMenu) return uninstallMenu;
    const previous = Menu.getApplicationMenu();
    const template = [
      ...(platform === "darwin" ? [{ role: "appMenu" }] : []),
      { label: "File", submenu: [{ role: platform === "darwin" ? "close" : "quit" }] },
      { role: "editMenu" },
      { label: "View", submenu: [
        { role: "reload" }, { role: "forceReload" }, ...(devtoolsEnabled ? [{ role: "toggleDevTools" }] : []),
        { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
        { type: "separator" }, { role: "togglefullscreen" }
      ] },
      { label: "Tools", submenu: ["toggle", "open", "close"].map(action => ({
        label: `${action.charAt(0).toUpperCase() + action.slice(1)} Tools Panel`,
        ...(action === "toggle" ? { accelerator: "CmdOrCtrl+Shift+T" } : {}),
        click: () => {
          const win = BrowserWindow.getFocusedWindow();
          if (win && senderWindow({ sender: win.webContents })) win.webContents.send(`maclauncher:tools:${action}`);
        }
      })) },
      { role: "windowMenu" }
    ];
    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
    uninstallMenu = () => {
      if (Menu.getApplicationMenu() === menu) Menu.setApplicationMenu(previous);
      uninstallMenu = undefined;
    };
    return uninstallMenu;
  }

  function dispose() {
    if (disposePromise) return disposePromise;
    disposed = true;
    uninstallIpc();
    uninstallMenu?.();
    disposePromise = Promise.allSettled(Array.from(resources, resource => {
      try { resource.closeWindow(); } catch {}
      return resource.cleanup();
    }));
    return disposePromise;
  }

  return { createGameWindow, policies, installIpc, installMenu, dispose };
}

module.exports = { createElectronGameHost, contentPaths };
