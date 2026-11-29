const fs = require("node:fs");
const path = require("node:path");
const { getUiServices } = require("../shared/ui-services");

const manifest = require("./manifest.json");
const { detectGame } = require("./detect");
const NwjsLauncher = require("../shared/web/runtime/nwjs-launcher");
const NwjsPatchedLauncher = require("../shared/web/runtime/nwjs-patched-launcher");
const NwjsRuntimeManager = require("../shared/web/runtime/nwjs-manager");
const BrowserWrapper = require("./browser-wrapper");
const { withGreenworksDetection } = require("../shared/web/runtime/greenworks-detection");
const {
  extractPackage,
  resolveExtractionRoot,
  resolveExtractionStatus,
  writeExtractionMeta
} = require("./extract");

const WEBVIEW2_SHIM_NAME = "maclauncher-construct-webview2.js";
const WEBVIEW2_SHIM_SOURCE = (() => {
  try {
    return fs.readFileSync(path.join(__dirname, "webview2-shim.js"), "utf8");
  } catch {
    return null;
  }
})();

function getWebview2ShimConfig() {
  if (!WEBVIEW2_SHIM_SOURCE) return null;
  return {
    injectStart: [`./${WEBVIEW2_SHIM_NAME}`],
    extraFiles: [
      {
        path: WEBVIEW2_SHIM_NAME,
        contents: WEBVIEW2_SHIM_SOURCE
      }
    ]
  };
}

function updateModuleData(entry, patch) {
  const current = entry?.moduleData && typeof entry.moduleData === "object" ? entry.moduleData : {};
  const next = { ...current };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  entry.moduleData = next;
}

function applyExtractionStatus(entry, status) {
  updateModuleData(entry, {
    extractedReady: Boolean(status?.extractedReady),
    extractedRoot: status?.extractedRoot || null,
    constructRuntime: status?.constructRuntime || null
  });

  if (status?.contentRootDir && status?.indexHtml) {
    entry.contentRootDir = status.contentRootDir;
    entry.indexHtml = status.indexHtml;
    entry.indexDir = status.indexDir || path.dirname(status.indexHtml);
  } else if (entry?.moduleData?.packagedType) {
    entry.indexHtml = null;
    entry.indexDir = null;
  }
}

function hasLaunchableIndex(entry) {
  const indexHtml = entry?.indexHtml;
  const contentRoot = entry?.contentRootDir || entry?.gamePath;
  if (!indexHtml || !contentRoot) return false;
  try {
    const root = fs.realpathSync(contentRoot);
    const index = fs.realpathSync(indexHtml);
    const rel = path.relative(root, index);
    if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || !fs.statSync(index).isFile()) return false;
    if (entry?.moduleData?.packagedType) {
      const packagedPath = entry.moduleData.packagedPath;
      let directoryPackage = false;
      if (entry.moduleData.packagedType === "package.nw" && typeof packagedPath === "string") {
        try { directoryPackage = fs.statSync(packagedPath).isDirectory(); } catch {}
      }
      const extractedRoot = directoryPackage ? packagedPath : entry.moduleData.extractedRoot;
      if ((!directoryPackage && !entry.moduleData.extractedReady) || !extractedRoot) return false;
      const extractionRel = path.relative(fs.realpathSync(extractedRoot), root);
      if (extractionRel === ".." || extractionRel.startsWith(`..${path.sep}`) || path.isAbsolute(extractionRel)) return false;
    }
    return true;
  } catch { return false; }
}

function resolveLaunchContent(entry, userDataDir) {
  const status = resolveExtractionStatus({
    entry,
    userDataDir,
    moduleId: manifest.id
  });

  if (status.extractedReady && status.indexHtml) {
    return {
      contentRootDir: status.contentRootDir,
      indexHtml: status.indexHtml
    };
  }

  return {
    contentRootDir: entry?.contentRootDir || entry?.gamePath,
    indexHtml: entry?.indexHtml || null
  };
}

function hasPreparablePackage(entry) {
  if (!["zip-exe", "package.nw"].includes(entry?.moduleData?.packagedType)) return false;
  try {
    const stat = fs.statSync(entry.moduleData.packagedPath);
    return stat.isFile() || (entry.moduleData.packagedType === "package.nw" && stat.isDirectory());
  } catch { return false; }
}

