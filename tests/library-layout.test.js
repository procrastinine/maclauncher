const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { build } = require('vite');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { createLibraryFixture } = require('./library-layout-fixture');

// Use the production TSX compiler: TypeScript 7 no longer exposes transpileModule.
let GameRow, GameDetails;
test.before(async () => {
  const bundle = await build({
    configFile: false, logLevel: 'silent',
    build: { ssr: path.join(__dirname, 'library-layout-components.tsx'), write: false,
      rollupOptions: { external: id => /^react(?:-dom)?(?:\/|$)/.test(id), output: { format: 'cjs', codeSplitting: false } } }
  });
  const compiled = new Module(path.join(__dirname, 'library-components.cjs'), module);
  compiled.paths = module.paths;
  compiled._compile(bundle.output.find(chunk => chunk.type === 'chunk').code, compiled.id);
  ({ GameRow, GameDetails } = compiled.exports);
});
const actions = new Proxy({}, { get: () => async () => {} });
const renderRow = (state, selected) => renderToStaticMarkup(React.createElement(GameRow, {
  g: state.recents[0], moduleInfo: state.modules[0], moduleSettings: state.moduleSettings,
  runtimeDefaults: state.runtimeDefaults, selected, dragging: false, dragDisabled: false,
  isRunning: false, showIcons: true, showNonDefaultTags: true,
  favorite: false, actions, onSelect: actions.onSelect,
  onDragStart: actions.onDragStart, onDragEnd: actions.onDragEnd
}));
const renderDetails = (state, game = state.recents[0], overrides = {}) => renderToStaticMarkup(React.createElement(GameDetails, {
  g: game, state, moduleInfo: state.modules[0], actions, cheatsStatus: { patched: true },
  libsStatus: { partial: true, warnings: ['Fixture warning'] }, runtimeStatusEntry: null,
  cheatsPatchBusy: false, libsPatchBusy: false, moduleActionResults: { status: { value: 'Ready' } },
  moduleActionBusy: {}, moduleActionError: null, ...overrides
}));

// Network access is a per-game choice; Settings ▸ Launcher only supplies the
// initial value for new games, and runtime defaults carry no network control.
test('network access is visible for every backend and mirrors the game choice or the launcher default', () => {
  const { listModules } = require('../src/modules/registry');
  const state = createLibraryFixture();
  for (const moduleInfo of listModules()) {
    for (const [runtimeId, entry] of Object.entries(moduleInfo.runtime?.entries || {})) {
      if (entry.launch === false) continue;
      const game = { ...state.recents[0], moduleId: moduleInfo.id, runtimeId, runtimeData: {}, runtimeSettings: {} };
      const markup = renderDetails(state, game, { moduleInfo });
      assert.match(markup, /<input type="checkbox" aria-label="Network access"/, `${moduleInfo.id}/${runtimeId}`);
    }
  }
  const moduleInfo = listModules().find(module => module.id === 'java');
  const game = { ...state.recents[0], moduleId: moduleInfo.id, runtimeId: 'java', runtimeData: {}, runtimeSettings: {} };
  const checkbox = () => renderDetails(state, game, { moduleInfo }).match(/<input type="checkbox" aria-label="Network access"[^>]*>/)?.[0];
  for (const isolated of [false, true]) {
    // Runtime defaults and per-game runtime settings never change the checkbox.
    state.runtimeDefaults.java = { networkIsolation: isolated };
    game.runtimeSettings.java = { networkIsolation: !isolated };
    for (const defaultAccess of [false, true]) {
      state.launcherSettings.networkAccess = defaultAccess;
      delete game.networkAccess;
      assert.equal(checkbox().includes('checked=""'), defaultAccess, 'A game without a saved choice shows the launcher default');
      for (const networkAccess of [false, true]) {
        game.networkAccess = networkAccess;
        assert.equal(checkbox().includes('checked=""'), networkAccess, 'A saved game choice overrides the launcher default');
      }
    }
  }
});

