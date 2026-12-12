const fs = require("node:fs"), path = require("node:path");
const { createPinnedNativeManager, upstreamPins } = require("./pinned-native-manager");
const Upstream = require("./upstream"), Component = require("./component-runtime");
const { archiveFormat } = require("./release-files");
const {loadSources}=require("../../../runtime-sources");
const {createSourceBackedManager}=require("../../../runtime-sources/manager");
const Adapter=require("../../../runtime-adapters/d3d-translator");
const dxvkUpstream = { id: "upstream", label: "DXVK", description: "Windows PE builds from DXVK and its historical projects. DXVK 2.x and 3.x require Vulkan 1.3 and the driver features supplied by compatible KosmicKrisp builds." };
const dxvkMacOS = { id: "macos", label: "DXVK-macOS", secondary: true, description: "DXVK-macOS targets MoltenVK. CrossOver uses builtin-layout async packages; plain-layout packages are separate." };
const macOSOfferForms = { crossover: "builtin" };
const dxvkTemplate = { id: "template", label: "Sikarugir Template", secondary: true, description: "Managed copies of one Sikarugir Template folder, with the folder's licence and no Wine engine. The dxvk variant supplies DXVK async and D9VK for MoltenVK; dxvk3 supplies DXVK for KosmicKrisp. Installed libraries supply their component versions and Direct3D API coverage." };
const definitions = {
  dxvk: { label: "DXVK", groupId: "directx-vulkan", memberOrder: 2, names: ["dxvk", "dxvk3", "d9vk"] },
  vkd3d: { label: "Wine vkd3d", groupId: "directx-vulkan", memberOrder: 4, referenceOnly: true, localOnly: true, names: [], sources: [],
    sourceName: "Wine vkd3d", sourceUrl: "https://gitlab.winehq.org/wine/vkd3d", sourceDescription: "Wine vkd3d copies included with registered Wine runtimes remain in their source runtime." },
  "vkd3d-proton": { label: "vkd3d-proton", groupId: "directx-vulkan", memberOrder: 3, names: ["vkd3d-proton"] },
  d3dmetal: { label: "D3DMetal", sectionLabel: "D3DMetal & CrossArch", groupId: "directx-metal", memberOrder: 1, names: ["d3dmetal", "apple_gptk", "redist"], importLicence: "Apple Game Porting Toolkit",
    rowDetails: require("./gptk").rowDetails,
    sources: [{ id: "apple", label: "Apple Game Porting Toolkit (GPTK)", url: "https://developer.apple.com/games/game-porting-toolkit/", delivery: "local-files", registrationLabel: "Register Game Porting Toolkit…",
      description: "Register or drop the toolkit disk image or extracted folder here. A toolkit that includes CrossArch also adds Apple CrossArch to the x64 CPU translator setting of ARM64 Wine.", discover: async () => [] }] },
  dxmt: { label: "DXMT", groupId: "directx-metal", memberOrder: 0, names: ["dxmt"] },
  gstreamer: { label: "GStreamer codecs", groupId: "codecs", sourceName: "GStreamer", sourceDescription: "GStreamer runtime packages and prepared local codec folders. Included plugins remain with their source Wine runtime.",
    upstreamUrl: "https://gstreamer.freedesktop.org/download/", upstreamLabel: "GStreamer downloads", memberOrder: 30,
    names: ["gstreamer", "gstreamer-1.0"], entryLibrary: "libgstreamer-1.0.0.dylib", pluginDirectory: "gstreamer-1.0", sources: [require("./gstreamer-source").catalogSource] }
};
// The catalog identity installed copies record for a translator source file,
// the manager it belongs to and how its Runtimes card presents it. The
// repository, asset patterns and prerelease policy come from the file itself.
const template = component => ({ catalogId: "template-" + component, label: "Sikarugir Template · " + component, component,
  group: dxvkTemplate, variantLabel: component === "d9vk" ? "DXVK subset (d9vk)" : component,
  description: `Managed DXVK copies taken from the ${component} folder of a Sikarugir Template release, with the folder's licence and no Wine engine. Its installed files determine version and API coverage.` });
