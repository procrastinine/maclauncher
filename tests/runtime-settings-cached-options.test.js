const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path'), Module = require('node:module');
const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
const { build } = require('vite');
const { createLibraryFixture } = require('./library-layout-fixture');
let choices, RuntimeSettingsWindow;

async function compile(relative, react) {
  const bundled = await build({ configFile: false, logLevel: 'silent', build: {
    ssr: path.join(__dirname, '..', relative), write: false,
    rollupOptions: { external: id => /^react(?:-dom)?(?:\/|$)/.test(id), output: { format: 'cjs', codeSplitting: false } }
  } });
  const compiled = new Module(path.join(__dirname, 'cached-options-' + path.basename(relative) + '.cjs'), module);
  compiled.paths = module.paths;
  if (react) compiled.require = id => id === 'react' ? react : Module.prototype.require.call(compiled, id);
  compiled._compile(bundled.output.find(chunk => chunk.type === 'chunk').code, compiled.id);
  return compiled.exports;
}
test.before(async () => {
  [choices, { RuntimeSettingsWindow }] = await Promise.all([
    compile('src/renderer/src/ui/components/runtime-setting-choices.ts'),
    compile('src/renderer/src/ui/components/RuntimeSettingsWindow.tsx')
  ]);
});
function storage(t) {
  const previous = global.window, values = new Map();
  const localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, String(value)) };
  global.window = { localStorage };
  t.after(() => { if (previous === undefined) delete global.window; else global.window = previous; });
  return { values, localStorage };
}
function fixture() {
  const state = createLibraryFixture(), values = { left: 'opaque:prepared-component', right: '' };
  const fields = ['left', 'right'].map(key => ({ key, type: 'select', label: key + ' choice', optionsAction: 'localChoices',
    optionsKey: key + 'Options', options: [{ value: '', label: 'Automatic' }] }));
  const schema = { defaults: values, fields, visibilityAction: 'localChoices' };
  state.modules[0].runtime.entries.managed.settings = schema;
  state.moduleSettings.fixture.runtimeSettings = { managed: values };
  const context = { scope: 'module', moduleId: 'fixture', runtimeId: 'managed' };
  const inputs = { environmentReference: undefined, runtimeSettings: values };
  const option = { value: values.left, label: 'Prepared component 3', runtimeSettingsPatch: { left: values.left, right: values.left } };
  const result = { leftOptions: [{ value: '', label: 'Automatic' }, option], rightOptions: [{ value: '', label: 'Automatic' }, option],
    translatorRoles: [{ id: 'declared-role', settingsKey: 'left', optionsKey: 'leftOptions', groupId: 'shared' }],
    translatorGroups: [{ id: 'shared', label: 'Shared libraries', reason: 'Declared provider scope.' }], futureMetadata: { publisher: 'retained' } };
  return { state, context, inputs, fields, result };
}
function render(fixture) {
  let requested = 0, written = 0;
  const api = { moduleSettingsAction: async () => { requested++; return new Promise(() => {}); },
    setModuleRuntimeSettings: async () => { written++; }, setGameRuntimeSettings: async () => { written++; } };
  const markup = renderToStaticMarkup(React.createElement(RuntimeSettingsWindow, { api, state: fixture.state, context: fixture.context, error: null }));
  return { markup, requested, written };
}
function select(markup, label) {
  const found = [...markup.matchAll(/<select\b[^>]*>[\s\S]*?<\/select>/g)].map(match => match[0]).find(block => block.includes('aria-label="' + label + '"'));
  assert.ok(found, label + ' exists'); return found;
}
function receive(fixture, result) {
  return new Promise((resolve, reject) => choices.loadSettingChoices(['localChoices'], async () => result,
    (action, groups) => choices.storeSettingChoices(fixture.context, fixture.inputs, action, groups),
    (_action, error) => reject(error), resolve, fixture.fields));
}

