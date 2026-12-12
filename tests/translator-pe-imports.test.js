const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const PE = require('../src/modules/shared/runtime/pe-exports');
const Description = require('../src/modules/shared/runtime/translator-description');
const Component = require('../src/modules/shared/runtime/component-runtime');
const { hybrid, importing } = require('./helpers/pe-fixture');

function fixture(t, name, bytes) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'translator-imports-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, name); fs.writeFileSync(file, bytes); return { root, file };
}
test('Direct3D PE imports report actual DXGI and thunk dependencies without inventing D3D9 companions', t => {
  const nine = fixture(t, 'd3d9.dll', importing([]).bytes), eleven = fixture(t, 'd3d11.dll', importing(['DXGI.dll', 'winemetal.dll', 'KERNEL32.dll']).bytes);
  const noCompanions = Description.inspectFile({ path: nine.file }), companions = Description.inspectFile({ path: eleven.file });
  assert.deepEqual(noCompanions.peImports, []); assert.equal(noCompanions.importsComplete, true);
  assert.deepEqual(companions.peImports, ['dxgi.dll', 'winemetal.dll', 'kernel32.dll']); assert.equal(companions.importsComplete, true);
  assert.equal(companions.machine, 0x8664); assert.equal(companions.form, 'builtin');
  const ordinary = PE.readPeExports(eleven.file);
  assert.equal(ordinary.exports.size, 0); assert.equal(Object.hasOwn(ordinary, 'peImports'), false);
  assert.equal(Object.hasOwn(ordinary, 'importsComplete'), false);
  assert.deepEqual(PE.readPeExports(eleven.file, { headersOnly: true, imports: true }).peImports, companions.peImports);
  const thirtyTwo = fixture(t, 'd3d9.dll', importing(['DXGI.dll'], { is64: false }).bytes);
  assert.equal(Description.inspectFile({ path: thirtyTwo.file }).machine, 0x14c);
  assert.deepEqual(Description.inspectFile({ path: thirtyTwo.file }).peImports, ['dxgi.dll']);
});

test('incomplete optional import tables retain valid PE facts and registration with a warning', t => {
  for (const malformed of ['missing terminator', 'unbacked name', 'bounded name']) {
    const f = importing(['dxgi.dll']);
    if (malformed === 'missing terminator') f.bytes.writeUInt32LE(20, f.directories + 12);
    if (malformed === 'unbacked name') f.bytes.writeUInt32LE(0xffffffff, f.raw + f.importStart + 12);
    if (malformed === 'bounded name') {
      const nameRva = f.bytes.readUInt32LE(f.raw + f.importStart + 12), name = f.raw + nameRva - 0x2000;
      f.bytes.fill(0x61, name, name + PE.LIMITS.nameBytes + 1); f.bytes[name + PE.LIMITS.nameBytes + 1] = 0;
    }
    const selected = fixture(t, 'd3d11.dll', f.bytes), messages = [];
    const facts = Description.inspectFile({ path: selected.file });
    assert.equal(facts.format, 'pe', malformed); assert.equal(facts.architecture, 'x86_64'); assert.equal(facts.importsComplete, false);
    assert.match(facts.inspectionWarning, /PE import inspection is incomplete/);
    assert.equal(PE.readPeExports(selected.file).exports.size, 0, 'ordinary export reading does not inspect imports');
    const registration = Component.inspected(selected.root, { engine: 'dxmt' }, { logger: { warn: message => messages.push(message) } });
    assert.equal(registration.translator.files[0].format, 'pe'); assert.ok(messages.some(message => /import inspection is incomplete/.test(message)));
  }
});

test('header-only recovery after optional export exhaustion retains direct PE import facts', t => {
  const f = importing(['dxgi.dll', 'winemetal.dll']), exportOffset = 0x1000, exportSize = PE.LIMITS.exportBytes + 1;
  const bytes = Buffer.alloc(f.raw + exportOffset + exportSize); f.bytes.copy(bytes);
  bytes.writeUInt32LE(bytes.length - f.raw, f.section + 8); bytes.writeUInt32LE(bytes.length - f.raw, f.section + 16);
  bytes.writeUInt32LE(0x2000 + exportOffset, f.directories); bytes.writeUInt32LE(exportSize, f.directories + 4);
  const selected = fixture(t, 'd3d11.dll', bytes);
  assert.equal(PE.readPeExports(selected.file, { imports: true }), null);
  const basic = PE.readPeExports(selected.file, { headersOnly: true, imports: true });
  assert.deepEqual(basic.peImports, ['dxgi.dll', 'winemetal.dll']); assert.equal(basic.importsComplete, true);
  const inspected = Description.inspectFile({ path: selected.file });
  assert.equal(inspected.format, 'pe'); assert.equal(inspected.importsComplete, true);
  assert.deepEqual(inspected.peImports, basic.peImports); assert.match(inspected.inspectionWarning, /export inspection is incomplete/);
});

