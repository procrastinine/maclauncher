const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const OpenGL = require('../src/modules/crossover/temporal/opengl/selection');

// A Wine lib folder with the given files, relative to lib/.
function wineLib(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maclauncher-wine-opengl-'));
  for (const file of files) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), 'x'); }
  return { root, layout: { architecture: 'arm64', dllRoot: path.join(root, 'wine'), windows: ['aarch64-windows', 'i386-windows'] } };
}

test('WineMetalGL is found in the MetalSharp Wine layouts before and from 9.0', t => {
  // Before 9.0: the WineMetalGL front sits in lib/winemetalgl, Wine's own opengl32 in lib/wine.
  const before = wineLib(['wine/aarch64-windows/opengl32.dll', 'wine/aarch64-windows/winemetalgl.dll', 'winemetalgl/aarch64-windows/opengl32.dll']);
  // From 9.0: the front is the builtin opengl32 in lib/wine, Wine's own is in lib/wine-opengl.
  const after = wineLib(['wine/aarch64-windows/opengl32.dll', 'wine/aarch64-windows/winemetalgl.dll', 'wine-opengl/aarch64-windows/opengl32.dll']);
  // Wine without WineMetalGL, and a Wine that keeps a second opengl32 without WineMetalGL.
  const plain = wineLib(['wine/aarch64-windows/opengl32.dll']);
  const other = wineLib(['wine/aarch64-windows/opengl32.dll', 'wine-opengl/aarch64-windows/opengl32.dll']);
  t.after(() => { for (const item of [before, after, plain, other]) fs.rmSync(item.root, { recursive: true, force: true }); });
  assert.equal(OpenGL.available(before.layout), true);
  assert.equal(OpenGL.available(after.layout), true);
  assert.equal(OpenGL.available(plain.layout), false);
  assert.equal(OpenGL.available(other.layout), false);
  assert.equal(OpenGL.available({ ...after.layout, architecture: 'x64' }), false);
  assert.equal(OpenGL.select(after.root, { files: [] }, after.layout), null, 'a helper package without an OpenGL declaration selects nothing');
});

test('Wine OpenGL and Zink choices keep the WineMetalGL helper out', t => {
  const after = wineLib(['wine/aarch64-windows/winemetalgl.dll', 'wine-opengl/aarch64-windows/opengl32.dll']);
  t.after(() => fs.rmSync(after.root, { recursive: true, force: true }));
  assert.equal(OpenGL.available(after.layout, { OPENGL_BACKEND: 'wine' }), false);
  assert.equal(OpenGL.available(after.layout, { WINEMETALGL: '0' }), false);
  assert.equal(OpenGL.available(after.layout, { SharpGL_Switch: '1' }), false);
  assert.equal(OpenGL.available(after.layout, { SharpGL_Switch: '0', WINEMETALGL: '1' }), true);
});
