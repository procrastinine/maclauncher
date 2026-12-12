const path = require("node:path");
const Plan = require("../../../core/runtime-resolution/translator-plan");
const Description = require("./translator-description");
const GPTK = require("./gptk");
const Environments = require("./wine-environment");
const { systemVersionSync } = require("./bundled-native");

const role = { id: "cpu.x86_64", settingsKey: "translatorCpuX64", optionsKey: "translatorCpuX64Options", label: "x64 CPU translator",
  description: "Runs x64 programs in ARM64 Wine. FEX comes with Wine; Apple CrossArch comes with a registered Game Porting Toolkit that includes it. The Direct3D and Vulkan settings are independent." };
const registryKey = "Software\\Microsoft\\Wow64\\amd64";
const client = "libcrossarchitecture.dll";

// The two FEX clients handle different guest instruction sets. Only the
// ARM64EC pair is interchangeable with Apple's x64 Wine module.
function fexFor(layout, source) {
  if (layout?.architecture !== "arm64" || layout.primaryWindows !== "aarch64-windows") return null;
  const embed = source?.source?.included?.find(item => item.engine === "fex");
  if (!embed) return null;
  const part = name => path.join(layout.root, embed.parts.find(item => item.name === name).path);
  try {
    const dll = part("arm64ec-client"), helper = part("arm64ec-helper");
    if (require("../../../core/binary-arch").inspectBinary(dll).machine !== "arm64ec" ||
        !require("./pe-exports").readPeExports(dll, { headersOnly: true })?.isDll ||
        !require("./macho-load-commands").readMachOLoadCommands(helper).slices.some(slice =>
          slice.architecture === "arm64" && slice.platform === 1 && [6, 8].includes(slice.fileType))) return null;
    return { id: embed.id, sourceId: embed.id, label: embed.label, included: true,
      engine: "fex", client: path.basename(dll), root: layout.root };
  } catch { return null; }
}

function crossArchFor(item) {
  const { crossArch, root, id, version, included, preferred, managerId, runtimeVersion, architecture, sectionId, buildKey, variant } = item;
  const directory = path.resolve(root, crossArch.directory);
  return { id: GPTK.crossArch.id + ":" + id, sourceId: GPTK.crossArch.id, engine: "crossarch", client,
    label: [GPTK.crossArch.label, crossArch.version].filter(Boolean).join(" "), version: version || crossArch.version,
    root, included, preferred, managerId, runtimeVersion, architecture, sectionId, buildKey, variant,
    files: GPTK.crossArch.parts.map(part => ({ ...part, relative: path.join("lib", part.path), path: path.join(directory, part.path) })) };
}

function resolve(input, source, context, { executableArchitecture, macOSVersion } = {}) {
  const { layout } = input;
  if (executableArchitecture && !["x86_64", "x64"].includes(executableArchitecture)) return null;
  const fex = fexFor(layout, source);
  if (!fex || context.wineEnvironment) return null;
  const macOS = macOSVersion || systemVersionSync();
  const choices = [fex], seen = new Set();
  for (const item of [...input.included, ...input.choices]) {
    if (item.engine !== "d3dmetal" || !item.crossArch || seen.has(item.root)) continue;
    seen.add(item.root);
    // A registered folder may have changed since its last inventory.
    const crossArch = GPTK.inspectCrossArch(item.root);
    if (!crossArch || (crossArch.minimumMacOS && (!macOS || Description.compareVersions(macOS, crossArch.minimumMacOS) < 0))) continue;
    choices.push(crossArchFor({ ...item, crossArch }));
  }
  const value = context.runtimeSettings?.[role.settingsKey] || Plan.AUTOMATIC;
  const selected = Plan.findChoice(choices, value);
  const fallback = !selected && ![Plan.AUTOMATIC, Plan.INHERIT, "auto"].includes(value);
  return { id: role.id, value, selected, used: selected || fex, fallback, inheritable: false,
    options: choices.map(description => ({ value: description.id, label: description.label, description })) };
}

// Game settings list only usable choices; the toolkit that adds CrossArch is
// managed in Runtimes.
function management() {
  return { managerId: "translator-d3dmetal", label: "Manage GPTK…" };
}

function inspectorRow(cpu) {
  return { id: role.settingsKey, component: role.id, label: role.label, used: cpu.used.label,
    selected: cpu.selected?.label || (cpu.fallback ? Plan.UNAVAILABLE_CHOICE_LABEL : "Automatic"),
    fallback: cpu.fallback, reasonCode: cpu.fallback ? "missing-choice" : null };
}

// Present just the selected CPU files. Adding GPTK's whole Wine directory to
// WINEDLLPATH would also select its Direct3D DLLs for unrelated renderers.
async function prepare(cpu, wineRoot, linkDirectory, signal) {
  if (cpu?.used.engine !== "crossarch") return;
  const { files } = cpu.used, framework = files.find(file => file.name === "framework");
  require("../../../runtime-sources/adapters").applySelectedComponent({
    kind: "cpu-translator", build: { binaries: files, root: cpu.used.root }, parts: { files: files.filter(file => file !== framework) },
    parameters: { directory: wineRoot }
  });
  const destination = path.dirname(path.join(wineRoot, framework.relative));
  require("../writable-input").assertOwnDirectory(wineRoot, path.dirname(destination));
  await linkDirectory(path.dirname(framework.path), destination, signal);
}

// Wine reads the unnamed 64-bit registry value when initializing an AMD64
// process. Leave the independent WoW64 x86 key and external bottles alone.
async function applyRegistry(cpu, owned, run) {
  if (!cpu || !owned) return;
  const prefixPath = Environments.assertPrivateEnvironment(owned, owned.directory);
  const current = Environments.registryValues(prefixPath)["system.reg"][registryKey]?.[""];
  if (current === cpu.used.client || !cpu.selected && current !== client) return;
  await run(["reg.exe", "add", "HKLM\\" + registryKey, "/ve", "/t", "REG_SZ", "/d", cpu.used.client, "/reg:64", "/f"]);
}

module.exports = { role, fexFor, resolve, management, inspectorRow, prepare, applyRegistry };