test('declared delay imports retain direct facts and mark companion scope incomplete without a second parser', t => {
  const f = importing(['dxgi.dll']), start = 0xc00, name = start + 64, lookup = start + 96, iat = lookup + 16, handle = iat + 16;
  f.bytes.writeUInt32LE(0x2000 + start, f.directories + 13 * 8); f.bytes.writeUInt32LE(64, f.directories + 13 * 8 + 4);
  for (const [offset, value] of [[0, 1], [4, 0x2000 + name], [8, 0x2000 + handle], [12, 0x2000 + iat], [16, 0x2000 + lookup]]) f.bytes.writeUInt32LE(value, f.raw + start + offset);
  f.bytes.write('winemetal.dll\0', f.raw + name);
  for (const offset of [lookup, iat]) f.bytes.writeBigUInt64LE(0x8000000000000001n, f.raw + offset);
  const selected = fixture(t, 'd3d11.dll', f.bytes), facts = Description.inspectFile({ path: selected.file });
  assert.deepEqual(facts.peImports, ['dxgi.dll']); assert.equal(facts.importsComplete, false);
  assert.match(facts.inspectionWarning, /delay-import directory/);
  assert.equal(Component.inspected(selected.root, { engine: 'dxmt' }, { logger: { warn() {} } }).translator.files[0].format, 'pe');
});

test('invalid actual PE headers do not become libraries through optional import recovery', t => {
  const selected = fixture(t, 'd3d11.dll', importing(['dxgi.dll']).bytes);
  fs.truncateSync(selected.file, 128);
  assert.equal(PE.readPeExports(selected.file, { imports: true }), null);
  assert.equal(PE.readPeExports(selected.file, { headersOnly: true, imports: true }), null);
  assert.equal(Description.inspectFile({ path: selected.file }).format, 'unknown');
  assert.throws(() => Component.inspected(selected.root, { engine: 'dxmt' }, { logger: { warn() {} } }), /no loadable library/);
});

test('incomplete DOS/COFF prefixes stay unknown while recognized malformed hybrid metadata still refuses',t=>{
  for(const length of [2,63,128,151]) {
    const f=importing([]),selected=fixture(t,'short-'+length+'.dll',f.bytes.subarray(0,length));
    const facts=Description.inspectFile({path:selected.file});assert.equal(facts.format,'unknown');assert.match(facts.inspectionWarning,/incomplete/);assert.equal(facts.architecture,undefined);
  }
  const f=importing([]),coffOnly=fixture(t,'optional-truncated.dll',f.bytes.subarray(0,f.peOffset+24));
  assert.throws(()=>Description.inspectFile({path:coffOnly.file}),/outside file bounds/,'a complete recognized COFF header still reaches structural validation');
  const truncatedSection=fixture(t,'section-truncated.dll',f.bytes.subarray(0,f.raw-1));
  assert.equal(Description.inspectFile({path:truncatedSection.file}).format,'unknown');
  for(const machine of [0xaa64,0xa641,0xa64e,0x8664]) {
    const valid=fixture(t,'hybrid-'+machine+'.dll',hybrid(machine));
    assert.equal(PE.readPeExports(valid.file,{headersOnly:true}).machine,machine,'the canonical section validator retains the declared hybrid machine');
    const facts=Description.inspectFile({path:valid.file});assert.equal(facts.format,'pe');assert.deepEqual(facts.codeArchitectures,['arm64','arm64ec']);assert.equal(facts.architecture,[0xa641,0x8664].includes(machine)?'arm64ec':'arm64x');
    const truncated=fixture(t,'truncated-hybrid-'+machine+'.dll',hybrid(machine).subarray(0,f.raw+0x600));
    assert.equal(Description.inspectFile({path:truncated.file}).format,'unknown','available CHPE facts do not excuse a truncated declared raw section');
    const invalid=fixture(t,'malformed-'+machine+'.dll',hybrid(machine,true));
    assert.throws(()=>Description.inspectFile({path:invalid.file}),/unknown CHPE code type/,'recognized malformed hybrid cannot become unknown/usable');
  }
});

