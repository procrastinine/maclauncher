const fs = require("node:fs");
const path = require("node:path");
const { createDetectionSession } = require("../detection");
const App = require("../shared/runtime/app-bundle");
const { getHostCapabilities } = require("../shared/runtime/host-capabilities");
const { readMachOLoadCommands } = require("../shared/runtime/macho-load-commands");
const { readPeExports } = require("../shared/runtime/pe-exports");
const { readZipEntry } = require("../shared/runtime/zip");
const Windows = require("../crossover/detect");

const host = () => getHostCapabilities().hardwareArch;
const absolute = value => typeof value === "string" && path.isAbsolute(value) && !/[\0\r\n]/.test(value);
const kind = (format, plugin = false) => ({ format, ...(plugin ? { plugin } : {}) });

// The converter accepts Linux programs, not object files, console binaries or
// arbitrary shared libraries. A PIE has ET_DYN and a nonzero entry point.
function linuxFile(file, io) {
  const header = io.readBytes(file, 0, 64);
  if (!header || header.length < 52 || header.readUInt32BE(0) !== 0x7f454c46 ||
      header[5] !== 1 || header[6] !== 1 || ![0, 3].includes(header[7])) return null;
  const wide = header[4] === 2;
  if (!wide && header[4] !== 1 || wide && header.length < 64 ||
      header.readUInt16LE(wide ? 52 : 40) !== (wide ? 64 : 52)) return null;
  const type = header.readUInt16LE(16), machine = header.readUInt16LE(18);
  if (![2, 3].includes(type) || !(wide ? [62, 183, 243, 21, 8] : [3, 40, 8]).includes(machine)) return null;
  if (file.endsWith(".so") && type === 3 && machine === 62 && wide) {
    const symbols = io.readBytes(file, 0, 2 * 1024 * 1024);
    return symbols?.includes(Buffer.from("VSTPluginMain\0")) ? kind("Linux VST", true) : null;
  }
  const offset = wide ? Number(header.readBigUInt64LE(32)) : header.readUInt32LE(28);
  const count = header.readUInt16LE(wide ? 56 : 44), stride = wide ? 56 : 32;
  if (/\.so(?:\.|$)/i.test(path.basename(file)) || !(wide ? header.readBigUInt64LE(24) : header.readUInt32LE(24)) ||
      !count || header.readUInt16LE(wide ? 54 : 42) !== stride || offset < (wide ? 64 : 52) ||
      offset + count * stride > io.stat(file).size) return null;
  return kind(header.toString("ascii", 8, 10) === "AI" && [1, 2].includes(header[10]) ? "AppImage" : "Linux ELF");
}

function windowsPlugin(file, detection) {
  const pe = readPeExports(file, { detection });
  if (!pe?.isDll || !["x86", "x86_64"].includes(pe.architecture)) return null;
  if (pe.exports.get("GetPluginFactory")?.executable) return kind("Windows VST 3", true);
  return pe.exports.get("VSTPluginMain")?.executable || pe.exports.get("main")?.executable ? kind("Windows VST", true) : null;
}

function pluginBundle(folder, io) {
  if (/\.vst3$/i.test(folder)) {
    for (const cpu of ["x86_64-win", "x86-win"]) {
      const dir = path.join(folder, "Contents", cpu);
      for (const item of io.readdir(dir)) {
        if (!item.isFile() || !/\.(?:vst3|dll)$/i.test(item.name)) continue;
        const file = path.join(dir, item.name);
        if (Windows.inside(fs.realpathSync(folder), fs.realpathSync(file)) && windowsPlugin(file, io))
          return { ...kind("Windows VST 3", true), executablePath: file };
      }
    }
  }
  if (!/\.(?:vst|component)$/.test(folder)) return null;
  const file = App.resolveAppBundleExecutablePath(folder);
  if (!file || !Windows.inside(fs.realpathSync(folder), fs.realpathSync(file))) return null;
  let architectures;
  try { architectures = readMachOLoadCommands(file).architectures; } catch { return null; }
  const unit = folder.endsWith(".component");
  if (!architectures.includes("i386") || architectures.includes(host() === "arm64" ? "arm64" : "x86_64") &&
      (!unit || App.readInfoPlist(folder, { detection: io })?.AudioComponents)) return null;
  return { ...kind(unit ? "Mac Audio Unit" : "Mac VST", true), executablePath: file };
}

