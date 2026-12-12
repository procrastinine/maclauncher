const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const Writable = require('../writable-input');
const { cloneOrCopy } = require('../copy-file');
const { fileDigest } = require('./verified-identity');
const { requiredMachine, isVulkanLoader } = require('./binary-compatibility');
const { wineMachine } = require('../../../core/binary-compatibility');
const warn = require('../graphics-warning');
const { DIRECT3D_ROLES } = require('./translator-roles');

// A plan names its Wine source; the source states whether its own graphics
// selector activates included translators and whether its Wine reads CX_LIBVULKAN.
const sourceOf = plan => require('../../crossover/sources').get(plan?.runtime);
const usesSelector = plan => plan?.graphicsSelector ?? Boolean(sourceOf(plan)?.graphicsSelector);
const usesVulkanSelector = plan => plan?.vulkanLibrarySelector ?? Boolean(sourceOf(plan)?.vulkanLibrarySelector?.({}));
// The names under which Wine's Unix side opens its Vulkan library: libMoltenVK
// for CrossOver and WineCX, the Vulkan loader for Sikarugir.
const VULKAN_LIBRARY_NAMES = Object.freeze(['libMoltenVK.dylib', 'libvulkan.1.dylib']);
function requestedVulkanLibraryNames(plan) {
  const names = plan?.vulkanLibraryNames;
  if (names === undefined) return null;
  if (!Array.isArray(names) || !names.length || names.some(name => !VULKAN_LIBRARY_NAMES.includes(name)))
    throw new Error('The Wine Vulkan library names are invalid.');
  return VULKAN_LIBRARY_NAMES.filter(name => names.includes(name));
}
const cpuFolder = (machine, architecture) => ({
  0x14c: 'i386-windows', 0x8664: 'x86_64-windows', 0xaa64: 'aarch64-windows'
})[wineMachine({ machine, architecture })];
function selectedDescriptions(plan) {
  if (plan?.apiMode) {
    const selected = new Map();
    const add = (description, inherited) => {
      const key = description.id || description.root || description, current = selected.get(key);
      if (current) { current.inherited &&= inherited; return; }
      selected.set(key, { ...description, inherited });
    };
    for (const [role, row] of Object.entries(plan.components || {}))
      if (role !== 'd3d-renderer' && row.used)
        add(row.used, Boolean(row.inherited && !row.fallback));
    for (const description of plan.additional || []) add(description, Boolean(description.inherited));
    if (plan.dxgiBinding) add(plan.dxgiBinding.description, false);
    return [...selected.entries()].map(([key, description]) => ({ ...description, files: ['vulkan-driver', 'video'].includes(description.component) ? description.files : (plan.placements || [])
      .filter(placement => (placement.description.id || placement.description.root || placement.description) === key)
      .map(placement => {
        const consumers = (placement.roles || []).map(role => plan.components?.[role]).filter(row => row?.used);
        return { ...placement.file, inherited: consumers.length ? consumers.every(row => row.inherited && !row.fallback) : description.inherited };
      }) }));
  }
  return [...Object.entries(plan?.components || {}).filter(([key, row]) => !DIRECT3D_ROLES.some(role => role.id === key && key !== 'd3d12') &&
    row.used && (!usesSelector(plan) || !row.inherited || row.fallback))
    .map(([, row]) => ({ ...row.used, inherited: row.inherited })), ...(plan?.additional || [])];
}
// Mixed renderers bypass CrossOver's global selector through wined3d. A
// coherent D3DMetal selection keeps its selector for CrossOver's NGX redirect,
// while the private Wine tree still supplies the selected libraries.
const placedDirect3D = item => ['d3d-renderer', 'd3d12'].includes(item.component) &&
  !(item.included && item.component === 'd3d-renderer') && item.engine !== 'vkd3d';