const presentation = {
  dxvk: { "dxvk-upstream": { catalogId: "upstream", group: dxvkUpstream, variantLabel: "DXVK" },
    "dxvk-macos": { catalogId: "macos", group: dxvkMacOS, variantLabel: "Standard", optionsRuntimeForms: macOSOfferForms },
    "dxvk-macos-async": { catalogId: "async", group: dxvkMacOS, variantLabel: "Async", optionsRuntimeForms: macOSOfferForms },
    "d8vk-upstream": { catalogId: "d8vk", group: dxvkUpstream, variantLabel: "Historical D8VK", engine: "d8vk", componentLabel: "D8VK", description: "Historical D8VK releases published by AlpyneDreams/d8vk. Its Direct3D 8 work was merged into DXVK." },
    "d9vk-upstream": { catalogId: "d9vk", group: dxvkUpstream, variantLabel: "Historical D9VK", engine: "d9vk", componentLabel: "D9VK", description: "Historical D9VK releases published by misyltoad/d9vk. Its Direct3D 9 work was merged into DXVK." },
    "template-dxvk": template("dxvk"), "template-dxvk3": template("dxvk3"), "template-d9vk": template("d9vk") },
  "vkd3d-proton": { "vkd3d-proton-upstream": { catalogId: "upstream", description: "vkd3d-proton releases published by HansKristian-Work/vkd3d-proton. Direct3D 12 requires the Vulkan features used by the selected release; a Vulkan version alone does not establish KosmicKrisp driver support." } },
  // The first download source names the cached catalog, so a new source follows it.
  d3dmetal: { "apple-gptk": {}, "template-d3dmetal": { catalogId: "template", label: "Sikarugir Template", component: "d3dmetal" },
    "maclauncher-builds-gptk": { catalogId: "builds", label: "MacLauncher Builds",
      description: "Apple's Game Porting Toolkit disk images, unchanged, from MacLauncher Builds. Install shows Apple's licence before the copy is kept. A toolkit that includes CrossArch also adds Apple CrossArch to the x64 CPU translator setting of ARM64 Wine." } },
  dxmt: { "dxmt-upstream": { catalogId: "upstream" }, "template-dxmt": { catalogId: "template", label: "Sikarugir Template", component: "dxmt" } }
};
definitions.dxmt.managerId = 'sikarugir-graphics-bridge';
definitions.dxmt.formerIds = ['crossover-graphics-bridge'];
const declaredSources = loadSources();
// A translator source file no manager above claims is a translator of its own.
for (const source of declaredSources) if (source.kind === "d3d-translator" && source.upstream?.github && !Object.values(presentation).some(map => map[source.id])) {
  definitions[source.id] = { label: source.label, groupId: source.vulkan ? "directx-vulkan" : "directx-metal", memberOrder: 10 + (source.order || 0), names: [source.id] };
  presentation[source.id] = { [source.id]: { catalogId: "upstream" } };
}
// Each GitHub source file becomes a catalog source of its manager.
for (const [engine, map] of Object.entries(presentation)) {
  const declared = Object.keys(map).map(id => declaredSources.find(source => source.id === id)).filter(Boolean);
  definitions[engine].sourceDeclarations = declared;
  definitions[engine].sources = [...(definitions[engine].sources || []), ...declared.filter(source => source.upstream?.github).map(source => {
    const { catalogId, label = source.label, component = null, ...shown } = map[source.id], patterns = Object.values(source.upstream.assets || {}).map(pattern => new RegExp(pattern, "i"));
    return [catalogId, label, source.upstream.github, name => patterns.some(pattern => pattern.test(name)), component, shown, source.upstream.prereleases === true, source.upstream.tag];
  })];
}
let versionOrder;
const VersionOrder = () => versionOrder ||= require("./version-order.mjs");
function assetName(asset) {
  const filename = asset?.filename || asset?.name || "", extension = archiveFormat(filename);
  return extension ? filename.slice(0, -extension.length) : filename;
}
function templateName(pin) {
  const name = assetName(pin?.asset);
  return /^Template[-_]/i.test(name) ? name.replace(/^Template[-_]/i, "Template ") : null;
}
function translatorSource(pin) {
  const template = templateName(pin);
  const repository = /github\.com\/[^/]+\/([^/]+)/i.exec(pin?.sourceUrl || pin?.asset?.url || "")?.[1];
  return { kind: template ? "template" : "upstream", id: pin?.catalogSourceId || "upstream",
    label: template ? `Sikarugir ${template}` : repository || "Upstream" };
}
// A release number, with a prerelease such as Apple's "4.0_beta_4".
const VERSION_PATTERN = /v?(\d+(?:\.\d+)+(?:-\d+-g[a-f0-9]+)?(?:[-._]?(?:alpha|beta|rc)(?:[-._]?\d+)?)?[a-z]?)/i;
function catalogVersion(pin) {
  if (!pin || templateName(pin)) return "";
  const name = assetName(pin?.asset);
  const releaseTag = /\/releases\/tag\/([^/]+)/.exec(pin?.sourceUrl || "")?.[1];
  let release = releaseTag || pin?.upstreamTag || name || pin?.versionLabel || "";
  try { release = decodeURIComponent(release); } catch {}
  const versionPattern = VERSION_PATTERN;
  const declared = [pin.releaseVersion, pin.upstreamTag, pin.version, releaseTag].map(value => {
    const match = versionPattern.exec(String(value || "").trim());
    return match?.index === 0 ? match[1] : null;
  }).find(Boolean);
  const assetVersion = versionPattern.exec(name || release)?.[1];
  // Source-recognized releases precede package ABI prefixes. An asset may
  // still qualify that same release with a build revision or prerelease.
  const qualified = declared && assetVersion?.startsWith(declared) && /^[^\d.]/.test(assetVersion.slice(declared.length));
  const version = qualified ? assetVersion : declared || assetVersion || release;
  const qualifiers = [];
  if (/\bmacos\b/i.test(name)) qualifiers.push("macOS build");
  if (/\basync\b/i.test(name)) qualifiers.push("async");
  if (/\bbuiltin\b/i.test(name)) qualifiers.push("builtin");
  if (/\bcrossover\b/i.test(name.replace(/_/g, " "))) qualifiers.push("CrossOver build");
  const date = /(?:^|[-_])(\d{4})(\d{2})(\d{2})(?:[-_]|$)/.exec(name);
  if (/\brepack\b/i.test(name)) qualifiers.push(`repack${date ? ` ${date[1]}-${date[2]}-${date[3]}` : ""}`);
  else if (date) qualifiers.push(`${date[1]}-${date[2]}-${date[3]}`);
  if (/\bnative\b/i.test(name)) qualifiers.push("native");
  return [String(version).replace(/_/g, " "), ...qualifiers].filter(Boolean).join(" · ");
}
function catalogDescription(pin, source = translatorSource(pin)) {
  return pin ? { version: catalogVersion(pin), source } : {};
}
// An installed Sikarugir Template of the same release already shows the
// version of a Template folder; other releases are known after download.
function templateComponentLabel(pin, references = []) {
  const release = templateName(pin)?.replace(/^Template /, "");
  const row = release && pin?.component && references.find(item => item.templateVersion === release && item.templateComponent === pin.component);
  return row?.versionLabel ? row.versionLabel.split(" · ")[0] : "";
}
function versionLabel(pin, installed, label, references) {
  pin ||= installed?.catalogEntry;
  const component = installed?.translator || installed?.installationMetadata?.translator;
  if (installed?.custom || installed?.source === "custom") return installed.versionLabel;
  if (!pin && !component?.version) return installed?.versionLabel;
  const template = templateName(pin);
  if (template && !component?.version) return [template, pin?.component, !installed && templateComponentLabel(pin, references)].filter(Boolean).join(" · ");
  if (installed) return require("./translator-label").label(Component.withCatalogFacts(
    component || { engine: label }, catalogDescription(pin), pin?.catalogSourceId));
  return template || catalogVersion(pin);
}
// A source with `tag` reads that one release, whose files are its versions.
function catalogSource([id, label, repository, filter, component, presentation = {}, prerelease = true, tag], projectLabel = component) {
  const upstream = Upstream.github({ repository, ...(tag ? { tag } : {}), prerelease, allArchitectures: true, recognize: release =>
    (release.assets || []).filter(asset => archiveFormat(asset.name) && (!filter || filter(asset.name)) &&
      (!component || /^Template-/i.test(asset.name))).map(asset => {
        const releaseVersion = tag && VERSION_PATTERN.exec(asset.name)?.[1] || release.tag_name;
        return { version: (id + "-" + asset.name.replace(/\.(?:tar\.(?:gz|xz|bz2)|t[gx]z|zip|tar)$/i, "")).replace(/[^a-z0-9._-]/ig, "-"),
          architecture: "universal", label: versionLabel({ asset: { filename: asset.name }, upstreamTag: release.tag_name, releaseVersion }, null, projectLabel || label), assets: [asset],
          details: { component, catalogSourceId: id, releaseVersion, ...(presentation.engine ? { translatorEngine: presentation.engine } : {}) } };
      }) });
  const versionOf = pin => {
    if (templateName(pin)) return templateName(pin).replace(/^Template /, "");
    return VersionOrder().catalogVersion(pin);
  };
  return { id, label, description: component ? `Managed ${projectLabel} copies taken from a Sikarugir Template release (${component} folder), with the folder's licence and no Wine engine. Copies included with an installed Sikarugir Template stay with it.` : `${label} releases published by ${repository}.`,
    url: `https://github.com/${repository}/releases${tag ? "/tag/" + encodeURIComponent(tag) : ""}`,
    versionOf, compareEntries: (a, b) => VersionOrder().compareVersions(versionOf(b), versionOf(a)),
    filterEntry: pin => !pin.asset?.filename || !filter || filter(pin.asset.filename),
    ...presentation, discover: async options => upstreamPins(await upstream.discover(options)) };
}
// Catalog keys include source/asset names; compatibility follows the actual
// translator release, never the leading digits of a Template package version.
function compatibleTranslatorVersion(requested, candidate, install = {}) {
  if (!requested || !candidate) return false;
  if (requested.catalogSourceId !== candidate.catalogSourceId || requested.component !== candidate.component ||
      requested.translatorEngine !== candidate.translatorEngine) return false;
  const major = version => /^v?(\d+)(?:\.|$)/.exec(String(version || ""))?.[1];
  const requestedMajor = major(catalogVersion(requested));
  // A Template preference identifies a folder/variant, not a component major.
  if (requestedMajor == null) return Boolean(templateName(requested));
  const actual = install.translator?.version || install.installationMetadata?.translator?.version || catalogVersion(candidate);
  return major(actual) === requestedMajor;
}