function zipInput(file, io) {
  const entries = io.readZipEntries(file)?.entries || [];
  if (entries.some(item => /\.(?:exe|x86_64|x86|AppImage|elf)$/i.test(item.name))) return kind("Program archive");
  if (entries.some(item => /\.(?:vst3?|component)(?:\/|$)/i.test(item.name))) return kind("Plug-in archive", true);
  // A DLL or .so alone is weak evidence. Check a bounded number of members
  // in memory with the same binary readers as a loose plug-in or program.
  let budget = 16 * 1024 * 1024, attempts = 16;
  for (const entry of entries) {
    if (!/\.(?:dll|so|bin)$/i.test(entry.name) && !/(?:^|\/)[^.\/]+$/.test(entry.name)) continue;
    const length = Math.max(entry.uncompressedSize, entry.compressedSize);
    if (!Number.isSafeInteger(length) || length < 52 || length > budget || entry.flags & 1) continue;
    if (!attempts--) break;
    budget -= length;
    let bytes;
    try { bytes = readZipEntry(file, entry, { maxOutputBytes: length }); } catch { continue; }
    if (!bytes) continue;
    const reader = { stat: () => ({ size: bytes.length, isFile: () => true }),
      readBytes: (_, offset, size) => bytes.subarray(offset, offset + size) };
    const info = /\.dll$/i.test(entry.name) ? windowsPlugin(file, reader) : linuxFile(entry.name, reader);
    if (info) return info.plugin ? kind("Plug-in archive", true) : kind("Program archive");
  }
  return null;
}

function packageFile(file, io) {
  const b = io.readBytes(file, 0, 20000);
  if (!b?.length) return null;
  const ext = path.extname(file).toLowerCase();
  if (ext === ".deb" && b.toString("ascii", 0, 21) === "!<arch>\ndebian-binary") return kind("Debian package");
  if (ext === ".rpm" && b.length >= 96 && b.readUInt32BE(0) === 0xedabeedb) return kind("RPM package");
  if ([".snap", ".squashfs"].includes(ext) && b.toString("ascii", 0, 4) === "hsqs") return kind("SquashFS");
  if (ext === ".flatpak" && b.includes("ostree.")) return kind("Flatpak");
  if (ext === ".flatpakref" && /^\[Flatpak Ref\]\s*$/m.test(b.toString()) && /^Name=.+/m.test(b.toString())) return kind("Flatpak reference");
  if ([".run", ".sh"].includes(ext) && b.toString("ascii", 0, 2) === "#!" &&
      (ext === ".run" || /makeself/i.test(b.toString()))) return kind("Linux installer");
  if (ext === ".msi" && b.subarray(0, 8).toString("hex") === "d0cf11e0a1b11ae1") return kind("Windows Installer");
  if (ext === ".dmg" && io.stat(file).size >= 512 && io.readBytes(file, io.stat(file).size - 512, 4)?.toString() === "koly")
    return kind("Disk image");
  if (/\.(?:tar(?:\.(?:gz|xz|bz2|zst))?|tgz|txz|tbz2)$/i.test(file) &&
      (b.toString("ascii", 257, 262) === "ustar" || /^(?:1f8b|fd377a585a00|425a68|28b52ffd)/.test(b.subarray(0, 6).toString("hex"))))
    return kind("Tar archive");
  if (ext === ".zip") return zipInput(file, io);
  return null;
}

