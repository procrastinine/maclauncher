const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup, renderToReadableStream } = require('react-dom/server');
const { build } = require('vite');
const { react, componentHarness, expand } = require('./helpers/renderer-component');
let RuntimesView, SettingsView, CreditsView, GameDetails, ReShadeFilterLibrary, RuntimeSettingsWindow, RuntimeCatalogSources, runtimeInstallVersion, SearchableSidebar;
test('cached runtime refresh failures show their failure date and redact errors and install tooltips', () => {
  const failedAt = Date.UTC(2026, 9, 24, 12), fetchedAt = Date.UTC(2026, 9, 20, 12);
  const error = 'request to https://fixture-user:fixture-password@github.com/example/runtime failed ECONNREFUSED';
  const runtime = manager('cached-failure', {}, { status: 'error', error, failedAt, fetchedAt,
    versions: ['1'], installable: false, versionRequirements: { '1': { installReason: error } } });
  const markup = render([runtime]);
  // One line names the failure's date and its reason; no second box repeats the reason.
  assert.ok(markup.includes(`role="alert">Last refresh failed on ${new Date(failedAt).toLocaleString()}: Could not connect to GitHub`));
  assert.equal((markup.match(/Could not connect to GitHub/g) || []).length, 1);
  assert.doesNotMatch(markup, /fixture-user|fixture-password/);
  delete runtime.catalog.failedAt;
  assert.match(render([runtime]), /role="alert">Refresh failed: Could not connect to GitHub/);
  assert.doesNotMatch(render([runtime]), /date unavailable/);
  runtime.catalog.status = 'loading';
  assert.doesNotMatch(render([runtime]), /Last refresh failed/);
  runtime.catalog.status = 'success'; runtime.catalog.error = null;
  assert.doesNotMatch(render([runtime]), /Last refresh failed/);
});
test.before(async () => {
  const bundle = await build({ configFile: false, logLevel: 'silent', build: {
    ssr: path.join(__dirname, 'runtime-tabs-components.tsx'), write: false,
    rollupOptions: { external: id => /^react(?:-dom)?(?:\/|$)/.test(id), output: { format: 'cjs', codeSplitting: false } }
  } });
  const compiled = new Module(path.join(__dirname, 'runtime-components.cjs'), module);
  compiled.paths = module.paths;
  compiled.require = id => id === 'react' ? react : Module.prototype.require.call(compiled, id);
  compiled._compile(bundle.output.find(chunk => chunk.type === 'chunk').code, compiled.id);
  ({ RuntimesView, SettingsView, CreditsView, GameDetails, ReShadeFilterLibrary, RuntimeSettingsWindow, RuntimeCatalogSources, runtimeInstallVersion, SearchableSidebar } = compiled.exports);
});
const manager = (id, ui, catalog = {}, installed = []) => ({ id, label: `Backend ${id}`, ui,
  catalog: { status: 'idle', versions: [], ...catalog }, installed });
test('download selectors exclude code-only tags while retaining Mac packages with host requirements', () => {
  const runtime = manager('native-preview', {}, { status: 'success', source: 'https://github.com/example/engine/releases',
    versions: ['source-only', 'native-preview', 'newer-macos'], latestAvailableVersion: 'source-only',
    installableVersions: ['native-preview'], versionRequirements: {
      'source-only': { requiresDownload: false, requiresBuild: false, available: false, installable: false },
      'native-preview': { requiresDownload: true, requiresBuild: false, available: false },
      'newer-macos': { requiresDownload: true, requiresBuild: false, available: false, installable: false, minimumMacOS: '27.0' }
    } });
  const markup = render([runtime]);
  assert.doesNotMatch(markup, /<option[^>]*value="source-only"/);
  assert.match(markup, /<option[^>]*value="native-preview"/);
  assert.match(markup, /<option[^>]*value="newer-macos"/);
  assert.doesNotMatch(markup, /Latest available source-only/);
  assert.match(markup, /2 versions/);
});
test('an installed provider version is not described as an unavailable download', () => {
  const catalog = { status: 'success', versions: ['1.0-MCLv1'],
    installable: false, installableVersions: [], installReason: 'No compatible download is available from this source.',
    versionRequirements: { '1.0-MCLv1': { available: true, requiresDownload: false, requiresBuild: false } } };
  const runtime = manager('native-installed', {}, { ...catalog, sources: [{ ...catalog, id: 'builds',
    label: 'MacLauncher Builds', source: 'https://procrastinine.github.io/maclauncher-builds/#native-installed' }] },
    [{ version: '1.0-MCLv1', ready: true }]);
  const markup = render([runtime]);
  // The menu tags the installed version, and no install button repeats it.
  assert.match(markup, /<option value="1\.0-MCLv1" selected="">[^<]*Installed<\/option>/);
  assert.doesNotMatch(markup, /class="btn small primary"[^>]*>Install/);
  assert.doesNotMatch(markup, /No compatible download|No compatible macOS/);
});
test('download controls replace an unavailable saved variant with the section variant', () => {
  const runtime = { ...manager('legacy-engine', {}, { versions: ['2.1.6'], installable: true,
    versionRequirements: { '2.1.6': { variants: { standard: { installable: true }, mono: { installable: false } } } } }),
    variants: [{ id: 'standard', label: 'Standard' }], defaultVariant: 'standard' };
  const markup = render([runtime], runtime.id, { runtimeUi: { [runtime.id]: {
    remoteOpen: {}, installedSort: {}, installVersion: {}, installVariant: { default: 'mono' }, pendingActions: {}, messages: {}, sourceErrors: {}
  } } });
  assert.match(markup, /<button class="btn small primary">Install<\/button>/);
  assert.doesNotMatch(markup, /No compatible macOS download/);
});
function render(managers, selected = managers[0]?.id, overrides = {}) {
  const noNetwork = () => { throw new Error('Rendering must not request a runtime or source URL'); };
  return renderToStaticMarkup(React.createElement(RuntimesView, {
    runtimeManagers: managers, runtimeUi: {}, runtimeManagerId: selected, runtimeSectionId: 'default',
    downloadTasks: [], downloadsOpen: false, setDownloadsOpen() {}, setRuntimeManagerId() {},
    setRuntimeSectionId() {}, updateRuntimeUiSection() {}, onRuntimeRefresh: noNetwork,
    onRuntimeInstall: noNetwork, onRuntimeSetDefault() {}, onRuntimeUninstall() {}, onCancelDownload() {},
    onOpenSource: noNetwork, ...overrides
  }));
}