test('launch arguments remain a common game control across every registered runtime', () => {
  const state = createLibraryFixture();
  for (const moduleInfo of require('../src/modules/registry').listModules()) {
    for (const runtimeId of moduleInfo.runtime?.supported || []) {
      const game = { ...state.recents[0], moduleId: moduleInfo.id, runtimeId, runtimeData: {}, runtimeSettings: {},
        launchArguments: '--name "A B"', moduleRuntimeSupport: moduleInfo.runtime.supported };
      const markup = renderDetails(state, game, { moduleInfo });
      assert.match(markup, /aria-label="Launch arguments"/, `${moduleInfo.id}/${runtimeId}`);
      assert.match(markup, />--name &quot;A B&quot;<\/textarea>/, `${moduleInfo.id}/${runtimeId}`);
      assert.match(markup, /<div class="detailLabel" title="Additional arguments for this game\.[^"]*"><label[^>]*>Launch arguments<\/label>|<div class="detailLabel" title="Additional arguments for this game\.[^"]*">Launch arguments/, `${moduleInfo.id}/${runtimeId}`);
      assert.match(markup, /aria-label="About Launch"[\s\S]*?<dt>Launch arguments<\/dt>/, `${moduleInfo.id}/${runtimeId}`);
    }
  }
});

test('Android choices describe automatic Play and preserve each runtime capability boundary', () => {
  const state=createLibraryFixture(),moduleInfo=require('../src/modules/registry').listModules().find(mod=>mod.id==='android');
  assert.deepEqual(moduleInfo.runtime.supported,['klepton','macapk','aim']);
  const game={...state.recents[0],moduleId:'android',runtimeData:{},runtimeSettings:{},moduleRuntimeSupport:moduleInfo.runtime.supported};
  for(const runtimeId of ['klepton','macapk','aim']){
    const markup=renderDetails(state,{...game,runtimeId},{moduleInfo});
    assert.match(markup,/<option value="klepton"[^>]*>MacLauncher Android<\/option>/);
    assert.match(markup,/Each runtime keeps separate game data; switching preserves it/);
    assert.match(markup,/aria-label="About Launch"[\s\S]*?<dt>Runtime<\/dt><dd>[^<]*switching preserves it/);
    assert.doesNotMatch(markup,/Klepton \+ Java 21|cargo |Install Android runtime/);
    if(runtimeId==='aim'){
      assert.match(markup,/macOS 26\.0 or later/);assert.match(markup,/2560 × 1600 at 320 dpi/);
      assert.match(markup,/1\.95 GB system image after confirmation/);
      const network=markup.match(/<input type="checkbox" aria-label="Network access"[^>]*>/)[0];
      assert.match(network,/disabled=""/);assert.doesNotMatch(network,/checked=""/);
      assert.doesNotMatch(markup,/>Add to Google Play library</);
    }
    if(runtimeId==='macapk')assert.match(markup,/macOS version stated by each release/);
  }
});

// The inspector mounts one graphics editor for every game. Saved settings in
// the older per-method fields no longer produce the retired per-method selects;
// the editor's own unavailable-method handling is covered by effects-controls.
test('shared graphics use the one graphics editor for saved older settings without per-method controls', () => {
  const state = createLibraryFixture();
  state.reshade = { available: true, presets: [{ id: 'grayscale', label: 'Grayscale' }],
    graphics: { spatial: false, frameGeneration: false, spatialMethods: ['metalfx'], frameGenerationMethods: ['lsfg'] } };
  for (const graphics of [undefined, { spatialMethod: 'metalfx', frameGeneration: 'off' }]) {
    state.recents[0].graphics = graphics;
    for (const spatial of [false, true]) {
      state.reshade.graphics.spatial = spatial;
      const markup = renderDetails(state);
      assert.equal((markup.match(/<section class="effectsControls collapsibleSection graphicsSection[^"]*" aria-labelledby="[^"]+"/g) || []).length, 1);
      assert.doesNotMatch(markup, /game-spatial-method|game-frame-generation|MetalFX Spatial · Unavailable/);
      assert.doesNotMatch(markup, /Import Lossless|Reload installed models|value="lsfg"/);
    }
  }
});