test('a new settings render synchronously uses persistent provider choices, labels and atomic metadata', async t => {
  storage(t); const data = fixture(); await receive(data, data.result);
  // The component and writer have separately bundled copies of the helper: this
  // result comes from persistent browser storage, rather than a module Map.
  const first = render(data), control = select(first.markup, 'left choice');
  assert.equal(first.requested, 0); assert.equal(first.written, 0);
  assert.match(control, /selected="">Prepared component 3<\/option>/);
  assert.doesNotMatch(control, /\bdisabled=/);
  assert.match(select(first.markup, 'right choice'), /Prepared component 3/);
  const restored = choices.readSettingChoices(data.context, data.inputs, data.fields).localChoices;
  assert.deepEqual(restored, data.result);
  assert.deepEqual(restored.leftOptions[1].runtimeSettingsPatch, { left: data.inputs.runtimeSettings.left, right: data.inputs.runtimeSettings.left });

  data.state.moduleSettings.fixture.runtimeSettings.managed = { ...data.inputs.runtimeSettings, right: data.inputs.runtimeSettings.left };
  const changed = render(data), changedControl = select(changed.markup, 'left choice');
  assert.match(changedControl, /selected="">Prepared component 3<\/option>/, 'a prior provider label remains descriptive when request inputs change');
  assert.match(changedControl, />Automatic<\/option>/);
  assert.doesNotMatch(changedControl, /\bdisabled=/);
  assert.deepEqual(choices.readSettingChoices(data.context, { ...data.inputs, runtimeSettings: { ...data.inputs.runtimeSettings, right: data.inputs.runtimeSettings.left } }, data.fields), {},
    'different inputs do not reuse stale selectable groups or atomic patches');
});

test('without cached lists, the recorded launch of a game names its saved choices instead of a loading placeholder', t => {
  storage(t); const data = fixture(), game = data.state.recents[0];
  Object.assign(game, { moduleId: 'fixture', runtimeId: 'managed', runtimeSettings: { managed: data.inputs.runtimeSettings },
    runtimeData: { managed: { translatorPlanInputs: { settings: { left: data.inputs.runtimeSettings.left, right: 'opaque:other' } },
      translatorRows: [{ id: 'left', label: 'left choice', selected: 'Recorded component 3', used: 'Recorded component 3' },
        { id: 'right', label: 'right choice', selected: 'Other recorded component', used: 'Other recorded component' }] } } });
  data.context = { scope: 'game', moduleId: 'fixture', runtimeId: 'managed', gamePath: game.gamePath };
  const rendered = render(data);
  assert.match(select(rendered.markup, 'left choice'), /selected="">Recorded component 3<\/option>/);
  assert.doesNotMatch(rendered.markup, /Loading saved selection/);
  assert.doesNotMatch(rendered.markup, /Other recorded component/, 'a recorded row names only the value it was recorded for');
});

test('a game-scoped runtime settings window receives its game, saved override and launch rows, while utility windows omit games', async t => {
  storage(t); const data = fixture(), game = data.state.recents[0];
  Object.assign(game, { moduleId: 'fixture', runtimeId: 'managed', runtimeSettings: { managed: { left: 'opaque:game-override', right: '' } },
    runtimeData: { managed: { translatorPlanInputs: { settings: { left: 'opaque:game-override' } },
      translatorRows: [{ id: 'left', label: 'left choice', selected: 'Game override component', used: 'Game override component' }] } } });
  const { createUtilityWindowController } = require('../src/main/utility-windows');
  const { EventEmitter } = require('node:events');
  const window = () => Object.assign(new EventEmitter(), { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {}, showInactive() {} });
  const controller = createUtilityWindowController({ createWindow: window, loadView: async () => {} });
  const settings = await controller.open({ view: 'settings' }), runtimeSettings = window();
  assert.deepEqual(controller.stateForWindow(settings, data.state).recents, []);
  // The game's runtime settings window is its own window, not a utility view.
  data.state = controller.stateForWindow(runtimeSettings, data.state);
  data.context = { scope: 'game', moduleId: 'fixture', runtimeId: 'managed', gamePath: game.gamePath };
  assert.match(select(render(data).markup, 'left choice'), /selected="">Game override component<\/option>/);
});