test('recommended installation uses the declared exact version without selecting or changing a default', t => {
  const runtime = manager('recommended-runtime', {}, { versions: ['3.0', '1.5'], recommendedVersion: '1.5',
    installableVersions: ['3.0', '1.5'] }, [{ version: '1.0', ready: true }]);
  runtime.defaultVersion = '1.0';
  const calls = [], ui = { remoteOpen: {}, installVersion: { default: '3.0' }, installVariant: {}, installedSort: {} };
  const props = { runtimeManagers: [runtime], runtimeUi: { [runtime.id]: ui }, runtimeManagerId: runtime.id,
    runtimeSectionId: 'default', downloadTasks: [], downloadsOpen: false, setDownloadsOpen() {},
    setRuntimeManagerId() {}, setRuntimeSectionId() {}, updateRuntimeUiSection() { assert.fail('Install does not select a version'); },
    onRuntimeRefresh() { assert.fail('Rendering/install action does not refresh'); },
    onRuntimeInstall: (...args) => calls.push(args), onRuntimeSetDefault() { assert.fail('Install does not call Set default'); },
    onRuntimeUninstall() {}, onCancelDownload() {} };
  const harness = componentHarness(p => expand(RuntimesView(p)), props); t.after(() => harness.close());
  const find = (node, predicate) => {
    if (!React.isValidElement(node)) return null;
    if (predicate(node)) return node;
    for (const child of React.Children.toArray(node.props.children)) { const result = find(child, predicate); if (result) return result; }
    return null;
  };
  const source = find(harness.render(), element => element.type?.name === 'RuntimeCatalogSources');
  assert.ok(source);
  const button = find(source.type(source.props), element => element.type === 'button' && element.props.children === 'Install recommended version');
  assert.ok(button); assert.equal(button.props.disabled, false); button.props.onClick();
  assert.deepEqual(calls, [[runtime.id, 'default', '1.5', undefined]]);
  assert.equal(ui.installVersion.default, '3.0'); assert.equal(runtime.defaultVersion, '1.0');
  assert.match(render([runtime]), /<option value="1.5" selected="">/, 'The committed recommended preselection is display-only');
  assert.match(render([{ ...runtime, catalog: { ...runtime.catalog, recommendedVersion: null } }]), /<option value="3.0" selected="">/,
    'The committed first download row is displayed when no recommendation exists');
  assert.doesNotMatch(render([{ ...runtime, catalog: { ...runtime.catalog, recommendedVersion: null } }]), /Install recommended version/);
  assert.doesNotMatch(render([{ ...runtime, installed: [{ version: '1.5', ready: true }] }]), /Install recommended version/);
  const blocked = find(source.type({ ...source.props, section: { ...source.props.section,
    catalog: { ...source.props.section.catalog, versionRequirements: { '1.5': { installable: false, installReason: 'Requires another ABI.' } } } } }),
    element => element.type === 'button' && element.props.children === 'Install recommended version');
  assert.equal(blocked.props.disabled, true, 'Runtime compatibility still controls installation');
});
const sectionTabLabels = markup => [...markup.matchAll(/<button[^>]*id="runtime-section-tab-[^"]*"[^>]*>([^<]+)<\/button>/g)].map(match => match[1]);
test('Runtimes Shaders lists the downloadable collections with their own versions, without the shader table or presets', () => {
  const source = require('../src/modules/shared/reshade/runtime/shader-library-manager');
  const data = source.getState(), shaderManager = { ...data, ui: source.ui, sections: data.sections.map((section, index) => ({
    ...section, catalog: { ...section.catalog, versions: [`pack${index}-new`, `pack${index}-old`] }
  })) };
  const filters = [{ id: 'fx', name: 'Own ReShade', path: '/Shaders/local.fx', format: 'fx', available: true },
    { id: 'slang', name: 'Own libretro', path: '/Shaders/local.slangp', format: 'slangp', available: true },
    { id: 'mpv', name: 'Own MPV', path: '/Shaders/local.glsl', format: 'libplacebo', available: true }];
  for (const index of [0, 1]) {
    const markup = render([shaderManager], source.id, { runtimeSectionId: shaderManager.sections[index].id });
    // The shader table and presets are settings in Settings → Graphics; shader collections never become tabs.
    assert.deepEqual(sectionTabLabels(markup), []);
    assert.doesNotMatch(markup, /shader-library-search|Import filter…|shader-library-tab|shader-collections-tab|shader-family-tab-|graphics-presets/);
    for (const label of filters.map(filter => filter.name)) assert.ok(!markup.includes(label));
    // Each collection keeps its own versions.
    assert.match(markup, /<section class="shaderLibraryFamily" aria-label="Shader collections"><section class="runtimeSectionCard shaderCollections">/);
    assert.match(markup, new RegExp(`value="pack${index}-new"`));
    assert.doesNotMatch(markup, new RegExp(`value="pack${1-index}-new"`));
    for (const section of shaderManager.sections.filter(section => section.shaderFamily === 'mpv')) assert.ok(markup.includes(section.label));
  }
});

test('Graphics retains one Shaders tab and native runtime tabs for every shader deep link', () => {
  const source = require('../src/modules/shared/reshade/runtime/shader-library-manager');
  const data = source.getState();
  const shaders = { ...data, ui: source.ui, sections: [...data.sections,
    ...['reshade', 'libretro'].map(family => ({ ...data.sections[0], id: family + '-collection', label: family + ' collection', shaderFamily: family }))] };
  const graphics = manager('models', { groupId: 'graphics', tabLabel: 'Graphics', sectionLabel: 'Upscaling', memberOrder: 0 });
  const vulkan = manager('vulkan', { groupId: 'graphics', tabLabel: 'Graphics', sectionLabel: 'Vulkan', memberOrder: 20 });
  for (const family of ['reshade', 'libretro', 'mpv']) {
    const collection = shaders.sections.find(section => section.shaderFamily === family);
    assert.ok(collection);
    const markup = render([graphics, shaders, vulkan], source.id, { runtimeSectionId: collection.id });
    const topTabs = markup.match(/aria-label="Effects sections">([\s\S]*?)<\/div>/)[1];
    assert.deepEqual(sectionTabLabels(topTabs), ['Upscaling', 'Shaders', 'Vulkan']);
    assert.match(topTabs, /aria-selected="true"[\s\S]*?>Shaders<\/button>/);
    assert.doesNotMatch(markup, /shader-family-tab-|shader-library-search/);assert.match(markup, /id="shader-collection"/);
    assert.match(markup, new RegExp(`id="runtime-panel-${source.id}-${collection.id}"`));
    for (const section of shaders.sections) assert.ok(!topTabs.includes(`>${section.label}</button>`));
  }
});
test('current module presentations repair cached Android and shader metadata without changing action identities', () => {
  const source = require('../src/modules/shared/reshade/runtime/shader-library-manager');
  const shaders = { ...source.getState(), ui: { groupId: 'graphics', tabLabel: 'Shader library', sectionLabel: 'Shader packs', order: 10, management: 'managed' } };
  shaders.sections = shaders.sections.map(({ shaderFamily, ...section }) => section);
  const cached = ['android', 'macapk', 'android-aim'].map((id, index) => manager(id,
    { tabLabel: 'Android', order: 123 + index, management: 'managed' },
    { versions: [id + '-version'] }, [{ version: id + '-version', ready: true }]));
  cached.push(manager('last-tool', { groupId: 'tools', tabLabel: 'Tools', order: -100, management: 'managed' }));
  cached.push(manager('future', undefined));cached.push(shaders);
  const before = structuredClone(cached);
  for (const id of ['android']) {
    const markup = render(cached, id);
    const names = [...markup.matchAll(/class="launcherSidebarItem[^>]*>([^<]*)<\/button>/g)].map(match => match[1]);
    for (const label of ['MacLauncher Android', 'Mac.apk', 'AIM']) assert.equal(names.filter(name => name === label).length, 1);
    assert.equal(names.includes('Android'), false);assert.equal(names.includes('Android ART'), false);assert.equal(names.at(-1), 'Tools');
    assert.doesNotMatch(markup, /runtime-panel-android-art-/);
    assert.match(markup, new RegExp(`id="runtime-panel-${id}-default"`));
    assert.match(markup, new RegExp(`value="${id}-version"`));
  }
  const markup = render(cached, source.id, { runtimeSectionId: shaders.sections[0].id });
  assert.deepEqual(sectionTabLabels(markup), []);
  assert.doesNotMatch(markup, /shader-library-search/);
  assert.match(markup, /id="shader-collection"/);
  assert.deepEqual(cached, before, 'Presentation must not mutate cached manager state, versions or installation identities');
});
test('Runtimes is a plain native-window view while version controls remain reachable', () => {
  const markup = render([manager('included', {}, { versions: ['1.2.3'] }, [{ version: '1.2.3', source: 'bundled', readOnly: true }])]);
  assert.match(markup, /<main class="launcherView runtimesView" aria-labelledby="runtimes-title">/);
  // The window title names the view; the heading is read but not drawn.
  assert.match(markup, /<h1 class="launcherViewTitle visuallyHidden" id="runtimes-title">Runtimes<\/h1>/);
  assert.match(markup, /aria-label="Reload versions"/);
  assert.match(markup, /<option value="1.2.3" selected="">/);
  assert.doesNotMatch(markup, /modalBackdrop|aria-modal|role="dialog"|aria-label="Close"|Back to Library/);
});
test('included shaders do not register a runtime manager or shader-pack navigation', () => {
  const registry = require('../src/modules/registry');
  const shaders = registry.listSharedRuntimeManagers().filter(source => source.id === 'reshade-shaders');
  assert.deepEqual(shaders, []);
  const markup = render([manager('other', { tabLabel: 'Other' })]);
  assert.doesNotMatch(markup, /ReShade ·|Shader packs|runtime-panel-reshade-shaders/);
});
// The Installed header's Default menu offers each ready row, when its manager
// offers defaults and the row does not decline them; Included references are not choices.
const setDefaultActions = markup => {
  const menu = /<select[^>]*runtimeDefaultSelect[^>]*>([\s\S]*?)<\/select>/.exec(markup)?.[1];
  return menu ? (menu.match(/<option value="\[/g) || []).length : 0;
};
const offeredDefaults = (state, rows) => state.supportsDefault ? rows.filter(row => row.ready !== false && !row.reference &&
  row.supportsDefault !== false).length : 0;
test('CrossOver and Sikarugir manage one shared DXMT support download under DirectX to Metal', () => {
  const registry = require('../src/modules/registry');
  const source = require('../src/modules/crossover/temporal/support-manager');
  const engineSources = [require('../src/modules/crossover/runtime/manager'),
    require('../src/modules/crossover/sikarugir/runtime/manager')];
  const engines = engineSources.map(engine => ({ ...manager(engine.id, registry.getRuntimeManagerUi(engine.id) || engine.ui), label: engine.label }));
  const state = source.getState(), version = state.catalog.versions[0] || '1.0.21', install = { version, ready: true };
  const bridge = { ...state, id: source.id, label: source.label, ui: registry.getRuntimeManagerUi(source.id) || source.ui,
    // The first source has loaded and lists the installed version.
    sections: state.sections.map(section => ({ ...section, catalog: { ...section.catalog, versions: [version],
      sources: section.catalog.sources.map((item, index) => index ? item : { ...item, status: 'success', versions: [version] }) },
      installed: [install], defaultVersion: null })) };
  assert.deepEqual(engines.map(engine => engine.id), ['crossover', 'sikarugir']);
  assert.equal(bridge.id, 'sikarugir-graphics-bridge');
  const markup = render([...engines, bridge], bridge.id);
  // Without CPU facts the Wine sources share one Wine entry.
  for (const label of ['Wine', 'DirectX → Metal']) assert.match(markup, new RegExp(`class="launcherSidebarItem[^>]*>${label}</button>`));
  assert.match(markup, /class="runtimePanelTitle">DXMT<\/div>/);
  assert.match(markup, /id="runtime-group-panel-directx-metal"/);
  assert.doesNotMatch(markup, /class="btn small primary"[^>]*>Install/);
  // Whether the installed DXMT version can become the default follows the manager; games may still choose their own.
  assert.equal(setDefaultActions(markup), offeredDefaults(bridge.sections[0], [install]));
  assert.equal(markup.match(/class="runtimePanelTitle">DXMT<\/div>/g).length, 1);
  assert.doesNotMatch(markup, /DXMT · support/);
  for (const engine of engines) assert.doesNotMatch(render([...engines, bridge], engine.id), /class="runtimePanelTitle">DXMT<\/div>/, `${engine.id}: no separate copy`);
});
test('scene adapters are managed downloads with their own rows', () => {
  const registry = require('../src/modules/registry');
  const providerUi = require('../src/modules/shared/reshade/runtime/provider-library-ui.json');
  const adapters = [...Object.values(require('../src/modules/crossover/temporal/support-manager').apiManagers),
    require('../src/modules/shared/vulkan/managed').sceneManager];
  assert.deepEqual(adapters.map(source => source.id).sort(), ['fidelityfx-api', 'vulkan-moltenvk-scene']);
  const registered = new Set([...registry.listSharedRuntimeManagers(),
    ...registry.listModules().flatMap(module => registry.getModule(module.id).runtimeManagers || [])].map(source => source.id));
  for (const source of adapters) {
    assert.ok(registered.has(source.id), `${source.id}: registered`);
    assert.equal(source.ui.management, 'managed');
    assert.equal(source.ui.hidden, undefined, `${source.id}: not hidden`);
    assert.equal(providerUi[source.id], undefined, `${source.id}: no provider override hides it`);
    for (const action of ['getState', 'refreshCatalog', 'installRuntime', 'uninstallRuntime', 'resolveSelection'])
      assert.equal(typeof source[action], 'function', `${source.id}: ${action}`);
  }
  const runtimes = adapters.map(source => ({ ...manager(source.id, source.ui), label: source.label }));
  const before = structuredClone(runtimes);
  const markup = render(runtimes);
  assert.match(markup, /class="launcherSidebarItem[^>]*>Effects<\/button>/);
  assert.match(markup, /class="launcherSidebarItem[^>]*>Vulkan drivers<\/button>/);
  for (const source of adapters) assert.ok(render(runtimes, source.id).includes(`id="runtime-panel-${source.id}-default"`), `${source.id}: own row`);
  assert.deepEqual(runtimes, before, 'Rendering does not mutate cached identities or installation state');
});
test('Settings → Graphics holds the shader library and presets, and section requests select their tab', async () => {
  const fixture = require('./library-layout-fixture').createLibraryFixture();
  const offline = () => assert.fail('Rendering a utility view must not call the backend');
  const view = async (sectionId, shaderCategory) => { const stream = await renderToReadableStream(React.createElement(SettingsView, { state: fixture, sectionId, shaderCategory,
    showIcons: true, showNonDefaultTags: true, onSetLauncherSettings: offline, onSetModuleSettings: offline })); await stream.allReady; return new Response(stream).text(); };
  assert.match(await view(), /class="launcherSidebarItem[^>]*>Graphics<\/button>/);
  const shaders = await view('graphics');
  assert.match(shaders, /id="graphics-shaders-tab" aria-controls="graphics-shaders-panel" aria-selected="true"/);
  assert.match(shaders, /id="shader-library-search"/);
  assert.match(shaders, />Import filter…<\/button>/);
  // Shader collections are downloads; the library links to them in Runtimes.
  assert.match(shaders, />Download shaders…<\/button>/);
  assert.doesNotMatch(shaders, /graphics-preset-name|shader-collection/);
  const presets = await view('graphics:presets:ed5f88b7-4041');
  assert.match(presets, /id="graphics-presets-tab" aria-controls="graphics-presets-panel" aria-selected="true"/);
  assert.match(presets, /graphics-preset-name/);
  assert.doesNotMatch(presets, /shader-library-search/);
  assert.match(await view('graphics:shaders', 'downscaling'), /<option value="downsample" selected="">/);
});
test('Settings and Credits use plain native-window content without HTML close or navigation controls', () => {
  const fixture = require('./library-layout-fixture').createLibraryFixture();
  const offline = () => assert.fail('Rendering a utility view must not call the backend');
  const settings = renderToStaticMarkup(React.createElement(SettingsView, { state: fixture, showIcons: true,
    showNonDefaultTags: true, onSetLauncherSettings: offline, onSetModuleSettings: offline }));
  const credits = renderToStaticMarkup(React.createElement(CreditsView, {
    acknowledgments: [{ label: 'Project', url: 'https://example.com/project' }], canOpenExternal: true, onOpenLink: offline
  }));
  assert.match(settings, /<main class="launcherView settingsView"/);
  assert.match(settings, /aria-label="Show game icons"/);
  assert.match(settings, /type="search" aria-label="Search settings"/);
  assert.match(settings, /<nav class="launcherSidebarChoices" aria-label="Settings sections">/);
  assert.doesNotMatch(settings, /Scroll Settings sections/);
  assert.match(credits, /<main class="launcherView creditsView"/);
  // A link reads as its address without the scheme, in the body font, with the full URL as its title (GUI 0877 C1).
  assert.match(credits, /<div class="ackCell ackUrl ellipsis"><a [^>]*title="https:\/\/example\.com\/project"[^>]*>example\.com\/project<\/a><\/div>/);
  assert.doesNotMatch(credits, /ackUrl mono|>https:\/\/example/);
  assert.match(credits, /<div class="ackCell ackUrl">Link<\/div>/);
  // A licence or role in parentheses reads as a muted note after the name, and names and links share the width (GUI 0913 N8).
  const noted = renderToStaticMarkup(React.createElement(CreditsView, { acknowledgments: [{ label: 'AIM (Apache-2.0)', url: 'https://github.com/hahnlee/aim' },
    { label: 'Apktool', url: 'https://github.com/iBotPeaches/Apktool' }], canOpenExternal: true, onOpenLink: offline }));
  assert.match(noted, /<div class="ackCell ackTitle">AIM<span class="ackNote"> \(Apache-2\.0\)<\/span><\/div>/);
  assert.match(noted, /<div class="ackCell ackTitle">Apktool<\/div>/);
  const ackCss = require('node:fs').readFileSync(path.join(__dirname, '../src/renderer/src/ui/styles.css'), 'utf8');
  assert.match(ackCss, /\.ackRow \{[^}]*padding: 5px 12px;/);
  assert.match(ackCss, /\.ackRow \{[^}]*grid-template-columns: minmax\(180px, 1fr\) minmax\(0, 1fr\);/);
  assert.match(ackCss, /\.ackNote \{\s*color: var\(--muted\);\s*font-size: var\(--font-sm\);\s*\}/);
  assert.doesNotMatch(/\.ackTitle \{[^}]*\}/.exec(ackCss)[0], /font-weight/);
  // The last section ends with its table, without a stray rule below it (GUI 0925 C3), after the
  // cascade: the shared section rule later in the file must not draw it again (GUI 0935).
  const { computedValue } = require('./helpers/css-cascade.cjs');
  const resources = [{ tag: 'main', classes: ['launcherView', 'creditsView'] }, { tag: 'div', classes: ['launcherViewBody'] },
    { tag: 'section', classes: ['settingsSection', 'creditsResources'] }];
  for (const width of [860, 1280]) assert.equal(computedValue(ackCss, resources, 'border-bottom', { width })?.value, '0', `Credits at ${width} px`);
  for (const markup of [settings, credits]) assert.doesNotMatch(markup, /modalBackdrop|aria-modal|role="dialog"|aria-label="Close"|Back to Library/);
});
// Rows show name, format, input → output and origin; each file's full path and
// its Replace action are in the row's Source disclosure.
test('shared filter table exposes editable full names and paths without loading files or requiring a native runtime', t => {
  const offline = () => assert.fail('Rendering the filter library must not call the bridge');
  const filters = [{ id: 'one', name: 'Colour tuning.fx', path: '/Effects/' + 'long-folder/'.repeat(20) + 'Colour.fx', available: true },
    { id: 'two', name: 'Missing.fx', path: '/Effects/Missing.fx', available: false, reason: 'The filter file is unavailable.' },
    { id: 'three', name: 'CRT preset', path: '/Shaders/CRT.slangp', format: 'slangp', available: true },
    { id: 'four', name: 'Single pass', path: '/Shaders/Single.slang', format: 'slang', available: true }];
  const api = { importReShadeFilters: offline, updateReShadeFilter: offline, removeReShadeFilter: offline, pickReShadeFilterPath: offline };
  const markup = renderToStaticMarkup(React.createElement(ReShadeFilterLibrary, { filters, api }));
  assert.match(markup, /<table class="filterLibraryTable">/);
  for (const label of ['Name', 'Input → output', 'Origin / status', 'Actions']) assert.match(markup, new RegExp(`<th scope="col">${label}<`));
  assert.match(markup, /Import filter…/);
  assert.match(markup, /Shaders and filters/);
  // Each name's format line follows its field and holds the row's help (GUI 0877 S8).
  assert.deepEqual([...markup.matchAll(/<\/div><span class="filterLibraryFormat">([^<]*)/g)].map(match => match[1]),
    ['ReShade FX', 'ReShade FX', 'Slang preset', 'Slang']);
  assert.match(markup, /aria-label="Filter name: Colour tuning\.fx"/);
  assert.match(markup, /aria-label="Remove filter Missing\.fx"/);
  assert.match(markup, /The filter file is unavailable\./);
  assert.match(markup, /<button type="button" class="btn" disabled="">Download shaders…<\/button>/);
  assert.doesNotMatch(markup, />Install<|native runtime unavailable/i);
  assert.ok(!markup.includes(filters[0].path), 'Paths stay in the closed Source disclosure');
  const harness = componentHarness(ReShadeFilterLibrary, { filters, api }); t.after(() => harness.close());
  const nodes = tree => React.isValidElement(tree) ? [tree, ...React.Children.toArray(tree.props.children).flatMap(nodes)] : [];
  const source = nodes(harness.render()).find(node => node.type === 'button' && node.props['aria-controls'] === 'shader-source-one');
  assert.equal(source.props['aria-expanded'], false);
  source.props.onClick();
  const opened = renderToStaticMarkup(harness.render());
  assert.ok(opened.includes(filters[0].path));
  assert.match(opened, /aria-label="Filter path: Colour tuning\.fx"/);
  assert.match(opened, /aria-label="Replace file for Colour tuning\.fx"/);
  assert.match(opened, /aria-expanded="true" aria-controls="shader-source-one"/);
  const unavailable = renderToStaticMarkup(React.createElement(ReShadeFilterLibrary, { filters: [], filtersError: 'The filter library could not be read.' }));
  assert.match(unavailable, /role="alert">The filter library could not be read\./);
  assert.match(unavailable, /No shaders available\./);
});
test('runtime groups use a searchable sidebar while runtime sub-tabs retain edge controls', () => {
  const runtimes = [manager('first', { groupId: 'one', tabLabel: 'First', sectionLabel: 'Primary' }),
    manager('alternative', { groupId: 'one', tabLabel: 'First', sectionLabel: 'Alternative' }),
    manager('second', { groupId: 'two', tabLabel: 'Second' })];
  const markup = render(runtimes, 'first');
  for (const label of ['First sections']) {
    assert.match(markup, new RegExp(`aria-label="Scroll ${label} left"`));
    assert.match(markup, new RegExp(`aria-label="Scroll ${label} right"`));
  }
  assert.equal((markup.match(/role="tablist"/g) || []).length, 1);
  assert.equal((markup.match(/role="tab"/g) || []).length, 2);
  assert.match(markup, /<input[^>]*type="search" aria-label="Search runtimes"/);
  assert.match(markup, /<nav class="launcherSidebarChoices" aria-label="Runtime groups">/);
  assert.doesNotMatch(markup, /runtimeGroupTabs|runtime-group-tab-/);
  assert.match(markup, /class="scrollableTabStrip runtimeLineTabs"/);
  assert.match(markup, /aria-current="page" aria-controls="runtime-group-panel-one"/);
  assert.match(markup, /role="region" id="runtime-group-panel-one" aria-label="First"/);
});
test('a list of registered applications offers its own registration action only (GUI 0877 R29)', () => {
  const crossover = { ...manager('crossover', { tabLabel: 'CrossOver' }, { status: 'success', delivery: 'local', importable: true,
    importLabel: 'Add CrossOver…', versions: ['26.0'] }, [{ version: '26.0', ready: true }]), customRuntime: true };
  const markup = render([crossover], crossover.id, { onRuntimeRegister() {}, onRuntimeImport() {} });
  assert.match(markup, />Add CrossOver…<\/button>/);
  assert.doesNotMatch(markup, />Register custom…<\/button>/);
  // A download list keeps Register custom… beside its versions.
  const download = { ...manager('download', { tabLabel: 'Download' }, { status: 'success', versions: ['1.0'] }, [{ version: '1.0', ready: true }]), customRuntime: true };
  assert.match(render([download], download.id, { onRuntimeRegister() {} }), />Register custom…<\/button>/);
});
test('empty catalogs expose a labeled Load versions action without a render-time request', () => {
  const runtime = { ...manager('common', { tabLabel: 'Common runtime' }), customRuntime: true };
  const markup = render([runtime], runtime.id, { onRuntimeRegister() {} });
  assert.match(markup, /<button[^>]*class="btn small"[^>]*aria-label="Load versions"[^>]*>Load versions<\/button>/);
  assert.doesNotMatch(markup, /No versions loaded|iconOnly runtimeRefresh|<select[^>]*aria-label="Version"/);
  // Every way to add a version sits in the Versions card: the source's Load versions, then Register custom.
  assert.ok(markup.indexOf('>Load versions</button>') < markup.indexOf('>Register custom…</button>'));
  assert.ok(markup.indexOf('>Register custom…</button>') < markup.indexOf('>Installed</span>'));
  assert.match(markup, /<div class="runtimeAddActions" role="group" aria-label="Add a version"><button[^>]*>Register custom…<\/button><\/div>/);
  assert.equal((markup.match(/class="saveSectionTitle runtimeInstalledHeader"/g) || []).length, 2);
});
// Rows sit 12 px in from the header's left edge; their actions end at its right edge, under the
// header's Default menu and refresh button (GUI 0935 R30: trash and refresh 12 px short of it).
test('Runtimes rows keep a left inset and end at the header\'s right edge (GUI 0935 R30)', () => {
  const { computedValue } = require('./helpers/css-cascade.cjs');
  const css = require('node:fs').readFileSync(path.join(__dirname, '../src/renderer/src/ui/styles.css'), 'utf8');
  const panel = { tag: 'div', classes: ['runtimePanel'] };
  const chains = {
    header: [panel, { tag: 'div', classes: ['saveSection', 'runtimeSection'] }, { tag: 'div', classes: ['saveSectionTitle', 'runtimeInstalledHeader'] }],
    versions: [panel, { tag: 'div', classes: ['runtimeSectionCard'] }, { tag: 'div', classes: ['runtimeSectionBody'] }],
    installed: [panel, { tag: 'div', classes: ['saveSection', 'runtimeSection'] }, { tag: 'div', classes: ['saveRow'] }],
    group: [panel, { tag: 'div', classes: ['saveSection', 'runtimeSection'] }, { tag: 'div', classes: ['runtimeInstalledGroup'] }]
  };
  assert.equal(computedValue(css, chains.header, 'padding-right')?.value, '0');
  for (const name of ['versions', 'installed', 'group']) {
    assert.equal(computedValue(css, chains[name], 'padding-right')?.value, '0', name + ' ends at the header edge');
    assert.equal(computedValue(css, chains[name], 'padding-left')?.value, '12px', name + ' keeps its inset');
  }
});

test('each source row ends with its own refresh control and no remote refresh is shared', () => {
  const runtime = manager('split', {}, { versions: ['mac-v1', 'stock-v1'], supportsLatestOnly: true,
    sources: [{ id: 'builds', label: 'MacLauncher Builds', source: 'https://example.org/builds', versions: ['mac-v1'], supportsLatestOnly: false },
      { id: 'upstream', label: 'Upstream', source: 'https://example.com/releases', versions: ['stock-v1'], supportsLatestOnly: true }] });
  const markup = render([runtime]);
  const sharedHeader = markup.split('class="saveSectionTitle runtimeInstalledHeader"')[1].split('class="runtimeSectionBody"')[0];
  assert.doesNotMatch(sharedHeader, /runtimeRefresh|All versions/);
  assert.equal((markup.match(/class="runtimeSourceRow named"/g) || []).length, 2);
  assert.equal((markup.match(/class="btn small iconOnly runtimeRefresh"/g) || []).length, 2);
  assert.equal((markup.match(/>All versions<\/button>/g) || []).length, 1);
  for (const id of ['builds', 'upstream']) {
    const row = markup.split(`data-runtime-source="${id}"`)[1].split('data-runtime-source=')[0];
    // Name, menu and Install first; links and reload at the row's end.
    assert.ok(row.indexOf('<select') < row.indexOf('class="runtimeSourceTrail"'));
    assert.ok(row.indexOf('class="runtimeSourceTrail"') < row.indexOf('runtimeRefresh'));
  }
  const legacy = render([manager('single', {}, { versions: ['v1'], source: 'https://example.com/releases' })]);
  assert.equal((legacy.match(/class="runtimeSourceRow"/g) || []).length, 1);
  assert.equal((legacy.match(/class="btn small iconOnly runtimeRefresh"/g) || []).length, 1);
});
test('concise runtime tabs retain the actual runtime name visibly inside the panel', () => {
  const wine = { ...manager('sikarugir', { tabLabel: 'Wine', management: 'managed' }), label: 'Sikarugir Wine' };
  const other = { ...manager('other', { tabLabel: 'Other', management: 'managed' }), label: 'Other' };
  const markup = render([wine, other], wine.id);
  assert.match(markup, /class="launcherSidebarItem[^>]*>Wine<\/button>/);
  assert.match(markup, /class="runtimePanelTitle">Sikarugir Wine<\/div>/);
  assert.ok(markup.indexOf('class="runtimePanelTitle">Sikarugir Wine') < markup.indexOf('class="runtimeSectionTitle">Versions'));
  assert.match(render([wine, other], other.id), /class="runtimePanelTitle">Other<\/div>/);
  const tools = { ...manager('inspector', { groupId: 'tools', tabLabel: 'Tools', sectionLabel: 'Inspector' }), label: 'Inspector' };
  const secondTool = { ...manager('exporter', { groupId: 'tools', tabLabel: 'Tools', sectionLabel: 'Exporter' }), label: 'Exporter' };
  assert.doesNotMatch(render([tools, secondTool, other], tools.id), /class="runtimePanelTitle"/);
});
test('the Runtimes sidebar heads category sections and a visible tab names its panel', () => {
  const engines = [manager('zeta-engine', { tabLabel: 'Zeta engine', order: 1 }), manager('alpha-engine', { tabLabel: 'Alpha engine', order: 99 })];
  const platform = manager('handheld', { tabLabel: 'Handheld', category: 'platforms', order: 5 });
  const graphics = manager('graphics-models', { groupId: 'graphics', tabLabel: 'Graphics', sectionLabel: 'Lossless Scaling', management: 'managed' },
    { versions: ['model'] }, [{ version: 'model', ready: true }]);
  const tools = [manager('reader', { groupId: 'tools', tabLabel: 'Tools', sectionLabel: 'Reader', memberOrder: 1 }),
    manager('viewer', { groupId: 'tools', tabLabel: 'Tools', sectionLabel: 'Viewer', memberOrder: 2 })];
  const markup = render([...tools, graphics, platform, ...engines], 'reader');
  const sidebar = markup.match(/<nav class="launcherSidebarChoices"[^>]*>([\s\S]*?)<\/nav>/)[1];
  const order = [...sidebar.matchAll(/<h2 class="launcherSidebarHeading"[^>]*>([^<]+)<\/h2>|class="launcherSidebarItem[^>]*>([^<]+)<\/button>/g)]
    .map(match => match[1] ? `# ${match[1]}` : match[2]);
  // Game engines are alphabetical regardless of numeric order; a heading that would repeat its only item is replaced by a rule.
  // The graphics group's Effects entry sits under the Graphics heading.
  assert.deepEqual(order, ['# Game engines', 'Alpha engine', 'Zeta engine', '# Consoles and mobile', 'Handheld', '# Graphics', 'Effects', 'Tools']);
  assert.match(sidebar, /role="group" aria-labelledby="([^"]+)"><h2 class="launcherSidebarHeading" id="\1">Game engines<\/h2>/);
  assert.deepEqual([...sidebar.matchAll(/class="launcherSidebarSection unlabeled" role="group" aria-label="([^"]+)"/g)].map(match => match[1]), ['Tools']);
  assert.match(markup, /role="tab" aria-selected="true"[^>]*title="Backend reader"[^>]*>Reader<\/button>/);
  assert.doesNotMatch(markup, /class="runtimePanelTitle"/);
});
test('the Runtimes sidebar lists one Wine entry per measured CPU, opened at the chosen source', () => {
  const wine = (id, architectures) => ({ ...manager(id, { groupId: id, tabLabel: id, category: 'compatibility', hostGroup: 'Wine' },
    { versions: ['1'] }, [{ version: '1', ready: true, architecture: 'arm64', architectures }]), launcherArchitecture: 'arm64' });
  const markup = render([wine('Intel Wine', ['x86_64']), wine('Apple Wine', ['arm64'])], 'Intel Wine');
  const sidebar = markup.match(/<nav class="launcherSidebarChoices"[^>]*>([\s\S]*?)<\/nav>/)[1];
  const order = [...sidebar.matchAll(/<h2 class="launcherSidebarHeading"[^>]*>([^<]+)<\/h2>|class="launcherSidebarItem[^>]*>([^<]+)<\/button>/g)]
    .map(match => match[1] ? `# ${match[1]}` : match[2]);
  assert.deepEqual(order, ['# Compatibility', 'Wine · Apple Silicon', 'Wine · Intel']);
  assert.match(sidebar, /class="launcherSidebarItem active" aria-current="page"[^>]*>Wine · Intel<\/button>/);
  // An entry with one source shows that source's panel without a tab strip.
  assert.doesNotMatch(markup, /role="tablist"/);
  assert.match(markup, /<option value="1"/);
});
test('fixed built-ins expose no management tab or setup control while managed included fallbacks remain visible', () => {
  const fixed = manager('fixed', { tabLabel: 'Fixed runtime', management: 'built-in' }, { versions: ['fixed-v1'] });
  const managed = manager('managed', { tabLabel: 'Managed runtime', management: 'managed' }, { versions: ['managed-v1'] },
    [{ version: 'managed-v1', included: true, ready: true }]);
  const markup = render([fixed, managed], fixed.id);
  assert.match(markup, /Managed runtime/); assert.match(markup, /managed-v1/);
  assert.doesNotMatch(markup, /Fixed runtime|fixed-v1|runtime-panel-fixed/);
  const mixed = { ...manager('mixed', { tabLabel: 'Mixed runtime', management: 'managed', sectionManagement: { mac: 'built-in', web: 'managed' } }),
    sections: [{ id: 'mac', label: 'Native', catalog: { versions: ['native-v1'] } },
      { id: 'web', label: 'Web', catalog: { versions: ['web-v2'] } }] };
  const web = render([mixed], mixed.id, { runtimeSectionId: 'mac' });
  assert.match(web, /web-v2/); assert.doesNotMatch(web, /native-v1|runtime-panel-mixed-mac/);
});
test('refresh feedback remains visible while waiting and after an unchanged catalog response', () => {
  const runtime = manager('release', { tabLabel: 'Releases' }, { versions: ['1.16', '1.15', '1.14'], supportsLatestOnly: false });
  const busy = render([runtime], runtime.id, { runtimeUi: { release: { remoteOpen: {}, installVersion: {}, installVariant: {}, installedSort: {}, error: null,
    pendingActions: { default: 'refreshCatalog' } } } });
  assert.match(busy, /class="btn small iconOnly runtimeRefresh refreshing" disabled="" aria-busy="true"/);
  assert.match(busy, /Refreshing versions…/);
  const completed = render([runtime], runtime.id, { runtimeUi: { release: { remoteOpen: {}, installVersion: {}, installVariant: {}, installedSort: {}, error: null,
    messages: { default: 'Versions updated at 10:42:00' } } } });
  assert.match(completed, /popover="auto" class="helpPopover"><div class="runtimeCatalogDetails"><div>3 versions/);
  assert.match(completed, /Versions updated at 10:42:00/);
  assert.match(completed, /class="dim runtimeActionStatus" role="status">Versions updated\.<\/div>/);
  assert.doesNotMatch(completed, />All versions<\/button>/);
  assert.match(render([manager('slow', {}, { supportsLatestOnly: true })]), />All versions<\/button>/);
});
test('runtime import and optional bootstrap installation are available without a game or loaded versions', () => {
  const runtime = { ...manager('official', { tabLabel: 'GameMaker' }, { importable: true, importLabel: 'Import runtime directory…' }),
    setupActions: [{ id: 'installIgor', label: 'Igor', buttonLabel: 'Install Igor', description: 'Installed automatically when needed.' }] };
  const markup = render([runtime], runtime.id, { onRuntimeImport() {}, onRuntimeSetupAction() {} });
  assert.match(markup, />Import runtime directory…<\/button>/);
  assert.match(markup, />Install Igor<\/button>/);
  assert.match(markup, /Installed automatically when needed/);
});
test('local application versions show paths and independent defaults without download or uninstall controls', () => {
  const versions = ['local-stable', 'local-beta'];
  const runtime = { ...manager('local-apps', { tabLabel: 'Local player' }, {
    delivery: 'local', versions, installable: false, importable: true, importLabel: 'Add application…',
    importDescription: 'Register an installed application.', refreshLabel: 'Find installed applications',
    versionLabels: { 'local-stable': '26.0 · Player.app', 'local-beta': '26.0 · Player Beta.app' }
  }, versions.map((version, index) => ({ version, external: true, ready: true,
    installDir: index ? '/Applications/Player Beta.app' : '/Applications/Player.app' }))), defaultVersion: 'local-beta', defaultSource: 'saved' };
  const markup = render([runtime], runtime.id, { onRuntimeImport() {} });
  assert.match(markup, /runtimeSectionTitle">Applications/);
  assert.match(markup, /2 applications/);
  // Every runtime names its list Installed, whatever put the versions there.
  assert.match(markup, /runtimeInstalledHeader"><span>Installed<\/span>/);
  assert.match(markup, /26.0 · Player</);
  assert.match(markup, /26.0 · Player Beta<\/span><span class="badge badgeAccent" data-runtime-default="saved">Default/);
  assert.match(markup, /\/Applications\/Player Beta\.app/);
  assert.match(markup, /aria-label="Find installed applications"/);
  // The header's refresh is a small control, so the Applications header is as tall as the Versions header (GUI 0877 R29).
  assert.match(markup, /<button class="btn small iconOnly runtimeRefresh"[^>]*aria-label="Find installed applications"/);
  assert.match(markup, />Add application…<\/button>/);
  assert.equal((markup.match(/aria-label="Remove"/g) || []).length, 2);
  // Each application is its own Default choice.
  assert.equal(setDefaultActions(markup), 2);
  assert.doesNotMatch(markup, /Uninstall|class="btn small primary"|Latest available|Latest installed|runtimeRemote/);
  const empty = render([{ ...runtime, installed: [], catalog: { ...runtime.catalog, versions: [] } }], runtime.id, { onRuntimeImport() {} });
  assert.match(empty, /No applications registered\./);
  assert.doesNotMatch(empty, /asks before downloading/, 'a registered application is never downloaded');
  assert.match(empty, />Add application…<\/button>/);
  assert.doesNotMatch(empty, /No versions loaded|No runtime versions installed/);
  const busy = render([runtime], runtime.id, { onRuntimeImport() {}, runtimeUi: { 'local-apps': {
    remoteOpen: {}, installVersion: {}, installVariant: {}, installedSort: {}, error: null,
    pendingActions: { default: 'refreshCatalog' } } } });
  assert.match(busy, /Finding applications…/);
  assert.match(busy, /aria-label="Finding applications"/);
});
test('per-game backend choices honor filtered eligibility and local application labels', () => {
  const state = require('./library-layout-fixture').createLibraryFixture();
  const module = state.modules[0];
  module.runtime.supported.push('local');
  module.runtime.entries.local = { label: 'Local player', settings: { fields: [{ key: 'locale', label: 'Locale', type: 'string' }] } };
  module.runtime.manager.local = 'local-apps';
  state.runtimeManagers['local-apps'] = manager('local-apps', {}, { delivery: 'local', versions: ['copy-a', 'copy-b'],
    versionLabels: { 'copy-a': '26.0 · Player.app', 'copy-b': '26.0 · Player Beta.app' } }, [{ version: 'copy-a' }, { version: 'copy-b' }]);
  state.runtimeManagers['local-apps'].defaultVersion = 'copy-a';
  const renderGame = game => renderToStaticMarkup(React.createElement(GameDetails, {
    g: game, state, moduleInfo: module, actions: {}, cheatsStatus: null, libsStatus: null, runtimeStatusEntry: null,
    cheatsPatchBusy: false, libsPatchBusy: false, moduleActionResults: {}, moduleActionBusy: {}, moduleActionError: null
  }));
  const game = { ...state.recents[0], runtimeId: 'local', nativeAppPath: null,
    moduleRuntimeSupport: ['managed', 'local'], runtimeData: { local: { version: 'copy-b' } } };
  const eligible = renderGame(game);
  assert.match(eligible, /<option value="local" selected="">Local player<\/option>/);
  assert.match(eligible, /<option value="copy-a">v26.0 · Player<\/option>/);
  assert.match(eligible, /<option value="copy-b" selected="">v26.0 · Player Beta<\/option>/);
  assert.match(eligible, /aria-label="Runtime settings"/);
  const ineligible = renderGame({ ...game, runtimeId: 'managed', moduleRuntimeSupport: [] });
  const emptyChoices = ineligible.match(/<select aria-label="Runtime"[^>]*>(.*?)<\/select>/)[1];
  assert.match(emptyChoices, /<option value="managed" disabled="" selected="">Managed runtime \(saved; incompatible input\)<\/option>/);
  assert.doesNotMatch(emptyChoices, /<option value="(?:local|native)"/);
  const alternate = renderGame({ ...game, runtimeId: 'managed', moduleRuntimeSupport: ['local'] });
  const alternateChoices = alternate.match(/<select aria-label="Runtime"[^>]*>(.*?)<\/select>/)[1];
  assert.match(alternateChoices, /<option value="managed" disabled="" selected="">/);
  assert.match(alternateChoices, /<option value="local">Local player<\/option>/);
  assert.doesNotMatch(alternateChoices, /<option value="local" selected=""/);
  const native = renderGame({ ...game, runtimeId: 'native', moduleRuntimeSupport: ['native'], nativeAppPath: '/Games/Player.app' });
  assert.match(native, /<option value="native" selected="">Native app<\/option>/);
  assert.doesNotMatch(native, /<option value="local"/);
});
test('runtime setup notices live in anchored version help while errors and reload stay visible', () => {
  const runtime = { ...manager('optional-source', {}, { versions: ['1.2.3'], supportsLatestOnly: true,
    source: 'https://github.com/example/runtime', installHelpUrl: 'https://example.com/setup', installLabel: 'Build' }),
    notice: { title: 'Optional source builds', lines: ['Install the build tools only for other versions.',
      { text: 'brew install cmake', mono: true }] } };
  const markup = render([runtime], runtime.id, { runtimeUi: { 'optional-source': {
    remoteOpen: {}, installVersion: {}, installVariant: {}, installedSort: {}, error: 'Download failed.' } } });
  const help = markup.indexOf('popover="auto" class="helpPopover"');
  const notice = markup.indexOf('class="runtimeNotice"');
  assert.ok(help >= 0 && notice > help);
  assert.ok(markup.indexOf('class="error runtimeError"') < help);
  assert.match(markup.slice(notice), /Install the build tools only for other versions\./);
  assert.match(markup.slice(notice), /class="runtimeNoticeLine mono">brew install cmake/);
  assert.match(markup.slice(help, notice), /href="https:\/\/example.com\/setup"/);
  assert.match(markup, /aria-label="Reload versions"/);
  assert.match(markup, />All versions<\/button>/);
});
test('bundled installation hides source-build setup links and invalid old selection falls back to a real listed version', () => {
  const runtime = manager('bundled', {}, { versions: ['1.16'], installLabel: 'Install', installHelpUrl: 'https://example.com/build' });
  const markup = render([runtime], runtime.id, { runtimeUi: { bundled: { remoteOpen: {}, installVersion: { default: 'snapshot-deleted' }, installVariant: {}, installedSort: {}, error: null } } });
  assert.match(markup, /<option value="1.16" selected="">v1.16<\/option>/);
  assert.doesNotMatch(markup, /Setup instructions|snapshot-deleted/);
});
test('included runtime versions stay selectable without install, removal or repeated resource paths', () => {
  const runtime = manager('included', {}, { versions: ['1.2.3'], includedVersions: ['1.2.3'], installable: false,
    latestAvailableVersion: '1.2.3', latestInstalledVersion: '1.2.3',
    versionRequirements: { '1.2.3': { included: true, available: true, installLabel: 'Included' } } },
    [{ version: '1.2.3', ready: true, source: 'bundled', bundledExecution: 'direct', readOnly: true, removable: false,
      installDir: '/application/resources/native-runtime' }]);
  const markup = render([runtime]);
  assert.match(markup, /v1.2.3 · Included/);
  assert.match(markup, />Included<\/span>/); assert.equal(setDefaultActions(markup), 1);
  assert.match(markup, /class="runtimeSectionTitle">Versions/);
  // The list is Installed; the row's Included badge says where the copy comes from.
  assert.match(markup, /runtimeInstalledHeader"><span>Installed<\/span>/);
  assert.doesNotMatch(markup, /Available versions|Latest available|Latest installed|class="btn small primary"|aria-label="Uninstall"|\/application\/resources\/native-runtime/);
  const registration = { ...runtime, installed: [{ version: '1.2.3', source: 'local', installDir: '/registered/runtime' }],
    catalog: { ...runtime.catalog, includedVersions: [], versionRequirements: { '1.2.3': { included: false } } } };
  assert.match(render([registration]), /aria-label="Uninstall"/); assert.match(render([registration]), /\/registered\/runtime/);
});
test('a disabled historical install explains the selected release rather than general setup', () => {
  const runtime = manager('history', {}, { versions: ['legacy'], installable: false,
    installReason: 'General setup help.', versionRequirements: {
      legacy: { installReason: 'This release has no reviewed Mac runtime.' }
    } });
  const markup = render([runtime]);
  assert.match(markup, /disabled="" title="This release has no reviewed Mac runtime\."/);
  assert.doesNotMatch(markup, /General setup help\./);
});

test('included resources needing a private execution copy stay ready without an installer, while managed copies stay installed', () => {
  const shipped = { version: '1.2.3', included: true, bundledExecution: 'copy', ready: true, removable: false,
    installDir: '/application/resources/runtime' };
  const runtime = manager('copy-at-launch', {}, { versions: ['1.2.3'] }, [shipped]);
  const included = render([runtime]);
  assert.match(included, /v1.2.3 · Included/);
  assert.match(included, /runtimeInstalledHeader"><span>Installed<\/span>/); assert.match(included, />Included<\/span>/);
  assert.doesNotMatch(included, /class="btn small primary"|aria-label="Uninstall"|\/application\/resources\/runtime/);
  const managed = render([{ ...runtime, installed: [{ version: '1.2.3', source: 'download', ready: true,
    installDir: '/managed/runtime' }] }]);
  assert.match(managed, /v1.2.3 · Installed/);
  assert.match(managed, /aria-label="Uninstall"/);
  assert.doesNotMatch(managed, /· Included/);
});

test('switching architecture never hides installation behind another architecture included status', () => {
  const runtime = { ...manager('architectures', {}, { versions: ['1.2.3'], installableVersions: ['1.2.3'],
    versionRequirements: { '1.2.3': { variants: {
      arm64: { included: true }, x64: { included: false, installLabel: 'Install', installable: false,
        installReason: 'This release has no Intel package.' }
    } } } }, [{ version: '1.2.3', variant: 'arm64', ready: true, bundledExecution: 'direct', removable: false }]),
    defaultVariant: 'arm64', variants: [{ id: 'arm64', label: 'Apple Silicon' }, { id: 'x64', label: 'Intel' }] };
  assert.doesNotMatch(render([runtime]), /class="btn small primary"/);
  const markup = render([runtime], runtime.id, { runtimeUi: { architectures: { remoteOpen: {}, installVersion: {},
    installVariant: { default: 'x64' }, installedSort: {}, error: null } } });
  assert.match(markup, /<option value="x64" selected="">Intel<\/option>/);
  assert.match(markup, /class="btn small primary" disabled="" title="This release has no Intel package\."/);
  assert.doesNotMatch(markup, /v1.2.3 · Included/);
});
test('the Build override defaults to the launcher CPU and lists only CPUs with their own builds', () => {
  const builds = (key, architecture) => ({ versions: ['1.0'], versionRequirements: { '1.0': { architecture } } });
  const section = architectureCatalogs => ({ ...manager('cpu', {}, { versions: ['1.0'], architecture: 'arm64', architectureCatalogs }),
    launcherArchitecture: 'arm64' });
  const both = render([section({ arm64: builds('arm64', 'arm64'), x64: builds('x64', 'x64') })], 'cpu');
  const select = /<select[^>]*aria-label="Build architecture"[^>]*>(.*?)<\/select>/.exec(both)?.[1] || '';
  assert.deepEqual([...select.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map(match => match[1]), ['Automatic (Apple Silicon)', 'Intel (Rosetta)']);
  assert.match(select, /<option value="" selected="">/);
  // Intel-only builds listed for Apple Silicon offer no Apple Silicon choice.
  const intelOnly = render([section({ arm64: builds('arm64', 'x64'), x64: builds('x64', 'x64') })], 'cpu');
  assert.doesNotMatch(intelOnly, /aria-label="Build architecture"/);
  // A download that names no CPU, such as one publisher DMG for every Mac, is in both lists and needs no choice.
  assert.doesNotMatch(render([section({ arm64: { versions: ['1.0'] }, x64: { versions: ['1.0'] } })], 'cpu'), /aria-label="Build architecture"/);
  // Universal builds appear in both lists and need no choice.
  assert.doesNotMatch(render([section({ arm64: builds('arm64', 'universal'), x64: builds('x64', 'universal') })], 'cpu'), /aria-label="Build architecture"/);
  // The Intel app on Apple Silicon offers an Apple-Silicon-only runtime's builds
  // even though its automatic Intel list is empty.
  const appleOnly = { ...manager('cpu', {}, { status: 'success', versions: [], architecture: 'x64',
    architectureCatalogs: { arm64: builds('arm64', 'arm64'), x64: { versions: [] } } }), launcherArchitecture: 'x64' };
  const intelApp = render([appleOnly], 'cpu');
  const options = /<select[^>]*aria-label="Build architecture"[^>]*>(.*?)<\/select>/.exec(intelApp)?.[1] || '';
  assert.deepEqual([...options.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map(match => match[1]), ['Automatic (Intel)', 'Apple Silicon']);
  const picked = render([appleOnly], 'cpu', { runtimeUi: { cpu: { remoteOpen: {}, installVersion: {}, installVariant: {},
    installArchitecture: { default: 'arm64' }, installedSort: {} } } });
  assert.match(picked, /<option value="arm64" selected="">Apple Silicon<\/option>/);
  assert.match(picked, /<option[^>]*value="1\.0"/);
  // A remembered choice that is no longer offered falls back to the automatic list.
  const older = { versions: ['1.0', '0.9'], versionRequirements: { '1.0': { architecture: 'x64' }, '0.9': { architecture: 'x64' } } };
  const stale = render([section({ arm64: builds('arm64', 'x64'), x64: older })], 'cpu', { runtimeUi: { cpu: { remoteOpen: {},
    installVersion: {}, installVariant: {}, installArchitecture: { default: 'x64' }, installedSort: {} } } });
  assert.doesNotMatch(stale, /aria-label="Build architecture"/);
  assert.doesNotMatch(stale, /<option[^>]*value="0\.9"/);
});
test('a refreshed catalog names only its own versions in the Version menu; a newer unpublished installation stays in Installed', () => {
  // A refreshed Builds catalog lists an older published version for both CPUs. A newer installed version
  // that was never published cannot be downloaded, so the menu leaves it out and Installed lists it.
  const requirement = architecture => ({ architecture, hostArchitectures: [architecture], minimumMacOS: '26.0',
    requiresDownload: true, requiresBuild: false, available: false, installLabel: 'Install' });
  const catalog = architecture => {
    const listed = { status: 'success', versions: ['MCLv8'], installable: true, installableVersions: ['MCLv8'], versionLabels: { MCLv8: 'MCLv8' } };
    const versionRequirements = { MCLv9: { ...requirement('x64'), available: true }, MCLv8: requirement(architecture) };
    return { ...listed, architecture, versionRequirements, sources: [{ ...listed, id: 'builds', label: 'MacLauncher Builds',
      source: 'https://procrastinine.github.io/maclauncher-builds/#refreshed', versionRequirements: { MCLv8: versionRequirements.MCLv8 } }] };
  };
  const section = { id: 'default', label: 'Refreshed versions', defaultVersion: 'MCLv8', defaultSource: 'manager',
    launcherArchitecture: 'arm64', automaticArchitecture: 'arm64', defaultArchitecture: 'arm64',
    installed: [{ version: 'MCLv9', architecture: 'x64', variant: 'architecture:arm64', ready: true, status: 'ready' }],
    catalog: { ...catalog('arm64'), architectureCatalogs: { arm64: catalog('arm64'), x64: catalog('x64') } } };
  const runtime = { id: 'refreshed', label: 'Refreshed', ui: {}, ...section, sections: [section] };
  for (const build of ['', 'x64']) {
    const markup = render([runtime], runtime.id, { runtimeUi: { refreshed: { remoteOpen: {}, installVersion: {}, installVariant: {},
      installArchitecture: { default: build }, installedSort: {}, error: null } } });
    const menu = /<select[^>]*aria-label="MacLauncher Builds version"[^>]*>(.*?)<\/select>/.exec(markup)?.[1] || '';
    const options = [...menu.matchAll(/<option[^>]*value="([^"]+)"[^>]*>([^<]*)<\/option>/g)].map(match => match.slice(1));
    assert.deepEqual(options.map(([value]) => value), ['MCLv8'], build || 'automatic build');
    // The visible text names the version itself, not a generic or relative description.
    for (const [value, text] of options) assert.ok(text.includes(value), `${value} reads "${text}"`);
    assert.match(markup, /class="saveName"><span[^>]*>MCLv9</);
  }
});
test('an Intel-only build installed on Apple Silicon is installed and can be the default', () => {
  const runtime = { ...manager('intel-only', {}, { versions: ['1.0'], installableVersions: ['1.0'], architecture: 'arm64',
    versionRequirements: { '1.0': { architecture: 'x64', installLabel: 'Install' } } },
    [{ version: '1.0', architecture: 'x64', ready: true, removable: true }]), launcherArchitecture: 'arm64', defaultVersion: '1.0', defaultSource: 'saved' };
  const markup = render([runtime], runtime.id);
  assert.match(markup, /<span class="badge badgeAccent"[^>]*>Default<\/span>/);
  assert.doesNotMatch(markup, /<button[^>]*class="btn small primary"[^>]*>Install<\/button>/);
});
test('installed builds are tagged by the CPU they were published for, and a missing default is stated', () => {
  // Both build choices hold x86_64 Wine; only the other build choice is tagged, and the Apple Silicon build is the default.
  const slots = { ...manager('slots', {}, { versions: ['1.0'] }, [
    { version: '1.0', architecture: 'x64', variant: 'architecture:arm64', ready: true },
    { version: '1.0', architecture: 'x64', variant: 'architecture:x64', ready: true }]), launcherArchitecture: 'arm64', defaultVersion: '1.0' };
  const rows = render([slots], slots.id).split('class="saveRow"').slice(1);
  assert.equal(rows.length, 2);
  assert.ok(rows.some(row => /badgeAccent/.test(row) && !/class="badge">(?:Apple Silicon|Intel)/.test(row)));
  assert.ok(rows.some(row => !/badgeAccent/.test(row) && /class="badge">Intel<\/span>/.test(row)));
  assert.doesNotMatch(render([slots], slots.id), / build<\/span>/);
  // In the Intel app the same rows are tagged the other way round.
  const intelApp = render([{ ...slots, launcherArchitecture: 'x64' }], slots.id).split('class="saveRow"').slice(1);
  assert.ok(intelApp.some(row => /class="badge">Apple Silicon<\/span>/.test(row)) && intelApp.some(row => !/class="badge">(?:Apple Silicon|Intel)/.test(row)));
  // An Intel-only binary installed for the Apple Silicon build choice stays tagged Intel.
  const single = { ...manager('single', {}, { versions: ['1.0'] }, [{ version: '1.0', architecture: 'x64', variant: 'architecture:arm64', ready: true }]),
    launcherArchitecture: 'arm64', defaultVersion: '1.0' };
  assert.match(render([single], single.id), /class="badge">Intel<\/span>/);
  // A library loaded by x86_64 Wine whose package targets Apple Silicon is not tagged Intel.
  const library = { ...manager('library', {}, { versions: ['1.0'], versionRequirements: { '1.0': { architecture: 'arm64' } } },
    [{ version: '1.0', architecture: 'x64', ready: true }]), launcherArchitecture: 'arm64', defaultVersion: '1.0' };
  assert.doesNotMatch(render([library], library.id), /class="badge">Intel</);
  assert.doesNotMatch(render([library], library.id), /<button[^>]*class="btn small primary"[^>]*>Install<\/button>/);
  // Declared host CPUs win over file inspection: Apple-Silicon-only packages and
  // packages for every Mac carry no tag; a declared Intel build keeps its tag.
  const tagged = (requirement, architecture = 'x64') => {
    const runtime = { ...manager('declared', {}, { versions: ['1.0'], versionRequirements: { '1.0': requirement } },
      [{ version: '1.0', architecture, ready: true }]), launcherArchitecture: 'arm64', defaultVersion: '1.0' };
    return /class="badge">Intel</.test(render([runtime], runtime.id));
  };
  assert.equal(tagged({ hostArchitectures: ['arm64'] }), false);
  assert.equal(tagged({ hostArchitectures: ['arm64', 'x64'] }), false);
  assert.equal(tagged({ architecture: 'x64', hostArchitectures: ['arm64', 'x64'] }), true);
  assert.equal(tagged({}), true);
  const missing = { ...manager('missing', {}, { versions: ['2.0', '1.0'] }, [{ version: '1.0', ready: true }]), defaultVersion: '2.0' };
  assert.match(render([missing], missing.id), /The default version, v2\.0, is not installed\. MacLauncher asks before downloading it when a game needs it\./);
  assert.doesNotMatch(render([library], library.id), /is not installed/);
  // A default shared by two sections and installed in the other one is installed.
  const line = (id, version, installed) => ({ id, label: id, defaultVersion: '1.12', catalog: { status: 'idle', versions: [version] }, installed });
  const lineState = newer => ({ id: 'lines', label: 'Backend lines', ui: {},
    sections: [line('old', '1.9', [{ version: '1.9', ready: true }]), line('new', '1.12', newer)] });
  assert.doesNotMatch(render([lineState([{ version: '1.12', ready: true }])], 'lines', { runtimeSectionId: 'old' }), /is not installed/);
  assert.match(render([lineState([])], 'lines', { runtimeSectionId: 'old' }), /The default version, v1\.12, is not installed/);
});
test('a runtime whose packages another runtime installs names that runtime instead of an empty download list', () => {
  const art = manager('art', {}, { status: 'success', versions: [], source: 'https://example.org/builds',
    packagesFrom: { managerId: 'android', label: 'MacLauncher Android' } }, [{ version: '0.1.0', ready: true }]);
  const android = manager('android', {}, { versions: ['0.2.0'] });
  const markup = render([art, android], 'art');
  assert.match(markup, /MacLauncher Android installs these versions/);
  assert.match(markup, />Open MacLauncher Android<\/button>/);
  assert.doesNotMatch(markup, /No downloadable versions|Load versions|runtimeSources/);
});
test('cached source build choices display compact source/help links and explicit installed states', () => {
  const runtime = manager('source', { tabLabel: 'Source runtime' }, { versions: ['1.2.3'],
    installable: true, installLabel: 'Build', source: 'https://github.com/example/runtime/tree/revision',
    installReason: 'Requires CMake and SDL2.', installHelpUrl: 'https://example.com/setup' });
  const markup = render([runtime]);
  assert.match(markup, /<option value="1.2.3" selected="">v1.2.3<\/option>/);
  assert.match(markup, /<button class="btn small primary">Build<\/button>/);
  assert.match(markup, /href="https:\/\/github.com\/example\/runtime\/tree\/revision"[^>]*>github.com<\/a>/);
  assert.match(markup, /href="https:\/\/example.com\/setup"[^>]*>Setup instructions<\/a>/);
  assert.match(markup, /Requires CMake and SDL2\./);
  assert.doesNotMatch(markup, /Reviewed pinned catalog|docs\/NATIVE_TOOL_SETUP/);
  assert.match(render([runtime], runtime.id, { downloadTasks: [{ id: 'build', managerId: runtime.id,
    sectionId: 'default', version: '1.2.3', downloaded: 0, total: null }] }), /<button class="btn small primary" disabled="">Installing…<\/button>/);
  assert.doesNotMatch(render([{ ...runtime, installed: [{ version: '1.2.3' }] }]), /class="btn small primary"[^>]*>Install/);
});
test('direct grouped backend selection renders the correct tab and its version without sibling leakage', () => {
  const older = manager('opaque-a', { groupId: 'alice', tabLabel: 'AliceSoft', order: 110,
    sectionLabel: 'System 1–3', memberOrder: 0 }, { versions: ['old-v1'] });
  const newer = manager('opaque-b', { groupId: 'alice', tabLabel: 'AliceSoft', order: 110,
    sectionLabel: 'System 3.5–3.9', memberOrder: 1 }, { versions: ['new-v2'] });
  const markup = render([older, newer, manager('common', { tabLabel: 'NW.js', order: 10 })], newer.id);
  assert.match(markup, /class="launcherSidebarItem active" aria-current="page"[^>]*>AliceSoft<\/button>/);
  assert.match(markup, /role="tab" aria-selected="true"[^>]*>System 3.5–3.9<\/button>/);
  assert.match(markup, /<option value="new-v2" selected="">/);
  assert.doesNotMatch(markup, /<option value="old-v1"/);
  // Game engines are listed alphabetically.
  assert.ok(markup.indexOf('>AliceSoft</button>') < markup.indexOf('>NW.js</button>'));
});
test('the discovered ILSpy tool exposes versions and defaults through the shared UI', t => {
  const fs = require('node:fs'), os = require('node:os');
  const registry = require('../src/modules/registry');
  const tool = require('../src/modules/shared/runtime/managed-decompiler');
  const catalog = require('../src/modules/shared/runtime/ilspy-catalog');
  const manager = registry.listSharedRuntimeManagers().find(item => item.id === 'ilspy');
  assert.ok(manager);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maclauncher-tool-controls-'));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  // A previously retrieved release remains selectable without a render-time fetch.
  const { entries: fixtures } = require('./helpers/ilspy-catalog-fixture.cjs');
  catalog.saveCatalog(userDataDir, [fixtures['9.1.0.7988']]);
  const pin = fixtures['11.1.0.9782'], root = tool.installRoot(userDataDir, pin.version), files = path.join(root, 'files');
  fs.mkdirSync(files, { recursive: true });
  for (const name of ['ilspycmd.dll', 'ilspycmd.deps.json', 'ilspycmd.runtimeconfig.json', 'ICSharpCode.Decompiler.dll'])
    fs.writeFileSync(path.join(files, name), 'tool fixture');
  fs.writeFileSync(path.join(root, 'tool.json'), JSON.stringify({ version: pin.version, archiveSha256: pin.sha256,
    archiveSha512: pin.sha512, sourceRevision: pin.sourceRevision, framework: pin.framework, catalogEntry: pin, files: tool.__test.inventory(files) }));
  const state = manager.getState({ userDataDir });
  const model = { id: manager.id, label: manager.label, ui: registry.getRuntimeManagerUi(manager.id), ...state };
  const fixed = { id: 'fna', label: 'FNA', ui: registry.getRuntimeManagerUi('fna'), catalog: { versions: ['fixed-fna'] } };
  const markup = render([fixed, model], manager.id, { runtimeSectionId: 'decompiler',
    runtimeUi: { ilspy: { remoteOpen: { decompiler: true }, installVersion: {}, installVariant: {}, installedSort: {}, error: null } } });
  assert.match(markup, /runtime-panel-ilspy-decompiler/);
  assert.match(markup, /<option value="11\.1\.0\.9782"/); assert.match(markup, /<option value="9\.1\.0\.7988"/);
  assert.match(markup, /\.NET 10\.0/); assert.match(markup, /badge badgeAccent" data-runtime-default="automatic"[^>]*>Automatic default<\/span>/);
  assert.equal(state.sections.find(section=>section.id==='decompiler').defaultVersion,pin.version,'usable installed tool is the automatic default');
  // The automatic default can be chosen, so later releases do not replace it.
  assert.equal((markup.match(/>Make default<\/button>/g) || []).length, 1);
  assert.doesNotMatch(markup,/Set default<\/button>/);
  assert.match(markup, /aria-label="Reload versions"/);
  assert.doesNotMatch(markup, /runtime-panel-fna|fixed-fna|All versions<\/button>|Load versions/);
});
test('the discovered FVP module exposes its runtime, settings, tools and local icon without renderer setup', t => {
  const fs = require('node:fs'), os = require('node:os');
  const registry = require('../src/modules/registry');
  const moduleInfo = registry.getModuleInfo('fvp');
  const backend = registry.getModule('fvp').runtimeManagers.find(item => item.id === 'rfvp');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maclauncher-fvp-controls-'));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const runtime = { id: backend.id, label: backend.label, ui: registry.getRuntimeManagerUi(backend.id),
    ...backend.getState({ userDataDir }) };
  const markup = render([manager('other', { tabLabel: 'Other' }), runtime], backend.id);
  assert.match(markup, /class="launcherSidebarItem active"[^>]*>RFVP<\/button>/);
  assert.match(markup, /runtime-panel-rfvp-default/);
  assert.match(markup, /aria-label="Load versions"/);
  assert.doesNotMatch(markup, /No versions loaded/);
  const state = require('./library-layout-fixture').createLibraryFixture();
  state.modules = [moduleInfo];
  state.moduleSettings = { fvp: { defaultRuntime: 'rfvp' } };
  state.runtimeManagers = { rfvp: runtime };
  const offline = () => assert.fail('Rendering discovered module controls must not call the backend');
  const settings = renderToStaticMarkup(React.createElement(SettingsView, { state, showIcons: true,
    showNonDefaultTags: true, onSetLauncherSettings: offline, onSetModuleSettings: offline }));
  assert.match(settings, /class="launcherSidebarItem"[^>]*>FVP<\/button>/);
  assert.doesNotMatch(settings, /launcherSidebarSection|launcherSidebarHeading/, 'Settings keeps one plain section list');
  // main.js gives a game without artwork of its own the discovered module's icon file.
  const icon = fs.readFileSync(path.join(registry.getModuleDir('fvp'), moduleInfo.icon.path));
  const game = { ...state.recents[0], moduleId: 'fvp', runtimeId: 'rfvp', nativeAppPath: null,
    iconUrl: 'data:image/png;base64,' + icon.toString('base64'), iconSource: 'module-default',
    moduleRuntimeSupport: ['rfvp'], moduleSupports: moduleInfo.supports,
    gamePath: '/Games/Title/Title.hcb', moduleData: { scriptName: 'Title.hcb', archiveCount: 2 } };
  const inspector = renderToStaticMarkup(React.createElement(GameDetails, { g: game, state, moduleInfo,
    actions: {}, cheatsStatus: null, libsStatus: null, runtimeStatusEntry: null,
    cheatsPatchBusy: false, libsPatchBusy: false, moduleActionResults: {}, moduleActionBusy: {}, moduleActionError: null }));
  assert.match(inspector, /<option value="rfvp" selected="">RFVP<\/option>/);
  assert.match(inspector, /data-icon-source="module-default"/);
  assert.match(inspector, /aria-label="Runtime settings"/);
  assert.match(inspector, /aria-label="List assets"/);
  assert.match(inspector, /aria-label="Extract assets"/);
  assert.doesNotMatch(inspector, /<option value="crossover"/);
});

test('native local imports require a visible matching version while application imports detect their own version', () => {
  const runtime = manager('local-native', { management: 'managed' }, { versions: ['1.2', '1.1'],
    recommendedVersion: '1.2', importable: true, importVersionRequired: true, importLabel: 'Import local build…' });
  const markup = render([runtime], runtime.id, { onRuntimeImport() {}, runtimeUi: { 'local-native': {
    remoteOpen: {}, installVersion: { default: '1.1' }, installVariant: {}, installedSort: {} } } });
  assert.match(markup, /<option value="1.1" selected="">/);
  assert.match(markup, /<button type="button" class="btn small">Import local build…<\/button>/);
  const unavailable = render([{ ...runtime, catalog: { ...runtime.catalog, versions: [] } }], runtime.id, { onRuntimeImport() {} });
  assert.match(unavailable, /<button type="button" class="btn small" disabled="">Import local build…<\/button>/);
  const detected = render([manager('local-app', {}, { importable: true, managementKind: 'local-applications' })], 'local-app', { onRuntimeImport() {} });
  assert.match(detected, /<button type="button" class="btn small">Import runtime…<\/button>/);
});

test('Sikarugir downloads and local CrossOver applications are separate tabs of one Wine entry', () => {
  const metadata = require('../src/modules/crossover/sources/settings').withSources(require('../src/modules/crossover/manifest.json')).runtime.managerUi;
  const wine = manager('sikarugir', metadata.sikarugir, { versions: ['11.0'] });
  const crossover = manager('crossover', metadata.crossover, { versions: [], importable: true,
    managementKind: 'local-applications', importLabel: 'Add application…' });
  const first = render([wine, crossover], 'sikarugir', { onRuntimeImport() {} });
  assert.equal((first.match(/class="launcherSidebarItem[^>]*>Wine<\/button>/g) || []).length, 1);
  assert.doesNotMatch(first, /class="launcherSidebarItem[^>]*>(?:Sikarugir|CrossOver)<\/button>/);
  assert.match(first, /role="tab" aria-selected="true"[^>]*>Sikarugir<\/button>/);
  assert.match(first, /role="tab" aria-selected="false"[^>]*>CrossOver<\/button>/);
  assert.match(first, /option value="11.0"/);
  assert.doesNotMatch(first, /Add application…/);
  const second = render([wine, crossover], 'crossover', { onRuntimeImport() {} });
  assert.match(second, /role="tab" aria-selected="true"[^>]*>CrossOver<\/button>/);
  assert.match(second, /Add application…/);
  assert.doesNotMatch(second, /option value="11.0"/);
});

test('imported graphics model files expose import and removal without download or install controls', () => {
  const model = manager('graphics-models', { groupId: 'graphics', tabLabel: 'Graphics' }, {
    delivery: 'local-files', versions: ['model-1'], installable: false, importable: true,
    importLabel: 'Import model…', refreshLabel: 'Reload installed models'
  }, [{ version: 'model-1', imported: true, removalLabel: 'Remove' }]);
  const markup = render([model], model.id, { onRuntimeImport() {} });
  assert.match(markup, /Import model…/); assert.match(markup, /runtimeInstalledHeader"><span>Installed<\/span>/);
  assert.match(markup, /aria-label="Reload installed models"/);
  assert.doesNotMatch(markup, /runtimeRemote|>Install<|No versions loaded|Registered applications/);
});

test('Graphics has its own sidebar section with component information and model actions without shader-pack management', t => {
  const models = require('../src/modules/shared/reshade/runtime/models-manager');
  t.mock.method(require('../src/modules/shared/reshade/models'), 'inspectionAvailable', () => true);
  const fs = require('node:fs');
  const userDataDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'graphics-runtime-view-'));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const state = models.getState({ userDataDir });
  const runtimes = [manager('engine', { tabLabel: 'Engine', order: 10 }),
    { ...state, id: models.id, label: models.label, ui: models.ui, sections: state.sections.map(section => ({ ...section, customRuntime: true })) }];
  const markup = render(runtimes, models.id, { onRuntimeImport() {}, onRuntimeSetupAction() {}, onRuntimeRegister() {} });
  // Graphics follows the game engines in its own section.
  assert.ok(markup.indexOf('>Engine</button>') < markup.indexOf('>Effects</button>'));
  assert.match(markup, /class="launcherSidebarHeading"[^>]*>Graphics<\/h2><ul class="launcherSidebarList"><li><button[^>]*>Effects<\/button>/);
  assert.doesNotMatch(markup, /ReShade ·|Shader packs|SweetFX|qUINT/);
  for (const label of ['Apple MetalFX', 'AMD FSR 1', 'AMD FSR 2.2', 'AMD FSR 3.1', 'AMD FSR 4.1', 'Lossless Scaling models']) assert.ok(markup.includes(label));
  // Every way to get the models is one button in one row.
  const add = /<div class="runtimeAddActions" role="group" aria-label="Add a version">(.*?)<\/div>/.exec(markup)?.[1] || '';
  for (const label of ['Find in Steam or CrossOver', 'Download with Steam…', 'Import DLL…', 'Use DLL in place…'])
    assert.match(add, new RegExp(`>${label}</button>`), label);
  assert.doesNotMatch(markup, /runtimeSetupRow|Installed copies|Register custom…/);
  assert.doesNotMatch(markup, />Install<\/button>/);
});

test('the included LuaSteam bridge stays available internally without a fake managed tab', t => {
  const love = require('../src/modules/love/runtime/love-runtime-manager');
  const metadata = require('../src/modules/love/manifest.json').runtime.managerUi.love;
  const fs = require('node:fs');
  const userDataDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'love-runtime-tabs-'));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));
  const state = love.getState({ settings: {}, userDataDir });
  assert.ok(state.sections.some(section => section.id === 'luasteam'));
  const markup = render([{ id: love.id, label: love.label, ...state, ui: metadata }], love.id, { runtimeSectionId: 'luasteam' });
  assert.match(markup, />LÖVE 11<\/button>/);
  assert.match(markup, />LÖVE 12 nightly<\/button>/);
  assert.doesNotMatch(markup, /Steam bridge|LuaSteam|runtime-section-panel-love-luasteam/);
});

test('Settings section links select a module for both namespaced and direct identifiers', () => {
  const state = require('./library-layout-fixture').createLibraryFixture();
  state.modules = [{ id: 'android', label: 'Android', shortLabel: 'Android', runtime: { supported: [] } }];
  const offline = () => assert.fail('Opening a Settings section must not request a backend action');
  for (const sectionId of ['module:android', 'android']) {
    const markup = renderToStaticMarkup(React.createElement(SettingsView, { state, sectionId, navigationKey: 2,
      showIcons: true, showNonDefaultTags: true, onSetLauncherSettings: offline, onSetModuleSettings: offline }));
    assert.match(markup, /class="launcherSidebarItem active"[^>]*>Android<\/button>/);
    assert.match(markup, /id="settings-panel-android"/);
    assert.doesNotMatch(markup, /aria-label="Show game icons"/);
  }
});

test('translator source links use one caption with explicit project and Template provenance', () => {
  const create = require('../src/modules/shared/runtime/translator-managers').createManager;
  for (const engine of ['dxvk','dxmt','gstreamer']) {
    const owner=create(engine), state={...owner.getState({}),id:owner.id,label:owner.label,ui:owner.ui};
    const markup=render([state],owner.id);
    const links=[...markup.matchAll(/class="runtimeSourceLink"[^>]*>([^<]+)<\/a>/g)].map(match=>match[1]);
    assert.ok(links.length);if(engine!=='gstreamer')assert.ok(links.every(label=>label==='Source'));
    if(engine==='dxvk') { assert.match(markup,/DXVK-macOS/);assert.match(markup,/builtin-layout async packages/);assert.match(markup,/dxvk variant supplies DXVK async and D9VK for MoltenVK/);assert.match(markup,/dxvk3 supplies DXVK for KosmicKrisp/); }
    if(engine==='dxmt')assert.match(markup,/copies taken from a Sikarugir Template release/);
    if(engine==='gstreamer') { assert.match(markup,/GStreamer macOS runtime/);assert.match(markup,/Runtime framework packages published by GStreamer/);assert.match(markup,/runtimeSources/);assert.doesNotMatch(markup,/No downloadable versions/); }
  }
  for(const owner of require('../src/modules/shared/vulkan/libraries').managers) {
    const markup=render([{...owner.getState({}),id:owner.id,label:owner.label,ui:owner.ui}],owner.id);
    assert.match(markup,/class="runtimeSourceLink"[^>]*>Source<\/a>/);
    // The panel's only source is not named again; its description says who publishes it.
    assert.doesNotMatch(markup,/class="runtimeSourceName"[^>]*>(?:Source|MoltenVK|KosmicKrisp)|Releases published by the runtime project/);
    if(owner.backend==='moltenvk')assert.match(markup,/MoltenVK releases published by KhronosGroup\/MoltenVK/);
    else assert.match(markup,/KosmicKrisp Vulkan drivers published by LWJGL/);
  }
});

test('included translator references use host records and shared release facts without managed installs or mutation controls', async t => {
  const fs=require('node:fs'),os=require('node:os');
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'translator-references-')));
  const previousHome=process.env.HOME;process.env.HOME=path.join(root,'home');fs.mkdirSync(process.env.HOME);
  t.after(()=>{process.env.HOME=previousHome;fs.rmSync(root,{recursive:true,force:true});});
  t.mock.method(globalThis,'fetch',()=>assert.fail('Reference status must stay offline'));
  const write=(file,bytes,mode=0o644)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes,{mode});return file;};
  const image=(type=6,cpu=0x1000007)=>{const bytes=Buffer.alloc(56);bytes.writeUInt32LE(0xfeedfacf);bytes.writeUInt32LE(cpu,4);bytes.writeUInt32LE(type,12);bytes.writeUInt32LE(1,16);bytes.writeUInt32LE(24,20);bytes.writeUInt32LE(0x32,32);bytes.writeUInt32LE(24,36);bytes.writeUInt32LE(1,40);bytes.writeUInt32LE(14<<16,44);return bytes;};
  const dll=()=>{const {bytes,peOffset}=require('./helpers/pe-fixture').peFixture({is64:true});bytes.writeUInt16LE(0x2002,peOffset+22);return bytes;};
  const owners=require('../src/modules/shared/runtime/translator-managers');
  const CrossOver=require('../src/modules/crossover/runtime/manager');
  const registry=require('../src/modules/registry'),sikarugir=registry.getModule('crossover').runtimeManagers.find(owner=>owner.id==='sikarugir');
  const originalCore=sikarugir.core;let templateHosts=[];
  // Only record enumeration is stubbed. The real reader inspects fixture hosts,
  // with no fabricated installation receipts, executable code or Wine process.
  sikarugir.core={...originalCore,listInstalled:()=>templateHosts};t.after(()=>{sikarugir.core=originalCore;});
  // References list the hosts that each runtime's Runtimes state lists.
  const sikarugirState=sikarugir.getState;
  t.mock.method(sikarugir,'getState',function(options){return {...sikarugirState.call(this,options),installed:templateHosts};});
  const userDataDir=path.join(root,'data'),warnings=[],options={userDataDir,logger:{warn:message=>warnings.push(message)}};
  // Applications installed on this Mac stay out of the fixture's CrossOver list.
  CrossOver.__test.writeRegistry(userDataDir,{applications:[],ignoredPaths:CrossOver.__test.AUTOMATIC_PATHS});
  t.mock.method(console,'warn',message=>warnings.push(message));
  const dxmt=owners.createManager('dxmt'),dxvk=owners.createManager('dxvk'),metal=owners.createManager('d3dmetal');
  const molten=require('../src/modules/shared/vulkan/libraries').createManager('moltenvk');
  const before=dxmt.getState(options);assert.equal(before.references,undefined);assert.deepEqual(before.installed,[]);
  const makeHost=(name,version)=>{
    const app=path.join(root,name+'.app'),wine=path.join(app,'Contents/SharedSupport/CrossOver');
    write(path.join(app,'Contents/Info.plist'),`<plist><dict><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`);
    for(const name of ['wine','cxbottle'])write(path.join(wine,'bin',name),'#!/usr/bin/perl\n',0o755);
    for(const name of ['wineloader','wineserver'])write(path.join(wine,'bin',name),image(2),0o755);
    write(path.join(wine,'lib/wine/x86_64-unix/wine'),image(2),0o755);
    const builtin=dll();builtin.write('Wine builtin DLL\0',64);
    write(path.join(wine,'lib/wine/x86_64-windows/d3d12.dll'),builtin);
    write(path.join(wine,'lib/dxmt/x86_64-windows/d3d11.dll'),dll());
    write(path.join(wine,'lib/dxvk/x86_64-windows/d3d11.dll'),dll());
    write(path.join(wine,'lib64/libMoltenVK.dylib'),image());
    write(path.join(wine,'lib64/gstreamer-1.0/libgstcoreelements.dylib'),image());
    write(path.join(wine,'changelog.html'),'Update to DXMT v0.80\nUpdate to DXVK v2.7\nUpdate to MoltenVK v1.2.10');
    const framework=path.join(wine,'lib64/apple_gptk/external/D3DMetal.framework/Versions/A');
    write(path.join(framework,'D3DMetal'),image());
    write(path.join(framework,'Resources/version.plist'),'<plist><dict><key>CFBundleShortVersionString</key><string>3.0</string></dict></plist>');
    CrossOver.importRuntime({userDataDir,runtimePath:app});return {app,wine};
  };
  const first=makeHost('Alpha','26.3'),second=makeHost('Beta','26.3');
  const registration=fs.readFileSync(CrossOver.__test.registryPath(userDataDir));
  const makeTemplate=(name,version)=>{
    const installDir=path.join(root,name),wine=path.join(installDir,'wine'),support=path.join(installDir,'support');
    write(path.join(wine,'lib/wine/x86_64-unix/wine'),image(2),0o755);
    const builtin=dll();builtin.write('Wine builtin DLL\0',64);
    write(path.join(wine,'lib/wine/x86_64-windows/d3d12.dll'),builtin);
    write(path.join(support,'SharedSupport/renderer/dxmt/d3d11.dll'),dll());
    write(path.join(support,'SharedSupport/renderer/dxmt/version'),'v0.81');
    write(path.join(support,'SharedSupport/renderer/dxvk3/d3d11.dll'),dll());
    write(path.join(support,'SharedSupport/renderer/dxvk3/version'),'3.1.1-gplasync');
    write(path.join(support,'Frameworks/GStreamer.framework/Versions/1.0/lib/gstreamer-1.0/libgstcoreelements.dylib'),image());
    return {version:name,versionLabel:name,installDir,engineRoot:wine,templateRoot:support,templateVersion:version,engineVersion:'10.0_8',ready:true};
  };
  templateHosts=[makeTemplate('Template-A','1.0.26'),makeTemplate('Template-B','1.0.27')];
  write(path.join(templateHosts[0].templateRoot,'Resources/vulkan/icd.d/optional.json'),'{');
  // Bad optional component metadata cannot hide another component or host.
  fs.symlinkSync(path.join(root,'outside'),path.join(first.wine,'lib/dxvk/escape'));fs.mkdirSync(path.join(root,'outside'));
  write(path.join(root,'outside/d3d11.dll'),dll());
  const Description=require('../src/modules/shared/runtime/translator-description'),prepared=[],inspected=[];
  const prepare=Description.prepareTranslator,inspect=Description.inspectFile;
  t.mock.method(Description,'prepareTranslator',(root,options)=>{prepared.push(options.engine);return prepare(root,options);});
  t.mock.method(Description,'inspectFile',file=>{inspected.push(file.path);return inspect(file);});
  warnings.length=0;
  // Status reads cached descriptions; local preparation in the backend lane inspects the files.
  assert.equal(dxmt.getState(options).references,undefined,'status alone inspects no component');
  await dxmt.prepareLocalState(options);
  const state=dxmt.getState(options),section=state.sections[0];
  assert.deepEqual(prepared,['dxmt','dxmt','dxmt','dxmt'],'per-manager references inspect only the requested engine');
  assert.deepEqual(inspected,[],'unrelated builtin Wine D3D12 binaries are not inspected');
  assert.deepEqual(warnings,[],'unrelated malformed optional components are not inspected');
  const Wine=require('../src/modules/shared/runtime/wine-translators');
  const unfiltered=Wine.includedTranslators(templateHosts[0],'sikarugir');
  assert.ok(unfiltered.included.some(row=>row.engine==='dxvk'));assert.ok(unfiltered.included.some(row=>row.engine==='wined3d'));
  assert.ok(unfiltered.warnings.length,'ordinary unfiltered inventory retains optional metadata warnings');
  assert.ok(Wine.includedTranslators(templateHosts[0],'sikarugir',{engine:'dxmt'}).included.every(row=>row.engine==='dxmt'));
  assert.equal(state.references.length,4);assert.deepEqual(state.installed,before.installed);assert.deepEqual(state.catalog,before.catalog);assert.equal(state.defaultVersion,before.defaultVersion);
  assert.equal(new Set(state.references.map(row=>row.version)).size,4);
  assert.ok(state.references.every(row=>row.included&&row.readOnly&&row.removable===false));
  // A copy of a declared embedded source (Sikarugir's DXMT) can be a default; CrossOver keeps its copies to itself.
  assert.ok(state.references.every(row=>row.supportsDefault===(row.source.runtime==='sikarugir')));
  assert.ok(state.references.every(row=>row.platformKey==='x86_64'&&row.architectures.includes('x86_64')));
  assert.ok(state.references.every(row=>row.apis.includes('Direct3D 11')));
  assert.ok(state.references.some(row=>row.versionLabel==='DXMT 0.80 · CrossOver 26.3 · Alpha'&&row.detail==='Component 0.80'));
  assert.ok(state.references.some(row=>row.versionLabel==='DXMT 0.80 · CrossOver 26.3 · Beta'&&row.detail==='Component 0.80'));
  assert.ok(state.references.some(row=>row.versionLabel==='DXMT 0.81 · Sikarugir Template 1.0.26'&&row.detail==='Component v0.81'));
  assert.ok(state.references.some(row=>row.versionLabel==='DXMT 0.81 · Sikarugir Template 1.0.27'));
  assert.deepEqual(state.references.filter(row=>row.source.runtime==='sikarugir').map(row=>row.versionLabel),['DXMT 0.81 · Sikarugir Template 1.0.27','DXMT 0.81 · Sikarugir Template 1.0.26']);
  for (const owner of [metal,molten,dxvk]) await owner.prepareLocalState(options);
  assert.equal(metal.getState(options).references.length,2,'D3D12 aliases do not duplicate the same source component');
  assert.ok(metal.getState(options).references.every(row=>row.versionLabel.startsWith('D3DMetal 3.0 · CrossOver 26.3')&&row.detail==='Component 3.0'));
  assert.ok(molten.getState(options).references.every(row=>row.versionLabel.startsWith('MoltenVK 1.2.10 · CrossOver 26.3')&&row.detail==='Component 1.2.10'&&row.platformKey==='x86_64'));
  const dxvkState=dxvk.getState(options);
  assert.ok(dxvkState.references.some(row=>row.versionLabel==='DXVK 3.1.1-gplasync · Sikarugir Template 1.0.27'&&row.detail==='Component 3.1.1-gplasync'));
  assert.ok(dxvkState.references.every(row=>!row.versionLabel.includes('DXVK DXVK')&&!row.versionLabel.includes('template-')));
  assert.equal(dxvkState.references.length,4,'usable siblings remain when an unsafe optional entry is skipped');assert.ok(warnings.some(row=>row.includes('dxvk')&&/outside.*root|escapes/.test(row)));
  const bounded=Wine.includedTranslators({crossoverRoot:first.wine},'crossover',{engine:'dxvk'}).included;
  assert.ok(bounded.some(row=>row.engine==='dxvk'));
  assert.ok(bounded.flatMap(row=>row.files).every(file=>!file.path.includes('escape')&&file.path.startsWith(path.join(first.wine,'lib/dxvk')+path.sep)),'unsafe entry never enters the retained description');
  const escaped=path.join(first.wine,'lib/dxvk/escaped.dll');fs.symlinkSync(path.join(root,'outside/d3d11.dll'),escaped);
  await dxvk.prepareLocalState(options);
  assert.equal(dxvk.getState(options).references.length,3,'a directly consumed escaping DLL excludes that component');
  assert.ok(warnings.some(row=>row.includes('dxvk')&&/outside.*root|escapes/.test(row)));
  fs.unlinkSync(escaped);
  const proton=owners.createManager('vkd3d-proton');await proton.prepareLocalState(options);
  assert.equal(proton.getState(options).references,undefined,'builtin Wine choices are not mislabeled as vkd3d-proton');
  const wine=registry.listSharedRuntimeManagers().find(manager=>manager.id==='translator-vkd3d');await wine.prepareLocalState(options);
  const wineState=wine.getState(options);
  assert.equal(wine.customRuntime,false);assert.equal(wine.registerCustomRuntime,undefined);assert.equal(wineState.supportsDefault,false);
  assert.equal(wineState.references.length,4);assert.deepEqual(wineState.installed,[]);assert.deepEqual(wineState.catalog.versions,[]);
  assert.ok(wineState.references.every(row=>row.readOnly&&row.included&&row.reference.managerId!=='translator-vkd3d-proton'));
  assert.ok(wineState.references.some(row=>row.versionLabel.endsWith(' · Alpha')));assert.ok(wineState.references.some(row=>row.versionLabel.includes('Template 1.0.27')));
  const wineMarkup=render([{...wineState,id:wine.id,label:wine.label,ui:wine.ui}],wine.id,{onRuntimeRegister(){assert.fail('No standalone Wine registration');}});
  assert.match(wineMarkup,/Included copies/);assert.match(wineMarkup,/Refresh included copies/);assert.match(wineMarkup,/href="https:\/\/gitlab\.winehq\.org\/wine\/vkd3d"/);
  assert.doesNotMatch(wineMarkup,/Imported files|Register custom|Load versions|No downloadable|saveRowActions|Set default|>Install<|>Repair</);
  assert.equal(fs.existsSync(path.join(userDataDir,'runtimes',wine.id)),false,'Wine source-owned references create no receipt or payload');
  const codecs=owners.createManager('gstreamer');await codecs.prepareLocalState(options);
  const codecState=codecs.getState(options);
  assert.equal(codecState.references.length,4);assert.deepEqual(codecState.installed,[]);
  assert.ok(codecState.references.every(row=>row.readOnly&&row.included&&row.versionLabel.includes('GStreamer')&&!/GStreamer (?:1\.0|26\.3)/.test(row.versionLabel)));
  const codecMarkup=render([{...codecState,id:codecs.id,label:codecs.label,ui:codecs.ui}],codecs.id,{onRuntimeRegister(){assert.fail('No registration during render');}});
  assert.match(codecMarkup,/GStreamer macOS runtime/);assert.match(codecMarkup,/GStreamer downloads/);assert.match(codecMarkup,/Register custom/);assert.match(codecMarkup,/Alpha\.app/);
  assert.doesNotMatch(codecMarkup,/No downloadable/);
  // Sikarugir's GStreamer copies offer Make default and nothing else; CrossOver's offer nothing.
  assert.equal(codecState.references.filter(row=>row.supportsDefault).length,2);
  assert.equal((codecMarkup.match(/>Make default<\/button>/g)||[]).length,2);
  assert.doesNotMatch(codecMarkup,/btn small iconOnly danger|>Install<|>Repair</);
  assert.equal(dxmt.resolveSelection(null,null,userDataDir,{version:state.references[0].version}).install,null,'references are never managed choices');
  assert.deepEqual(require('../src/modules/shared/runtime/wine-translators').managedTranslators({userDataDir,settings:{}},'crossover',[dxmt,dxvk,metal,molten]),[],'per-game managed choices remain unchanged');
  const snapshot=structuredClone(state);
  const markup=render([{...state,id:dxmt.id,label:dxmt.label,ui:dxmt.ui}],dxmt.id);
  assert.match(markup,/>Included<\/span>/);assert.match(markup,/Alpha\.app/);assert.match(markup,/Template 1\.0\.27/);assert.match(markup,/x86_64/);
  assert.match(markup,/class="dim">Direct3D 11<\/div>/);
  assert.doesNotMatch(markup,/Set default|aria-label="(?:Uninstall|Remove|Delete)|>Reinstall<|>Repair<|<option[^>]*value="reference:|btn small iconOnly danger/);
  // The two Sikarugir copies offer Make default and nothing else; the CrossOver copies offer nothing.
  assert.equal((markup.match(/>Make default<\/button>/g)||[]).length,2);
  // An attached action cannot turn a reference into another control; a chosen default shows the Default badge and needs no Make default.
  const row=section.references.find(item=>item.supportsDefault);row.actions=[{id:'repair',label:'Repair reference'}];section.defaultVersion=row.version;section.defaultSource='saved';
  const protectedMarkup=render([{...state,id:dxmt.id,label:dxmt.label,ui:dxmt.ui}],dxmt.id,{onRuntimeInstalledAction(){assert.fail('No reference action');}});
  assert.doesNotMatch(protectedMarkup,/Repair reference|Set default|btn small iconOnly danger/);
  assert.equal((protectedMarkup.match(/>Make default<\/button>/g)||[]).length,1);
  assert.deepEqual(fs.readFileSync(CrossOver.__test.registryPath(userDataDir)),registration);
  assert.equal(fs.existsSync(path.join(userDataDir,'runtimes',dxmt.id)),false,'no managed receipt or payload created');
  assert.deepEqual(snapshot.installed,[]);assert.deepEqual(snapshot.catalog,before.catalog);
  templateHosts=[];
  CrossOver.__test.writeRegistry(userDataDir,{applications:[],ignoredPaths:CrossOver.__test.AUTOMATIC_PATHS});
  assert.equal(dxmt.getState(options).references,undefined);assert.match(render([{...dxmt.getState(options),id:dxmt.id,label:dxmt.label,ui:dxmt.ui}],dxmt.id),/No runtime versions installed yet/);
});

test('Installed ordering compares component releases before host releases and preserves identities', async t => {
  const fs=require('node:fs'),os=require('node:os'),Component=require('../src/modules/shared/runtime/component-runtime');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'installed-sort-facts-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(relative,bytes)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);return file;};
  const {image,X64}=require('./fixtures/macho-image'),{peFixture}=require('./helpers/pe-fixture');
  const host=(name,runtime,facts,componentVersion='')=>{
    const engineRoot=path.join(root,name,'wine'),templateRoot=path.join(root,name,'support');
    put(`${name}/wine/lib/wine/x86_64-unix/wine`,image({cpu:X64,fileType:2}));
    const pe=peFixture({is64:true});pe.bytes.writeUInt16LE(0x2002,pe.peOffset+22);
    const renderer=runtime==='crossover'?`${name}/wine/lib/dxvk`:`${name}/support/Frameworks/renderer/dxvk`;
    put(renderer+'/d3d11.dll',pe.bytes);if(componentVersion)put(renderer+'/version',componentVersion);
    return {version:name,ready:true,installDir:path.join(root,name),engineRoot,templateRoot,...facts};
  };
  const templates=[host('Z-older','sikarugir',{templateVersion:'1.0.9'},'DXVK-Sikarugir-v3.1.1-async'),
    host('A-newer','sikarugir',{catalogEntry:{template:{version:'1.0.10'}}},'DXVK-Sikarugir-v3.1.1-async'),host('unknown','sikarugir',{})];
  const crosses=[host('Cross','crossover',{upstreamVersion:'26.3'},'1.10.3'),
    host('Cross-B','crossover',{upstreamVersion:'26.10'},'3.1.1'),host('Cross-C','crossover',{upstreamVersion:'26.9'},'3.1.1'),
    host('Cross-D','crossover',{upstreamVersion:'26.7'},'1.10.3')],beforeHosts=structuredClone([templates,crosses]);
  const manifest=require('../src/modules/crossover/sources/settings').withSources(require('../src/modules/crossover/manifest.json'));
  const managers=[['sikarugir',templates],['crossover',crosses]].map(([runtime,hosts])=>({id:manifest.runtime.manager[runtime],core:{listInstalled:()=>hosts},getState:()=>({installed:hosts,versionLabels:{}})}));
  t.mock.method(require('../src/modules/registry'),'getModule',id=>id==='crossover'?{manifest,runtimeManagers:managers}:null);
  // Local preparation describes the included components that the listing then reads.
  const local={userDataDir:path.join(root,'data'),logger:{warn(){}}};
  await Component.withIncludedReferences({id:'fixture-dxvk',translatorEngine:'dxvk'}).prepareLocalState(local);
  const references=Component.includedReferences('dxvk',local);
  const reference=host=>references.find(row=>row.reference.path===host.installDir);
  assert.equal(reference(templates[0]).sortVersion,'3.1.1');assert.equal(reference(templates[1]).sortVersion,'3.1.1');
  assert.equal(reference(templates[0]).sortHostVersion,'1.0.9');assert.equal(reference(templates[1]).sortHostVersion,'1.0.10');
  assert.equal(reference(crosses[0]).sortVersion,'1.10.3');assert.equal(reference(crosses[0]).sortHostVersion,'26.3');
  assert.equal(Object.hasOwn(reference(templates[2]),'sortVersion'),false);
  const managed={version:'macos-dxvk-v1.10.3',sortVersion:'v1.10.3',installDir:path.join(root,'managed'),ready:true};
  const refsBefore=structuredClone(references),included={...manager('host-facts',{}, {},[managed]),supportsDefault:false,references,
    versionLabels:{...Object.fromEntries(references.map(row=>[row.version,row.versionLabel])),[managed.version]:'DXVK 1.10.3 · DXVK-macOS'}};
  for(const sort of ['newest','oldest']){
    const markup=render([included],included.id,{runtimeUi:{[included.id]:{remoteOpen:{},installedSort:{default:sort},installVersion:{},installVariant:{},pendingActions:{},messages:{},sourceErrors:{}}}});
    const rows=markup.split('class="saveRow"').slice(1),position=label=>rows.findIndex(row=>row.includes(label));
    if(sort==='newest'){
      assert.ok(position('Template 1.0.10')<position('Template 1.0.9'));
      assert.ok(position('Template 1.0.9')<position('CrossOver 26.3'));
      assert.ok(position('Template 1.0.9')<position('DXVK-macOS'));
    }else{
      assert.ok(position('CrossOver 26.3')<position('Template 1.0.9'));
      assert.ok(position('DXVK-macOS')<position('Template 1.0.9'));
      assert.ok(position('Template 1.0.9')<position('Template 1.0.10'));
    }
  }
  const installed=[{version:'opaque-z',sortVersion:'v2.0',installDir:'/fixture/z',ready:true},
    {version:'opaque-a',sortVersion:'10.0',installDir:'/fixture/a',ready:true},
    {version:'3.0',installDir:'/fixture/m',ready:true},{version:'opaque-c',sortVersion:'10.0',installDir:'/fixture/b',ready:true}];
  const before=structuredClone(installed),runtime={...manager('ordered',{}, {},installed),defaultVersion:'opaque-z',
    versionLabels:{'opaque-z':'Older fact','opaque-a':'Newest fact','3.0':'Unknown fact','opaque-c':'Tied fact'}};
  const ordered=sort=>render([runtime],runtime.id,{runtimeUi:{[runtime.id]:{remoteOpen:{},installedSort:{default:sort},
    installVersion:{},installVariant:{},pendingActions:{},messages:{},sourceErrors:{}}}});
  const assertOrder=(sort,labels)=>{const markup=ordered(sort),rows=markup.split('class="saveRow"').slice(1),
    positions=labels.map(label=>rows.findIndex(row=>row.includes(label)));assert.ok(positions.every((position,index)=>position>=0&&(!index||position>positions[index-1])),sort);return markup;};
  assertOrder('newest',['Newest fact','Tied fact','Unknown fact','Older fact']);
  assertOrder('oldest',['Older fact','Unknown fact','Newest fact','Tied fact']);
  assertOrder('path',['Newest fact','Tied fact','Unknown fact','Older fact']);
  const defaults=assertOrder('default',['Older fact','Newest fact','Tied fact','Unknown fact']).split('class="saveRow"').slice(1);
  assert.match(defaults.find(row=>row.includes('Older fact')),/badgeAccent/);assert.doesNotMatch(defaults.find(row=>row.includes('Newest fact')),/badgeAccent/);
  assert.equal(runtime.defaultVersion,'opaque-z');assert.deepEqual(installed,before);assert.deepEqual(references,refsBefore);assert.deepEqual([templates,crosses],beforeHosts);
  const Labels=require('../src/modules/shared/runtime/translator-label'),ordinary={version:'ordinary',sortVersion:'7.0'};
  const customInput=[{version:'/fixture/custom-newer',registrationName:'newer',translator:{engine:'dxvk',version:'DXVK-Sikarugir-v3.1.1-async',source:'custom'}},
    {version:'/fixture/custom-older',registrationName:'older',translator:{engine:'dxvk',version:'DXVK-Sikarugir-async-v1.10.3 D9VK-Sikarugir-v2.3',source:'custom'}},
    {version:'/fixture/9.99-z',registrationName:'Zulu',sortVersion:'stale',translator:{engine:'dxvk',version:'',source:'custom'}},
    {version:'/fixture/0.01-a',registrationName:'Alpha',translator:{engine:'dxvk',version:'',source:'custom'}}];
  const customBefore=structuredClone(customInput),custom=Labels.registeredLabels(customInput);
  assert.equal(custom[0].sortVersion,'3.1.1');assert.equal(custom[1].sortVersion,'1.10.3');
  assert.ok(custom.slice(2).every(row=>!Object.hasOwn(row,'sortVersion')));assert.equal(Labels.registeredLabels([ordinary])[0],ordinary);
  const owner=require('../src/modules/shared/runtime/translator-managers').createManager('dxvk'),userDataDir=path.join(root,'managed-state');
  const pin={version:'template-1.0.27',upstreamRevision:'fixture-template',catalogSourceId:'template-dxvk3',component:'dxvk3',architecture:'universal',
    asset:{filename:'Template-1.0.27.tar.xz',url:'https://github.com/Sikarugir-App/Template/releases/download/v1.0.27/Template-1.0.27.tar.xz',sha256:'a'.repeat(64)}};
  owner.core.rememberResolvedVersion({userDataDir,entry:pin});
  const bytes=peFixture({is64:true});bytes.bytes.writeUInt16LE(0x2002,bytes.peOffset+22);
  const runtimePath=put('managed-dxvk3/d3d11.dll',bytes.bytes);put('managed-dxvk3/version','DXVK-Sikarugir-v3.1.1-async');
  owner.core.registerLocal({userDataDir,version:pin.version,runtimePath});
  const state=owner.getState({userDataDir}),managedTemplate=state.installed.find(row=>row.version===pin.version);
  assert.ok(managedTemplate);assert.equal(managedTemplate.sortVersion,'3.1.1');assert.equal(managedTemplate.sortHostVersion,'1.0.27');
  managedTemplate.versionLabel=state.versionLabels[pin.version];assert.match(managedTemplate.versionLabel,/DXVK 3\.1\.1 async.*Template 1\.0\.27/);
  const plain={...custom[0],version:'/fixture/plain',translator:{...custom[0].translator,version:'3.1.1'}};
  const plainRow=Labels.registeredLabels([plain])[0];assert.equal(plainRow.sortVersion,custom[0].sortVersion);
  assert.match(custom[0].versionLabel,/Registered/);assert.equal(custom[0].translator.source,'custom');
  const Description=require('../src/modules/shared/runtime/translator-description'),Plan=require('../src/core/runtime-resolution/translator-plan'),Wine=require('../src/modules/shared/runtime/wine-translators');
  const selected={...managedTemplate.translator,id:custom[0].version,version:custom[0].translator.version,source:'custom'};
  const plan=Plan.resolvePlan({runtime:'sikarugir',included:[selected],selections:{'d3d-renderer':selected.id}});
  Plan.resolveApiRoles(plan,{included:[selected],selections:{d3d11:selected.id},automatic:{d3d11:selected}});
  assert.equal(Description.label(custom[0].translator),custom[0].versionLabel,'per-game producer shares Registered wording');
  assert.equal(Plan.apiOptions(plan,{included:[selected],selections:{d3d11:selected.id}}).translatorD3D11Options.find(option=>option.value===selected.id).label,custom[0].versionLabel);
  assert.equal(Wine.inspectorRows(plan).find(row=>row.component==='d3d11').selected,custom[0].versionLabel,'inspector shares Registered wording');
  const localRows=[...custom,plainRow,managedTemplate],mixed={...included,installed:localRows,versionLabels:{...included.versionLabels,...Object.fromEntries(localRows.map(row=>[row.version,row.versionLabel]))}};
  for(const sort of ['newest','oldest']){
    const markup=render([mixed],mixed.id,{runtimeUi:{[mixed.id]:{remoteOpen:{},installedSort:{default:sort},installVersion:{},installVariant:{},pendingActions:{},messages:{},sourceErrors:{}}}});
    const labels=markup.split('class="saveRow"').slice(1).map(row=>/<div class="saveName"><span[^>]*>([^<]+)/.exec(row)?.[1]);
    const unknown=[reference(templates[2]).versionLabel,...custom.slice(2).map(row=>row.versionLabel)].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
    assert.deepEqual(labels.slice(-unknown.length),unknown,'unknown components follow every known release, in visible-label order');
    assert.ok(sort==='oldest'?labels.indexOf(custom[1].versionLabel)<labels.indexOf(custom[0].versionLabel):labels.indexOf(custom[0].versionLabel)<labels.indexOf(custom[1].versionLabel));
    assert.ok(sort==='oldest'?labels.indexOf(managedTemplate.versionLabel)>labels.indexOf(custom[1].versionLabel):labels.indexOf(managedTemplate.versionLabel)<labels.indexOf(custom[1].versionLabel),'managed Template sorts by component, not host');
    assert.ok(labels.indexOf(plainRow.versionLabel)<labels.indexOf(custom[0].versionLabel),'equal plain/async releases use visible label as tie-break in either direction');
    const expected=['DXVK 3.1.1 · CrossOver 26.10','DXVK 3.1.1 · CrossOver 26.9','DXVK 1.10.3 · CrossOver 26.7','DXVK 1.10.3 · CrossOver 26.3'];
    assert.deepEqual(labels.filter(label=>expected.includes(label)),sort==='oldest'?[...expected].reverse():expected,'the four-host subsequence stays exact');
  }
  assert.deepEqual(customInput,customBefore);assert.deepEqual(references,refsBefore);
});

test('official codec catalog, local registration and Apple upstream links use ordinary runtime presentation', t => {
  const {createManager}=require('../src/modules/shared/runtime/translator-managers');
  const codecs=createManager('gstreamer'),local=codecs.getState({});
  const markup=render([{...local,id:codecs.id,label:codecs.label,ui:codecs.ui}],codecs.id,{onRuntimeRegister(){assert.fail('No registration during render');}});
  assert.equal(codecs.delivery.catalog,'remote');assert.ok(local.catalog.sources.some(source=>source.id==='upstream'));
  assert.match(markup,/Register custom/);assert.match(markup,/GStreamer macOS runtime/);assert.match(markup,/GStreamer downloads/);assert.match(markup,/Load versions/);
  assert.doesNotMatch(markup,/No downloadable versions|>Install</);
  const metal=createManager('d3dmetal'),state=metal.getState({});
  assert.equal(state.catalog.sources[0].delivery,'local-files');
  const apple=render([{...state,id:metal.id,label:metal.label,ui:metal.ui}],metal.id,{onRuntimeRegister(){assert.fail('No registration during render');}});
  assert.match(apple,/href="https:\/\/developer\.apple\.com\/games\/game-porting-toolkit\/"[^>]*>Source<\/a>/);
  assert.match(apple,/Register Game Porting Toolkit/);assert.match(apple,/Sikarugir Template/);
  assert.doesNotMatch(apple,/Register custom|Load Apple|No downloadable versions/);
  let registrations=0;
  const ui={installVersion:{},installVariant:{},installedSort:{},remoteOpen:{},pendingActions:{},messages:{},sourceErrors:{}};
  const control=componentHarness(RuntimeCatalogSources,{managerId:metal.id,section:{...state,id:'default'},ui,busy:false,variant:'',downloads:[],
    onSelect(){assert.fail('Registration must not alter a version choice');},onInstall(){assert.fail('Registration is not an Install');},onRefresh(){assert.fail('Registration must not refresh');},onRegister(){registrations++;}});
  const nodes=value=>value==null?[]:Array.isArray(value)?value.flatMap(nodes):typeof value==='object'?[value,...nodes(value.props?.children)]:[];
  nodes(control.render()).find(node=>node.type==='button'&&node.props.children==='Register Game Porting Toolkit…').props.onClick();assert.equal(registrations,1);control.close();
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'apple-cached-template-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const CrossOver=require('../src/modules/crossover/runtime/manager'),Sika=require('../src/modules/crossover/sikarugir/runtime/manager');
  CrossOver.__test.writeRegistry(root,{applications:[],ignoredPaths:CrossOver.__test.AUTOMATIC_PATHS});const originalSika=Sika.core;Sika.core={...originalSika,listInstalled:()=>[]};t.after(()=>{Sika.core=originalSika;});
  const Catalog=require('../src/modules/shared/runtime/runtime-catalog'),version='template-Template-1.0.27';
  Catalog.writeRuntimeCatalog({userDataDir:root,managerId:metal.id,source:'https://github.com/Sikarugir-App/Template/releases',entries:[{version,upstreamRevision:'published-template-release',catalogSourceId:'template',component:'d3dmetal',architecture:'universal',
    asset:{filename:'Template-1.0.27.tar.xz',url:'https://github.com/Sikarugir-App/Template/releases/download/v1.0/Template-1.0.27.tar.xz',integrity:'recorded-local'}}]});
  const before=fs.readFileSync(Catalog.catalogPath(root,metal.id)),cached=metal.getState({userDataDir:root});
  assert.deepEqual(cached.catalog.sources.find(source=>source.id==='template').versions,[version]);
  assert.equal(cached.catalog.sources[0].id,'apple');assert.deepEqual(fs.readFileSync(Catalog.catalogPath(root,metal.id)),before);
});

test('persisted generic-tag source labels render actual asset packages without Refresh or positional ties', t => {
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'cached-template-presentation-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const CrossOver=require('../src/modules/crossover/runtime/manager'),Sika=require('../src/modules/crossover/sikarugir/runtime/manager');
  CrossOver.__test.writeRegistry(root,{applications:[],ignoredPaths:CrossOver.__test.AUTOMATIC_PATHS});const original=Sika.core;Sika.core={...original,listInstalled:()=>[]};t.after(()=>{Sika.core=original;});
  t.mock.method(globalThis,'fetch',()=>assert.fail('Cached presentation must stay offline'));
  const manager=require('../src/modules/shared/runtime/translator-managers').createManager('dxmt'),source=manager.getState({}).catalog.sourceUrl;
  const versions=['1.0.1','1.0.10','1.0.2','1.0.27'],entries=versions.map(version=>({version:'template-Template-'+version,upstreamRevision:'published-template-release',catalogSourceId:'template',component:'dxmt',architecture:'universal',
    versionLabel:'v1.0 (Sikarugir Template)',asset:{filename:`Template-${version}.tar.xz`,url:`https://github.com/Sikarugir-App/Template/releases/download/v1.0/Template-${version}.tar.xz`,integrity:'recorded-local'}}));
  const Catalog=require('../src/modules/shared/runtime/runtime-catalog');Catalog.writeRuntimeCatalog({userDataDir:root,managerId:manager.id,entries,source});
  const file=Catalog.catalogPath(root,manager.id),before=fs.readFileSync(file),state=manager.getState({userDataDir:root});
  assert.deepEqual(state.catalog.sources.find(row=>row.id==='template').versions,['template-Template-1.0.27','template-Template-1.0.10','template-Template-1.0.2','template-Template-1.0.1']);
  const markup=render([{...state,id:manager.id,label:manager.label,ui:manager.ui}],manager.id);
  // Download labels name the Template release and its component folder.
  for(const version of versions)assert.match(markup,new RegExp(`Template ${version.replaceAll('.','\\.')} · dxmt`));
  for(const row of entries)assert.ok(markup.includes(`value="${row.version}"`));
  assert.doesNotMatch(markup,/\(2\)|earlier build|v1\.0 \(Sikarugir Template\)/);assert.deepEqual(fs.readFileSync(file),before);
});

test('grouped DXVK cards retain source identities and route variants, Install and Refresh through ordinary actions', t => {
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'secondary-translator-sources-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const CrossOver=require('../src/modules/crossover/runtime/manager'),Sika=require('../src/modules/crossover/sikarugir/runtime/manager');
  CrossOver.__test.writeRegistry(root,{applications:[],ignoredPaths:CrossOver.__test.AUTOMATIC_PATHS});const original=Sika.core;Sika.core={...original,listInstalled:()=>[]};t.after(()=>{Sika.core=original;});
  t.mock.method(globalThis,'fetch',()=>assert.fail('Disclosure must stay offline'));
  const owner=require('../src/modules/shared/runtime/translator-managers').createManager('dxvk'),initial=owner.getState({});
  const sourceIds=initial.catalog.sources.flatMap(row=>row.variants?.map(variant=>variant.id)||row.id),entries=sourceIds.map(id=>({version:id+'-fixture',upstreamRevision:'published-asset',catalogSourceId:id,architecture:'universal',
    asset:{filename:id.startsWith('template')?'Template-1.0.26.tar.xz':`dxvk-${id}-v2.7.tar.gz`,url:`https://github.com/example/runtime/releases/download/rolling/${id}.tar.gz`,integrity:'recorded-local'}}));
  require('../src/modules/shared/runtime/runtime-catalog').writeRuntimeCatalog({userDataDir:root,managerId:owner.id,entries,source:initial.catalog.sourceUrl});
  const state=owner.getState({userDataDir:root});assert.deepEqual(state.catalog.sources.map(row=>row.id),['upstream','macos','template']);
  const markup=render([{...state,id:owner.id,label:owner.label,ui:owner.ui}],owner.id);
  const offset=markup.indexOf('<details class="runtimeAdditionalSources">');assert.ok(offset>0);
  const primary=markup.slice(0,offset),additional=markup.slice(offset,markup.indexOf('</details>',offset));
  assert.match(primary,/data-runtime-source="upstream"/);assert.doesNotMatch(primary,/data-runtime-source="macos"/);
  assert.match(additional,/<summary>Additional sources<\/summary>/);assert.doesNotMatch(additional,/older Direct3D 8\/9 variant/);
  assert.equal((markup.match(/data-runtime-source=/g)||[]).length,3);
  assert.match(markup,/Historical D8VK/);assert.match(markup,/Historical D9VK/);assert.match(markup,/DXVK subset \(d9vk\)/);
  const ui={installVersion:{},installVariant:{},installedSort:{},remoteOpen:{},pendingActions:{},messages:{},sourceErrors:{}};
  const calls=[],props={managerId:owner.id,section:{...state,id:'default'},ui,busy:false,variant:'',downloads:[],
    onSelect(key,field,value){ui[field][key]=value;},onInstall(...args){calls.push(['install',...args]);},onRefresh(options){calls.push(['refresh',options]);}};
  const harness=componentHarness(RuntimeCatalogSources,props);
  const nodes=value=>value==null?[]:Array.isArray(value)?value.flatMap(nodes):typeof value==='object'?[value,...nodes(value.props?.children)]:[];
  for(const source of state.catalog.sources)for(const variant of source.variants){
    const key=JSON.stringify(['default',source.id]);ui.installVariant[key]=variant.id;
    const tree=nodes(harness.render()),card=tree.find(node=>node.props?.['data-runtime-source']===source.id),controls=nodes(card);
    const version=controls.find(node=>node.props?.['aria-label']===`${source.label} version`);
    assert.equal(version.props.value,variant.id+'-fixture');
    controls.find(node=>node.type==='button'&&node.props.children==='Install').props.onClick();
    assert.equal(calls.at(-1)[1],variant.id+'-fixture');assert.equal(calls.at(-1)[2],undefined,'source variant never becomes a runtime variant');
    controls.find(node=>node.props?.['aria-label']===`Reload ${source.label} versions`).props.onClick();
    assert.deepEqual(calls.at(-1),['refresh',{sourceId:source.id}]);
  }
  for(const entry of entries)assert.ok(state.catalog.versions.includes(entry.version));
  harness.close();
});

test('translator API coverage comes from actual installed libraries rather than manager hints', t => {
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'translator-apis-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {peFixture}=require('./helpers/pe-fixture'),{createManager}=require('../src/modules/shared/runtime/translator-managers');
  const owner=createManager('dxvk');
  const inspect=(name,libraries)=>{const dir=path.join(root,name);fs.mkdirSync(dir);for(const library of libraries){const {bytes,peOffset}=peFixture({is64:true});bytes.writeUInt16LE(0x2002,peOffset+22);fs.writeFileSync(path.join(dir,library),bytes);}return owner.customRuntime.inspect(dir);};
  const modern=inspect('modern',['d3d8.dll','d3d9.dll','d3d11.dll']),old=inspect('old',['d3d9.dll']),unknown=inspect('unknown',['publisher-future.dll']);
  assert.deepEqual(modern.translator.apis,['Direct3D 11','Direct3D 8','Direct3D 9']);assert.deepEqual(old.translator.apis,['Direct3D 9']);assert.deepEqual(unknown.translator.apis,[]);
  const state=owner.getState({}),rows=[modern,old,unknown].map((row,index)=>({...row,version:['modern','old','unknown'][index],ready:true}));
  state.installed=rows;state.sections=state.sections.map(section=>({...section,installed:rows}));
  const markup=render([{...state,id:owner.id,label:owner.label,ui:owner.ui}],owner.id);
  assert.match(markup,/class="dim">Direct3D 8, Direct3D 9, Direct3D 11<\/div>/);assert.match(markup,/class="dim">Direct3D 9<\/div>/);
  assert.doesNotMatch(markup,/Direct3D 10/);assert.match(markup,/unknown/,'unrecognized API metadata does not hide an installed library');
});

test('linked runtime choices persist one advertised patch and ordinary choices keep single-field behavior', async () => {
  function nodes(value){if(!value||typeof value!=='object')return [];if(Array.isArray(value))return value.flatMap(nodes);return [value,...nodes(value.props?.children),...nodes(value.props?.rows),...nodes(value.control)];}
  for(const scope of ['module','game']){
    const state=require('./library-layout-fixture').createLibraryFixture(),calls=[],context={scope,moduleId:'fixture',runtimeId:'managed',...(scope==='game'?{gamePath:state.recents[0].gamePath}:{})};
    const fields=[{key:'left',label:'First API',type:'select',default:'saved-unknown',optionsAction:'choices',optionsKey:'leftOptions'},{key:'right',label:'Second API',type:'select',default:'keep',optionsAction:'choices',optionsKey:'rightOptions'},{key:'other',label:'Unrelated',type:'string',default:'preserve'}];
    state.modules[0].runtime.entries.managed.settings={fields};
    const result={leftOptions:[{value:'linked',label:'Linked component',groupId:'future-pair',affectedRoles:['first','second'],reason:'Different shared binding',runtimeSettingsPatch:{left:'linked',right:'partner'}},{value:'ordinary',label:'Single component'}],rightOptions:[{value:'keep',label:'Current'},{value:'partner',label:'Partner'}],translatorRoles:[{id:'first',label:'First API',settingsKey:'left',optionsKey:'leftOptions',groupId:'pair'},{id:'second',label:'Second API',settingsKey:'right',optionsKey:'rightOptions',groupId:'pair'}],translatorGroups:[{id:'pair',label:'First and second APIs',reason:'Shared physical library'}],unknownMetadata:[{future:'kept'}]};
    const api={moduleAction:async()=>result,moduleSettingsAction:async()=>result,setModuleRuntimeSettings:async(...args)=>calls.push(['module',...args]),setGameRuntimeSettings:async(...args)=>calls.push(['game',...args])};
    const h=componentHarness(RuntimeSettingsWindow,{api,state,context,error:null});
    try{h.render();let tree=await h.settle(),markup=renderToStaticMarkup(tree);assert.doesNotMatch(markup,/Shared physical library|Different shared binding/);assert.match(markup,/value="saved-unknown"/);
      const candidate=nodes(tree).find(node=>node.type==='option'&&node.props.value==='linked');assert.equal(candidate.props.title,undefined);
      let select=nodes(tree).find(node=>node.props?.['aria-label']==='First API');await select.props.onChange({target:{value:'linked'}});
      assert.equal(calls.length,1);assert.equal(calls[0][0],scope);assert.deepEqual(calls[0].at(-1),{left:'linked',right:'partner',other:'preserve'});
      tree=await h.settle();select=nodes(tree).find(node=>node.props?.['aria-label']==='First API');await select.props.onChange({target:{value:'ordinary'}});
      assert.equal(calls.length,2);assert.deepEqual(calls[1].at(-1),{left:'ordinary',right:'partner',other:'preserve'});
    }finally{h.close();}
  }
});

test('runtime role rows list only what the game\'s Wine can use, without per-entry notes', async () => {
  const state=require('./library-layout-fixture').createLibraryFixture(),context={scope:'module',moduleId:'fixture',runtimeId:'managed'};
  const role=(key,label)=>({key,label,type:'select',default:'',optionsAction:'roles'});
  const fields=[role('translatorCpuX64','x64 CPU translator'),role('translatorCpuX86','x86 CPU translator'),{...role('translatorD3D11','Direct3D 11'),default:'source:intel-only'}];
  state.modules[0].runtime.entries.managed.settings={fields};
  const automatic={value:'',label:"MetalSharp Wine's automatic choice",kind:'automatic',badges:[]};
  // The action still carries measured facts and exclusion reasons; the row shows none of them.
  const facts={badges:['ARM64X'],execution:'fex',translatorLabel:'FEX (MetalSharp)',download:{bytes:524288000}};
  const result={summary:'x64 game · MetalSharp Wine (Apple Silicon) · FEX (MetalSharp)',roleKeys:['translatorCpuX64','translatorD3D11'],
    translatorCpuX64:[automatic,{value:'source:highball-fex',label:'Highball FEX',kind:'source',sourceId:'highball-fex',disabled:true,reason:'Needs the Highball Wine it ships with.'}],
    translatorD3D11:[automatic,
      {value:'source:dxvk-macos',label:'DXVK-MacOS',kind:'source',sourceId:'dxvk-macos',...facts},
      {value:'build:dxvk-macos:1.0',label:'DXVK-MacOS · 1.0',kind:'build',sourceId:'dxvk-macos',...facts},
      {value:'source:dxvk',label:'DXVK',kind:'source',sourceId:'dxvk',...facts},
      {value:'build:dxvk:2.6',label:'DXVK · 2.6',kind:'build',sourceId:'dxvk',prerelease:true,...facts},
      {value:'build:dxvk:2.5',label:'DXVK · 2.5',kind:'build',sourceId:'dxvk',...facts},
      {value:'build:dxvk:2.4-intel',label:'DXVK · 2.4 Intel',kind:'build',sourceId:'dxvk',disabled:true,reason:'Needs an Intel Wine.'},
      {value:'source:intel-only',label:'Intel-only DXVK',kind:'source',sourceId:'intel-only',disabled:true,reason:'Needs an Intel Wine.'}]};
  const api={moduleAction:async()=>result,moduleSettingsAction:async()=>result,setModuleRuntimeSettings:async()=>assert.fail('Rendering must not write'),setGameRuntimeSettings:async()=>assert.fail('Rendering must not write')};
  const h=componentHarness(RuntimeSettingsWindow,{api,state,context,error:null});
  try{h.render();const markup=renderToStaticMarkup(await h.settle());
    assert.doesNotMatch(markup,/x86 CPU translator/,'a role the plan does not use is hidden');
    assert.doesNotMatch(markup,/x64 game|Highball FEX|DXVK · 2\.4 Intel|Needs |ARM64X|FEX \(MetalSharp\)|Download|Launch plan/,'no summary, incompatible entry, reason or per-entry fact');
    assert.match(markup,/>DXVK-MacOS<\/option>/);assert.doesNotMatch(markup,/DXVK-MacOS · 1\.0/,'a source with one usable build is one entry');
    assert.match(markup,/>DXVK<\/option>/);assert.match(markup,/>DXVK · 2\.6 · Pre-release<\/option>/);assert.match(markup,/>DXVK · 2\.5<\/option>/);
    assert.match(markup,/<option value="source:intel-only" disabled=""(?: selected="")?>Intel-only DXVK \(unavailable\)<\/option>/,'the saved choice stays named');
  }finally{h.close();}
});

test('effective provider arrays expose all used settings without changing saved controls',async()=>{
 for(const label of ['first',['first','second']]){
  const state=require('./library-layout-fixture').createLibraryFixture(),writes=[];
  const fields=[{key:'backend',label:'Selected policy',type:'select',default:'automatic',optionsAction:'choices',optionsKey:'policies'},...['first','second','third'].map(provider=>({key:provider,label:provider+' provider settings',type:'string',default:provider+' saved',visibleWhen:[{key:'backend',equals:provider}]}))];
  state.modules[0].runtime.entries.managed.settings={fields,visibilityAction:'choices'};
  const api={moduleSettingsAction:async()=>({policies:[{value:'automatic',label:'Runtime automatic'}],effectiveSettings:[{value:'backend',label}]}),setModuleRuntimeSettings:async(...args)=>writes.push(args),setGameRuntimeSettings:async()=>assert.fail('No game write')};
  const h=componentHarness(RuntimeSettingsWindow,{api,state,context:{scope:'module',moduleId:'fixture',runtimeId:'managed'},error:null});
  try{h.render();const markup=renderToStaticMarkup(await h.settle());assert.match(markup,/first provider settings/);assert.equal(markup.includes('second provider settings'),Array.isArray(label));assert.doesNotMatch(markup,/third provider settings/);assert.match(markup,/value="automatic"/);assert.deepEqual(writes,[]);}finally{h.close();}
 }
});

test('translator rows offer defaults as their manager does while Included references remain read-only', t => {
  const {createManager}=require('../src/modules/shared/runtime/translator-managers');
  const translator=createManager('dxvk'),state=translator.getState({});
  const reference={version:'host',versionLabel:'Host component',reference:true,readOnly:true,removable:false,supportsDefault:false,ready:true};
  const custom={version:'registered',versionLabel:'Registered component',custom:true,ready:true};
  const runtime=rows=>({...state,id:translator.id,label:translator.label,ui:translator.ui,installed:rows,sections:undefined,defaultVersion:'not-installed'});
  // Custom registrations are user-managed versions: they follow the manager's defaults like installed rows.
  assert.equal(setDefaultActions(render([runtime([reference])],translator.id)),offeredDefaults({...state,defaultVersion:'not-installed'},[reference]));
  assert.equal(setDefaultActions(render([runtime([custom,reference])],translator.id)),offeredDefaults({...state,defaultVersion:'not-installed'},[custom,reference]));
  const driver=manager('vulkan-driver',{groupId:'vulkan-drivers'}, {versions:['1.4.2']},[{version:'1.4.1',ready:true}]);
  driver.supportsDefault=true;driver.defaultVersion='1.4.2';
  assert.equal(setDefaultActions(render([driver])),1);
  for(const owner of require('../src/modules/shared/vulkan/libraries').managers)assert.equal(owner.getState({}).supportsDefault,true);
});

test('cached source release metadata sorts numerically without changing keys or build ties', t => {
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'cached-release-order-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {createPinnedNativeManager}=require('../src/modules/shared/runtime/pinned-native-manager'),Catalog=require('../src/modules/shared/runtime/runtime-catalog');
  const owner=createPinnedNativeManager({id:'release-order',label:'Release order',nativeLibrary:true,discoverCatalog:async()=>assert.fail('No discovery during status'),resolveExecutable:()=>null,dependencies:{systemVersionSync:()=> '26.0'}});
  const releases=['v1.4.1-rc1','v1.4.2-rc1','v1.4.1','v1.4.10','v1.4.2','v1.4.2'];
  const entries=releases.map((release,index)=>({version:'opaque-'+index,upstreamTag:'opaque-'+index,upstreamRevision:'published-'+index,sourceUrl:'https://github.com/KhronosGroup/MoltenVK/releases/tag/'+release,
    asset:{filename:'MoltenVK-macos.tar',url:'https://github.com/KhronosGroup/MoltenVK/releases/download/'+release+'/MoltenVK-macos.tar',integrity:'recorded-local'}}));
  Catalog.writeRuntimeCatalog({userDataDir:root,managerId:owner.id,entries});
  const file=Catalog.catalogPath(root,owner.id),before=fs.readFileSync(file),state=owner.getState({userDataDir:root});
  assert.deepEqual(state.catalog.versions,['opaque-3','opaque-4','opaque-5','opaque-1','opaque-2','opaque-0']);
  assert.deepEqual(fs.readFileSync(file),before);
  const runtime={...state,id:owner.id,label:owner.label,sections:undefined};
  const markup=render([runtime]);assert.match(markup,/<option[^>]*value="opaque-3" selected/);
  const minimum=manager('floor',{}, {versions:['low'],installableVersions:['low'],versionRequirements:{low:{minimumMacOS:'12.0'}}},[{version:'low',ready:true,minimumMacOS:'12.0'}]);
  assert.doesNotMatch(render([minimum]),/Requires macOS 12\.0/);
  minimum.catalog.versionRequirements.low.minimumMacOS='27.0';minimum.installed=[];assert.match(render([minimum]),/Requires macOS 27\.0 or later/);
});

test('source-group Refresh fetches each existing variant once and local registration uses no discovery', async t => {
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'group-refresh-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const calls=[],group={id:'upstream',label:'Publisher'},source=id=>({id,label:id,url:'https://example.invalid/'+id,group,discover:async()=>{calls.push(id);return[{version:id+'-1.0',upstreamRevision:'published',asset:{filename:id+'.tar.gz',url:'https://example.invalid/'+id+'.tar.gz',integrity:'recorded-local'}}];}});
  const owner=require('../src/modules/shared/runtime/pinned-native-manager').createPinnedNativeManager({id:'group-refresh',label:'Grouped publisher',nativeLibrary:true,resolveExecutable:()=>null,discoverCatalog:()=>[],catalogSources:[source('upstream'),source('historical'),{id:'local',label:'Local',delivery:'local-files',discover:async()=>assert.fail('Local registration must not discover')}]});
  const state=await owner.refreshCatalog({userDataDir:root,sourceId:'upstream',force:true});
  assert.deepEqual(calls.sort(),['historical','upstream']);assert.equal(state.sources[0].variants.length,2);
  await owner.refreshCatalog({userDataDir:root,sourceId:'local',force:true});assert.equal(calls.length,2);
});

test('Gcenx inspected source metadata declares offered PE forms without changing actual binary facts', async t => {
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'source-forms-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const Pinned=require('../src/modules/shared/runtime/pinned-native-manager'),original=Pinned.createPinnedNativeManager;let config;
  t.mock.method(Pinned,'createPinnedNativeManager',options=>{config=options;return original(options);});
  const file=require.resolve('../src/modules/shared/runtime/translator-managers');delete require.cache[file];
  const {createManager}=require(file);createManager('dxvk');t.after(()=>delete require.cache[file]);
  const {peFixture}=require('./helpers/pe-fixture');
  for(const builtin of [true,false]){
    const unpacked=path.join(root,builtin?'builtin':'native'),folder=path.join(unpacked,'dxvk',builtin?'x86_64-windows':'x64');fs.mkdirSync(folder,{recursive:true});
    const fixture=peFixture({is64:true});fixture.bytes.writeUInt16LE(0x2002,fixture.peOffset+22);if(builtin)fixture.bytes.write('Wine builtin DLL\0',64);fs.writeFileSync(path.join(folder,'d3d11.dll'),fixture.bytes);
    const pin={version:'unchanged-'+builtin,catalogSourceId:builtin?'async':'macos'},prepared=await config.prepareInstall({unpacked,pin});
    assert.deepEqual(prepared.translator.source.optionsRuntimeForms,{crossover:'builtin'});
    assert.equal(prepared.translator.files.find(file=>file.format==='pe').form,builtin?'builtin':'native');
    assert.equal(pin.version,'unchanged-'+builtin);
  }
});

test('cached vkd3d publisher releases order numeric cores before letter revisions and retain build identities', t => {
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'vkd3d-release-order-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const CrossOver=require('../src/modules/crossover/runtime/manager'),Sika=require('../src/modules/crossover/sikarugir/runtime/manager');
  CrossOver.__test.writeRegistry(root,{applications:[],ignoredPaths:CrossOver.__test.AUTOMATIC_PATHS});const prior=Sika.core;Sika.core={...prior,listInstalled:()=>[]};t.after(()=>Sika.core=prior);
  t.mock.method(globalThis,'fetch',()=>assert.fail('Cached release ordering stays offline'));
  const owner=require('../src/modules/shared/runtime/translator-managers').createManager('vkd3d-proton');
  const released=[['3.0b','2025-12-10T09:49:00Z'],['3.0a','2025-11-18T16:58:49Z'],['3.0.1','2026-05-06T11:35:27Z'],['3.0','2025-11-17T15:54:20Z'],['3.1','2026-10-28T10:19:54Z']];
  const entries=released.map(([version,publishedAt])=>({version:'upstream-vkd3d-proton-'+version+'.tar.zst',upstreamRevision:'published-'+version,catalogSourceId:'upstream',publishedAt,architecture:'universal',
    sourceUrl:'https://github.com/HansKristian-Work/vkd3d-proton/releases/tag/v'+version,asset:{filename:'vkd3d-proton-'+version+'.tar.zst',url:'https://github.com/HansKristian-Work/vkd3d-proton/releases/download/v'+version+'/vkd3d-proton-'+version+'.tar.zst',integrity:'recorded-local'}}));
  const Catalog=require('../src/modules/shared/runtime/runtime-catalog');Catalog.writeRuntimeCatalog({userDataDir:root,managerId:owner.id,entries,source:owner.getState({}).catalog.sourceUrl});
  const file=Catalog.catalogPath(root,owner.id),before=fs.readFileSync(file),state=owner.getState({userDataDir:root});
  assert.deepEqual(state.catalog.versions,['3.1','3.0.1','3.0b','3.0a','3.0'].map(v=>'upstream-vkd3d-proton-'+v+'.tar.zst'));
  const markup=render([{...state,id:owner.id,label:owner.label,ui:owner.ui}],owner.id);
  // Universal builds include the chosen CPU, so the versions name no build.
  assert.ok(markup.indexOf('>v3.0.1</option>')>0);assert.ok(markup.indexOf('>v3.0.1</option>')<markup.indexOf('>v3.0b</option>'));assert.match(markup,/value="upstream-vkd3d-proton-3\.1\.tar\.zst" selected/);
  assert.deepEqual(fs.readFileSync(file),before);
  const {compareVersions}=require('../src/modules/shared/runtime/version-order.mjs');
  assert.ok(compareVersions('v1.10.3-47-gb144ae28','v1.10.3')>0);assert.ok(compareVersions('1.4.2-rc1','1.4.2')<0);
  assert.equal(compareVersions('v3.0','3.0.0'),0);assert.equal(compareVersions('1.10.3-aaaaaaa','1.10.3-bbbbbbb'),0,'opaque hash-only variants retain publisher order');
});

test('cached GStreamer development series remain available while stable releases are preselected offline', t => {
  const fs=require('node:fs'),os=require('node:os'),root=fs.mkdtempSync(path.join(os.tmpdir(),'gstreamer-stable-choice-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const CrossOver=require('../src/modules/crossover/runtime/manager'),Sika=require('../src/modules/crossover/sikarugir/runtime/manager');
  CrossOver.__test.writeRegistry(root,{applications:[],ignoredPaths:CrossOver.__test.AUTOMATIC_PATHS});const prior=Sika.core;Sika.core={...prior,listInstalled:()=>[]};t.after(()=>Sika.core=prior);
  t.mock.method(globalThis,'fetch',()=>assert.fail('Stable catalog selection must not refresh'));
  const {createManager}=require('../src/modules/shared/runtime/translator-managers'),owner=createManager('gstreamer');
  const releases=['1.29.2','1.28.8','1.29.1','1.26.11'],entries=releases.map(release=>({version:release+'-universal',upstreamRevision:release+'-universal',catalogSourceId:'upstream',architecture:'universal',
    sourceUrl:`https://gstreamer.freedesktop.org/data/pkg/osx/${release}/`,asset:{filename:`gstreamer-1.0-${release}-universal.pkg`,url:`https://gstreamer.freedesktop.org/data/pkg/osx/${release}/gstreamer-1.0-${release}-universal.pkg`,integrity:'recorded-local'}}));
  const Catalog=require('../src/modules/shared/runtime/runtime-catalog');Catalog.writeRuntimeCatalog({userDataDir:root,managerId:owner.id,source:owner.getState({}).catalog.sourceUrl,entries});
  const file=Catalog.catalogPath(root,owner.id),before=fs.readFileSync(file),state=owner.getState({userDataDir:root});
  assert.equal(state.defaultVersion,'1.28.8-universal');assert.equal(state.catalog.versionRequirements['1.29.2-universal'].prerelease,true);assert.notEqual(state.catalog.versionRequirements['1.28.8-universal'].prerelease,true);
  const runtime={...state,id:owner.id,label:owner.label,ui:owner.ui},markup=render([runtime],owner.id);
  assert.match(markup,/value="1\.28\.8-universal" selected/);assert.match(markup,/value="1\.29\.2-universal"[^>]*>[^<]*pre-release/);
  for(const entry of entries)assert.ok(state.catalog.versions.includes(entry.version));assert.deepEqual(fs.readFileSync(file),before);
  const ui={remoteOpen:{},installVersion:{default:'1.29.2-universal'},installVariant:{},installedSort:{},pendingActions:{},messages:{},sourceErrors:{}};
  assert.match(render([runtime],owner.id,{runtimeUi:{[owner.id]:ui}}),/value="1\.29\.2-universal" selected/,'explicit development choices are retained');
  const {developmentRelease}=require('../src/modules/shared/runtime/gstreamer-source');assert.equal(developmentRelease({version:'7.43.1-universal'}),true);assert.equal(developmentRelease({version:'7.44.1-universal'}),false);assert.equal(developmentRelease({version:'publisher-build'}),false);
});

test('Template DXVK source describes its variant driver pairing without assigning package versions to components', () => {
  const owner=require('../src/modules/shared/runtime/translator-managers').createManager('dxvk'),state=owner.getState({});
  const template=state.catalog.sources.find(source=>source.id==='template');assert.equal(template.secondary,true);
  assert.match(template.description,/dxvk variant supplies DXVK async and D9VK for MoltenVK/);assert.match(template.description,/dxvk3 supplies DXVK for KosmicKrisp/);
  assert.match(template.description,/Installed libraries supply their component versions/);
  const markup=render([{...state,id:owner.id,label:owner.label,ui:owner.ui}],owner.id);
  assert.match(markup,/dxvk3 supplies DXVK for KosmicKrisp/);assert.match(markup,/data-runtime-source="template"/);
});

test('fresh runtime UI initialization and source controls use the same stable choice while retaining explicit selections', () => {
  const runtime=manager('gstreamer-fixture',{}, {status:'success',source:'https://gstreamer.freedesktop.org/data/pkg/osx/',versions:['1.29.2-universal','1.28.8-universal'],
    recommendedVersion:'1.29.2-universal',installableVersions:['1.29.2-universal','1.28.8-universal'],versionRequirements:{'1.29.2-universal':{prerelease:true},'1.28.8-universal':{}}});
  const section={...runtime,id:'default'},ui={remoteOpen:{},installVersion:{},installVariant:{},installedSort:{},pendingActions:{},messages:{},sourceErrors:{}};
  const initialize=()=>{const current=ui.installVersion.default;ui.installVersion.default=current||runtimeInstallVersion(section);};
  initialize();assert.equal(ui.installVersion.default,'1.28.8-universal');
  assert.match(render([runtime],runtime.id,{runtimeUi:{[runtime.id]:ui}}),/value="1\.28\.8-universal" selected/);
  ui.installVersion.default='1.29.2-universal';initialize();assert.equal(ui.installVersion.default,'1.29.2-universal');
  assert.match(render([runtime],runtime.id,{runtimeUi:{[runtime.id]:ui}}),/value="1\.29\.2-universal" selected/);
  ui.installVersion.default='unknown-prior-choice';initialize();assert.equal(ui.installVersion.default,'unknown-prior-choice','initialization never guesses a migration for prior UI values');
  assert.equal(runtimeInstallVersion({catalog:{versions:['1.29.2-universal'],versionRequirements:{'1.29.2-universal':{prerelease:true}}}}),'1.29.2-universal','a development-only catalog remains usable');
  assert.equal(runtimeInstallVersion({catalog:{versions:[null,17,'', '1.28.8-universal'],recommendedVersion:{unknown:true}}}),'1.28.8-universal','malformed optional choices cannot suppress usable siblings');
  const unusable={installed:[{version:'1.0.0',ready:false,status:'unsupported-package'},{version:'1.0.3',ready:true}],catalog:{versions:['1.0.0']}};
  assert.equal(runtimeInstallVersion(unusable),'','a copy the catalog does not list is not a menu choice, and the unusable listed version is not preselected');
  assert.equal(runtimeInstallVersion(unusable,'1.0.0'),'1.0.0','it stays choosable on request');
  assert.equal(runtimeInstallVersion({...unusable,catalog:{versions:['1.0.0','1.0.4']}}),'1.0.4','a newer listed version is the offer');
  assert.equal(runtimeInstallVersion({...unusable,catalog:{versions:['1.0.0','1.0.4'],recommendedVersion:'1.0.0'}}),'1.0.4','even over a recommendation');
});

test('per-game version menus use only the selected runtime recommendation and preserve scoped pins', () => {
  const state = require('./library-layout-fixture').createLibraryFixture(), moduleInfo = state.modules[0];
  const engine = moduleInfo.runtime.default, portable = 'sikarugir';
  const engineVersion = '4.6.3-stable', wineVersion = '10.0_8-template-1.0.24';
  moduleInfo.runtime.supported = [engine, portable];
  moduleInfo.runtime.entries[portable] = {label: 'Sikarugir', runtimeProvider: true};
  moduleInfo.runtime.labels = {...moduleInfo.runtime.labels, [portable]: 'Sikarugir'};
  moduleInfo.runtime.manager = {...moduleInfo.runtime.manager, [engine]: 'engine-version-scope', [portable]: portable};
  state.runtimeManagers['engine-version-scope'] = {...manager('engine-version-scope', {}, {}, [{version: engineVersion}]),
    defaultVersion: engineVersion};
  state.runtimeManagers[portable] = {...manager(portable, {}, {}, [{version: wineVersion}]), defaultVersion: wineVersion,
    versionLabels: {[wineVersion]: 'Sikarugir 1.0.24 · Wine 10.0 rev 8'}};
  const original = {...state.recents[0], nativeAppPath: null, moduleRuntimeSupport: [engine, portable],
    runtimeData: {[engine]: {version: engineVersion}, [portable]: {version: wineVersion}}};
  const before = structuredClone(original);
  const managerFor = runtimeId => runtimeId === engine ? 'engine-version-scope' : portable;
  const renderGame = (runtimeId, automatic = false, automaticVersion = undefined, runtimeData = undefined) => renderToStaticMarkup(React.createElement(GameDetails, {
    g: {...original, runtimeId, ...(runtimeData ? {runtimeData: {...original.runtimeData, [runtimeId]: runtimeData}}
      : automatic ? {runtimeData: {...original.runtimeData, [runtimeId]: {version: ''}}} : {})},
    state, moduleInfo, actions: {}, cheatsStatus: null, libsStatus: null,
    runtimeStatusEntry: {runtimeId, status: {runtimeRecommendation: runtimeId === engine ? {managerId: 'engine-version-scope', version: engineVersion} : null}},
    runtimeAutomaticEntry: automaticVersion !== undefined
      ? {runtimeId, value: automaticVersion ? {managerId: managerFor(runtimeId),
        ...(typeof automaticVersion === 'object' ? automaticVersion : {version: automaticVersion})} : null} : null,
    cheatsPatchBusy: false, libsPatchBusy: false, moduleActionResults: {}, moduleActionBusy: {}, moduleActionError: null
  }));
  const versionMenu = markup => /<select aria-label="[^"]* version"[\s\S]*?<\/select>/.exec(markup)?.[0] || '';
  const selected = markup => /<option([^>]*) selected="">([^<]*)<\/option>/.exec(versionMenu(markup))?.slice(1) || [];
  // (d) Without a version choice the entry reads Automatic, never a guessed
  // recommended or default version, until the launcher reports the version Play
  // uses; a missing or failed lookup leaves it as Automatic.
  for (const pending of [undefined, null]) {
    assert.deepEqual(selected(renderGame(portable, true, pending)), ['', 'Automatic'].map((value, index) => index ? value : ' value=""'));
    assert.doesNotMatch(versionMenu(renderGame(engine, true, pending)), /Automatic \(/);
  }
  assert.match(versionMenu(renderGame(portable, true, wineVersion)),
    /<option value="" title="10\.0_8-template-1\.0\.24" selected="">Automatic \(1\.0\.24 · Wine 10\.0 rev 8\)<\/option>/);
  // Automatic names the version Play uses, such as a compatible installed
  // version, rather than the recommended one.
  assert.match(versionMenu(renderGame(engine, true, '4.6.1-stable')), /<option value="" title="4\.6\.1-stable" selected="">Automatic \(v?4\.6\.1-stable\)<\/option>/);
  // (a) A per-game version is the selection, labelled as itself, whether or not
  // the Automatic version has arrived.
  for (const pending of [undefined, '4.6.1-stable']) {
    const [attributes, label] = selected(renderGame(engine, false, pending));
    assert.match(attributes, new RegExp('value="' + engineVersion + '"'));
    assert.match(label, /^v?4\.6\.3-stable$/);
  }
  // The Runtime row above names Sikarugir, so its versions read without it (GUI 0877 L3).
  assert.match(selected(renderGame(portable, false, wineVersion))[1], /^1\.0\.24 · Wine 10\.0 rev 8$/);
  // (b) A chosen version that is neither installed nor listed stays selected
  // and never falls back to Automatic. Until Play's answer for that choice
  // arrives it reads as itself without a marker; a pending lookup, a failed one
  // and an answer for an earlier choice all leave it pending. Once Play answers
  // with a build that is not installed, it is marked as not installed.
  const nine = {version: '9.9.9-stable'};
  for (const pending of [undefined, null, '4.6.1-stable', {version: '4.6.1-stable', choice: {requested: '4.6.3', version: engineVersion}}]) {
    const waiting = selected(renderGame(engine, false, pending, nine));
    assert.match(waiting[0], /value="9\.9\.9-stable"/); assert.match(waiting[1], /^v?9\.9\.9-stable$/);
  }
  for (const version of ['9.9.9-stable', null]) {
    const missing = selected(renderGame(engine, false, {version: '4.6.1-stable', choice: {requested: '9.9.9-stable', version}}, nine));
    assert.match(missing[0], /value="9\.9\.9-stable"/); assert.match(missing[1], /^v?9\.9\.9-stable \(not installed\)$/);
  }
  // A saved choice that Play meets with an installed build spelled otherwise,
  // such as Godot's "4.6.3" for 4.6.3-stable, reads as itself until Play's
  // answer arrives and then shows as that build, without Install; the saved
  // choice is not rewritten.
  const bare = {version: '4.6.3'};
  for (const pending of [undefined, '4.6.1-stable', {version: null, choice: {requested: '4.6', version: engineVersion}}]) {
    const waiting = renderGame(engine, false, pending, bare);
    assert.match(selected(waiting)[0], /value="4\.6\.3"/); assert.match(selected(waiting)[1], /^v?4\.6\.3$/);
    assert.doesNotMatch(versionMenu(waiting), /not installed/);
  }
  const met = renderGame(engine, false, {version: '4.6.1-stable', choice: {requested: '4.6.3', version: engineVersion}}, bare);
  assert.match(selected(met)[0], /value="4\.6\.3-stable"/); assert.match(selected(met)[1], /^v?4\.6\.3-stable$/);
  assert.doesNotMatch(versionMenu(met), /not installed|value="4\.6\.3"/);
  assert.doesNotMatch(met, /aria-label="Install recommended version"/);
  // An answer naming a build Play would install keeps the choice, marked.
  assert.match(selected(renderGame(engine, false, {version: null, choice: {requested: '4.6.3', version: '4.6.3-rc1'}}, bare))[1],
    /^v?4\.6\.3 \(not installed\)$/);
  // (c) Architecture and variant choices stay selected beside a version choice.
  const scoped = state.runtimeManagers['engine-version-scope'];
  state.runtimeManagers['engine-version-scope'] = {...scoped, variants: [{id: 'standard', label: 'Standard'}, {id: 'mono', label: '.NET'}],
    installed: [{version: engineVersion, variant: 'mono', architecture: 'arm64', ready: true, status: 'ready'},
      {version: engineVersion, variant: 'mono', architecture: 'x64', ready: true, status: 'ready'}]};
  const both = renderGame(engine, false, '4.6.1-stable', {version: engineVersion, architecture: 'x64', variant: 'mono'});
  assert.match(selected(both)[0], /value="\[&quot;4\.6\.3-stable&quot;,&quot;x64&quot;\]"/);
  assert.match(both, /<select aria-label="Runtime variant"[\s\S]*?<option value="mono" selected="">\.NET<\/option>/);
  state.runtimeManagers['engine-version-scope'] = scoped;
  // The Version menu's buttons stay on its line when they fit, and the Runtime menu keeps its gear on its line.
  assert.match(renderGame(engine), /<div class="detailActions menuWithButtons"><select aria-label="[^"]* version"/);
  assert.match(renderGame(engine), /<div class="detailActions menuWithIcon"><select aria-label="Runtime"/);
  assert.deepEqual(original, before);
});

test('a registered runtime row shows the folder it was registered from beside its version name', () => {
  const folder = '/Volumes/Games/Wines/WineCX/Libraries';
  const runtime = manager('wine-registered', {}, { status: 'success', versions: ['4.8.1'], versionLabels: { '4.8.1': 'WineCX 4.8.1 · Wine 11.19' } },
    [{ version: '4.8.1', ready: true, status: 'ready', installDir: '/data/runtimes/winecx/arm64/4.8.1' },
      { version: folder, ready: true, status: 'ready', custom: true, installDir: folder, versionLabel: 'WineCX 4.8.1 · Wine 11.19' }]);
  const markup = render([{ ...runtime, versionLabels: { [folder]: 'WineCX 4.8.1 · Wine 11.19' } }], runtime.id);
  assert.match(markup, /<div class="dim mono runtimeRegisteredPath"><span class="pathDisplay" title="\/Volumes\/Games\/Wines\/WineCX\/Libraries"/,
    'the registered row tells itself apart from the installed copy of the same release');
  assert.equal((markup.match(/runtimeRegisteredPath/g) || []).length, 1, 'installed rows keep their path in the About popover only');
});

test('a listed version that cannot be installed on this Mac reads Unavailable and is never preselected', () => {
  const reason = 'The Steam bridge package lacks the managed loader paths required by this launcher and needs replacement.';
  const runtime = manager('bridge-listed', {}, { status: 'success', source: 'https://github.com/example/bridge/releases', versions: ['1.0.4-local', '1.0.0'],
    installableVersions: [], versionRequirements: { '1.0.4-local': { available: true }, '1.0.0': { available: false, installReason: reason, requiresDownload: true } } },
  [{ version: '1.0.4-local', ready: true, status: 'ready' }, { version: '1.0.3', ready: true, status: 'ready' }]);
  const markup = render([{ ...runtime, defaultVersion: '1.0.3' }], runtime.id);
  assert.match(markup, /<option value="1\.0\.0">v1\.0\.0 · Unavailable<\/option>/, 'the menu names the version unavailable');
  assert.match(markup, /<option value="1\.0\.4-local" selected="">/, 'an installed version is the choice');
  assert.equal(runtimeInstallVersion({ catalog: { versions: ['2.0.0', '1.0.0'], installableVersions: ['1.0.0'],
    versionRequirements: { '2.0.0': { installReason: 'Requires macOS 30.0 or later.' } } } }), '1.0.0', 'a newer version this Mac cannot install is not the offer');
  assert.equal(runtimeInstallVersion({ catalog: { versions: ['2.0.0'], installableVersions: [],
    versionRequirements: { '2.0.0': { installable: false, installReason: 'Requires macOS 30.0 or later.' } } } }), '', 'nor is it the only offer');
  assert.equal(runtimeInstallVersion({ catalog: { versions: ['2.0.0'], installableVersions: [], versionRequirements: { '2.0.0': { installReason: 'x' } } } }, '2.0.0'), '2.0.0',
    'it stays choosable on request');
});

test('an installed version this launcher cannot use reads as incompatible and is not preselected or offered for reinstall', () => {
  const reason = 'The Steam bridge package lacks the managed loader paths required by this launcher and needs replacement.';
  const runtime = manager('bridge-fixture', {}, { status: 'success', source: 'https://github.com/example/bridge/releases', versions: ['1.0.0'],
    installableVersions: [], versionRequirements: { '1.0.0': { available: false, installable: false, installReason: reason, requiresDownload: true } } },
  [{ version: '1.0.3', ready: true, status: 'ready' }, { version: '1.0.0', ready: false, status: 'unsupported-package', error: reason }]);
  const markup = render([{ ...runtime, defaultVersion: '1.0.3' }], runtime.id);
  assert.match(markup, /v1\.0\.0 · Incompatible/, 'the version chooser names the copy incompatible');
  assert.doesNotMatch(markup, /Needs repair|Reinstall/, 'nothing offers to repair the copy by installing it again');
  assert.doesNotMatch(markup, /value="1\.0\.0" selected/, 'the unusable version is not preselected');
  // The usable copy is installed but no longer listed, so Installed shows it and the Version menu does not.
  assert.doesNotMatch(markup, /<option value="1\.0\.3"/);
  assert.match(markup, /class="saveName"><span[^>]*>v1\.0\.3</);
});

 test('the catalog menu lists only the catalog, and preselects a listed version already installed', () => {
  // The Version menu installs from the catalog: an installed version the catalog no longer lists is under Installed only.
  const runtime = manager('local-client', {}, {label:'Versions', source:'https://cdn.example/client', sourceLabel:'Valve CDN',description:'Current Windows client files.',versions:['new'],preferInstalled:true}, [{version:'old',ready:true}]);
  const markup=render([runtime]);
  assert.doesNotMatch(markup, /<option value="old"/);
  assert.match(markup, /<option value="new" selected="">/);
  assert.match(markup, /class="saveName"><span[^>]*>old</);
  assert.match(markup, /runtimeSourceName" for="[^"]+">Version</);
  assert.match(markup, /class="runtimeSourceLink"[^>]*>Valve CDN<\/a>/);
  assert.equal(runtimeInstallVersion({...runtime,catalog:{versions:['new']}},'old'),'new');
  // A local copy of a listed version is the menu's choice, so it reads installed instead of offering a download.
  const listed = render([{ ...runtime, catalog: { ...runtime.catalog, versions: ['new', 'old'] } }]);
  assert.match(listed, /<option value="old" selected="">/);
  assert.doesNotMatch(listed, />Install<\/button>/);
 });
 test('Windows PE translator rows carry no Mac CPU badge',()=>{
  const runtime=manager('pe-component',{cpuBuildLabels:true},{versions:['1']},[{version:'1',ready:true,architecture:'x86_64',translator:{files:[{format:'pe'}]}}]);
  runtime.automaticArchitecture='arm64';
  assert.doesNotMatch(render([runtime]), /data-cpu-build=|badge">Intel|badge">x64/);
  runtime.ui.groupId='directx-vulkan';runtime.ui.cpuBuildLabels=false;delete runtime.installed[0].translator;
  assert.doesNotMatch(render([runtime]), /data-cpu-build=|badge">Intel|badge">x64/);
  for(const manager of require('../src/modules/crossover/temporal/vulkan-dlss').createManagers())assert.equal(manager.ui.cpuBuildLabels,false);
  runtime.ui.cpuBuildLabels=false;delete runtime.installed[0].translator;
  assert.doesNotMatch(render([runtime]), /data-cpu-build=|badge">Intel|badge">x64/);
  const managers=require('../src/modules/crossover/temporal/vulkan-dlss').managers;
  for(const manager of managers)assert.equal(manager.ui.cpuBuildLabels,false);
 });

test('reopening at the same manager scrolls its sidebar choice into view',t=>{
 const previous=global.window;global.window={addEventListener(){},removeEventListener(){}};
 const props={label:'Runtimes',searchLabel:'Search runtimes',items:[{id:'steam',label:'Steam'}],selectedId:'steam',panelId:'panel',selectionKey:'1',onSelect(){}};
 const h=componentHarness(SearchableSidebar,props);t.after(()=>{h.close();global.window=previous;});let scrolled=0;
 const visit=node=>{if(!React.isValidElement(node))return;if(node.type==='button'&&node.props.title==='Steam')node.props.ref({scrollIntoView(options){assert.equal(options.block,'center');scrolled++;},getBoundingClientRect:()=>({top:700,bottom:726}),closest:()=>({getBoundingClientRect:()=>({top:60,bottom:700})})});React.Children.forEach(node.props.children,visit);};
 visit(h.render());props.selectionKey='2';h.render();assert.equal(scrolled,1);
});

test('shader names read as text in line with their columns, and a help button never shortens a name field (GUI 0877 S8)', () => {
  const offline = () => assert.fail('Rendering the filter library must not call the bridge');
  const filters = [{ id: 'one', name: 'SSIM downscaler', path: '/Shaders/SSIM.hook', format: 'libplacebo', available: true }];
  const api = { importReShadeFilters: offline, updateReShadeFilter: offline, removeReShadeFilter: offline, pickReShadeFilterPath: offline };
  const markup = renderToStaticMarkup(React.createElement(ReShadeFilterLibrary, { filters, api }));
  // The name cell holds only the field; anything else follows the format line.
  assert.match(markup, /<div class="filterLibraryNameControl"><input [^>]*><\/div><span class="filterLibraryFormat">mpv/);
  const css = require('node:fs').readFileSync(path.join(__dirname, '../src/renderer/src/ui/styles.css'), 'utf8');
  assert.match(css, /\.filterLibraryTable th, \.filterLibraryTable td \{[^}]*vertical-align: baseline;/);
  assert.match(css, /\.filterLibraryNameControl \.filterLibraryInput\[readonly\], \.filterLibraryNameControl \.filterLibraryInput:not\(:hover\):not\(:focus\) \{ border-color: transparent; background: transparent; \}/);
  assert.match(css, /\.filterLibraryFormat \{ display: block; padding: 3px calc\(var\(--control-padding-x\) \+ 1px\) 0;/);
  assert.match(css, /\.filterLibraryTable:has\(\.filterLibraryNameControl\) thead th:first-child \{ padding-left: calc\(var\(--control-padding-x\) \+ 1px\); \}/);
});

test('an outdated Tools patch reads Partial and offers both Patch, which replaces the copy, and Unpatch', () => {
  const registry = require('../src/modules/registry');
  const moduleInfo = registry.getModuleInfo('mz');
  const state = require('./library-layout-fixture').createLibraryFixture();
  state.modules = [moduleInfo];
  state.moduleSettings = { mz: {} };
  const game = { ...state.recents[0], moduleId: 'mz', runtimeId: 'nwjs', nativeAppPath: null,
    moduleRuntimeSupport: moduleInfo.runtime.supported, moduleSupports: moduleInfo.supports,
    gamePath: '/Games/Title/index.html', moduleData: {}, runtimeData: {} };
  const toolsRow = cheatsStatus => {
    const markup = renderToStaticMarkup(React.createElement(GameDetails, { g: game, state, moduleInfo,
      actions: {}, cheatsStatus, libsStatus: null, runtimeStatusEntry: null, cheatsPatchBusy: false, libsPatchBusy: false,
      moduleActionResults: {}, moduleActionBusy: {}, moduleActionError: null }));
    const row = markup.match(/>Tools patch<\/div>([\s\S]*?)(?=<div class="detailRow|<h3|$)/)?.[1];
    assert.ok(row, 'the Tools patch row is shown');
    return row;
  };
  const outdated = toolsRow({ patched: false, partial: true, outdated: true, warnings: ['Patch replaces them.'] });
  assert.match(outdated, />Partial</);
  assert.match(outdated, /<button class="btn small">Patch<\/button><button class="btn small danger">Unpatch<\/button>/);
  const incomplete = toolsRow({ patched: false, partial: true, outdated: false, warnings: [] });
  assert.match(incomplete, />Unpatch<\/button>/, 'leftovers of a patch can be removed');
  assert.doesNotMatch(incomplete, />Patch<\/button>/);
  assert.match(toolsRow({ patched: true, partial: false, outdated: false }), />Unpatch<\/button>/);
});