test('x64 games use D3DMetal hybrid DLLs only with the ARM64 Wine loader', async t => {
  const Binary = require('../src/modules/shared/runtime/binary-compatibility');
  const Files = require('../src/modules/shared/runtime/translator-files');
  const Graphics = require('../src/modules/crossover/sources/wine-graphics');
  const { wineLayout } = require('../src/modules/shared/runtime/wine-layout');
  const { image, ARM64, X64 } = require('./fixtures/macho-image');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hybrid-renderer-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); return file; };
  const toolkit = path.join(root, 'redist', 'lib', 'wine');
  for (const [folder, cpu] of [['aarch64', ARM64], ['x86_64', X64]]) {
    for (const [name, header] of [['d3d11', 0xaa64], ['dxgi', 0x8664]]) {
      put(path.join(toolkit, folder + '-windows', name + '.dll'), cpu === ARM64 ? hybrid(header) : importing([]).bytes);
      put(path.join(toolkit, folder + '-unix', name + '.so'), image({ cpu }));
    }
  }
  const item = Description.describeTranslator(toolkit, { engine: 'd3dmetal' });
  for (const [folder, cpu] of [['aarch64', ARM64], ['x86_64', X64]]) {
    const engineRoot = path.join(root, folder), wine = path.join(engineRoot, 'lib/wine');
    const install = { engineRoot, executablePath: put(path.join(engineRoot, 'bin/wine'), image({ cpu, fileType: 2 })),
      serverPath: put(path.join(engineRoot, 'bin/wineserver'), image({ cpu, fileType: 2 })) };
    put(path.join(engineRoot, 'share/wine/nls/c_932.nls'), 'locale');
    put(path.join(wine, folder + '-unix/wine'), image({ cpu, fileType: 2 }));
    put(path.join(wine, folder + '-unix/ntdll.so'), image({ cpu }));
    for (const name of ['ntdll', 'apisetschema'])
      put(path.join(wine, folder + '-windows', name + '.dll'), cpu === ARM64 ? hybrid(0xaa64) : importing([]).bytes);
    const layout = wineLayout(install);
    const check = (files, guest) => Binary.compatibility({ ...item, files }, { layout, modules: {} }, { executableArchitecture: guest });
    const checked = check(item.files, 'x64');
    assert.equal(checked.compatible, true, checked.reason);
    assert.equal(checked.files.length, 4);
    assert.ok(checked.files.every(file => file.relative.startsWith(folder + '-')));
    assert.equal(check(item.files.slice().reverse(), 'x64').files.every(file => file.relative.startsWith(folder + '-')), true);
    assert.equal(check(item.files, 'i386').compatible, false);
    const hybridOnly = item.files.filter(file => file.architecture === 'arm64x');
    assert.equal(check(hybridOnly, 'arm64').compatible, cpu === ARM64);
    assert.equal(check(hybridOnly, 'x64').compatible, cpu === ARM64);
    const translatorPlan = { layout, components: { 'd3d-renderer': { used: item }, 'vulkan-driver': {} },
      compatibility: { [item.id]: checked } };
    const translatorView = await Files.prepareTranslatorFiles(translatorPlan, { layout, userDataDir: path.join(root, 'views') });
    const source = { id: 'sample', nativeLibraries: () => ({ libraries: [], frameworks: [] }) };
    const view = await Graphics.prepareGraphicsView({ source, install, translatorPlan, translatorView, viewRoot: path.join(root, 'view-' + folder) });
    assert.deepEqual(view.dllOverrides.sort(), ['d3d11=b', 'dxgi=b']);
    for (const file of checked.files) assert.equal(fs.realpathSync(path.join(view.dllRoot, file.relative)), file.path);
    const opposite = cpu === ARM64 ? 'x86_64' : 'aarch64';
    const wrong = { ...translatorView, links: { [`lib/wine/${folder}-windows/dxgi.dll`]: path.join(toolkit, opposite + '-windows/dxgi.dll') } };
    await assert.rejects(Graphics.prepareGraphicsView({ source, install, translatorPlan, translatorView: wrong,
      viewRoot: path.join(root, 'wrong-' + folder) }), /does not match its Windows architecture/);
  }
});

test('ARM64X and ARM64EC share DXGI dependencies and the same Wine placement directory', t => {
  const Pairing = require('../src/core/runtime-resolution/translator-pairing');
  const Plan = require('../src/core/runtime-resolution/translator-plan');
  const { root } = fixture(t, 'd3d11.dll', hybrid(0xaa64));
  fs.writeFileSync(path.join(root, 'd3d10.dll'), hybrid(0xaa64));
  fs.writeFileSync(path.join(root, 'dxgi.dll'), hybrid(0x8664, false, ['companion.dll']));
  fs.writeFileSync(path.join(root, 'companion.dll'), hybrid(0xaa64));
  fs.writeFileSync(path.join(root, 'shared.dll'), hybrid(0xa641));
  const primary = Description.describeTranslator(root, { engine: 'dxmt' });
  assert.equal(Pairing.completeSets(primary).files.length, 5);
  const other = fixture(t, 'd3d9.dll', hybrid(0xa641));
  fs.writeFileSync(path.join(other.root, 'shared.dll'), hybrid(0xaa64));
  const older = Description.describeTranslator(other.root, { engine: 'd9vk' });
  const choices = [primary, older];
  const plan = selections => Plan.resolveApiRoles(Plan.resolvePlan({ runtime: 'sikarugir', choices }), { choices, selections });
  const selected = plan({ d3d11: primary.id });
  assert.equal(selected.pairingError, undefined);
  assert.deepEqual(selected.dxgiBinding.files.map(file => path.basename(file.path)).sort(), ['companion.dll', 'dxgi.dll']);
  const mixed = plan({ d3d11: primary.id, d3d9: older.id });
  assert.equal(mixed.components.d3d9.reasonCode, 'shared-physical-binding');
  assert.equal(mixed.components.d3d11.reasonCode, 'shared-physical-binding');
  assert.equal(mixed.placements.filter(item => path.basename(item.file.path) === 'shared.dll').length, 0);
});
