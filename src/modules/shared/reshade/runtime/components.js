const fs = require("node:fs");
const path = require("node:path");
const Native = require("../../runtime/bundled-native");
const Host = require("../../runtime/host-capabilities");
const Requirements = require("../../runtime/feature-requirements");
const FSR = require("../temporal/fsr");
const FSRSource = require("../temporal/fsr/source.json");
const FSR4 = require("../temporal/fsr4");
const FSR4Source = require("../temporal/fsr4/source.json");
const ANR = require("../generation/anr");

function getComponents({ root = require("../index").runtimeRoot(), platform = process.platform, macOSVersion, hardwareArch,
  installed = [], userDataDir, settings } = {}) {
  const host = Host.getHostCapabilities();
  const systemVersion = macOSVersion === undefined ? (platform === "darwin" ? Native.systemVersionSync() : null) : macOSVersion;
  const actual = { platform, macOSVersion: systemVersion, hardwareArch: hardwareArch === undefined ? host.hardwareArch : hardwareArch };
  let record;
  try { record = JSON.parse(fs.readFileSync(path.join(root, "runtime.json"), "utf8")); } catch { record = {}; }
  const hasProcessor = record.schema === 1 && typeof record.minimumMacOS === "string" &&
    fs.existsSync(path.join(root, "libreshade-macos.dylib"));
  const graphics = record.features?.graphics || {};
  const spatial = graphics.spatialMethods || [], temporal = graphics.temporalMethods || [];
  // Payload presence and host compatibility are separate: an older macOS can
  // still report an included provider and the OS version it requires.
  const fsr = FSR.inspect(root);
  const fsr4 = FSR4.inspect(root);
  const xess = require("../xess").resolve(root, {platform:"darwin"});
  const supportFor = (floor, required = {}) => Requirements.requirementSupport({ platform: "darwin", ...required, minimumMacOS: floor }, actual);
  const hostSupports = (floor, required) => supportFor(floor, required).supported !== false;
  const nativeFloor = record.minimumMacOS || Requirements.METALFX.spatial.minimumMacOS;
  const status = (included, floor, required) => {
    if (!included) return "Not included";
    const support = supportFor(floor, required);
    if (support.supported !== false) return "Included";
    return support.reason === `Requires macOS ${floor} or later.` ? `Requires macOS ${floor}` : support.reason.replace(/\.$/, "");
  };
  const nativeAvailable = included => Boolean(included && hasProcessor && hostSupports(nativeFloor));
  const metalIncluded = hasProcessor && (spatial.includes("metalfx") || temporal.includes("metalfx"));
  const hardware = require("../hardware-support").snapshot(root, {platform});
  const metalNames = {spatial:"Spatial scaling",temporal:"Temporal scaling",denoised:"Denoised scaling",interpolation:"Frame interpolation"};
  const metalSupport = hardware.state === "ready" ? Object.entries(metalNames).map(([name,label]) =>
    `${label}: ${require("../hardware-support").operationReason(hardware,name,{macOSVersion:systemVersion}) ||
      (hardware.devices.some(row=>row.metalfx[name].supported)?"GPU supported":"GPU support unknown")}`).join(". ")+"." : "";
  const rows = [{
    id: "metalfx", label: "Apple MetalFX", version: platform === "darwin" ? [hardware.device?.name,systemVersion ? `macOS ${systemVersion}` : null].filter(Boolean).join(" · ") || null : null,
    status: !hostSupports(Requirements.METALFX.spatial.minimumMacOS) ? `Requires macOS ${Requirements.METALFX.spatial.minimumMacOS.replace(/\.0$/, "")}` : metalIncluded ? "Provided by macOS" : "Not included",
    available: nativeAvailable(metalIncluded),
    description: ["Spatial scaling uses the shared image. Temporal scaling and interpolation need scene inputs; denoised scaling also needs noisy color and material inputs.",metalSupport].filter(Boolean).join(" "),
    requirements: `Provided by macOS; no download. Spatial and temporal scaling require macOS ${Requirements.METALFX.spatial.minimumMacOS} or later; denoised scaling and interpolation require macOS ${Requirements.METALFX.denoised.minimumMacOS} or later. Available methods also depend on the included graphics processor and supplied inputs.`
  }, {
    id: "fsr1", label: "AMD FSR 1", status: status(hasProcessor && spatial.includes("fsr1"), nativeFloor),
    available: nativeAvailable(spatial.includes("fsr1")),
    description: "Spatial EASU upscaling and RCAS sharpening use the current game image.",
    requirements: `Included with MacLauncher on macOS ${nativeFloor} or later. No models or separate download.`
  }];
  for (const method of ["fsr2", "fsr3"]) {
    const present = hasProcessor && temporal.includes(method) && fsr?.methods.includes(method);
    const floor = fsr?.minimumMacOSByMethod?.[method] || FSRSource.minimumMacOS;
    rows.push({ id: method, label: method === "fsr2" ? "AMD FSR 2.2" : "AMD FSR 3.1", version: present ? FSRSource[method].version : null,
      status: status(present, floor), available: nativeAvailable(present) && hostSupports(floor),
      description: "Native Metal temporal upscaling and RCAS sharpening.",
      requirements: `macOS ${floor} or later. Requires renderer-provided depth, motion vectors, jitter and camera projection data. No model download.` });
  }
  // An accepted older payload keeps its own, higher macOS floor.
  const fsr4Present = hasProcessor && temporal.includes("fsr4") && fsr4, fsr4Floor = fsr4?.minimumMacOS || FSR4Source.minimumMacOS;
  rows.push({ id: "fsr4", label: "AMD FSR 4.1", version: fsr4Present ? fsr4.version : null,
    status: status(fsr4Present, fsr4Floor, Requirements.FSR4), available: nativeAvailable(fsr4Present) && hostSupports(fsr4Floor, Requirements.FSR4),
    description: "Native Metal neural temporal upscaling. The FSR 4.1.1 profiles are included; the FSR 4.1.2 Lite profiles use model data that is downloaded or imported separately.",
    requirements: `macOS ${fsr4Floor} or later and an Apple Silicon GPU, for ARM and Intel game processes. Requires renderer-provided depth, motion vectors and camera jitter.`
  }, {
    id:"xess",label:"Intel XeSS",version:xess?record.version:null,
    status:status(Boolean(xess),xess?.descriptor.minimumMacOS||nativeFloor),
    available:nativeAvailable(Boolean(xess))&&hostSupports(xess?.descriptor.minimumMacOS||nativeFloor),
    description:"Included macOS GPU adapter for XeSS super resolution"+(xess?.generation?" and frame generation":"")+". Original Intel runtime files are managed separately.",
    requirements:"The adapter follows the MacLauncher graphics package version. Its declared Intel SDK dependency and a compatible GPU compute host are required.",
    ...(xess?{providerABI:xess.descriptor.providerABI,sdkRevision:xess.descriptor.sdk.commit,operations:["superresolution",...(xess.generation?["interpolate"]:[])]}:{})
  });
  // ANR models are prepared in the launcher profile; the payload ships only
  // the runtime that runs them.
  const anrIncluded = hasProcessor && graphics.anrGenerationAPI === 1 && Boolean(ANR.resolve(root, {platform: "darwin", hardwareArch: "arm64"}));
  const anrFloor = ANR.Source.minimumMacOS, anrHost = {hardwareArchitectures: ["arm64"]};
  // The version Play would use: a saved default, otherwise a ready installed one.
  const anrSelected = anrIncluded && userDataDir ? require("./anr-manager").selection({ userDataDir, settings }).current : null;
  const anrModels = anrSelected?.ready ? anrSelected : null;
  const anrReleases = anrIncluded && userDataDir ? require("./anr-manager").core.listInstalled(userDataDir) : [];
  const anrStatus = status(anrIncluded, anrFloor, anrHost);
  rows.push({
    id: "anr", label: "Apex Neural Rendering", version: anrModels ? anrModels.version : null,
    status: !anrIncluded ? "Not included in installed graphics package" : anrStatus === "Included" ? anrModels ? "Models installed" : "Models required" : anrStatus,
    available: nativeAvailable(anrIncluded) && hostSupports(anrFloor, anrHost) && Boolean(anrModels),
    capabilities: anrIncluded ? anrReleases.map(row => ({id: row.version, label: `Apex Neural Rendering ${row.version}`, available: row.ready !== false})) : [],
    description: (anrIncluded ? "" : "The installed graphics package does not include the ANR generation runtime. ") + "Neural scene frame generation from 2× to 5× at 1920×1080, 2560×1440 or 3840×2160 output. The models come from Apex's macOS kit, which is downloaded or imported separately.",
    requirements: `macOS ${anrFloor} or later on Apple Silicon. Requires renderer-provided depth, motion vectors, jitter, the camera near plane and a finite far plane or declared infinite depth.`
  }, {
    id: "lossless", label: "Lossless Scaling", status: installed.length ? `${installed.length} ${installed.length === 1 ? "model file imported" : "model files imported"}` : "Models required",
    available: installed.length > 0,
    description: "Two model families with separate availability: LS1 spatial upscaling and LSFG frame generation. Both use compatible models from a purchased copy.",
    requirements: "Steam ownership is required. The row opens the ways to get them: download with Steam, find an existing installation or import a DLL."
  });
  return rows;
}
module.exports = { getComponents };