test('library-layout: selection keeps rows stable without inspector action placeholders', () => {
  const state = createLibraryFixture();
  const normal = renderRow(state, false);
  const selected = renderRow(state, true);
  assert.match(selected, /<li class="gameItem selected">/);
  assert.match(selected, /<button[^>]*aria-label="Show details for Alpha"[^>]*aria-pressed="true"[^>]*aria-controls="game-details"/);
  assert.equal(selected.replace('gameItem selected', 'gameItem').replace('aria-pressed="true"', 'aria-pressed="false"'), normal);
  assert.match(normal, /aria-label="Play Alpha"/);
  assert.match(normal, />Shortcut</);
  assert.doesNotMatch(normal, /actionSlot|>Saves<|>Edit saves<|>Cheats</);
  assert.match(normal, /aria-label="Forget Alpha"/);
  assert.match(normal, /aria-label="Add Alpha to favorites"/);
  assert.doesNotMatch(normal, /<select|gameDetails|role="tab"/);
});

test('library-layout: selected details retain module metadata, runtime controls, patching, and game tools', () => {
  const markup = renderDetails(createLibraryFixture());
  for (const label of ['Alpha', 'Saves', 'Engine version', 'Engine tools', 'Ready', 'Partial', 'Patched', 'Extract']) {
    assert.ok(markup.includes(label), `Missing ${label}`);
  }
  for (const label of ['Runtime', 'Channel', 'Managed runtime version', 'Runtime variant', 'Engine library']) {
    assert.ok(markup.includes(`<select aria-label="${label}"`), `Missing accessible ${label} selector`);
  }
  assert.match(markup, /<option value="native">Native app<\/option>/);
  assert.doesNotMatch(markup, /Hidden info|Hidden action/);
  assert.match(markup, /disabled=""[^>]*aria-label="Disabled action"/);
  assert.match(markup, />Create shortcut…</);
  assert.match(markup, /aria-label="Play Alpha"/);
  assert.match(markup, /aria-label="Forget Alpha"/);
  assert.match(markup, />Edit saves</);
});