function directoryInput(folder, io) {
  if (/\.(vst3?|component)$/i.test(folder)) return pluginBundle(folder, io);
  const items = io.readdir(folder);
  // A mixed distribution keeps the launcher's Windows executable selection.
  if (items.some(item => item.isFile() && /\.exe$/i.test(item.name))) return null;
  if (io.stat(path.join(folder, "files"))?.isDirectory() &&
      /^\[Application\]\s*$/m.test(io.readBytes(path.join(folder, "metadata"), 0, 65536)?.toString() || ""))
    return kind("Flatpak application");
  const programs = [];
  for (const dir of [folder, path.join(folder, "bin"), path.join(folder, "usr", "bin")]) {
    if (dir !== folder && (!io.stat(dir)?.isDirectory() || !Windows.inside(fs.realpathSync(folder), fs.realpathSync(dir)))) continue;
    for (const item of dir === folder ? items : io.readdir(dir)) {
      if (!item.isFile() || item.name.startsWith(".") || /\.so(?:\.|$)/i.test(item.name)) continue;
      if (!/\.(?:appimage|bin|elf|x86|x86_64)$/i.test(item.name) && !(io.stat(path.join(dir, item.name))?.mode & 0o111)) continue;
      const file = path.join(dir, item.name), info = linuxFile(file, io);
      if (info) programs.push({ ...info, executablePath: file });
    }
    if (programs.length) break;
  }
  if (programs.length > 1) throw Object.assign(new Error("Choose the Linux program to convert."), {
    code: "DETECTION_CONFLICT", choices: programs.map(item => item.executablePath)
  });
  if (programs.length) return programs[0];
  // DAISY accepts a collection of plug-ins. Require at least one actual
  // module so a folder of DLL dependencies does not become a library entry.
  for (const item of items) {
    const file = path.join(folder, item.name);
    if (item.isDirectory() && /\.(?:vst3?|component)$/i.test(item.name) && pluginBundle(file, io) ||
        item.isFile() && /\.(?:dll|vst3)$/i.test(item.name) && windowsPlugin(file, io) ||
        item.isFile() && item.name.endsWith(".so") && linuxFile(file, io)?.plugin)
      return kind("Audio plug-in folder", true);
  }
  return null;
}

// Fallback only. An engine that recognizes the same program keeps its tools
// and defaults, and gets DAISY as a provider below.
function detectGame({ inputPath, stat, detection: io, isAppBundle }) {
  if (isAppBundle) return null;
  const info = stat.isDirectory() ? directoryInput(inputPath, io)
    : /\.(dll|vst3)$/i.test(inputPath) ? windowsPlugin(inputPath, io)
    : linuxFile(inputPath, io) || packageFile(inputPath, io);
  if (!info) return null;
  if (info.plugin) {
    info.inspectionOnly = true;
    info.inspectionReason = "Use Convert in Audio plug-ins to build Mac plug-ins for an audio host.";
  }
  const name = path.basename(inputPath, stat.isDirectory() ? "" : path.extname(inputPath));
  return { moduleId: "daisy", engine: "daisy", gameType: "native", name, gamePath: inputPath,
    contentRootDir: stat.isDirectory() ? inputPath : path.dirname(inputPath), moduleData: info };
}

function macSupported(cpus, hardware) {
  return Array.isArray(cpus) && !cpus.includes("arm64") &&
    (cpus.includes("x86_64") ? hardware === "arm64" : cpus.includes("i386"));
}

function macEvidence(appPath) {
  const bundle = App.inspectApplicationBundle(appPath);
  if (!bundle) return null;
  try {
    const slices = readMachOLoadCommands(bundle.executablePath).slices;
    if (!slices.every(s => s.fileType === 2 && (s.platform == null || [1, 6].includes(s.platform)))) return null;
    return { appPath, executablePath: bundle.executablePath, executableArchitectures: slices.map(s => s.architecture) };
  } catch { return null; }
}

