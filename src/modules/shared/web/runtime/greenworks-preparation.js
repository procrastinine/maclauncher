const fs = require("node:fs");
const { cloneOrCopySync } = require("../../copy-file");
const path = require("node:path");
const Nwjs = require("./nwjs-manager");
const Greenworks = require("./greenworks-runtime");
const Sdk = require("./greenworks-sdk");
const GameData = require("../../game-data");
const AppId = require("../../runtime/steamworks/app-id");
const Steam = require("../../runtime/steamworks");
const SteamProfiles = require("../../runtime/steamworks/profiles");
const Ticket = require("../../runtime/steamworks/ticket");
const ProfileCatalog = require("../../runtime/included-package-metadata").resolve(require("../../runtime/steamworks/profiles.json"));
const { versionAtLeast, systemVersionSync } = require("../../runtime/bundled-native");
const Contracts = require("./greenworks-contracts.json");

const { LIMITS, findGreenworksTargets, recordedGreenworksTargets, withGreenworksDetection, contained } = require("./greenworks-detection");
const { attemptSteam } = require("../../runtime/steamworks/attempt");

function failure(message, code) { return Object.assign(new Error(message), { code }); }

function resolveRuntimeConfig(options = {}) {
  return Nwjs.resolveRuntimeConfig(options);
}

// The Greenworks bridge a launch adds: only for a game whose record lists
// Greenworks from detection, and only when the NW.js version Play uses has a
// Greenworks ABI. Otherwise the game starts with its own files.
function resolveGreenworksRequirement({ entry, managerSettings, runtimeData, sourceRoot, userDataDir } = {}) {
  const none = { needsGreenworks: false, greenworksVersion: null, targets: [] };
  const targets = recordedGreenworksTargets(entry, sourceRoot || entry?.contentRootDir || entry?.gamePath);
  if (!targets.length) return none;
  const { version } = resolveRuntimeConfig({ managerSettings, runtimeData, userDataDir, needsGreenworks: true });
  const custom = require("../../runtime/custom-runtime");
  const hostVersion = custom.isPath(version)
    ? Nwjs.core.resolveBestInstalled({ userDataDir, version, variant: "sdk" })?.runtimeVersion : version;
  if (!hostVersion || !Contracts.some(item => item.nwVersion === hostVersion))
    return { ...none, unavailable: `No Greenworks ABI is available for NW.js ${hostVersion || version || "without a known version"}.` };
  const bridgeVersion = runtimeData?.greenworksVersion || managerSettings?.customDefaults?.greenworks || hostVersion;
  return { needsGreenworks: true, greenworksVersion: bridgeVersion, targets,
    ...(custom.isPath(version) ? { nwVersion: hostVersion, hostRuntimeId: version } : {}) };
}

function selectedContract(version, install) {
  const contract = Contracts.find(item => item.nwVersion === (install?.custom ? install.runtimeVersion : version));
  if (!contract) throw failure(`No Greenworks ABI is available for NW.js ${version}.`, "GREENWORKS_ABI_UNVERIFIED");
  return contract;
}

function selectedHost(context, version, entry, requestedArchitecture) {
  const Architecture = require("../../runtime/architecture");
  const arch = Architecture.chooseArchitecture({ request: { architecture: requestedArchitecture },
    saved: entry?.runtimeData?.[context.runtimeId || "nwjs"]?.architecture, settings: context.settings, managerId: "nwjs" });
  const host = Nwjs.core.resolveBestInstalled({ userDataDir: context.userDataDir, version, variant: "sdk", platform: process.platform, arch });
  return { host, architecture: host ? host.platformKey === "osx-x64" ? "x86_64" : "arm64" : arch === "x64" ? "x86_64" : arch };
}

async function assertHostFloor(contract, { platform = process.platform, systemVersion } = {}) {
  if (platform !== "darwin") return;
  if (systemVersion === undefined) systemVersion = systemVersionSync();
  if (!/^\d+\.\d+(?:\.\d+)?$/.test(systemVersion || "")) throw failure("The macOS version could not be checked.", "GREENWORKS_OS_UNKNOWN");
  if (!versionAtLeast(systemVersion, contract.minimumMacOS)) throw failure(`Greenworks ${contract.greenworksVersion} requires macOS ${contract.minimumMacOS} or newer.`, "GREENWORKS_OS_UNSUPPORTED");
}

