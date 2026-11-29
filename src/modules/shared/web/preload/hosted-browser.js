// Browser APIs that Electron leaves out of the hosted game window. Electron's
// window.prompt throws; games written for NW.js or a browser expect a blocking
// text prompt, so it asks the host for a modal dialog and waits for its answer.
const PROMPT_CHANNEL = "maclauncher:dialog:prompt";
const OPEN_EXTERNAL_CHANNEL = "maclauncher:shell:openExternal";
const EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function externalWindow(href) {
  let closed = false;
  return {
    get closed() { return closed; },
    opener: null,
    location: { href },
    focus() {},
    blur() {},
    close() { closed = true; },
    postMessage() {}
  };
}

function installHostedBrowserApis({ ipcRenderer, target = globalThis, logger = console } = {}) {
  const sendSync = (channel, ...args) => {
    try { return ipcRenderer.sendSync(channel, ...args); }
    catch (error) {
      try { logger.warn?.(`[MacLauncher] ${channel} failed: ${String(error?.message || error)}`); } catch {}
      return undefined;
    }
  };

  // Matches the browser: both arguments are strings, and Cancel or Escape returns null.
  target.prompt = function prompt(message, defaultValue) {
    const text = message === undefined ? "" : String(message);
    const value = defaultValue === undefined ? "" : String(defaultValue);
    const result = sendSync(PROMPT_CHANNEL, text, value);
    return typeof result === "string" ? result : null;
  };

  // A page on another site opens in the default browser when the game's network
  // rules allow it; the game receives a window handle, or null when it was refused.
  // The game's own pages open in a plain browser window without Node.
  const nativeOpen = typeof target.open === "function" ? target.open.bind(target) : null;
  target.open = function open(url, name, features) {
    let resolved = null;
    try { resolved = new URL(url === undefined ? "" : String(url), target.location?.href); } catch {}
    if (resolved && EXTERNAL_PROTOCOLS.has(resolved.protocol) && resolved.origin !== target.location?.origin) {
      return sendSync(OPEN_EXTERNAL_CHANNEL, resolved.href) === true ? externalWindow(resolved.href) : null;
    }
    return nativeOpen ? nativeOpen(url, name, features) : null;
  };
}

module.exports = { installHostedBrowserApis, PROMPT_CHANNEL };
