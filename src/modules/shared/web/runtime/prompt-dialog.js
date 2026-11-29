const crypto = require("node:crypto");
const path = require("node:path");

// Electron has no text-input dialog, so the hosted runtime answers window.prompt
// with a small modal window: a sheet of the game window on macOS, and a window
// centered over the game elsewhere. Electron is supplied by the caller.

const READY_CHANNEL = "maclauncher:prompt:ready";
const SUBMIT_CHANNEL = "maclauncher:prompt:submit";
const CANCEL_CHANNEL = "maclauncher:prompt:cancel";
const PRELOAD = path.resolve(__dirname, "../preload/prompt-dialog.js");
const PARTITION = "maclauncher-prompt-dialog";
const WIDTH = 420;
const INITIAL_HEIGHT = 150;
const MIN_HEIGHT = 96;
const MAX_HEIGHT = 560;
const LOAD_TIMEOUT_MS = 10000;
// Keeps the dialog's data URL well inside Chromium's URL length limit.
const TEXT_LIMIT = 65536;
const BACKGROUND = { light: "#ececec", dark: "#2c2c2e" };

const STYLE = `
:root {
  color-scheme: light dark;
  --background: ${BACKGROUND.light};
  --text: rgba(0, 0, 0, 0.85);
  --field: #ffffff;
  --field-border: rgba(0, 0, 0, 0.18);
  --button: #ffffff;
  --button-border: rgba(0, 0, 0, 0.1);
  --button-shadow: 0 0.5px 1.5px rgba(0, 0, 0, 0.28);
  --accent: #007aff;
  --ring: rgba(0, 122, 255, 0.42);
}
@media (prefers-color-scheme: dark) {
  :root {
    --background: ${BACKGROUND.dark};
    --text: rgba(255, 255, 255, 0.88);
    --field: rgba(255, 255, 255, 0.06);
    --field-border: rgba(255, 255, 255, 0.16);
    --button: rgba(255, 255, 255, 0.2);
    --button-border: rgba(255, 255, 255, 0.04);
    --button-shadow: 0 0.5px 1px rgba(0, 0, 0, 0.45);
    --accent: #0a84ff;
    --ring: rgba(10, 132, 255, 0.55);
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--background); color: var(--text); overflow: hidden; }
body {
  font: 13px/16px -apple-system, BlinkMacSystemFont, "Helvetica Neue", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased; cursor: default; user-select: none;
}
form { margin: 0; padding: 20px 20px 18px; }
h1 { margin: 0 0 6px; font-size: 13px; line-height: 16px; font-weight: 700; overflow-wrap: anywhere; }
#message { margin: 0 0 12px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 320px; overflow-y: auto; user-select: text; }
#message:empty { display: none; }
#value {
  display: block; width: 100%; height: 22px; margin: 0; padding: 2px 6px;
  font: inherit; color: var(--text); background: var(--field);
  border: 1px solid var(--field-border); border-radius: 4px; outline: none; user-select: text;
}
#value:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--ring); }
.buttons { display: flex; justify-content: flex-end; gap: 12px; margin-top: 20px; }
button {
  min-width: 76px; height: 22px; margin: 0; padding: 0 12px;
  font: inherit; color: var(--text); background: var(--button);
  border: 0.5px solid var(--button-border); border-radius: 5px; box-shadow: var(--button-shadow);
}
button.default { color: #ffffff; background: var(--accent); }
button:focus { outline: none; }
button:focus-visible { box-shadow: 0 0 0 3px var(--ring); }
button:active { filter: brightness(0.9); }
`;

const SCRIPT = `
(() => {
  const bridge = window.maclauncherPrompt;
  const form = document.getElementById("form");
  const input = document.getElementById("value");
  let answered = false;
  const answer = accepted => {
    if (answered) return;
    answered = true;
    if (!bridge) return;
    if (accepted) bridge.submit(input.value);
    else bridge.cancel();
  };
  form.addEventListener("submit", event => { event.preventDefault(); answer(true); });
  document.getElementById("cancel").addEventListener("click", () => answer(false));
  document.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape" || (event.key === "." && event.metaKey)) {
      event.preventDefault();
      answer(false);
    }
  });
  input.focus();
  input.select();
  if (bridge) bridge.ready(Math.ceil(document.body.getBoundingClientRect().height));
})();
`;

const sourceHash = text => `'sha256-${crypto.createHash("sha256").update(text, "utf8").digest("base64")}'`;
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'", `style-src ${sourceHash(STYLE)}`, `script-src ${sourceHash(SCRIPT)}`,
  "base-uri 'none'", "form-action 'none'"
].join("; ");

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[character]);
}

function limitText(value) {
  const text = typeof value === "string" ? value : value == null ? "" : String(value);
  return text.length > TEXT_LIMIT ? text.slice(0, TEXT_LIMIT) : text;
}

