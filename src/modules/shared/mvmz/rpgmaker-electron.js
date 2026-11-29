const fs = require("fs");
const path = require("path");
const Module = require("module");
const { prepareBrowserGlobals, setupNwjsCompatibility } = require("../web/preload/nwjs-compat");
const { buildStoragePatchScript } = require("./storage-patch");

const { createCheatsHelpers } = require("../cheats/cheats");
const CheatsRuntime = require("./cheats/runtime");
const cheatsSchema = require("./cheats/schema.json");
const cheatsHelpers = createCheatsHelpers(cheatsSchema);

function createRpgmakerElectronRuntime({ engineId } = {}) {
  if (!engineId) throw new Error("rpgmaker electron runtime missing engineId");

  function setup(context) {
    return setupNwjsCompatibility(context);
  }

  function safeDecodePathname(pathname) {
    try {
      return decodeURIComponent(pathname);
    } catch {
      try {
        const withUnicode = pathname.replace(/%u([0-9a-fA-F]{4})/g, (_m, hex) =>
          String.fromCharCode(parseInt(hex, 16))
        );
        return decodeURIComponent(withUnicode);
      } catch {
        // eslint-disable-next-line no-undef
        return unescape(pathname);
      }
    }
  }

  function mapUrlToFilePath(urlStr, gameDir) {
    if (!urlStr) return null;
    try {
      const u = new URL(urlStr);
      if (u.protocol === "file:") {
        let p = safeDecodePathname(u.pathname);
        p = p.replace(/^\/([a-zA-Z]:\/)/, "$1");
        return p;
      }
      if (u.protocol === "http:" || u.protocol === "https:") {
        if (!gameDir) return null;
        const pathname = safeDecodePathname(u.pathname);
        return path.resolve(gameDir, "." + pathname);
      }
    } catch {}
    return null;
  }

  function installSmartRequire({ indexHtml, gameDir }) {
    try {
      const baseFile =
        typeof indexHtml === "string" && indexHtml ? indexHtml : path.join(process.cwd(), "index.html");
      const baseRequire = Module.createRequire(baseFile);
      const reqCache = new Map();

      const getForBase = base => {
        const key = base || baseFile;
        let r = reqCache.get(key);
        if (!r) {
          r = Module.createRequire(key);
          reqCache.set(key, r);
        }
        return r;
      };

      const inferCallerUrlFromStack = () => {
        try {
          const stack = String(new Error().stack || "");
          for (const line of stack.split("\n")) {
            const m = /(https?:\/\/[^\s)]+|file:\/\/[^\s)]+)/.exec(line);
            if (!m) continue;
            const url = m[1];
      if (url.includes("electron/js2c")) continue;
      if (url.includes("preload/game.js")) continue;
            return url;
          }
        } catch {}
        return null;
      };

      const inferBaseFile = () => {
        try {
          const cs = document.currentScript;
          if (cs && typeof cs.src === "string" && cs.src) {
            return mapUrlToFilePath(cs.src, gameDir);
          }
        } catch {}
        return mapUrlToFilePath(inferCallerUrlFromStack(), gameDir) || baseFile;
      };

      const smartRequire = request => {
        const base = inferBaseFile();
        return getForBase(base)(request);
      };

      smartRequire.resolve = (request, options) => {
        const base = inferBaseFile();
        return getForBase(base).resolve(request, options);
      };

      smartRequire.cache = baseRequire.cache;
      smartRequire.extensions = baseRequire.extensions;
      smartRequire.main = baseRequire.main;

      try {
        window.require = smartRequire;
      } catch {}
    } catch (e) {
      console.error("[MacLauncher] Failed to install smart require:", e);
    }
  }

  function buildGlobalInfoPatchScript(saveDir) {
    const cfg = { engine: engineId, saveDir };
    return `
(() => {
  const cfg = ${JSON.stringify(cfg)};
  if (!cfg.saveDir) return;

  const pad2 = n => String(n).padStart(2, "0");
  const framesToPlaytimeText = frames => {
    const sec = Math.floor((Number(frames) || 0) / 60);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return \`\${pad2(h)}:\${pad2(m)}:\${pad2(s)}\`;
  };

  const isMZ = () =>
    cfg.engine === "mz" ||
    (window.StorageManager &&
      typeof window.StorageManager.loadObject === "function" &&
      typeof window.StorageManager.saveObject === "function");

  const isMV = () =>
    cfg.engine === "mv" ||
    (window.StorageManager &&
      typeof window.StorageManager.load === "function" &&
      typeof window.StorageManager.save === "function" &&
      !(window.StorageManager && typeof window.StorageManager.loadObject === "function"));

  const waitFor = (check, maxMs = 5000) =>
    new Promise(resolve => {
      const start = Date.now();
      (function loop() {
        let ok = false;
        try {
          ok = Boolean(check());
        } catch {}
        if (ok) return resolve(true);
        if (Date.now() - start > maxMs) return resolve(false);
        setTimeout(loop, 10);
      })();
    });

  function patchMZ() {
    const DM = window.DataManager;
    const SM = window.StorageManager;
    if (!DM || !SM || typeof DM.loadGlobalInfo !== "function") return false;
    if (DM.__maclauncher_globalInfoPatched) return true;

    const original = DM.loadGlobalInfo;

    DM.loadGlobalInfo = function maclauncherLoadGlobalInfo() {
      if (DM.__maclauncher_globalInfoLoading) return;
      DM.__maclauncher_globalInfoLoading = true;

      // Keep null so Scene_Boot waits for us.
      DM._globalInfo = null;

      (async () => {
        try {
          await waitFor(() => SM.__maclauncher_patched === true, 10000);

          let globalInfo = [];
          try {
            globalInfo = await SM.loadObject("global");
          } catch {
            globalInfo = [];
          }
          if (!Array.isArray(globalInfo)) globalInfo = [];

          let maxFiles = 20;
          try {
            if (typeof DM.maxSavefiles === "function") {
              maxFiles = Number(DM.maxSavefiles()) || maxFiles;
            }
          } catch {}

          for (let id = 0; id < maxFiles; id++) {
            const saveName = typeof DM.makeSavename === "function" ? DM.makeSavename(id) : \`file\${id}\`;
            let exists = false;
            try {
              exists = Boolean(SM.exists(saveName));
            } catch {
              exists = false;
            }

            if (!exists) {
              if (globalInfo[id]) delete globalInfo[id];
              continue;
            }

            const prev = globalInfo[id] && typeof globalInfo[id] === "object" ? globalInfo[id] : {};

            let playtime = prev.playtime;
            try {
              const contents = await SM.loadObject(saveName);
              const sys = contents?.system;
              const frames =
                sys?._framesOnSave ?? sys?._playtime ?? sys?._playtimeFrames ?? sys?._playtimeCount ?? 0;
              playtime = framesToPlaytimeText(frames);
            } catch {}
            if (typeof playtime !== "string" || !playtime) playtime = "00:00:00";

            let timestamp = typeof prev.timestamp === "number" ? prev.timestamp : null;
            if (timestamp == null) {
              try {
                const fs = window.require ? window.require("fs") : null;
                const filePath =
                  typeof SM.filePath === "function" ? SM.filePath(saveName) : null;
                if (fs && filePath && fs.existsSync(filePath)) {
                  timestamp = Math.floor(fs.statSync(filePath).mtimeMs);
                }
              } catch {}
            }
            if (timestamp == null) timestamp = Date.now();

            let title = prev.title;
            try {
              title = title || window.$dataSystem?.gameTitle;
            } catch {}

            globalInfo[id] = { ...prev, title, playtime, timestamp };
          }

          DM._globalInfo = globalInfo;
          try {
            DM.saveGlobalInfo?.();
          } catch {}
        } finally {
          DM.__maclauncher_globalInfoLoading = false;
        }
      })().catch(err => {
        console.warn("[MacLauncher] GlobalInfo patch failed:", err);
        DM._globalInfo = [];
        DM.__maclauncher_globalInfoLoading = false;
        try {
          original?.call(DM);
        } catch {}
      });
    };

    DM.__maclauncher_globalInfoPatched = true;
    return true;
  }

  function patchMV() {
    const DM = window.DataManager;
    const SM = window.StorageManager;
    if (!DM || !SM || typeof DM.loadGlobalInfo !== "function") return false;
    if (DM.__maclauncher_globalInfoPatched) return true;

    const original = DM.loadGlobalInfo;

    DM.loadGlobalInfo = function maclauncherLoadGlobalInfoMV() {
      let globalInfo = [];
      try {
        globalInfo = original.call(this) || [];
      } catch {
        globalInfo = [];
      }
      if (!Array.isArray(globalInfo)) globalInfo = [];

      let maxFiles = 20;
      try {
        if (typeof this.maxSavefiles === "function") maxFiles = Number(this.maxSavefiles()) || maxFiles;
      } catch {}

      let dirty = false;
      for (let id = 1; id <= maxFiles; id++) {
        let exists = false;
        try {
          exists = Boolean(SM.exists(id));
        } catch {
          exists = false;
        }

        if (!exists) {
          if (globalInfo[id]) {
            delete globalInfo[id];
            dirty = true;
          }
          continue;
        }

        let playtime = globalInfo[id]?.playtime;
        try {
          const json = SM.load(id);
          if (json) {
            const obj = JSON.parse(json);
            const frames =
              obj?.system?._framesOnSave ??
              obj?.system?._playtime ??
              obj?.system?._playtimeFrames ??
              obj?.system?._playtimeCount ??
              0;
            playtime = framesToPlaytimeText(frames);
          }
        } catch {}

        if (!globalInfo[id] || typeof globalInfo[id] !== "object") {
          globalInfo[id] = { playtime, timestamp: Date.now() };
          dirty = true;
        } else {
          const nextPlaytime = playtime;
          if (typeof nextPlaytime === "string" && globalInfo[id].playtime !== nextPlaytime) {
            globalInfo[id].playtime = nextPlaytime;
            dirty = true;
          }
        }
      }

      if (dirty) {
        try {
          DM.saveGlobalInfo(globalInfo);
        } catch {}
      }

      return globalInfo;
    };

    DM.__maclauncher_globalInfoPatched = true;
    return true;
  }

  let tries = 0;
  (function loop() {
    try {
      if (isMZ() && patchMZ()) return;
      if (isMV() && patchMV()) return;
    } catch {}
    tries++;
    if (tries > 4000) return;
    setTimeout(loop, 10);
  })();
})();
`;
  }

  function startStoragePatcher({ saveDir, webFrame }) {
    if (process.contextIsolated) {
      webFrame.executeJavaScript(buildStoragePatchScript(engineId, saveDir), true).catch(err => {
        console.error("[MacLauncher] Failed to inject storage patch:", err);
      });
      return;
    }

    const wantMV = engineId === "mv";
    const wantMZ = engineId === "mz";

    const isReady = SM => {
      if (!SM) return false;
      if (typeof SM.isLocalMode !== "function") return false;
      if (wantMV) return typeof SM.save === "function" && typeof SM.localFileDirectoryPath === "function";
      if (wantMZ) return typeof SM.saveZip === "function" && typeof SM.fileDirectoryPath === "function";
      return typeof SM.localFileDirectoryPath === "function" || typeof SM.fileDirectoryPath === "function";
    };

    const normalizeDir = p => {
      if (!p) return p;
      const fixed = String(p).replaceAll("\\\\", "/");
      return fixed.endsWith("/") ? fixed : fixed + "/";
    };

    let tries = 0;
    (function loop() {
      const SM = window.StorageManager;
      if (saveDir && isReady(SM) && !SM.__maclauncher_patched) {
        try {
          SM.__maclauncher_patched = true;
          SM.isLocalMode = () => true;
          const dir = normalizeDir(saveDir);
          if (wantMV && typeof SM.localFileDirectoryPath === "function") {
            SM.localFileDirectoryPath = () => dir;
          }
          if (wantMZ && typeof SM.fileDirectoryPath === "function") {
            SM.fileDirectoryPath = () => dir;
          }
        } catch (e) {
          console.error("[MacLauncher] Storage patch failed:", e);
        }
      }

      if (SM?.__maclauncher_patched && isReady(SM)) return;

      tries++;
      if (tries > 4000) return;
      setTimeout(loop, 10);
    })();
  }

  function install(context) {
    const { config, webFrame } = context;
    const saveDir = config.saveDir;
    const gameDir = config.contentRootDir || config.gameDir;
    const indexHtml = config.indexHtml;
    const cheatsFilePath = config.cheatsFilePath;
    const toolsButtonVisible = config.toolsButtonVisible;

    // Some plugins include CommonJS blocks that can clobber globals under Node.
    prepareBrowserGlobals();

    const { defaults: DEFAULT_CHEATS, normalizeCheats } = cheatsHelpers;
    const cheats = normalizeCheats(config.cheats);

    installSmartRequire({ indexHtml, gameDir });

    try {
      CheatsRuntime.installCheatsRuntime({
        DEFAULT_CHEATS,
        normalizeCheats,
        cheatsFilePath,
        initialCheats: cheats,
        toolsButtonVisible,
        enableFileSync: true,
        enablePatcher: true,
        enableToolsUi: true
      });
    } catch (e) {
      // The game runs on without cheats or the Tools panel.
      console.error("[MacLauncher] Failed to install cheat runtime:", e);
    }

    function ensureSaveDir() {
      if (!saveDir) return;
      fs.mkdirSync(saveDir, { recursive: true });
    }

    startStoragePatcher({ saveDir, webFrame });

    webFrame.executeJavaScript(buildGlobalInfoPatchScript(saveDir), true).catch(err => {
      console.error("[MacLauncher] Failed to inject global info patch:", err);
    });

    ensureSaveDir();
  }

  return {
    setup,
    install
  };
}

module.exports = {
  createRpgmakerElectronRuntime
};
