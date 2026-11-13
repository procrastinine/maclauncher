const fs = require("node:fs"), path = require("node:path");
const PE = require("./pe-exports");
// The game's Streamline interposer: the library exporting Streamline's
// application API, whose camera calls the NGX core captures in process.
const APPLICATION_API = Object.freeze(["slInit", "slGetNewFrameToken", "slSetConstants", "slEvaluateFeature"]);
function interposer(sourcePath) {
  const exports = PE.inspect(sourcePath), names = new Set((exports || []).map(row => row.name));
  return APPLICATION_API.every(name => names.has(name));
}
// The core selects a camera only for evaluations made by
// slEvaluateFeature(sl::kFeatureDLSS), which runs Streamline's DLSS plugin
// from the interposer's folder. A game shipping the interposer without that
// plugin (for example only DLSS Frame Generation and Reflex) calls NGX
// directly, and its DLSS evaluations carry no camera.
function dlssPlugin(sourcePath) {
  try { return fs.statSync(path.join(path.dirname(sourcePath), "sl.dlss.dll")).isFile(); } catch { return false; }
}
module.exports = { APPLICATION_API, interposer, dlssPlugin };