function decorateEntry(entry) {
  const id = entry.moduleId || entry.engine;
  if (["daisy", "generic-app", "crossover", "java"].includes(id)) return entry;
  const app = entry.nativeAppPath || entry.gamePath;
  let evidence;
  if (absolute(app) && /\.app$/i.test(app)) evidence = macEvidence(app);
  else if (entry.moduleData?.packagedType?.startsWith("elf-") || ["linux-fused", "appimage"].includes(entry.moduleData?.sourceKind) ||
           id === "unity" && !/\.exe$/i.test(entry.gamePath)) {
    const file = entry.moduleData?.packagedPath || entry.gamePath;
    if (absolute(file) && fs.existsSync(file)) {
      const { helpers } = createDetectionSession(file);
      const info = linuxFile(file, helpers);
      if (info && !info.plugin) evidence = { ...info, executablePath: file };
    }
  } else return entry;
  return { ...entry, runtimeData: { ...entry.runtimeData, daisy: { ...entry.runtimeData?.daisy, input: evidence || null } } };
}

// Only recorded facts are used for the runtime picker, including while a
// removable volume is disconnected. Play validates the selected input again.
function inputFor(entry, hardware) {
  const id = entry?.moduleId || entry?.engine, data = entry?.moduleData || {};
  if (id === "daisy") {
    if (!data.format || !absolute(entry.gamePath)) return null;
    return { path: entry.gamePath, ...kind(data.format, data.plugin === true),
      ...(data.executablePath ? { executablePath: data.executablePath } : {}) };
  }
  if (id === "java" && data.mainClass && absolute(data.jarPath) && /\.jar$/i.test(data.jarPath))
    return { path: data.jarPath, format: "Java" };
  const cached = entry?.runtimeData?.daisy?.input;
  const mac = entry?.runtimeData?.mac32?.detectionComplete ? entry.runtimeData.mac32 : cached;
  if (absolute(mac?.appPath) && /\.app$/i.test(mac.appPath) && absolute(mac.executablePath) &&
      Windows.inside(path.join(mac.appPath, "Contents", "MacOS"), mac.executablePath) && macSupported(mac.executableArchitectures, hardware || host()))
    return { path: mac.appPath, executablePath: mac.executablePath, format: "Mac" };
  if (absolute(cached?.executablePath) && ["Linux ELF", "AppImage"].includes(cached.format))
    return { path: cached.executablePath, format: cached.format };
  if (Windows.supportsWindowsRuntimes(entry)) {
    const { windowsExecutablePath, sourceRoot } = Windows.cachedWindowsExecutable(entry);
    return { path: sourceRoot, executablePath: windowsExecutablePath, format: "Windows" };
  }
  return null;
}

function inspectInput(entry) {
  const input = inputFor(entry);
  if (input && fs.existsSync(input.path)) {
    const { format, executablePath, path: file } = input;
    if (format === "Windows") {
      const current = Windows.readWindowsExecutable(executablePath);
      if (["x86", "x86_64"].includes(current?.executableArchitecture) && fs.statSync(file).isDirectory() &&
          Windows.inside(fs.realpathSync(file), fs.realpathSync(executablePath))) return input;
    } else if (format === "Mac") {
      const current = macEvidence(file);
      if (current?.executablePath === executablePath && macSupported(current.executableArchitectures, host())) return input;
    } else if (format === "Java") {
      if (require("../java/detect").inspectJar(file).mainClass) return input;
    } else {
      const current = detectGame(createDetectionSession(file).context)?.moduleData;
      if (current?.format === format && current.executablePath === executablePath && Boolean(current.plugin) === Boolean(input.plugin)) return input;
    }
  }
  throw new Error("The selected DAISY input is missing or has changed. Refresh the entry or choose the program again.");
}

module.exports = { detectGame, decorateEntry, inputFor, inspectInput };
