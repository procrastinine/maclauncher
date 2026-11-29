// Sandboxed preload of the hosted runtime's prompt dialog. The page has no Node
// access; it reports its height and the answer through these three messages.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("maclauncherPrompt", Object.freeze({
  ready: height => ipcRenderer.send("maclauncher:prompt:ready", Number(height) || 0),
  submit: value => ipcRenderer.send("maclauncher:prompt:submit", String(value)),
  cancel: () => ipcRenderer.send("maclauncher:prompt:cancel")
}));