function cleanupGameData(entry, context) {
  const userDataDir = context?.userDataDir;
  if (!userDataDir) return false;
  const moduleData = entry?.moduleData && typeof entry.moduleData === "object" ? entry.moduleData : {};
  const roots = new Set();
  if (typeof moduleData.extractedRoot === "string" && moduleData.extractedRoot.trim()) {
    roots.add(moduleData.extractedRoot.trim());
  }
  const computed = resolveExtractionRoot({ entry, userDataDir, moduleId: manifest.id });
  if (computed) roots.add(computed);
  for (const root of roots) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {}
  }
  return true;
}

async function launchRuntime(runtimeId, entry, context) {
  if (runtimeId === "nwjs") {
    const resolved = resolveLaunchContent(entry, context.userDataDir);
    if (!resolved.indexHtml) {
      throw new Error("Missing index.html; extract the Construct bundle first.");
    }
    const launchEntry = {
      ...entry,
      gameType: "web",
      contentRootDir: resolved.contentRootDir,
      indexHtml: resolved.indexHtml,
      indexDir: path.dirname(resolved.indexHtml)
    };
    const runtimeSettings =
      context?.runtimeSettings && typeof context.runtimeSettings === "object"
        ? context.runtimeSettings
        : null;
    const browser = BrowserWrapper.configuration(launchEntry, WEBVIEW2_SHIM_SOURCE);
    const shimConfig = browser || getWebview2ShimConfig();
    return NwjsLauncher.launchRuntime({
      entry: browser?.entry || launchEntry,
      readinessFrame: browser?.readinessFrame,
      moduleId: manifest.id,
      userDataDir: context.userDataDir,
      settings: context.settings,
      context,
      toolsButtonVisible: context.toolsButtonVisible,
      runtimeSettings,
      cheatsFilePath: context.cheatsFilePath,
      supportsCheats: false,
      injectStart: shimConfig?.injectStart,
      extraFiles: shimConfig?.extraFiles,
      logger: context.logger,
      onRuntimeStateChange: context.onRuntimeStateChange
    });
  }

  if (runtimeId === "nwjs-patched") {
    const resolved = resolveLaunchContent(entry, context.userDataDir);
    if (!resolved.indexHtml) {
      throw new Error("Missing index.html; extract the Construct bundle first.");
    }
    const launchEntry = {
      ...entry,
      gameType: "web",
      contentRootDir: resolved.contentRootDir,
      indexHtml: resolved.indexHtml,
      indexDir: path.dirname(resolved.indexHtml)
    };
    const runtimeSettings =
      context?.runtimeSettings && typeof context.runtimeSettings === "object"
        ? context.runtimeSettings
        : null;
    const browser = BrowserWrapper.configuration(launchEntry, WEBVIEW2_SHIM_SOURCE);
    const shimConfig = browser || getWebview2ShimConfig();
    return NwjsPatchedLauncher.launchRuntime({
      entry: browser?.entry || launchEntry,
      readinessFrame: browser?.readinessFrame,
      moduleId: manifest.id,
      userDataDir: context.userDataDir,
      settings: context.settings,
      context,
      toolsButtonVisible: context.toolsButtonVisible,
      runtimeSettings,
      cheatsFilePath: context.cheatsFilePath,
      supportsCheats: false,
      patchConfig: null,
      injectStart: shimConfig?.injectStart,
      extraFiles: shimConfig?.extraFiles,
      logger: context.logger,
      onRuntimeStateChange: context.onRuntimeStateChange
    });
  }

  return null;
}

