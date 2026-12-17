const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const Application = require('../src/modules/nxnative/application');
const DockIcon = require('../src/modules/shared/dock-icon');
const GameData = require('../src/modules/shared/game-data');

// Upstream names the extraction's RomFS image (RomFS.img, or an overlay image
// beside it) or its RomFS folder; the Control data sits in the same folder.
test('nxnative reads the game icon beside the RomFS image or folder a prepared launch names', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nxnative-application-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const userDataDir = path.join(root, 'profile'), entry = { gameId: 'fixture' };
  const prepared = path.join(GameData.resolveGameModuleDir(userDataDir, entry.gameId, 'nxnative'), 'prepared', 'input');
  const extraction = path.join(prepared, 'work', 'game'), icon = path.join(extraction, 'icon.jpg');
  fs.mkdirSync(path.join(extraction, 'RomFS'), { recursive: true });
  fs.writeFileSync(icon, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]));
  for (const image of ['RomFS.img', 'RomFS.defaults.img']) fs.writeFileSync(path.join(extraction, image), 'image');
  t.mock.method(DockIcon, 'prepare', async source => source);
  for (const romfs of ['RomFS.img', 'RomFS.defaults.img', 'RomFS'])
    assert.equal(await Application.resolveGameIcon(entry, { userDataDir }, { prepared, env: { DM_ROMFS: path.join(extraction, romfs) } }), icon);
  const outside = path.join(root, 'outside');fs.mkdirSync(outside);fs.copyFileSync(icon, path.join(outside, 'icon.jpg'));
  fs.writeFileSync(path.join(outside, 'RomFS.img'), 'image');
  assert.equal(await Application.resolveGameIcon(entry, { userDataDir }, { prepared, env: { DM_ROMFS: path.join(outside, 'RomFS.img') } }), null);
});
