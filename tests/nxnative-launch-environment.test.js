const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const Prepare = require('../src/modules/nxnative/prepare');

test('current nxnative upscaler keys pass through launch validation as a bounded scalar', t => {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'nxnative-launch-env-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const prepared=path.join(root,'prepared'),sourceRoot=path.join(root,'original'),host=path.join(root,'host');
  fs.mkdirSync(prepared);fs.mkdirSync(sourceRoot);fs.writeFileSync(host,'synthetic host');
  const elf=path.join(prepared,'game.elf'),file=path.join(prepared,'launch.json');fs.writeFileSync(elf,'synthetic game');
  const launch={schemaVersion:1,command:host,args:[elf],cwd:prepared,env:{NXNATIVE_UPSCALER_KEYS:'fsr2,xess'}};
  const runtime={root,host},context={userDataDir:root,runtimeSettings:{}},entry={gameId:'fixture'};
  const validate=()=>{fs.writeFileSync(file,JSON.stringify(launch));return Prepare.validateLaunch(file,prepared,runtime,{sourceRoot},entry,context);};
  for(const managed of [false,true]) {
    runtime.managed=managed;
    for(const value of ['','fsr2,xess']) {
      launch.env.NXNATIVE_UPSCALER_KEYS=value;
      assert.equal(validate().env.NXNATIVE_UPSCALER_KEYS,value);
    }
    for(const value of [null,7,{},'x\0y','x'.repeat(16385)]) {
      launch.env.NXNATIVE_UPSCALER_KEYS=value;
      assert.throws(validate,/environment is invalid/);
    }
  }
});

test('nxnative path variables stay in the prepared, runtime and source folders, and written paths in the prepared folder', t => {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'nxnative-launch-paths-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const [runtimeRoot,prepared,sourceRoot,outside]=['runtime','prepared','original','outside'].map(name=>path.join(root,name));
  for(const directory of [runtimeRoot,prepared,sourceRoot,outside]) fs.mkdirSync(directory);
  const host=path.join(runtimeRoot,'host'),elf=path.join(prepared,'game.elf'),file=path.join(prepared,'launch.json');
  fs.writeFileSync(host,'synthetic host');fs.writeFileSync(elf,'synthetic game');
  const launch={schemaVersion:1,command:host,args:[elf],cwd:prepared,env:{}};
  const runtime={root:runtimeRoot,host,managed:false},context={userDataDir:path.join(root,'profile'),runtimeSettings:{}},entry={gameId:'fixture'};
  const validate=(key,value)=>{launch.env={[key]:value};fs.writeFileSync(file,JSON.stringify(launch));return Prepare.validateLaunch(file,prepared,runtime,{sourceRoot},entry,context).env[key];};
  for(const key of ['DM_PROGRAMS','DM_PSO_PAIRS','DM_NXNATIVE_PROFILE']) {
    for(const value of [path.join(prepared,'run','programs.tsv'),path.join(runtimeRoot,'pairs.tsv'),path.join(sourceRoot,'pairs.tsv')]) assert.equal(validate(key,value),value);
    for(const value of [path.join(outside,'pairs.tsv'),'run/programs.tsv']) assert.throws(()=>validate(key,value),/escapes/);
  }
  for(const key of ['DM_OBSOLETE','DM_JIT_CAPTURE','DM_NVN_MISSING_KEYS']) {
    assert.equal(validate(key,path.join(prepared,'run','written')),path.join(prepared,'run','written'));
    for(const value of [path.join(runtimeRoot,'written'),path.join(sourceRoot,'written'),path.join(outside,'written')]) assert.throws(()=>validate(key,value),/escapes/);
  }
});