const NOTICE = /^(?:licen[cs]e|acknowledge?ments?|read ?me|notices?|copying)\b/i;
function createManager(engine, { dependencies = {} } = {}) {
  const definition = { ...definitions[engine], engine }, catalogSources = definition.sources.map(source => typeof source.discover === "function" ? source : catalogSource(source, definition.label));
  const downloadSource = catalogSources.find(source => source.delivery !== "local-files");
  const installedSource = pin => {
    const source = translatorSource(pin), declared = catalogSources.find(item => item.id === pin?.catalogSourceId);
    return declared?.optionsRuntimeForms ? { ...(typeof source === "object" ? source : { kind: "upstream", id: pin.catalogSourceId, label: declared.label }),
      optionsRuntimeForms: declared.optionsRuntimeForms } : source;
  };
  const manager = createPinnedNativeManager({
    // Within a source/component variant, translator releases share their major API family.
    versionCompatibility: (candidate, requested, install) => candidate === requested || compatibleTranslatorVersion(
      manager.core.catalog.find(pin => pin.version === requested), install.catalogEntry || manager.core.catalog.find(pin => pin.version === candidate), install),
    id: definition.managerId || "translator-" + engine,
    formerIds: definition.formerIds || [], label: definition.label,
    upstreamUrl: definition.upstreamUrl, upstreamLabel: definition.upstreamLabel,
    formatVersionLabel: (pin, installed, options) => versionLabel(pin, installed, catalogSources.find(source => source.id === pin?.catalogSourceId)?.componentLabel || definition.label, options?.includedReferences),
    versionContents: (pin, options) => templateName(pin) && !templateComponentLabel(pin, options?.includedReferences)
      ? `The ${catalogSources.find(source => source.id === pin.catalogSourceId)?.componentLabel || definition.label} version in this Template release is known after download.` : null,
    discoverCatalog: () => [], ...(catalogSources.length ? { catalogSources } : {}), sourceUrl: definition.sourceUrl || downloadSource?.url || catalogSources[0]?.url || "https://gstreamer.freedesktop.org/", sourceLabel: "Source", sourceName: definition.sourceName, sourceDescription: definition.sourceDescription, nativeLibrary: true, supportsDefault: !definition.referenceOnly, customRuntime: !definition.referenceOnly,
    resolveExecutable(root, _pin, { installationMetadata } = {}) {
      const stored = installationMetadata?.translator;
      const selected = stored ? path.join(root, installationMetadata.translatorRelative || '') : Component.componentRoot(root, definition);
      return Component.inspected(selected, definition, stored ? { translator: require('./translator-description').restoreInstallationDescription(selected, stored) } : {}).executablePath;
    },
    inspectRuntime({ runtimePath, runtimeRoot, runtimeSource, runtimeCatalogEntry, runtimeInstallationMetadata }) {
      const stored = runtimeInstallationMetadata?.translator;
      const base = runtimeRoot || path.dirname(runtimePath), root = stored ? path.join(base, runtimeInstallationMetadata.translatorRelative || '') : Component.componentRoot(base, definition);
      const supplied = { ...catalogDescription(runtimeCatalogEntry), engine: runtimeCatalogEntry?.translatorEngine || definition.engine, source: runtimeCatalogEntry ? installedSource(runtimeCatalogEntry) : runtimeSource || "upstream" };
      return Component.inspected(root, definition, { ...supplied, ...(stored ? { translator: Component.withCatalogFacts(
        require('./translator-description').restoreInstallationDescription(root, stored), supplied, runtimeCatalogEntry?.catalogSourceId) } : {}) });
    },
    async prepareInstall({ unpacked, pin, userDataDir, confirmRuntimeInstall, logger }) {
      // A downloaded publisher disk image, such as Apple's Game Porting Toolkit,
      // asks for its licence like a registered one, before the copy is kept.
      if (definition.importLicence && archiveFormat(pin.asset?.filename) === ".dmg")
        await Component.confirmLicence(unpacked, definition.importLicence, { userDataDir, confirmRuntimeInstall, logger, component: definition.label });
      const selected = pin.component ? { ...definition, names: [pin.component] } : definition;
      const root = Component.componentRoot(unpacked, selected);
      const resources = path.join(unpacked, "package-resources");
      if (root !== unpacked && archiveFormat(pin.asset?.filename) === ".pkg" && fs.existsSync(resources)) {
        try { require("../copy-file").cloneOrCopySync(resources, path.join(root, "package-resources")); }
        catch (error) { console.warn("The optional package resources could not be retained:", error.message); }
      }
      const translator = Component.description(root, definition, { ...catalogDescription(pin, installedSource(pin)), engine: pin.translatorEngine || definition.engine });
      const files = Object.fromEntries(translator.files.filter(file => file.format !== "json").map(file => [file.relative, require("./pinned-native-manager").hashFile(file.path)]));
      const stored = require("./translator-description").installationDescription(translator);
      const relative = path.relative(unpacked, root);
      if (relative) {
        const temporary = path.join(path.dirname(unpacked), "component");
        require("../copy-file").cloneOrCopySync(root, temporary);
        // The publisher's licence and notices stay beside the component.
        for (const name of fs.readdirSync(unpacked)) if (!NOTICE.test(name) || !fs.lstatSync(path.join(unpacked, name)).isFile())
          fs.rmSync(path.join(unpacked, name), { recursive: true, force: true });
        fs.renameSync(temporary, path.join(unpacked, definition.names[0]));
      }
      return { translator: stored, files, translatorRelative: relative ? definition.names[0] : "" };
    }, dependencies: { extractArchive: (archive, destination, signal) => archiveFormat(archive) === ".dmg"
      ? Component.importDmg(archive, destination, definition.names, signal) : require("./safe-archive").extractArchive(archive, destination, signal), ...dependencies } });
  manager.translatorEngine = engine;
  manager.ui = { groupId: definition.groupId, sectionLabel: definition.sectionLabel || definition.label, memberOrder: definition.memberOrder, management: "managed" };
  const registration = catalogSources.find(source => source.delivery === "local-files");
  if (registration) {
    const { id, label, url, sourceLabel, registrationLabel, description } = registration;
    manager.ui.registration = { id, label, url, sourceLabel, registrationLabel, description };
  }
  // A copy's installation or removal does not choose a different preference.
  manager.updateSettingsAfterInstall = () => undefined;
  manager.updateSettingsAfterUninstall = () => undefined;
  if (definition.localOnly) {
    manager.delivery = { ...manager.delivery, catalog: "none" };
    const getState = manager.getState;
    manager.getState = function(options = {}) {
      const state = getState.call(this, options);
      const local = section => ({ ...section, sourceLinks: [{ label: definition.sourceName, url: section.catalog.sourceUrl }, ...(definition.sourceLinks || [])],
        managementTitle: definition.referenceOnly ? "Included copies" : "Codec sources",
        catalog: { ...section.catalog, delivery: "local-files", status: "success", installable: false, importable: false,
          refreshLabel: definition.referenceOnly ? "Refresh included copies" : "Refresh registrations",
          emptyLabel: definition.referenceOnly ? "No included copies found in registered runtimes." : "No codec folders registered.", error: null } });
      return { ...local(state), sections: state.sections?.map(local) };
    };
    manager.refreshCatalog = async options => manager.getState(options).catalog;
  }
  const backend = Component.withIncludedReferences(definition.referenceOnly ? manager : Component.configure(manager, {
    ...definition, catalogDescription: pin => catalogDescription(pin, installedSource(pin)) }));
  if (!definition.sourceDeclarations?.length) return backend;
  const facade = createSourceBackedManager({id:manager.id,sources:definition.sourceDeclarations,adapter:Adapter,backend});
  // Module exports retain the backend metadata when they spread a manager.
  for (const [key,value] of Object.entries(backend)) if (typeof value !== "function") facade[key] = value;
  return facade;
}
// The source declaration that an installed catalog source comes from.
function sourceDeclaration(engine, catalogSourceId) {
  const id = catalogSourceId && Object.entries(presentation[engine] || {}).find(([, shown]) => shown.catalogId === catalogSourceId)?.[0];
  return id && declaredSources.find(source => source.id === id) || null;
}
module.exports = { definitions, catalogSource, createManager, compatibleTranslatorVersion, assetName, templateName, catalogVersion, catalogDescription, versionLabel, sourceDeclaration };