function placesDirect3D(plan, selected = selectedDescriptions(plan)) {
  return usesSelector(plan) && (Boolean(plan.apiMode) || selected.some(placedDirect3D));
}
function placedGraphicsBackend(plan, selected = selectedDescriptions(plan)) {
  const renderers = selected.filter(item => ['d3d-renderer', 'd3d12'].includes(item.component) && item.files.length);
  return usesSelector(plan) && renderers.some(item => item.engine === 'd3dmetal') &&
    renderers.every(item => ['d3dmetal', 'wined3d'].includes(item.engine)) ? 'd3dmetal' : 'wined3d';
}
function filesIdentity(descriptions) {
  return descriptions.map(item => [item.id, item.files.map(file => [file.path, fs.existsSync(file.path) ? fileDigest(file.path).sha256 : null]),
    ...(item.videoPreparation ? [[item.videoPreparation.pluginDirectories, item.videoPreparation.excludedFiles,
      item.videoPreparation.bindings.map(binding => [binding.source, binding.target, fileDigest(binding.target).sha256]),
      item.videoPreparation.hostFiles.map(file => [file.path, fileDigest(file.path).sha256])]] : [])]);
}
/** Shared, content-keyed links to ordinary runtime installations. No per-game payload copies. */
async function prepareTranslatorFiles(plan, { userDataDir, layout, signal, logger = console } = {}, previousIdentity) {
  if (plan.pairingError) throw new Error(plan.pairingError);
  const selected = selectedDescriptions(plan), links = {}, native = [], dllOverrides = [], env = {};
  const inputs = filesIdentity(selected);
  const vulkanLibraryNames = selected.some(item => item.component === 'vulkan-driver') ? requestedVulkanLibraryNames(plan) : null;
  // Advance a stale generation deterministically; active paths are never moved or replaced.
  const identity = crypto.createHash('sha256').update(JSON.stringify([layout.architecture, inputs,
    ...(vulkanLibraryNames ? [vulkanLibraryNames] : []), ...(previousIdentity ? [previousIdentity] : [])])).digest('hex');
  const store = path.join(userDataDir, 'graphics/wine-translators'), root = path.join(store, identity);
  Writable.assertOwnDirectory(userDataDir, store);
  Writable.assertOwnDirectory(store, root);
  let stale;
  async function link(source, relative, file = {}) {
    const original = fs.realpathSync(source);
    const target = path.join(root, relative); Writable.assertOwnDirectory(root, path.dirname(target));
    try {
      const current = fs.lstatSync(target);
      if (!current.isSymbolicLink() || fs.realpathSync(target) !== original)
        throw stale = new Error('The prepared translator link changed.');
    }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (fs.lstatSync(target, { throwIfNoEntry: false })) throw stale = new Error('The prepared translator link is incomplete.');
      try {
        if(fs.statSync(source).isDirectory())await fs.promises.symlink(source,target);
        else require('../../../runtime-sources/adapters').applySelectedComponent({kind:'d3d-translator',build:{},parts:{files:[{...file,path:source,relative,logicalName:require('../../../core/logical-libraries').logicalName({...file,path:source})}]},environment:{},parameters:{directory:root}});
      }
      catch (race) {
        if (race.code !== 'EEXIST') throw race;
        if (!fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() || !fs.existsSync(target) || fs.realpathSync(target) !== original)
          throw stale = new Error('The prepared translator link changed during preparation.');
      }
    }
    return target;
  }
  try {
  const placed = placesDirect3D(plan, selected);
  if (placed) env.CX_GRAPHICS_BACKEND = placedGraphicsBackend(plan, selected);
  // A Wine that loads its own Direct3D components reads the plan's value.
  if (plan.graphicsPolicy) env[plan.graphicsPolicy.variable] = plan.graphicsPolicy.value;
  // and the folder of a build that the value loads from there.
  if (plan.graphicsPolicy?.env) Object.assign(env, plan.graphicsPolicy.env);
  // A separately selected Direct3D 12 library replaces the renderer's own.
  const separateD3D12 = !plan.apiMode && plan.components?.d3d12?.used;
  for (const item of selected) {
    signal?.throwIfAborted();
    if (!placed && usesSelector(plan) && item.included && item.component === 'd3d-renderer') { env.CX_GRAPHICS_BACKEND = item.backend || item.engine; continue; }
    if (require('../../../core/runtime-resolution/graphics-policy').loadedByWine(plan, item)) continue;
    if (item.engine === 'vkd3d' && !plan.apiMode) continue; // Legacy Wine d3d12 stays in its normal builtin tree.
    if (item.component === 'vulkan-driver') {
      const json = item.icd ? { path: item.icd } : item.files.find(file => file.format === 'json' && (() => { try { return Boolean(JSON.parse(fs.readFileSync(file.path)).ICD); } catch { return false; } })());
      const descriptor = json ? JSON.parse(fs.readFileSync(json.path, 'utf8')) : null;
      const driver = json ? path.resolve(path.dirname(json.path), descriptor.ICD.library_path) : item.entryPoint || item.files.find(file => file.format === 'macho' && !isVulkanLoader(file))?.path;
      const loader = item.files.find(isVulkanLoader)?.path;
      if (!driver) throw new Error('The selected Vulkan driver file is missing.');
      Object.assign(env, require('../vulkan').driverEnvironment({ driver, icd: json?.path, backend: item.engine }, root));
      // A Wine's own driver brings the settings its source declares for it.
      if (item.included) Object.assign(env, require('../../crossover/sources').get(plan.runtime)?.source?.included?.find(embed => embed.id === item.embedId)?.environment);
      const library = loader || driver;
      // Only the consumer's requested names override lookup. An unrelated name
      // can belong to a publisher dependency with a different native ABI.
      const names = vulkanLibraryNames || [VULKAN_LIBRARY_NAMES[0], ...(!usesSelector(plan) && loader ? [VULKAN_LIBRARY_NAMES[1]] : [])];
      for (const name of names) links[`lib/wine/${layout.unixName}/${name}`] = library;
      if (usesVulkanSelector(plan)) env.CX_LIBVULKAN = library;
      continue;
    }
    if (item.component === 'video') {
      if (plan.components.video?.inherited && !plan.components.video.fallback) continue;
      const preparation = item.videoPreparation || { pluginDirectories: item.pluginDirectories?.length ? item.pluginDirectories :
        [...new Set(item.files.filter(file => file.format === 'macho').map(file => path.relative(item.root, path.dirname(file.path)) || '.'))] };
      const view = await require('./native-library-view').prepareNativeLibraryView(item, { root: path.join(root, 'video'),
        ...preparation, signal, logger });
      Object.assign(env,require('../../../runtime-sources/adapters').applySelectedComponent({kind:'media',build:item,parts:{plugins:view.pluginDirectories},environment:env,parameters:{directory:root}}).environment);
      continue;
    }
    for (const file of plan.apiMode ? item.files : plan.compatibility?.[item.id]?.files || item.files) {
      if (file.format === 'pe') {
        if (!plan.apiMode && item.component === 'd3d12' && !/^d3d12/i.test(path.basename(file.path))) continue;
        if (separateD3D12 && item.component === 'd3d-renderer' && separateD3D12.id !== item.id && /^d3d12/i.test(path.basename(file.path))) continue;
        const architecture = cpuFolder(file.machine, file.architecture); if (!architecture) continue;
        const name = path.basename(file.path), module = name.replace(/\.dll$/i, '');
        if (file.form === 'native') { if (!(plan.apiMode ? file.inherited : item.inherited)) native.push({ source: file.path, name, machine: file.machine }); dllOverrides.push(`${module}=n,b`); }
        else { const relative = `lib/wine/${architecture}/${name}`; links[relative] = await link(file.path, relative, file); dllOverrides.push(`${module}=b`); }
      } else if (file.format === 'macho' && file.path.endsWith('.so')) {
        if (layout.architecture && !file.cpuSlices.includes(layout.architecture)) continue;
        let source = file.path;
        if (path.basename(fs.realpathSync(source)) === 'libd3dshared.dylib') {
          const original = fs.realpathSync(source), external = path.join(root, 'external'); Writable.assertOwnDirectory(root, external);
          source = path.join(external, 'libd3dshared.dylib');
          if (!fs.existsSync(source)) try { await cloneOrCopy(original, source, { signal, exclusive: true }); }
          catch (race) { if (race.code !== 'EEXIST' || fileDigest(original).sha256 !== fileDigest(source).sha256) throw race; }
          const framework = path.join(path.dirname(original), 'D3DMetal.framework');
          if (fs.existsSync(framework)) await link(framework, 'external/D3DMetal.framework');
          env.CX_APPLEGPTK_LIBD3DSHARED_PATH = source;
        }
        const relative = `lib/wine/${layout.unixName}/${path.basename(file.path)}`; links[relative] = await link(source, relative, file);
      }
    }
  }
  const nativeFiles = selected.filter(item => item.component !== 'video').flatMap(item => plan.apiMode ? item.files : plan.compatibility?.[item.id]?.files || item.files).filter(file => file.format === 'macho');
  const libraryPaths = [...new Set(nativeFiles.map(file => path.dirname(fs.realpathSync(file.path))))];
  const frameworkPaths = [...new Set(nativeFiles.flatMap(file => {
    const index = file.path.indexOf('.framework/'); return index < 0 ? [] : [path.dirname(file.path.slice(0, index + 10))];
  }))];
  const record = path.join(root, 'prepared.json'), text = JSON.stringify({ inputs: inputs.flatMap(([, files]) => files.map(([path, sha256]) => ({ path, sha256 }))) }) + '\n';
  if (!fs.existsSync(record) || fs.readFileSync(record, 'utf8') !== text) Writable.atomicWrite(record, text, { root });
  return { root, identity, links, native, dllOverrides: [...new Set(dllOverrides)], env, libraryPaths, frameworkPaths };
  } catch (error) {
    if (error !== stale && error.code !== 'NATIVE_LIBRARY_VIEW_STALE') throw error;
    warn(logger, `[translators] ${error.message} Preparing another shared generation; the old view is retained.`);
    return prepareTranslatorFiles(plan, { userDataDir, layout, signal, logger }, identity);
  }
}
async function applyNativeLibraries(view, prefixPath, { signal } = {}) {
  const ledgerPath = path.join(prefixPath, '.maclauncher-translators.json');
  let previous = {}; try { previous = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!view.native.length && !Object.keys(previous).length) return;
  const selected = new Set(view.native.map(file => `${file.machine === requiredMachine('x86') ? 'syswow64' : 'system32'}/${file.name}`)), next = {};
  for (const [relative, record] of Object.entries(previous)) {
    if (!/^(?:system32|syswow64)\/[^/\\]+\.dll$/i.test(relative)) throw new Error('The prefix translator record has an invalid file path.');
    if (selected.has(relative)) { next[relative] = record; continue; }
    const destination = path.join(prefixPath, 'drive_c/windows', relative);
    Writable.assertOwnDirectory(prefixPath, path.dirname(destination));
    const current = fs.lstatSync(destination, { throwIfNoEntry: false });
    if (current?.isSymbolicLink() && fs.readlinkSync(destination) === record.target) {
      await fs.promises.unlink(destination);
      if (record.backup && path.basename(record.backup) === record.backup) await fs.promises.rename(path.join(path.dirname(destination), record.backup), destination);
    }
  }
  for (const file of view.native) {
    signal?.throwIfAborted();
    const directory = path.join(prefixPath, 'drive_c/windows', file.machine === requiredMachine('x86') ? 'syswow64' : 'system32');
    Writable.assertOwnDirectory(prefixPath, directory);
    const destination = path.join(directory, file.name);
    const current = await fs.promises.lstat(destination).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    const relative = `${path.basename(directory)}/${file.name}`;
    let backup = previous[relative]?.backup || null;
    if (current?.isSymbolicLink() && fs.readlinkSync(destination) === file.source) { next[relative] = { target: file.source, backup }; continue; }
    if (current) {
      if (previous[relative] && current.isSymbolicLink() && fs.readlinkSync(destination) === previous[relative].target) await fs.promises.unlink(destination);
      else {
        // Preserve user replacements too; a prefix file is never discarded.
        backup = `.${file.name}.maclauncher-original-${crypto.randomUUID()}`;
        await fs.promises.rename(destination, path.join(directory, backup));
      }
    }
    await fs.promises.symlink(file.source, destination);
    next[relative] = { target: file.source, backup };
  }
  Writable.atomicWrite(ledgerPath, JSON.stringify(next) + '\n', { root: prefixPath });
}
module.exports = { VULKAN_LIBRARY_NAMES, placesDirect3D, placedGraphicsBackend, selectedDescriptions, filesIdentity, prepareTranslatorFiles, applyNativeLibraries, cpuFolder };
