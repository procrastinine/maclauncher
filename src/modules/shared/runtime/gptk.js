const fs = require("node:fs");
const path = require("node:path");
const { readPlistFile } = require("./app-bundle");
const crossArch = require("../../../runtime-sources/d3d-translator/apple-gptk.json").included.find(item => item.engine === "crossarch");

// The CPU module and D3DMetal share Apple's redist but have independent
// compatibility requirements. Keep the CPU files out of graphics placements.
function cpuFile(name) {
  return /^(?:CrossArchitecture\.framework|libcrossarchitecture\.(?:dll|so))$/i.test(name);
}

const PLIST = "external/CrossArchitecture.framework/Resources/Info.plist";
// Role listings and Play read every registered toolkit again, and the version
// lookup starts a plutil process. A result stays valid while each file it
// read, including the targets of its links, is unchanged.
const inspections = new Map();
function inspectCrossArch(root, observe = () => {}) {
  const files = ["lib", "."].flatMap(directory => [...crossArch.parts.map(part => part.path), PLIST].map(relative => path.join(root, directory, relative)));
  const { fileIdentity } = require("./verified-identity");
  const identities = files.map(file => fs.existsSync(file) ? fileIdentity(file) : "missing");
  const key = identities.every(Boolean) ? JSON.stringify(identities) : null;
  const previous = inspections.get(root);
  if (key && previous?.key === key) {
    for (const file of previous.observed) observe(file);
    return previous.result && { ...previous.result };
  }
  const observed = [];
  const result = readCrossArch(root, file => { observed.push(file); observe(file); });
  if (key) {
    inspections.delete(root);
    inspections.set(root, { key, observed, result });
    while (inspections.size > 32) inspections.delete(inspections.keys().next().value);
  } else inspections.delete(root);
  return result && { ...result };
}

function readCrossArch(root, observe) {
  const { inspectFile, compareVersions } = require("./translator-description");
  for (const directory of ["lib", "."]) {
    const local = relative => {
      const file = path.join(root, directory, relative);
      observe(file);
      const real = fs.realpathSync(file);
      if (!real.startsWith(root + path.sep) || !fs.statSync(real).isFile()) throw Error("Invalid CrossArch component.");
      return real;
    };
    try {
      const files = Object.fromEntries(crossArch.parts.map(({ name, path: relative }) =>
        [name, inspectFile({ path: local(relative), relative })]));
      const client = files["arm64ec-client"];
      if (client.format !== "pe" || client.form !== "builtin" || !["arm64ec", "arm64x"].includes(client.architecture) ||
          !require("./pe-exports").readPeExports(client.path, { headersOnly: true })?.isDll) continue;
      const slices = [files["arm64ec-helper"], files.framework].map(file =>
        file.slices?.find(slice => slice.architecture === "arm64" && slice.platform === 1 && [6, 8].includes(slice.fileType)));
      if (slices.some(slice => !slice)) continue;
      const metadata = local(PLIST);
      const version = readPlistFile(metadata)?.CFBundleShortVersionString;
      return { directory, version: typeof version === "string" ? version.trim() : "",
        minimumMacOS: slices.map(slice => slice.minimumMacOS).filter(Boolean).sort(compareVersions).at(-1) || null };
    } catch {
      // Missing or unreadable CPU components do not invalidate D3DMetal.
    }
  }
}

// libd3dshared looks this up dynamically on the first swap chain. Checking
// Mach-O imports or creating an offscreen D3D device cannot detect its absence.
async function windowDriverCompatibility(layout) {
  if (!layout?.unixRoot || !layout.architecture) return null;
  const file = path.join(layout.unixRoot, "winemac.so");
  try {
    const { inspectMachOExportInfo } = require("./macho-exports");
    const info = await inspectMachOExportInfo(file, { arch: layout.architecture });
    if (!info.complete || info.exports.includes("macdrv_functions") ||
        info.reexports.some(item => item.symbol === "macdrv_functions")) return null;
    const image = require("./macho-load-commands").readMachOLoadCommands(file, { architecture: layout.architecture }).slices[0];
    if (image.dependencies.some(item => item.kind === "reexport")) return null;
    return { compatible: false, reason: "D3DMetal needs a Wine window driver that exports macdrv_functions." };
  } catch {
    // An incomplete inspection cannot establish a missing export.
    return null;
  }
}

function rowDetails(row) {
  const cpu = row.translator?.crossArch;
  if (!cpu) return row;
  const version = cpu.version ? ` ${cpu.version}` : "";
  const minimum = cpu.minimumMacOS?.replace(/(\.0)+$/, "");
  return { ...row, componentSummary: `CrossArch${version} (ARM64 Wine${minimum ? `, macOS ${minimum}+` : ""})` };
}

module.exports = { cpuFile, crossArch, inspectCrossArch, rowDetails, windowDriverCompatibility };