const actions = {
  revealExtraction: (entry, _payload, context) => {
    const status = resolveExtractionStatus({ entry, userDataDir: context.userDataDir, moduleId: manifest.id });
    if (!status.extractedReady || !status.extractedRoot) throw new Error("Extract this Construct bundle first.");
    getUiServices(context).shell.showItemInFolder(status.extractedRoot);
    return { extractedRoot: status.extractedRoot };
  },
  refreshExtractionStatus: (entry, _payload, context) => {
    const status = resolveExtractionStatus({
      entry,
      userDataDir: context.userDataDir,
      moduleId: manifest.id
    });
    applyExtractionStatus(entry, status);
    return {
      extractedReady: Boolean(status.extractedReady),
      extractedRoot: status.extractedReady ? status.extractedRoot || null : null,
      extractionStatus: status.extractedReady ? null : "Extract bundle first",
      constructRuntime: status.constructRuntime || null,
      packagedType: status.packagedType || null
    };
  },
  extractGame: async (entry, _payload, context) => {
    const moduleData = entry?.moduleData && typeof entry.moduleData === "object" ? entry.moduleData : {};
    const packagedType = moduleData.packagedType || null;
    const packagedPath = moduleData.packagedPath || null;

    if (!packagedType) {
      const status = resolveExtractionStatus({
        entry,
        userDataDir: context.userDataDir,
        moduleId: manifest.id
      });
      applyExtractionStatus(entry, status);
      return {
        extractedReady: Boolean(status.extractedReady),
        extractedRoot: status.extractedRoot || null,
        constructRuntime: status.constructRuntime || null,
        packagedType: status.packagedType || null
      };
    }

    if (!packagedPath) {
      throw new Error("Packaged Construct source not found.");
    }

    const extractRoot = resolveExtractionRoot({
      entry,
      userDataDir: context.userDataDir,
      moduleId: manifest.id
    });

    await extractPackage({
      packagePath: packagedPath,
      packageType: packagedType,
      extractRoot,
      userDataDir: context.userDataDir,
      logger: context.logger
    });

    writeExtractionMeta(extractRoot, {
      sourcePath: packagedPath,
      sourceType: packagedType,
      extractedAt: Date.now()
    });

    const status = resolveExtractionStatus({
      entry,
      userDataDir: context.userDataDir,
      moduleId: manifest.id
    });

    if (!status.extractedReady || !status.indexHtml) {
      throw new Error("Extraction completed but no index.html was found.");
    }

    applyExtractionStatus(entry, status);
    return {
      extractedReady: Boolean(status.extractedReady),
      extractedRoot: status.extractedRoot || null,
      constructRuntime: status.constructRuntime || null,
      packagedType: status.packagedType || null
    };
  },
  removeExtraction: (entry, _payload, context) => {
    const moduleData = entry?.moduleData && typeof entry.moduleData === "object" ? entry.moduleData : {};
    const extractRoot = resolveExtractionRoot({
      entry,
      userDataDir: context.userDataDir,
      moduleId: manifest.id
    });
    if (moduleData.extractedRoot && path.resolve(moduleData.extractedRoot) !== path.resolve(extractRoot))
      throw new Error("The extracted folder is outside this game's launcher storage.");
    try {
      fs.rmSync(extractRoot, { recursive: true, force: true });
    } catch {}

    updateModuleData(entry, {
      extractedRoot: null,
      extractedReady: false
    });
    entry.indexHtml = null;
    entry.indexDir = null;

    return {
      extractedReady: false,
      extractedRoot: null,
      packagedType: moduleData.packagedType || null
    };
  }
};

module.exports = {
  ...require("../shared/web/metadata"),
  id: manifest.id,
  manifest,
  detectGame: withGreenworksDetection(detectGame),
  filterRuntimeSupport: (entry, supported) => {
    if (entry?.moduleData?.packagedType && !hasLaunchableIndex(entry) && !hasPreparablePackage(entry)) {
      return supported.filter(rt => rt !== "electron");
    }
    return supported;
  },
  canLaunchRuntime: (runtimeId, entry) => {
    if (runtimeId === "electron") return hasLaunchableIndex(entry) || hasPreparablePackage(entry);
    return true;
  },
  getRuntimeRequirements: (entry, context) => NwjsPatchedLauncher.getRuntimeRequirements(entry, context, {
    sourceRoot: resolveLaunchContent(entry, context.userDataDir).contentRootDir
  }),
  launchRuntime,
  runtimeManagers: [NwjsRuntimeManager],
  actions,
  cleanupGameData
};