function resolveApiRoute({ contract, sdk, getNativeSdk, context, architecture, host }) {
  const mode = context.runtimeSettings?.steamApiMode || "auto";
  if (!["auto", "native"].includes(mode)) throw failure("Choose Automatic or Native Steam for this bridge.", "GREENWORKS_API_MODE_INVALID");
  const profileId = contract.helperAbiProfile || contract.offlineAbiProfile;
  const listedProfile = ProfileCatalog.find(profile => profile.id === profileId);
  if (mode === "auto" && profileId && (!listedProfile || listedProfile.architectures.includes(architecture))) {
    const { pin, profile } = SteamProfiles.selectProfile({ id: profileId, architecture, requiredInterfaces: contract.interfaces });
    if (profile.hostVersion !== contract.nwVersion || profile.sdkVersion !== contract.sdkVersion)
      throw failure("The selected Greenworks offline profile changed.", "GREENWORKS_ABI_UNVERIFIED");
    const helper = Steam.resolveBundledLibrary({ resourcesRoot: context.resourcesRoot, architecture, interfaces: pin.qualifiedInterfaces, catalog: [pin] });
    if (!helper.ready) throw failure(helper.reason || "The Greenworks Steam API library is unavailable.", "GREENWORKS_API_UNAVAILABLE");
    const ticket = Ticket.resolveBundledTicket({ resourcesRoot: context.resourcesRoot, architecture, version: profile.encryptedTicketVersion });
    if (!ticket.ready) throw failure(ticket.reason || "The Greenworks encrypted-ticket loader is unavailable.", "GREENWORKS_TICKET_UNAVAILABLE");
    if (profile.encryptedTicketSourceKind !== "owned" || profile.encryptedTicketVersion !== ticket.version ||
        profile.encryptedTicketPolicy !== "unavailable" || ticket.policy !== "unavailable")
      throw failure("The selected Greenworks encrypted-ticket loader changed.", "GREENWORKS_ABI_UNVERIFIED");
    return { mode: "offline", profile, helper, ticket, architecture };
  }
  const nativeSdk = sdk || getNativeSdk?.();
  if (!nativeSdk?.apiLibraryPath) throw failure(`${nativeSdk?.nativeApiReason ? "The imported native Steam API changed." : "This native Steam route requires SDK 1.63 libsteam_api.dylib."} Use Runtimes → NW.js → Greenworks → Import Steamworks SDK 1.63…`, "GREENWORKS_NATIVE_API_UNAVAILABLE");
  return { mode: "native", sdk: nativeSdk, architecture };
}

function nativePrerequisites(entry, context, requirement, install, sourceRoot, selectedArchitecture) {
  const contract = selectedContract(requirement.greenworksVersion, install);
  const selected = selectedHost(context, requirement.hostRuntimeId || contract.nwVersion, entry, selectedArchitecture);
  if (selectedArchitecture) selected.architecture = selectedArchitecture;
  const apiRoute = resolveApiRoute({ contract, context, ...selected, getNativeSdk: () => {
    const sdk = Sdk.resolveQualifiedTicket({ userDataDir: context.userDataDir,
      gameRoots: [entry.gamePath, sourceRoot || entry.contentRootDir, ...requirement.targets], bridgeDir: install?.installDir });
    if (!sdk) throw failure("Native Steam requires libsdkencryptedappticket.dylib from SDK 1.63. Use Runtimes → NW.js → Greenworks → Import Steamworks SDK 1.63…", "GREENWORKS_TICKET_UNAVAILABLE");
    return sdk;
  } });
  const sdk = apiRoute.ticket || apiRoute.sdk;
  const appId = AppId.readGameAppId({ gameRoot: sourceRoot || entry.contentRootDir || entry.gamePath, extraRoots: requirement.targets });
  if (appId.status === "invalid" || appId.status === "conflict") throw failure("The game's Steam application ID metadata is invalid or conflicting.", "GREENWORKS_APP_ID_INVALID");
  if (apiRoute.mode === "offline" && !appId.value) throw failure("The game's Steam application ID could not be found.", "GREENWORKS_APP_ID_REQUIRED");
  return { contract, sdk, apiRoute, appId };
}