test('without cached lists or a recorded launch, installed runtime inventories name saved translator choices', t => {
  storage(t); const data = fixture(), game = data.state.recents[0];
  const saved = { left: 'translator-fixture:upstream-1.0', right: 'included:d3d-renderer:dxvk' };
  Object.assign(game, { moduleId: 'fixture', runtimeId: 'managed', runtimeSettings: { managed: saved }, runtimeData: { managed: {} } });
  data.context = { scope: 'game', moduleId: 'fixture', runtimeId: 'managed', gamePath: game.gamePath };
  const reference = (host, folder, versionLabel) => ({ versionLabel, installDir: '/runtime/lib/' + folder, reference: { managerId: host, version: 'host-1' } });
  data.state.runtimeManagers = {
    'translator-fixture': { label: 'Fixture', installed: [{ version: 'upstream-1.0', versionLabel: '1.0', ready: true }], versionLabels: { 'upstream-1.0': 'Fixture 1.0 · upstream' } },
    'translator-dxvk': { label: 'DXVK', references: [reference('managed', 'dxvk', 'DXVK 1.10.3 · Managed 26.3'), reference('other', 'dxvk', 'DXVK 2.0 · Other host')] }
  };
  const rendered = render(data);
  assert.match(select(rendered.markup, 'left choice'), /selected="">Fixture 1.0 · upstream<\/option>/);
  assert.match(select(rendered.markup, 'right choice'), /selected="">DXVK 1.10.3 · Managed 26.3<\/option>/);
  assert.doesNotMatch(rendered.markup, /Loading saved selection/);
  const managers = data.state.runtimeManagers, label = choices.inventoryChoiceLabel;
  assert.equal(label('translator-fixture:upstream-1.0:d3d12', 'managed', managers), 'Fixture 1.0 · upstream', 'a Direct3D 12 copy shares its version label');
  managers['translator-dxvk'].references.push(reference('managed', 'dxvk', 'DXVK 1.10.4 · Managed 27.0'));
  assert.equal(label(saved.right, 'managed', managers), undefined, 'two Wine installations with that name leave the choice to its list');
  managers['translator-dxvk'].references = [reference('managed', 'd9vk', 'DXVK 3.1.1 · Template · d9vk'), reference('managed', 'dxvk3', 'DXVK 3.1.1 · Template · dxvk3')];
  assert.equal(label('included:d3d-renderer:d9vk', 'managed', managers), 'DXVK 3.1.1 · Template · d9vk', 'a template folder names one copy');
  assert.equal(label('included:d3d-renderer:dxvk', 'managed', managers), undefined, 'several copies of one engine are not guessed');
  assert.equal(label('translator-missing:1.0', 'managed', managers), undefined);
  assert.equal(label('local-runtime-version', 'managed', managers), undefined);
});

// Finds a React element in an unrendered tree, including rows passed as props.
function element(node, match) {
  if (!node || typeof node !== 'object') return undefined;
  if (node.props && match(node)) return node;
  for (const value of Array.isArray(node) ? node : Object.values(node.props || node)) { const found = element(value, match); if (found) return found; }
  return undefined;
}

