const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const execute = require("node:util").promisify(require("node:child_process").execFile);
const App = require("../shared/runtime/app-bundle");
const { readMachOArchitectures } = require("../shared/runtime/local-native");
const { readMachOLoadCommands } = require("../shared/runtime/macho-load-commands");
const { getHostCapabilities } = require("../shared/runtime/host-capabilities");
const { createAbortError, throwIfAborted } = require("../shared/runtime/download-utils");
const { downloadApproved } = require("../shared/runtime/tool-install");
const Tool = require("../shared/runtime/tool-command");
const { resolveGameRuntimeDir } = require("../shared/game-data");
const { acquireFileLock } = require("../shared/file-lock");
const { signature } = require("../shared/file-signature");
const { assertOwnDirectory, atomicWrite } = require("../shared/writable-input");
const { inspectInput } = require("./detect");

// DAISY builds for the physical Mac, including under a translated launcher.
const targetArchitecture = () => getHostCapabilities().hardwareArch === "arm64" ? "arm64" : "x86_64";
const games = () => path.join(os.homedir(), "Library", "Application Support", "DAISY", "Games");
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const singleName = name => typeof name === "string" && name && !/[/\0\r\n]/.test(name) && ![".", ".."].includes(name);

function rootFor(entry, { userDataDir }, create = false) {
  if (!/^[a-zA-Z0-9_-]+$/.test(entry.gameId || "") || !path.isAbsolute(userDataDir))
    throw new Error("DAISY requires a saved game entry.");
  const root = resolveGameRuntimeDir(userDataDir, entry.gameId, "daisy");
  assertOwnDirectory(userDataDir, path.join(root, "output"), { create: false });
  if (create) assertOwnDirectory(userDataDir, root);
  return root;
}

function fingerprint(input, { version, install }) {
  const files = [...new Set([input.path, input.executablePath, install.converter].filter(Boolean))];
  return createHash("sha256").update(JSON.stringify([input.format, version, install.sha256, targetArchitecture(),
    files.map(file => [fs.realpathSync(file), signature(fs.statSync(file, { bigint: true }))])])).digest("hex");
}

function readRecord(output) {
  const file = path.join(output, "conversion.json");
  if (stat(file)?.isFile() && stat(file).size < 16384) {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  }
  return null;
}

function application(output) {
  const apps = path.join(output, "Apps");
  assertOwnDirectory(output, apps, { create: false });
  const names = fs.readdirSync(apps, { withFileTypes: true }).filter(item => item.isDirectory() && item.name.endsWith(".app"));
  if (names.length !== 1) throw new Error("DAISY did not produce a single Mac app.");
  const app = path.join(apps, names[0].name);
  const bundle = App.inspectApplicationBundle(app);
  if (!bundle || !readMachOArchitectures(bundle.executablePath).includes(targetArchitecture()))
    throw new Error("The converted app has no executable for this Mac.");
  const marker = path.join(app, "Contents", "Resources", "daisy-root");
  assertOwnDirectory(app, path.dirname(marker), { create: false });
  if (!stat(marker)?.isFile() || stat(marker).size > 4096) throw new Error("The converted app has no DAISY data path.");
  const directory = fs.readFileSync(marker, "utf8").replace(/\n$/, "");
  if (path.dirname(directory) !== games() || !singleName(path.basename(directory)) || !stat(directory)?.isDirectory())
    throw new Error("The converted app's DAISY game data is missing.");
  const hint = bundle.plist.LSEnvironment?.W64_ARGS;
  return { directory, app, executablePath: bundle.executablePath, argumentsHint: typeof hint === "string" ? hint : null,
    lowResolution: bundle.plist.NSHighResolutionCapable === false };
}

function plugins(output) {
  const directory = path.join(output, "Plug-Ins");
  assertOwnDirectory(output, directory, { create: false });
  for (const folder of ["VST", "VST3", "CLAP", "Components"]) {
    const parent = path.join(directory, folder);
    if (stat(parent)?.isDirectory() && fs.readdirSync(parent, { withFileTypes: true })
      .some(file => file.isDirectory() && /\.(?:vst3?|clap|component)$/i.test(file.name))) return { directory };
  }
  throw new Error("DAISY did not produce any audio plug-ins.");
}

function pluginDirectory(entry, context) {
  try { return plugins(path.join(rootFor(entry, context), "output")).directory; }
  catch { throw new Error("Choose Convert to create the plug-ins first."); }
}

function gameDirectory(entry, context) {
  try { return application(path.join(rootFor(entry, context), "output")).directory; }
  catch { throw new Error("Launch with DAISY first to create the game files."); }
}