// Greenworks downloads join Play's question as an optional offer. A missing or
// unusable part, or a declined download, leaves the game to start without it.
async function getRuntimeRequirements(entry, context, { sourceRoot } = {}) {
  if (context.runtimeId !== "nwjs" && context.runtimeId !== "nwjs-patched") return [];
  return attemptSteam(async () => {
    const requirement = resolveGreenworksRequirement({
      entry,
      userDataDir: context.userDataDir,
      managerSettings: context.settings?.runtimes?.nwjs,
      runtimeData: entry.runtimeData?.[context.runtimeId],
      sourceRoot: sourceRoot || entry.contentRootDir || entry.gamePath
    });
    if (requirement.unavailable) context.logger?.info?.(`[greenworks] Starting without the Steam bridge: ${requirement.unavailable}`);
    if (!requirement.needsGreenworks) return [];
    const installed = Greenworks.listInstalled(context.userDataDir).find(item => item.version === requirement.greenworksVersion);
    await assertHostFloor(selectedContract(requirement.greenworksVersion, installed));
    // Loader/ABI prerequisites are checked before any host/bridge consent.
    // Package installation is separate from a complete native Steam dependency.
    const { sdk } = nativePrerequisites(entry, context, requirement, installed, sourceRoot);
    if (sdk.installDir) context.recordRuntimeUse?.({ managerId: "nwjs", version: sdk.version,
      sectionId: "greenworks", sourcePath: sdk.installDir });
    if (installed?.ready !== false && installed) {
      context.recordRuntimeUse?.({ managerId: "nwjs", version: installed.version,
        sectionId: "greenworks", sourcePath: installed.installDir });
      return [];
    }
    return [{ managerId: "nwjs", version: requirement.greenworksVersion, installOptions: { sectionId: "greenworks" },
      optional: true, companion: true, silentFallback: true, detail: "Lets this game reach Steam." }];
  }, { context, label: "Greenworks", fallback: [] });
}

async function prepareLaunchEnvironment({ entry, context, install, sourceRoot, runtimeVersion, architecture, baseEnvironment = process.env }) {
  const requirement = resolveGreenworksRequirement({ entry, sourceRoot,
    managerSettings: context.settings?.runtimes?.nwjs, runtimeData: { version: runtimeVersion } });
  if (!requirement.needsGreenworks) return null;
  await assertHostFloor(selectedContract(requirement.greenworksVersion, install));
  const { contract, sdk, apiRoute, appId } = nativePrerequisites(entry, context, requirement, install, sourceRoot, architecture);
  if (typeof context.prepareSteamApi !== "function") throw failure("The native Steam API launch service is unavailable.", "GREENWORKS_NATIVE_API_UNAVAILABLE");
  const request = { required: true, appId: appId.value, arch: architecture, symbols: contract.symbols, interfaces: contract.interfaces,
    nativeLibraryPaths: apiRoute.mode === "native" ? [sdk.apiLibraryPath] : [],
    ...(apiRoute.mode === "offline" ? { abiProfile: apiRoute.profile.id, version: apiRoute.profile.helperVersion, preferOffline: true } : {}),
    ownedDirectory: path.join(GameData.resolveGameRuntimeDir(context.userDataDir, entry.gameId, context.runtimeId), "steam-api") };
  const steam = await context.prepareSteamApi(request, { baseEnvironment });
  if (!steam?.libraryPath || !steam.environment || steam.mode !== apiRoute.mode ||
      steam.mode === "offline" && steam.abiProfile !== apiRoute.profile.id)
    throw failure("The native Steam API result differs from the selected Greenworks route.", "GREENWORKS_ABI_UNVERIFIED");
  return { ...steam, sdk, requirement };
}

// The Greenworks bridge and its Steam API for one launch, or null when any part
// is unavailable. The game then starts with its own files.
async function prepareGreenworks({ entry, context, requirement, version, sourceRoot, architecture }) {
  if (!requirement?.needsGreenworks) return null;
  return attemptSteam(async () => {
    const install = module.exports.ensureGreenworksInstalled({ userDataDir: context.userDataDir, version: requirement.greenworksVersion || version });
    const steam = await module.exports.prepareLaunchEnvironment({ entry, context, install, sourceRoot, runtimeVersion: version, architecture });
    return steam ? { install, steam } : null;
  }, { context, label: "Greenworks" });
}