test('Wine role menus show automatic, save the CPU source, and drop ARM64-only choices when the Wine changes', async t => {
  storage(t);
  const { react, componentHarness } = require('./helpers/renderer-component');
  const { RuntimeSettingsWindow: Window } = await compile('src/renderer/src/ui/components/RuntimeSettingsWindow.tsx', react);
  const { projectRuntimeRoles } = require('../src/core/runtime-roles');
  const source = require('../src/modules/crossover/sources').get('metalsharp-wine'), sources = require('../src/runtime-sources').loadSources();
  const schema = require('../src/modules/crossover/main').manifest.runtime.entries[source.id].settings;
  const state = createLibraryFixture(), game = state.recents[0], writes = [], requests = [];
  const context = { scope: 'game', moduleId: 'fixture', runtimeId: 'managed', gamePath: game.gamePath };
  const fields = ['translatorCpuX64', 'translatorD3D11'].map(key => schema.fields.find(field => field.key === key));
  state.modules[0].runtime.entries.managed.settings = { ...schema, fields };
  game.runtimeData.managed = { version: 'wine-1', architecture: 'arm64' };
  game.runtimeSettings.managed = { translatorD3D11: 'source:apple-gptk' };
  const fex = 'source:metalsharp-wine-fex', apple = 'source:apple-crossarch';
  const options = [fex, apple].map(value => ({ value: value.slice(7), description: { sourceId: value.slice(7) } }));
  const cpu = tree => element(tree, node => node.props['aria-label'] === fields[0].label && 'value' in node.props);
  const opened = [], manage = tree => element(tree, node => node.props.children === 'Manage GPTK…');
  const props = { state, context, error: null, api: {
    openUtilityWindow: async request => { opened.push(request); return true; },
    moduleAction: async (_path, action, { runtimeSettings }) => {
      assert.equal(action, 'listRuntimeRoles');
      const architecture = game.runtimeData.managed.architecture || props.state.runtimeManagers['fixture-manager'].defaultArchitecture;
      const arm = architecture === 'arm64' && game.runtimeData.exe?.executableArchitecture !== 'x86';
      requests.push([arm, runtimeSettings.translatorCpuX64]);
      return { ...projectRuntimeRoles({ settings: runtimeSettings, source, sources,
        plan: { roles: [{ id: 'd3d11', options: [{ value: 'source:apple-gptk' }] }], cpu: arm && { id: 'cpu.x86_64', options } } }),
        ...(arm ? { manageChoices: { managerId: 'translator-d3dmetal', label: 'Manage GPTK…' } } : {}) };
    },
    setGameRuntimeSettings: async (_path, runtime, values) => {
      writes.push(values);
      game.runtimeSettings[runtime] = values;
      props.state = { ...props.state, recents: [{ ...game }] };
    }
  } };
  const harness = componentHarness(Window, props);
  try {
    assert.equal(cpu(harness.render()).props.value, 'automatic', 'the CPU row shows at once with its automatic choice');
    const initial = await harness.settle();
    manage(initial).props.onClick();
    assert.deepEqual(opened, [{ view: 'runtimes', managerId: 'translator-d3dmetal' }]);
    let menu = cpu(initial);
    assert.equal(menu.props.value, 'automatic');
    assert.ok(element(menu.props.children, node => node.props.value === apple && node.props.children === 'Apple CrossArch'));
    assert.ok(element(menu.props.children, node => node.props.value === fex && node.props.children === 'MetalSharp FEX'));
    for (const value of [apple, fex]) {
      await menu.props.onChange({ target: { value } });
      harness.render();
      menu = cpu(await harness.settle());
      assert.equal(menu.props.value, value);
      const cached = select(render(props).markup, fields[0].label);
      assert.match(cached, new RegExp('value="' + value + '" selected=""'));
    }
    assert.deepEqual(writes, [apple, fex].map(translatorCpuX64 => ({ translatorCpuX64, translatorD3D11: 'source:apple-gptk' })));
    game.runtimeData.managed = { version: 'wine-1', architecture: 'x64' };
    props.state = { ...props.state, recents: [{ ...game }] };
    assert.equal(cpu(harness.render()).props.value, fex, 'the recorded rows keep their place while the next list loads');
    assert.equal(manage(harness.render()), undefined, 'management waits for the new list');
    assert.equal(cpu(await harness.settle()), undefined);
    assert.deepEqual(requests.at(-1), [false, fex], 'the saved choice survives the change without being offered');
    game.runtimeData.managed = {};
    props.state = { ...props.state, runtimeManagers: { 'fixture-manager': { defaultArchitecture: 'x64' } } };
    harness.render();
    assert.equal(cpu(await harness.settle()), undefined);
    props.state = { ...props.state, runtimeManagers: { 'fixture-manager': { defaultArchitecture: 'arm64' } } };
    harness.render();
    assert.equal(cpu(await harness.settle()).props.value, fex, 'a new default Wine updates an open settings window');
    game.runtimeData.exe = { executableArchitecture: 'x86' };
    props.state = { ...props.state, recents: [{ ...game }] };
    harness.render();
    assert.equal(cpu(await harness.settle()), undefined, 'a 32-bit guest has no x64 role');
    assert.equal(writes.length, 2);
  } finally { harness.close(); }
});

test('a select waits for its list while it loads, so static options cannot save without the list\'s linked settings', async t => {
  storage(t); const data = fixture(), game = data.state.recents[0];
  Object.assign(game, { moduleId: 'fixture', runtimeId: 'managed', runtimeSettings: { managed: data.inputs.runtimeSettings },
    runtimeData: { managed: { translatorPlanInputs: { settings: { left: data.inputs.runtimeSettings.left } },
      translatorRows: [{ id: 'left', label: 'left choice', selected: 'Recorded component 3', used: 'Recorded component 3' }] } } });
  const { react, componentHarness } = require('./helpers/renderer-component');
  const { RuntimeSettingsWindow: Window } = await compile('src/renderer/src/ui/components/RuntimeSettingsWindow.tsx', react);
  let deliver;
  const api = { moduleAction: () => new Promise(resolve => { deliver = resolve; }), setGameRuntimeSettings: async () => assert.fail('nothing is saved') };
  const harness = componentHarness(Window, { api, state: data.state, error: null,
    context: { scope: 'game', moduleId: 'fixture', runtimeId: 'managed', gamePath: game.gamePath } });
  const left = tree => element(tree, node => node.props['aria-label'] === 'left choice' && 'value' in node.props);
  try {
    harness.render();
    const pending = left(await harness.settle());
    assert.equal(pending.props.disabled, true, 'only static options are present while the list loads');
    assert.equal(pending.props.value, data.inputs.runtimeSettings.left);
    assert.ok(element(pending.props.children, node => node.type === 'option' && node.props.value === data.inputs.runtimeSettings.left && node.props.children === 'Recorded component 3'),
      'the saved choice keeps its label');
    deliver(data.result);
    const loaded = left(await harness.settle());
    assert.equal(loaded.props.disabled, false);
    assert.ok(element(loaded.props.children, node => node.type === 'option' && node.props.children === 'Prepared component 3'));
  } finally { harness.close(); }
});