// Keep the source read-only even on the routes that try to add a Steam ID.
// The converter may only replace its own previous game in DAISY's default
// data folder. Never refresh the system's audio registry for a local export.
function converterArguments(input, previous, converter) {
  const home = os.homedir(), folder = games(), source = fs.realpathSync(input.path);
  const protectedPaths = [source, path.dirname(converter), "/Applications", path.join(home, "Applications"),
    path.join(home, "Library", "Audio", "Plug-Ins")];
  if (stat(folder)) {
    assertOwnDirectory(path.dirname(folder), folder, { create: false });
    for (const name of fs.readdirSync(folder)) {
      const directory = path.join(folder, name);
      if (!input.plugin && previous?.directory === directory && stat(directory)?.ino === previous.inode) continue;
      protectedPaths.push(directory);
    }
  }
  const rules = protectedPaths.map((_, index) => '(subpath (param "P' + index + '"))').join(" ");
  const policy = '(version 1)(allow default)(deny file-write* ' + rules + ')(deny process-exec (literal "/usr/bin/killall"))';
  return [...protectedPaths.flatMap((file, index) => ["-D", "P" + index + "=" + file]),
    "-p", policy, "/bin/bash", converter, input.path];
}

function environment(input, stage, output, converter) {
  const env = { HOME: os.homedir(), USER: process.env.USER, LOGNAME: process.env.LOGNAME,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: process.env.LANG || "en_US.UTF-8",
    DAISY_APPS: path.join(output, "Apps"), DAISY_PLUGINS: path.join(output, "Plug-Ins"),
    DAISY_TMP: path.join(stage, "tmp"), DAISY_WORK: path.join(stage, "work") };
  for (const dir of [env.DAISY_APPS, env.DAISY_PLUGINS, env.DAISY_TMP]) fs.mkdirSync(dir, { mode: 0o700 });
  if (input.executablePath && ["Windows", "Linux ELF"].includes(input.format)) env.DAISY_EXE = input.executablePath;
  const script = fs.readFileSync(converter, "utf8");
  for (const key of ["DAISY_APPS", ...input.plugin ? ["DAISY_PLUGINS"] : [], ...env.DAISY_EXE ? ["DAISY_EXE"] : []]) {
    if (!script.includes(key)) throw new Error("This DAISY release lacks " + key + ". Choose a newer release.");
  }
  return env;
}

// DAISY takes the enclosing directory as the program's resources, even for
// a single JAR or DLL. Never give it a shared directory as a game folder.
function programInput(input) {
  const home = os.homedir();
  const shared = new Set(["/", "/Applications", home, ...["Applications", "Desktop", "Documents", "Downloads"]
    .map(name => path.join(home, name))]);
  const directory = fs.statSync(input.path).isDirectory();
  const root = fs.realpathSync(directory ? input.path : path.dirname(input.path));
  const program = input.executablePath;
  if (input.format === "AppImage" && program) return { format: input.format, path: program };
  if (shared.has(root)) {
    if (directory && !program) throw new Error("Choose the program or its own folder.");
    if (["Java", "Windows", "Linux ELF"].includes(input.format) || input.plugin && !directory)
      return { format: input.format, plugin: input.plugin, path: program || input.path, standalone: true };
  }
  // Let the installer reader unpack the file and choose the extracted game.
  if (input.format === "Windows" && /^(?:setup|install)(?:[_. -].*)?\.exe$/i.test(path.basename(program)))
    return { format: input.format, path: program };
  return input;
}

async function stageInput(input, stage, signal) {
  if (input.standalone) {
    const folder = path.join(stage, "source");
    fs.mkdirSync(folder, { mode: 0o700 });
    const file = path.join(folder, path.basename(input.path));
    await execute("/usr/bin/ditto", ["--qtn", input.path, file], { signal });
    return { ...input, path: file };
  }
  // Current lipo can extract Intel even when it cannot list a legacy
  // PowerPC slice. DAISY lists first, so use an Intel-only copy in that case.
  if (!["Mac", "Mac Audio Unit", "Mac VST"].includes(input.format)) return input;
  const cpus = readMachOLoadCommands(input.executablePath).architectures;
  if (!cpus.some(cpu => cpu.startsWith("ppc"))) return input;
  const copy = path.join(stage, path.basename(input.path));
  App.validateAppBundle(input.path);
  await execute("/usr/bin/ditto", ["--qtn", input.path, copy], { signal });
  const file = path.join(copy, path.relative(input.path, input.executablePath));
  const slice = path.join(stage, "intel");
  await execute("/usr/bin/lipo",
    ["-thin", cpus.includes("x86_64") && !input.plugin ? "x86_64" : "i386", input.executablePath, "-output", slice], { signal });
  fs.renameSync(slice, file);
  return { ...input, path: copy, executablePath: file };
}