test('every game and runtime retains Create shortcut beside Play for launchable imported inputs', async t => {
  const Modules = require('../src/modules/registry');
  const { createLauncher } = require('../src/core/launcher');
  const { canLaunchEntry, resolveRuntimeSupportForEntry } = require('../src/core/launch-capability');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'library-mac32-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appPath = path.join(root, 'Alpha.app'), executablePath = path.join(appPath, 'Contents/MacOS/Alpha');
  fs.mkdirSync(path.dirname(executablePath), { recursive: true });
  const binary = Buffer.alloc(28);
  binary.writeUInt32LE(0xfeedface); binary.writeUInt32LE(7, 4); binary.writeUInt32LE(2, 12);
  fs.writeFileSync(executablePath, binary, { mode: 0o755 });
  fs.writeFileSync(path.join(appPath, 'Contents/Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleExecutable</key><string>Alpha</string></dict></plist>');
  const userDataDir = path.join(root, 'profile');
  const launcher = createLauncher({ userDataDir, registry: Modules });
  const imported = await launcher.resolveEntry(appPath, { persist: false });
  assert.equal(imported.moduleId, 'generic-app');
  assert.equal(imported.runtimeId, 'mac32');
  assert.deepEqual(imported.runtimeData.mac32.executableArchitectures, ['i386']);
  const macInfo = Modules.getModuleInfo('generic-app');
  if (process.platform === 'darwin' && !macInfo.runtime.unavailableHere?.['32silicon']) {
    const settings = { modules: { 'generic-app': { defaultRuntime: '32silicon' } } };
    const selected = await launcher.resolveEntry(appPath, { settings });
    assert.equal(selected.runtimeId, '32silicon');
    assert.equal((await launcher.resolveEntry(appPath, { persist: false })).runtimeId, '32silicon');
    const support = launcher.resolveEntryChecks(selected, settings).runtimeSupport;
    assert.deepEqual(support, ['mac32', '32silicon', 'daisy']);
    const markup = renderDetails(createLibraryFixture(), { ...selected, moduleRuntimeSupport: support }, { moduleInfo: macInfo });
    assert.match(markup, /<option value="32silicon" selected="">32Silicon<\/option>/);
    assert.doesNotMatch(markup, /<option value="native">/);
  }
  const context = { userDataDir, settings: {} };
  assert.equal(canLaunchEntry({ mod: Modules.getModule(imported.moduleId), info: Modules.getModuleInfo(imported.moduleId),
    entry: imported, runtimeId: imported.runtimeId, context }), process.platform === 'darwin');
  const state = createLibraryFixture();
  for (const moduleInfo of Modules.listModules()) {
    for (const runtimeId of moduleInfo.runtime?.supported || []) {
      const mod = Modules.getModule(moduleInfo.id);
      const input = moduleInfo.runtime.entries?.[runtimeId]?.input?.binaryFormats?.includes('macho-i386')
        ? imported : state.recents[0];
      const game = { ...input, moduleId: moduleInfo.id, runtimeId, runtimeSettings: {} };
      game.moduleRuntimeSupport = resolveRuntimeSupportForEntry(mod, moduleInfo, game, {}, context);
      game.moduleSupports = { ...moduleInfo.supports,
        launch: canLaunchEntry({ mod, info: moduleInfo, entry: game, runtimeId, context }) };
      const markup = renderDetails(state, game, { moduleInfo });
      const actionRow = markup.slice(markup.indexOf('class="gameActions inspectorGameActions"'), markup.indexOf('class="gameDetails"'));
      if (!game.moduleSupports.launch) {
        assert.match(actionRow, /gameInspectionNotice/, `${moduleInfo.id}/${runtimeId}`);
        assert.doesNotMatch(actionRow, /aria-label="Play Alpha"|>Create shortcut…<\/button>/, `${moduleInfo.id}/${runtimeId}`);
        continue;
      }
      const buttons = [...actionRow.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(match => match[0]);
      assert.match(buttons[0] || '', /aria-label="Play Alpha"/, `${moduleInfo.id}/${runtimeId}`);
      assert.doesNotMatch(buttons[0], /disabled=/, `${moduleInfo.id}/${runtimeId}`);
      assert.match(buttons[1] || '', />Create shortcut…<\/button>/, `${moduleInfo.id}/${runtimeId}`);
      assert.doesNotMatch(buttons[1], /disabled=/, `${moduleInfo.id}/${runtimeId}`);
    }
  }
});

test('fixed save folders retain reveal and tools without relocation controls or legacy path display', () => {
  const state = createLibraryFixture();
  const game = state.recents[0];
  game.defaultSaveDir = '/owned/private-saves';game.saveDirOverride = '/legacy/external-saves';
  game.moduleSupports = {...game.moduleSupports, saveLocation: true, saveLocationOverride: false};
  const markup = renderDetails(state);
  assert.match(markup, /\/owned\/private-saves/);
  assert.match(markup, /aria-label="Reveal in Finder"/);
  assert.match(markup, />Edit saves</);
  assert.doesNotMatch(markup, /\/legacy\/external-saves|>Change…<|>Reset</);
  assert.doesNotMatch(renderRow(state, false), /Custom saves/);
  game.moduleSupports.saveLocationOverride = true;
  assert.match(renderDetails(state), />Change…<|>Reset</);
});

test('library-layout: built-in management hiding preserves inspector runtime, version and settings', () => {
  const state = createLibraryFixture(), manager = state.runtimeManagers['fixture-manager'];
  manager.ui = { management: 'built-in' };
  const builtIn = renderDetails(state);
  assert.doesNotMatch(builtIn, />Runtimes…<\/button>/);
  assert.match(builtIn, /aria-label="Managed runtime version"/);
  // Versions listed by another Runtimes tab are named after that tab, unless the runtime's name includes it.
  manager.ui = { management: 'built-in', tabLabel: 'Host engine' };
  assert.match(renderDetails(state), /aria-label="Host engine version"/);
  manager.ui = { management: 'built-in', tabLabel: 'Managed' };
  assert.match(renderDetails(state), /aria-label="Managed runtime version"/);
  manager.ui = { management: 'built-in' };
  assert.match(builtIn, /<option value="2.0">/);
  assert.match(builtIn, /aria-label="Runtime"/);
  assert.match(builtIn, /aria-label="Runtime settings"/);
  assert.match(builtIn, /aria-label="Play Alpha"/);
  manager.ui = { management: 'managed', sectionManagement: { stable: 'built-in', preview: 'managed' } };
  assert.doesNotMatch(renderDetails(state), />Runtimes…<\/button>/);
  state.recents[0].runtimeData = { managed: { channel: 'preview' } };
  assert.match(renderDetails(state), />Runtimes…<\/button>/);
});

test('library-layout: inspector renders from its game state without global downloads or library data', () => {
  const fixture = createLibraryFixture();
  const game = fixture.recents[0];
  const focused = { modules: fixture.modules, moduleStates: fixture.moduleStates,
    runtimeManagers: fixture.runtimeManagers, running: { [game.gamePath]: 1 }, preparing: {} };
  const markup = renderDetails(focused, game);
  assert.match(markup, /aria-label="Stop Alpha"/);
  assert.match(markup, /Managed runtime version/);
  assert.match(markup, /Engine version/);
  assert.doesNotMatch(markup, /Loading|Downloading/);
});

test('library-layout: non-native games and unsupported features retain their capability restrictions', () => {
  const state = createLibraryFixture();
  const game = { ...state.recents[1], moduleSupports: { cheats: false, cheatsPatcher: false, saveEditing: false, saveLocation: false } };
  const markup = renderDetails(state, game);
  assert.doesNotMatch(markup, /<option value="native">|Tools patch|Change…/);
  const rows = renderRow({ ...state, recents: [game] }, false);
  assert.doesNotMatch(rows, /actionSlot|>Saves<|>Edit saves<|>Cheats</);
  assert.doesNotMatch(markup, /actionSlot|<button[^>]*title="(?:Save tools|Cheats)"/);
  for (const saveEditing of [false, true]) for (const saveLocation of [false, true]) for (const cheats of [false, true]) {
    const supportedGame = { ...game, moduleSupports: { ...game.moduleSupports, saveEditing, saveLocation, cheats } };
    const supportedRows = renderRow({ ...state, recents: [supportedGame] }, false);
    assert.doesNotMatch(supportedRows, /actionSlot|>Saves<|>Edit saves<|>Cheats</);
    assert.equal(supportedRows, rows, 'Inspector save/cheat capabilities must not alter library row structure');
    const inspector = renderDetails(state, supportedGame);
    const buttons = [...inspector.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(match => match[0]);
    const saves = buttons.find(button => button.includes('title="Save tools"'));
    assert.equal(Boolean(saves), saveEditing || saveLocation);
    if (saves) {
      assert.match(saves, saveEditing ? />Edit saves<\/button>/ : />Saves<\/button>/);
      assert.doesNotMatch(saves, /disabled=/);
    }
    const cheat = buttons.find(button => button.includes('title="Cheats"'));
    assert.equal(Boolean(cheat), cheats);
    if (cheat) assert.doesNotMatch(cheat, /disabled=/);
  }
});

test('library-layout: errors stay in the inspector and running sessions use row actions', () => {
  const state = createLibraryFixture();
  state.running[state.recents[0].gamePath] = 2;
  const markup = renderDetails(state, state.recents[0], { moduleActionError: { actionId: 'fixtureAction', message: "Error invoking remote method 'launcher:moduleAction': Error: Fixture failed" } });
  const row = renderToStaticMarkup(React.createElement(GameRow, {
    g: state.recents[0], moduleInfo: state.modules[0], moduleSettings: state.moduleSettings,
    runtimeDefaults: {}, actions, isRunning: true, showIcons: true, showNonDefaultTags: true,
    favorite: true, selected: true, dragging: false, dragDisabled: false, onSelect: () => {}, onDragStart: () => {}, onDragEnd: () => {}
  }));
  assert.match(row, /aria-label="Stop Alpha"/);
  assert.match(row, /aria-label="Remove Alpha from favorites" aria-pressed="true"/);
  assert.match(markup, /<div class="error errorInline" role="alert"><span class="errorMessage">Fixture failed<\/span><\/div>/);
  assert.doesNotMatch(markup, /Error: Fixture failed|badgeDanger/);
});

test('library-layout: runtime and save override badges retain their inherited-default behavior', () => {
  const state = createLibraryFixture();
  state.moduleSettings.fixture.defaultRuntime = 'native';
  state.recents[0].runtimeSettings.managed = { scale: 2 };
  const markup = renderRow(state, false);
  assert.match(markup, />Managed runtime<\/span>/);
  assert.match(markup, />Modified<\/span>/);
  assert.match(markup, />Custom saves<\/span>/);
  assert.ok(markup.indexOf('>Managed runtime</span>') < markup.indexOf('class="badge">FX</span>'), 'Runtime override must precede the game-type label');
});

const engineTools = {
  mv: { before: ['installClipboardPlugin', 'installSaveSlotsPlugin', 'reconstructProject'], after: ['removeClipboardPlugin', 'removeSaveSlotsPlugin', 'removeDecryption'] },
  mz: { before: ['installClipboardPlugin', 'installSaveSlotsPlugin', 'reconstructProject'], after: ['removeClipboardPlugin', 'removeSaveSlotsPlugin', 'removeDecryption'] },
  rgss: { before: ['stageAssets', 'reconstructProject'], after: ['removeAssets', 'removeDecryption'] },
  renpy: { before: ['patchStatus', 'patch', 'unpatch', 'buildApp', 'extractGame'], after: ['patchStatus', 'unpatch', 'deleteBuild', 'removeExtraction'] }
};
for (const [id, scenarios] of Object.entries(engineTools)) {
  test(`library-layout: ${id} retains its real manifest tools before and after patch/build/extraction`, () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'modules', id, 'manifest.json'), 'utf8'));
    const state = createLibraryFixture();
    state.modules = [manifest];
    state.moduleSettings = { [id]: manifest.settingsDefaults };
    state.moduleStates = { [id]: {} };
    const base = {
      ...state.recents[0], moduleId: id, moduleSupports: manifest.supports,
      moduleRuntimeSupport: manifest.runtime.supported, moduleLabel: manifest.label,
      moduleShortLabel: manifest.shortLabel, runtimeId: manifest.runtime.default,
      nativeAppPath: null, moduleData: {}
    };
    for (const [phase, expectedIds] of Object.entries(scenarios)) {
      const game = phase === 'before' ? base : {
        ...base, lastBuiltAt: 1,
        moduleData: { patched: true, assetsStaged: true, decryptedReady: true,
          extractedReady: true, clipboardPluginInstalled: true, saveSlotsPluginInstalled: true }
      };
      const markup = renderDetails(state, game);
      for (const actionId of expectedIds) {
        const action = manifest.ui.actions.find(action => action.id === actionId);
        assert.ok(action, `Missing ${id} action ${actionId}`);
        const escaped = action.label.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        assert.ok(markup.includes(`aria-label="${escaped}"`), `${id} ${phase}: missing ${actionId}`);
      }
      assert.match(markup, /aria-label="Runtime"/);
      if (manifest.supports.cheats) assert.match(markup, />Cheats<\/button>/);
      else assert.doesNotMatch(markup, />Cheats<\/button>/);
    }
  });
}