/** The dialog page: the game's name, the message, the prefilled field, Cancel and OK. */
function promptDialogHtml({ title = "", message = "", value = "" } = {}) {
  const name = escapeHtml(limitText(title));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">
<meta name="color-scheme" content="light dark">
<title>${name}</title>
<style>${STYLE}</style>
</head>
<body>
<form id="form" autocomplete="off" novalidate>
${name ? `<h1>${name}</h1>\n` : ""}<p id="message">${escapeHtml(limitText(message))}</p>
<input id="value" type="text" value="${escapeHtml(limitText(value))}" spellcheck="false" autocapitalize="off" aria-labelledby="message">
<div class="buttons"><button type="button" id="cancel">Cancel</button><button type="submit" id="ok" class="default">OK</button></div>
</form>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

/**
 * show(parent, message, value) resolves to the entered string, or null when the
 * dialog is cancelled, closed or cannot be shown, or when its game window closes.
 * Each game window has at most one prompt at a time.
 */
function createPromptDialogs({ BrowserWindow, session, nativeTheme, platform = process.platform, logger = console,
  titleFor = () => "", loadTimeoutMs = LOAD_TIMEOUT_MS } = {}) {
  const active = new WeakSet();
  let promptSession;

  function sessionForPrompts() {
    if (promptSession !== undefined) return promptSession;
    promptSession = null;
    try {
      promptSession = session?.fromPartition?.(PARTITION, { cache: false }) || null;
      // The page is a self-contained data URL, so nothing else loads in this session.
      promptSession?.webRequest?.onBeforeRequest?.((details, callback) =>
        callback({ cancel: !/^(data|devtools|chrome-devtools):/.test(String(details?.url || "")) }));
    } catch (error) {
      logger.warn?.("[prompt] session setup failed", String(error?.message || error));
    }
    return promptSession;
  }

  function show(parent, message, value) {
    return new Promise(resolve => {
      if (!BrowserWindow || !parent || parent.isDestroyed() || active.has(parent)) return resolve(null);
      active.add(parent);
      let modal;
      let timer;
      let shown = false;
      let settled = false;
      const finish = result => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        active.delete(parent);
        parent.removeListener?.("closed", onParentClosed);
        try { if (modal && !modal.isDestroyed()) modal.destroy(); } catch {}
        try {
          if (!parent.isDestroyed()) { parent.focus(); parent.webContents.focus?.(); }
        } catch {}
        resolve(typeof result === "string" ? result : null);
      };
      const onParentClosed = () => finish(null);
      parent.once("closed", onParentClosed);
      try {
        const title = String(titleFor(parent) || "");
        const dark = Boolean(nativeTheme?.shouldUseDarkColors);
        const promptSessionValue = sessionForPrompts();
        modal = new BrowserWindow({
          parent, modal: true, show: false, width: WIDTH, height: INITIAL_HEIGHT, useContentSize: true,
          resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
          autoHideMenuBar: true, title, backgroundColor: dark ? BACKGROUND.dark : BACKGROUND.light,
          webPreferences: {
            preload: PRELOAD, ...(promptSessionValue ? { session: promptSessionValue } : {}),
            nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: false,
            spellcheck: false, webgl: false, navigateOnDragDrop: false, disableDialogs: true
          }
        });
        modal.__maclauncherWindowType = "prompt";
        const wc = modal.webContents;
        modal.once("closed", () => finish(null));
        wc.once("render-process-gone", () => finish(null));
        wc.on("did-fail-load", (_event, _code, _description, _url, isMainFrame) => {
          if (isMainFrame !== false) finish(null);
        });
        wc.on("will-navigate", event => event.preventDefault());
        wc.setWindowOpenHandler?.(() => ({ action: "deny" }));
        wc.ipc.on(READY_CHANNEL, (_event, height) => {
          if (settled || shown) return;
          shown = true;
          clearTimeout(timer);
          const contentHeight = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(Number(height)) || INITIAL_HEIGHT));
          try { modal.setContentSize(WIDTH, contentHeight); } catch {}
          if (platform !== "darwin") {
            try {
              const bounds = parent.getBounds();
              const [width, height] = modal.getSize();
              modal.setPosition(Math.round(bounds.x + (bounds.width - width) / 2), Math.round(bounds.y + (bounds.height - height) / 3));
            } catch {}
          }
          modal.show();
        });
        wc.ipc.on(SUBMIT_CHANNEL, (_event, result) => finish(typeof result === "string" ? result : String(result ?? "")));
        wc.ipc.on(CANCEL_CHANNEL, () => finish(null));
        timer = setTimeout(() => {
          if (shown) return;
          logger.warn?.("[prompt] the dialog did not load");
          finish(null);
        }, loadTimeoutMs);
        const html = promptDialogHtml({ title, message, value });
        Promise.resolve(modal.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)).catch(error => {
          logger.warn?.("[prompt] the dialog failed to load", String(error?.message || error));
          finish(null);
        });
      } catch (error) {
        logger.warn?.("[prompt] the dialog could not be created", String(error?.message || error));
        finish(null);
      }
    });
  }

  return { show };
}

module.exports = {
  createPromptDialogs, promptDialogHtml, CONTENT_SECURITY_POLICY,
  READY_CHANNEL, SUBMIT_CHANNEL, CANCEL_CHANNEL, PRELOAD
};