async function convert(input, context, converter, stage, previous, onSpawn) {
  const output = path.join(stage, "output"), logPath = path.join(path.dirname(stage), "conversion.log");
  if (stat(logPath) && !stat(logPath).isFile()) throw new Error("Invalid DAISY conversion log.");
  fs.mkdirSync(output, { mode: 0o700 });
  const env = environment(input, stage, output, converter);
  const args = converterArguments(await stageInput(input, stage, context.signal), previous, converter);
  let partial = "", step = "Preparing", failure;
  const onOutput = (text, stream) => {
    if (stream !== "stdout") return;
    const lines = (partial + text).split("\n");
    partial = lines.pop().slice(-4096);
    for (const line of lines) {
      if (line.startsWith("FAILED: ")) failure = line.slice(8);
      if (line.startsWith("STAGE ")) step = line.slice(6);
      if (/^PROGRESS \d+$/.test(line)) {
        const percent = Math.min(100, Number(line.slice(9)));
        context.onProgress?.({ phase: "prepare", label: "Converting with DAISY", step,
          completed: percent, total: 100, percent });
      }
    }
  };
  try {
    await Tool.runToolCommand("/usr/bin/sandbox-exec", args, { cwd: stage, env, signal: context.signal, logPath,
      onSpawn: child => Promise.all([context.onToolProcessSpawn?.(child, { stopOnLauncherExit: true }), onSpawn?.(child)]),
      onOutput, timeout: 60 * 60 * 1000 });
  } catch (error) {
    throwIfAborted(context.signal);
    if (failure?.includes("developer tools are not installed")) {
      if (await downloadApproved(context, { managerId: "daisy", kind: "prerequisite", label: "Apple Command Line Tools",
        message: "Install Apple Command Line Tools?", detail: "DAISY needs the Apple compiler. Start conversion again after installation.",
        confirmLabel: "Open Installer" }))
        await Tool.runToolCommand("/bin/bash", [converter, "--install-tools"], { cwd: stage, env, logPath, signal: context.signal });
    }
    if (failure) throw new Error("DAISY: " + failure + "\nSee " + logPath + ".");
    throw error;
  }
  throwIfAborted(context.signal);
  return output;
}

async function prepare(entry, context, selection, onSpawn) {
  const input = programInput(inspectInput(entry)), root = rootFor(entry, context, true);
  const output = path.join(root, "output"), inspect = input.plugin ? plugins : application;
  if (fs.realpathSync(root).startsWith(fs.realpathSync(input.path) + path.sep))
    throw new Error("Choose the game folder inside the selected directory.");
  const release = await acquireFileLock(path.join(context.userDataDir, ".daisy.lock"), { signal: context.signal });
  let stage;
  try {
    const key = fingerprint(input, selection), previous = readRecord(output);
    if (previous?.key === key) {
      try { return inspect(output); } catch { /* Missing or incomplete output needs conversion. */ }
    }
    if (context.isGameRunning?.()) throw new Error("Quit the game before converting it.");
    if (!input.plugin && !await downloadApproved(context, { managerId: "daisy", version: selection.version, label: "DAISY",
      requiresDownload: true, kind: "tool", confirmLabel: "Convert and Play", message: "Convert this program with DAISY?",
      detail: "The Mac app stays in MacLauncher. DAISY uses its usual data folder and may download tools and dependencies." }))
      throw createAbortError("DAISY conversion canceled.");
    throwIfAborted(context.signal);
    stage = fs.mkdtempSync(path.join(root, ".convert-"));
    const built = await convert(input, context, selection.install.converter, stage, previous, onSpawn);
    const { directory } = inspect(built);
    const record = input.plugin ? { key } : { key, directory, inode: stat(directory).ino };
    atomicWrite(path.join(built, "conversion.json"), JSON.stringify(record));
    const old = path.join(stage, "previous");
    if (stat(output)) fs.renameSync(output, old);
    try { fs.renameSync(built, output); }
    catch (error) {
      if (stat(old)) fs.renameSync(old, output);
      throw error;
    }
    return inspect(output);
  } finally {
    try { if (stage) fs.rmSync(stage, { recursive: true, force: true }); }
    finally { await release(); }
  }
}

module.exports = { targetArchitecture, gameDirectory, pluginDirectory, prepare };