test('the Saves folder button ends its row after Change… and Reset, under the Game row folder button (GUI 0877 L5)', () => {
  const state = createLibraryFixture(), game = state.recents[0];
  game.defaultSaveDir = '/owned/private-saves'; game.saveDirOverride = '/custom/saves';
  game.moduleSupports = { ...game.moduleSupports, saveLocation: true, saveLocationOverride: true };
  const markup = renderDetails(state);
  const saves = markup.slice(markup.indexOf('>Saves<'));
  const actions = /<div class="detailActions">([\s\S]*?)<\/div>/.exec(saves)[1];
  const order = [...actions.matchAll(/<button[^>]*?(?:aria-label="([^"]+)"[^>]*)?>([^<]*)/g)].map(match => match[1] || match[2]);
  assert.deepEqual(order.slice(-1), ['Reveal in Finder']);
  assert.ok(order.indexOf('Change…') < order.indexOf('Reveal in Finder'));
});

test('each inspector section has at most one help button, beside its heading, and row labels keep their explanations as tooltips (GUI 0877 L6)', () => {
  const state = createLibraryFixture(), game = { ...state.recents[0], steamClientEligible: true };
  const moduleInfo = structuredClone(state.modules[0]);
  Object.assign(moduleInfo.runtime.entries[game.runtimeId] || moduleInfo.runtime.entries.managed, { description: 'Runtime description', dataNotice: 'Separate runtime data' });
  const markup = renderDetails(state, game, { moduleInfo });
  const headings = [...markup.matchAll(/<h3 class="detailSectionHeading">([\s\S]*?)<\/h3>/g)].map(match => match[1]);
  // Files and Launch; the Graphics section's header holds its own single help.
  const [files] = markup.split(/<section[^>]*graphicsSection/), graphicsHeader = /<div class="collapsibleHeader graphicsHeader">[\s\S]*?<\/span>(?=<)/.exec(markup)?.[0] || '';
  const buttons = [...files.matchAll(/<button type="button" class="helpTipButton"[^>]*aria-label="([^"]+)"/g)].map(match => match[1]);
  assert.ok(buttons.length > 0);
  for (const label of buttons) assert.ok(headings.some(heading => heading.includes(`aria-label="${label}"`)), `${label} is a heading's help`);
  assert.equal((graphicsHeader.match(/class="helpTipButton"/g) || []).length, 1);
  assert.equal(new Set(buttons).size, buttons.length, 'one help per section');
  const launch = headings.find(heading => heading.startsWith('Launch'));
  assert.deepEqual([...launch.matchAll(/<dt>([^<]+)<\/dt>/g)].map(match => match[1]), ['Launch arguments', 'Runtime', 'Network access', 'Steam client on Play']);
  assert.match(launch, /<dt>Runtime<\/dt><dd>Runtime description\nSeparate runtime data<\/dd>/);
  assert.match(markup, /<div class="detailLabel" title="Allows Internet and local-network connections for this game\.[^"]*">Network access<\/div>/);
  assert.match(markup, /<div class="detailLabel" title="Starting Steam connects to the Internet\.[^"]*">Steam client on Play<\/div>/);
  assert.match(markup, /<div class="detailLabel" title="Runtime description\nSeparate runtime data">Runtime<\/div>/);
  assert.doesNotMatch(markup, /About graphics views|About network access|About this runtime/);
  assert.match(markup, /aria-label="About graphics effects"[\s\S]*?<p>Simple and Advanced edit the same settings\./);
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/src/ui/styles.css'), 'utf8');
  assert.match(css, /\.helpList dd \{ margin: 2px 0 0; white-space: pre-line; \}/);
});

test('the inspector names the game type as the library and Settings do, and its Output disclosure matches the others (GUI 0904)', () => {
  const state = createLibraryFixture();
  assert.match(renderDetails(state), /<div class="cardSubtitle">FX/);
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/src/ui/styles.css'), 'utf8');
  assert.match(css, /\.graphicsOutput > summary \{ font-size: var\(--font-sm\); line-height: 1\.4; \}/);
  assert.match(css, /\.libraryToolbar \.btn:not\(\.iconOnly\) \{ font-size: var\(--font-sm\); \}/, 'Game types reads at the size of All games');
});