test('canceled and invalid refreshes preserve cached choices, report only real failure and permit successful recovery', async t => {
  storage(t); const data = fixture(); await receive(data, data.result);
  let finish; const failures = [], diagnostics = [];
  t.mock.method(console, 'warn', (...args) => diagnostics.push(args));
  const settled = new Promise(resolve => choices.loadSettingChoices(['localChoices'], () => new Promise(done => { finish = done; }),
    (action, groups) => choices.storeSettingChoices(data.context, data.inputs, action, groups),
    (action, error) => failures.push({ action, message: error.message }), resolve, data.fields));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(choices.readSettingChoices(data.context, data.inputs, data.fields).localChoices, data.result);
  assert.doesNotMatch(select(render(data).markup, 'left choice'), /\bdisabled=/);
  finish(false); await settled;
  assert.deepEqual(failures, [], 'the IPC cancellation sentinel is a settled refresh');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(choices.readSettingChoices(data.context, data.inputs, data.fields).localChoices, data.result);
  await new Promise(resolve => choices.loadSettingChoices(['localChoices'], async () => true,
    (action, groups) => choices.storeSettingChoices(data.context, data.inputs, action, groups),
    (action, error) => failures.push({ action, message: error.message }), resolve, data.fields));
  assert.deepEqual(failures, [{ action: 'localChoices', message: 'Local setting choices are unavailable.' }]);
  assert.deepEqual(diagnostics, [['Local setting choice response is unavailable.', { action: 'localChoices', responseType: 'boolean' }]]);
  assert.deepEqual(choices.readSettingChoices(data.context, data.inputs, data.fields).localChoices, data.result);
  const replacement = { ...data.result, leftOptions: [{ value: data.inputs.runtimeSettings.left, label: 'Refreshed component 4', runtimeSettingsPatch: { left: data.inputs.runtimeSettings.left } }] };
  await receive(data, replacement);
  assert.match(select(render(data).markup, 'left choice'), /selected="">Refreshed component 4<\/option>/);
});

test('cache scope and inputs stay isolated and missing or unavailable storage keeps static choices editable', async t => {
  const { values, localStorage } = storage(t), data = fixture();
  const cold = select(render(data).markup, 'left choice');
  assert.match(cold, />Automatic<\/option>/); assert.doesNotMatch(cold, /\bdisabled=/);
  await receive(data, data.result);
  for (const context of [{ ...data.context, runtimeId: 'other' }, { ...data.context, moduleId: 'other' },
    { ...data.context, scope: 'game', gamePath: '/fixture/one' }, { ...data.context, scope: 'game', gamePath: '/fixture/two' }])
    assert.deepEqual(choices.readSettingChoices(context, data.inputs, data.fields), {});
  assert.equal(values.size, 1);
  choices.storeSettingChoices(data.context, { runtimeSettings: { different: true } }, 'otherProvider', { otherOptions: [{ value: '', label: 'Other provider' }] });
  assert.deepEqual(choices.readSettingChoices(data.context, data.inputs, data.fields).localChoices, data.result,
    'an independent provider with different inputs does not erase the last successful choice action');
  const key = [...values.keys()][0]; values.set(key, '{unfinished cache');
  assert.doesNotThrow(() => render(data));
  await receive(data, data.result);
  assert.deepEqual(choices.readSettingChoices(data.context, data.inputs, data.fields).localChoices, data.result, 'a successful provider replaces an incomplete disposable cache');
  localStorage.getItem = () => { throw new Error('storage unavailable'); };
  localStorage.setItem = () => { throw new Error('storage unavailable'); };
  assert.doesNotThrow(() => choices.storeSettingChoices(data.context, data.inputs, 'localChoices', data.result));
  assert.doesNotMatch(select(render(data).markup, 'left choice'), /\bdisabled=/);
});
