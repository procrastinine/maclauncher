const fs = require("node:fs");
const path = require("node:path");
const Observations = require("../../../../core/file-observations");

const targetCache = new Map();
const SKIP_DIRECTORIES = new Set(["audio", "img", "images", "movies", "movie", "video", "videos", "fonts"]);
const LIMITS = { directories: 512, entries: 32768, depth: 8 };

function contained(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

// Bound package inspection and exclude conventional image/audio asset trees
// before directory traversal. Greenworks is identified by package markers.
// Cached results retain every inspected directory identity, including misses.
function findGreenworksTargets(rootDir) {
  if (!path.isAbsolute(rootDir || "")) return [];
  let realRoot;
  try { realRoot = fs.realpathSync(rootDir); if (!fs.statSync(realRoot).isDirectory()) return []; }
  catch { return []; }
  const cacheKey = path.resolve(rootDir), cached = targetCache.get(cacheKey);
  if (cached && Observations.unchanged(cached.files)) {
    for (const [directory] of cached.files) fs.statSync(directory);
    return [...cached.targets];
  }
  const files = [], targets = [], seen = new Set(), queue = [{ directory: cacheKey, depth: 0 }];
  let count = 0;
  for (let index = 0; index < queue.length; index++) {
    const { directory, depth } = queue[index];
    let physical;
    try { physical = fs.realpathSync(directory); } catch { continue; }
    if (seen.has(physical)) continue;
    // A game too large to inspect fully keeps what was found so far.
    if (seen.size >= LIMITS.directories) break;
    seen.add(physical);
    let entries;
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") continue; throw error; }
    files.push([directory, Observations.identity(directory)]);
    count += entries.length;
    if (count > LIMITS.entries) break;
    if (entries.some(entry => entry.isFile() && /^(?:greenworks\.js|greenworks\.node)$/i.test(entry.name))) {
      targets.push(directory);
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || SKIP_DIRECTORIES.has(entry.name.toLowerCase())) continue;
      const candidate = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        try { if (!contained(realRoot, fs.realpathSync(candidate)) || !fs.statSync(candidate).isDirectory()) continue; }
        catch { continue; }
      } else if (!entry.isDirectory()) continue;
      if (depth >= LIMITS.depth) continue;
      queue.push({ directory: candidate, depth: depth + 1 });
    }
  }
  const result = { files, targets };
  if (files.length && Observations.unchanged(files)) {
    targetCache.set(cacheKey, result);
    if (targetCache.size > 64) targetCache.delete(targetCache.keys().next().value);
  }
  return [...targets];
}

// Steam plays a role only for a game in which detection found Greenworks.
// Detection records the folders that hold it, relative to the game's content
// root, in `moduleData.greenworksTargets`, an empty list when there are none;
// launches read that record and never search the files again.
function recordGreenworks(detected) {
  if (!detected || typeof detected !== "object" || Array.isArray(detected)) return detected;
  const root = [detected.contentRootDir, detected.gamePath].find(value => {
    try { return typeof value === "string" && path.isAbsolute(value) && fs.statSync(value).isDirectory(); } catch { return false; }
  });
  if (!root) return detected;
  let targets = [];
  try { targets = findGreenworksTargets(root); } catch { targets = []; }
  return { ...detected, moduleData: { ...detected.moduleData,
    greenworksTargets: targets.map(target => path.relative(root, target).split(path.sep).join("/") || ".") } };
}

function withGreenworksDetection(detect) {
  return function detectWithGreenworks(...args) {
    const detected = detect.apply(this, args);
    return detected && typeof detected.then === "function" ? detected.then(recordGreenworks) : recordGreenworks(detected);
  };
}

function recordedGreenworksTargets(entry, sourceRoot = entry?.contentRootDir || entry?.gamePath) {
  if (!entry || typeof sourceRoot !== "string" || !path.isAbsolute(sourceRoot)) return [];
  const recorded = entry.moduleData?.greenworksTargets;
  // A library record saved before detection recorded Greenworks is checked the
  // way detection checks a new game, so its Steam support stays as it was.
  if (!Array.isArray(recorded)) { try { return findGreenworksTargets(sourceRoot); } catch { return []; } }
  if (!recorded.length) return [];
  return recorded.filter(relative => typeof relative === "string" && relative)
    .map(relative => path.resolve(sourceRoot, relative)).filter(target => contained(sourceRoot, target));
}

module.exports = { LIMITS, findGreenworksTargets, recordGreenworks, withGreenworksDetection, recordedGreenworksTargets, contained };