function ensureGreenworksInstalled({ userDataDir, version }) {
  const exact = Greenworks.normalizeNwVersion(version);
  const install = Greenworks.listInstalled(userDataDir).find(item => item.version === exact);
  if (install?.ready !== false && install) return install;
  throw failure(install?.reason || `Greenworks for the selected NW.js ${exact} is not installed.`, "GREENWORKS_UNAVAILABLE");
}

function materializeDirectory(wrapperDir, sourceRoot, relative) {
  let destination = wrapperDir, source = sourceRoot;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    destination = path.join(destination, part); source = path.join(source, part);
    let stat;
    try { stat = fs.lstatSync(destination); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (stat?.isSymbolicLink()) { fs.unlinkSync(destination); stat = null; }
    if (stat && !stat.isDirectory()) throw failure("Greenworks overlay path is not a directory.", "GREENWORKS_OVERLAY_INVALID");
    if (!stat) {
      fs.mkdirSync(destination);
      for (const entry of fs.readdirSync(source, { withFileTypes: true })) fs.symlinkSync(path.join(source, entry.name), path.join(destination, entry.name));
    }
  }
  return destination;
}

function copyOwnedTree(source, destination) {
  const stat = fs.lstatSync(source);
  let existing;
  try { existing = fs.lstatSync(destination); } catch (error) { if (error.code !== "ENOENT") throw error; }
  // The wrapper initially links original files. Always detach the destination
  // before replacement; writing through one of those links edits the game.
  if (existing?.isSymbolicLink()) { fs.unlinkSync(destination); existing = null; }
  if (stat.isDirectory()) {
    if (existing && !existing.isDirectory()) throw failure("Greenworks overlay destination has an incompatible file.", "GREENWORKS_OVERLAY_INVALID");
    fs.mkdirSync(destination, { recursive: true });
    for (const name of fs.readdirSync(source)) copyOwnedTree(path.join(source, name), path.join(destination, name));
  } else if (stat.isFile()) {
    if (existing && !existing.isFile()) throw failure("Greenworks overlay destination has an incompatible directory.", "GREENWORKS_OVERLAY_INVALID");
    cloneOrCopySync(source, destination);
  } else if (stat.isSymbolicLink()) {
    if (existing) fs.unlinkSync(destination);
    fs.symlinkSync(fs.readlinkSync(source), destination);
  } else throw failure("Greenworks package contains an unsupported file type.", "GREENWORKS_OVERLAY_INVALID");
}

function overlayGreenworks({ wrapperDir, sourceRoot, greenworksDir, targets, steam }) {
  if (!greenworksDir) return;
  for (const target of targets || []) {
    const relative = path.relative(sourceRoot, target);
    if (!contained(sourceRoot, target)) throw failure("Greenworks target is outside the original game.", "GREENWORKS_OVERLAY_INVALID");
    const destination = relative ? materializeDirectory(wrapperDir, sourceRoot, relative) : wrapperDir;
    copyOwnedTree(greenworksDir, destination);
    if (steam) {
      const libraryRoot = path.join(destination, "lib");
      fs.mkdirSync(libraryRoot, { recursive: true });
      const libraryStat = fs.lstatSync(libraryRoot);
      if (!libraryStat.isDirectory() || libraryStat.isSymbolicLink()) throw failure("Greenworks native aliases require an owned library directory.", "GREENWORKS_OVERLAY_INVALID");
      for (const [name, source] of [[Sdk.PIN.filename, steam.sdk.libraryPath], [Sdk.PIN.api.filename, steam.libraryPath]]) {
        const alias = path.join(libraryRoot, name);
        try { fs.unlinkSync(alias); } catch (error) { if (error.code !== "ENOENT") throw error; }
        fs.symlinkSync(source, alias);
      }
    }
  }
}

module.exports = { LIMITS, resolveRuntimeConfig, findGreenworksTargets, recordedGreenworksTargets, withGreenworksDetection, resolveGreenworksRequirement,
  selectedHost, assertHostFloor, resolveApiRoute, selectedContract, nativePrerequisites, prepareLaunchEnvironment, prepareGreenworks,
  getRuntimeRequirements, ensureGreenworksInstalled, overlayGreenworks };
