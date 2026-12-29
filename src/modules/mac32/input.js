const fs = require("node:fs");
const path = require("node:path");
const AppBundle = require("../shared/runtime/app-bundle");
const { readMachOLoadCommands } = require("../shared/runtime/macho-load-commands");

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function needsTranslation(architectures) {
  return Array.isArray(architectures) && architectures.includes("i386") &&
    !architectures.some(cpu => cpu === "arm64" || cpu === "x86_64");
}

// Bundles keep their existing default and detection record. Only 32Silicon
// also accepts an individual Mach-O program.
function legacyRuntime(entry) {
  if (entry?.moduleData?.launchKind === "script") return null;
  if (entry?.moduleData?.launchKind === "executable")
    return needsTranslation(entry.moduleData.executableArchitectures) ? "32silicon" : null;
  return needsTranslation(entry?.runtimeData?.mac32?.executableArchitectures) ? "mac32" : null;
}

function supportsEntry(entry, id = "mac32") {
  const kind = legacyRuntime(entry);
  if (!kind) return false;
  const standalone = kind === "32silicon";
  const evidence = standalone ? entry.moduleData : entry.runtimeData.mac32;
  const file = evidence.executablePath;
  if (typeof file !== "string" || !path.isAbsolute(file)) return false;
  if (standalone) {
    if (id !== "32silicon" || entry.moduleId !== "generic-app" || file !== entry.gamePath) return false;
  } else if (evidence.detectionComplete !== true || typeof evidence.appPath !== "string" ||
    !path.isAbsolute(evidence.appPath) || !/\.app$/i.test(evidence.appPath) ||
    !inside(path.join(evidence.appPath, "Contents", "MacOS"), file)) return false;
  try {
    return fs.statSync(file).isFile() && (standalone || inside(fs.realpathSync(evidence.appPath), fs.realpathSync(file)));
  } catch { return false; }
}

function inspectEntry(entry, id = "mac32") {
  const message = id === "32silicon" ? "32Silicon requires a 32-bit Intel Mac app or executable without a 64-bit slice."
    : "mac32 requires a 32-bit Intel Mac app bundle without a 64-bit Mac executable.";
  if (!supportsEntry(entry, id)) throw new Error(message);
  const evidence = entry.moduleData?.launchKind === "executable"
    ? { executablePath: entry.moduleData.executablePath } : entry.runtimeData.mac32;
  if (evidence.appPath) {
    const bundle = AppBundle.inspectApplicationBundle(evidence.appPath);
    if (!bundle || path.resolve(bundle.executablePath) !== path.resolve(evidence.executablePath))
      throw new Error("The Mac app executable changed. Import the app again before launching.");
  }
  const info = readMachOLoadCommands(evidence.executablePath);
  const intel = info.slices.find(slice => slice.architecture === "i386");
  if (!needsTranslation(info.architectures) || intel?.fileType !== 2 ||
      (intel.platform != null && ![1, 6].includes(intel.platform))) throw new Error(message);
  return evidence;
}

module.exports = { inside, legacyRuntime, supportsEntry, inspectEntry };
