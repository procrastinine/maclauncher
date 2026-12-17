// Copyright (c) MacLauncher contributors. MIT license.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
const spec=require('./model.json'),Writable=require('../../../writable-input');
const {withRuntimeMutation}=require('../../../../../core/coordinated-runtime-managers');
const {downloadApproved}=require('../../../runtime/tool-install'),Upstream=require('../../../runtime/upstream');
const {runDownloadTask}=require('../../../runtime/download-manager');
const descriptor={managerId:spec.managerId,version:spec.version,label:spec.label,sourceUrl:spec.sourceUrl,downloadBytes:spec.archiveBytes};
const Releases=require('./model-catalog');
function directory(userDataDir,version=spec.version){if(!path.isAbsolute(userDataDir||''))throw Error('Launcher data directory is unavailable.');if(!Releases.validVersion(version))throw Error('Choose a valid FSR model version.');return path.join(userDataDir,'runtimes',spec.managerId,version);}
function readDirectory(root,version){try{for(const directory of [root,path.join(root,'build'),path.join(root,'build/fsr412_model')]){const stat=fs.lstatSync(directory);if(!stat.isDirectory()||stat.isSymbolicLink())return null;}const receipt=path.join(root,'runtime.json'),stat=fs.lstatSync(receipt);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>1024*1024)return null;const record=JSON.parse(fs.readFileSync(receipt,'utf8'));
 if(!Releases.validVersion(record.version)||version&&record.version!==version||!record.sourceSpec&&record.archiveSha256!==spec.archiveSha256||record.sourceSpec&&(!Releases.validEntry(record.sourceSpec)||record.sourceSpec.version!==record.version||record.sourceSpec.archiveSha256!==record.archiveSha256)||record.preparation!==1||!Array.isArray(record.profiles)||!record.profiles.includes('int8-lite')||record.profiles.some(p=>!['int8-lite','int8-lite-lossy'].includes(p)))return null;
 for(const name of ['initializers-lite.bin','initializers-lite-ultraperformance.bin']){const stat=fs.lstatSync(path.join(root,'build/fsr412_model',name));if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==27392)return null;}
 const architectures=new Set();for(const helper of record.helpers||[]){if(!['bin/dxc','lib/libdxcompiler.dylib'].includes(helper.path))return null;const file=path.join(root,'tools',helper.path),stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())return null;const data=fs.readFileSync(file);if(data.length!==helper.bytes||sha(data)!==helper.sha256)return null;for(const cpu of require('../../../runtime/local-native').readMachOArchitectures(file,{allowLibrary:helper.path==='lib/libdxcompiler.dylib'}))architectures.add(cpu);}
 return {...descriptor,version:record.version,directory:root,installDir:root,runtimePath:root,sourcePath:root,build:path.join(root,'build'),profiles:record.profiles,helperArchitectures:[...architectures],ready:true};
}catch{return null;}}
function read(userDataDir,version=spec.version){try{const root=directory(userDataDir,version);Writable.assertOwnDirectory(userDataDir,root,{create:false});return readDirectory(root,version);}catch{return null;}}
function listInstalled(userDataDir){try{return fs.readdirSync(path.dirname(directory(userDataDir))).filter(Releases.validVersion).map(version=>read(userDataDir,version)).filter(Boolean).sort((a,b)=>b.version.localeCompare(a.version,undefined,{numeric:true}));}catch{return [];}}
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
// Read the actual imported tree. These are operational limits and path checks,
// independent of a release's file count, file hashes or enclosing directory name.
async function inventory(input){
 const rows=[];let bytes=0;
 async function walk(directory,prefix='',depth=0){
  if(depth>12)throw Error('FSR model data exceeds the directory depth limit.');
  for(const item of await fs.promises.readdir(directory,{withFileTypes:true})){
   if(item.name==='.'||item.name==='..')throw Error('Invalid model data path.');
   const relative=prefix?prefix+'/'+item.name:item.name,file=path.join(directory,item.name),stat=await fs.promises.lstat(file);
   if(stat.isSymbolicLink())throw Error('Model data cannot contain symbolic links.');
   if(stat.isDirectory())await walk(file,relative,depth+1);
   else if(stat.isFile()){
    bytes+=stat.size;if(bytes>256*1024*1024||rows.length>=4096)throw Error('FSR model data exceeds installation limits.');
    rows.push({path:relative,bytes:stat.size});
   }else throw Error('Model data must contain ordinary files and directories.');
  }
 }
 await walk(input);return rows;
}
async function verify(input){
 const rows=await inventory(input);
 // The model packer's ABI consumes two initializer arenas and Metal sources.
 for(const name of ['initializers-lite.bin','initializers-lite-ultraperformance.bin'])if(!rows.some(row=>row.path===name&&row.bytes===27392))throw Error('Choose model data containing the Lite initializer arenas.');
 if(!rows.some(row=>row.path.startsWith('lite-shaders/')&&row.path.endsWith('.metal')))throw Error('The Lite model has no translated Metal shaders.');
 return rows;
}
async function findModel(directory,depth=0){
 if(depth>6)return null;
 try{await fs.promises.access(path.join(directory,'initializers-lite.bin'));await fs.promises.access(path.join(directory,'lite-shaders'));return directory;}catch{}
 for(const entry of await fs.promises.readdir(directory,{withFileTypes:true})){if(entry.isDirectory()){const found=await findModel(path.join(directory,entry.name),depth+1);if(found)return found;}}
 return null;
}
async function execute(executable,args,signal){return new Promise((resolve,reject)=>{const child=spawn(executable,args,{...(signal?{signal}:{}),env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('PYTHON'))),PATH:'/usr/bin:/bin:/usr/sbin:/sbin',PYTHONDONTWRITEBYTECODE:'1',PYTHONNOUSERSITE:'1'},stdio:['ignore','pipe','pipe']});let error='';child.stdout.resume();child.stderr.on('data',b=>{error=(error+b).slice(-8192)});child.on('error',reject);child.on('close',code=>code===0?resolve():reject(Error('FSR 4.1.2 preparation failed: '+error)));});}
async function prepareData(context,input){
 const source=context.sourceSpec||spec;
 const installed=require('./index').inspect(context.root);if(!installed||!installed.profiles.includes('int8-lite'))throw Error('Install the FSR 4 v3.2 provider first.');
 const files=await verify(input);
 const root=directory(context.userDataDir,source.version);Writable.assertOwnDirectory(context.userDataDir,root);
 // The runtime stays in this final directory: prepared provenance paths remain
 // valid after publication. A receipt is written only once all variants exist.
 // Keep a previously usable receipt while preparing additional profiles.
 const model=path.join(root,'build/fsr412_model');await fs.promises.mkdir(model,{recursive:true});
 for(const row of files){const to=path.join(model,row.path);await fs.promises.mkdir(path.dirname(to),{recursive:true});if(path.resolve(input,row.path)!==to)await fs.promises.copyFile(path.join(input,row.path),to);}
 await fs.promises.cp(path.join(installed.directory,'preparation'),path.join(root,'tools'),{recursive:true});
 await fs.promises.cp(path.join(installed.directory,'src'),path.join(root,'src'),{recursive:true});
 const profiles=['int8-lite'];
 const kitTools=path.resolve(input,'../../tools');
 // The kit archive has already passed its catalog digest. Copy only the
 // native decoder and its actual library dependency when that kit supplies them.
 const helpers=[];
 if(context.verifiedArchive)for(const name of ['bin/dxc','lib/libdxcompiler.dylib']){
   const source=path.join(kitTools,name),stat=await fs.promises.lstat(source);
   if(!stat.isFile()||stat.isSymbolicLink()||stat.size>128*1024*1024)throw Error('Invalid native model decoder.');
   const data=await fs.promises.readFile(source),destination=path.join(root,'tools',name);
   await fs.promises.mkdir(path.dirname(destination),{recursive:true});await fs.promises.writeFile(destination,data,{mode:0o755});
   helpers.push({path:name,bytes:data.length,sha256:sha(data)});
 }
 // A local upstream preparation may also carry the separately verified GPL
 // initializer and its conditional/subpixel bias receipt.
 for(const lossy of [path.resolve(input,'../fsr412_lossy'),path.join(root,'build/fsr412_lossy')])try{if(sha(await fs.promises.readFile(path.join(lossy,'initializers-lite-lossy.bin')))==='899dc09a238930f67742165d0c8f741150cc3ec83780198588256aaec655d981'){
   await fs.promises.mkdir(path.join(root,'build/fsr412_lossy'),{recursive:true});
   for(const file of ['initializers-lite-lossy.bin','import.json']){const destination=path.join(root,'build/fsr412_lossy',file);if(path.join(lossy,file)!==destination)await fs.promises.copyFile(path.join(lossy,file),destination);}profiles.push('int8-lite-lossy');break;
 }}catch(error){context.signal?.throwIfAborted();}
 const Python=require('../../../runtime/python'),python=Python.resolveEmbeddedPythonBinary(Python.resolveEmbeddedPythonRoot());if(!python)throw Error('The included Python interpreter is unavailable.');
 if(context.lossyArchive){
   if(!context.verifiedArchive)throw Error('Import the verified upstream release kit to supply the native model decoder.');
   if(sha(await fs.promises.readFile(context.lossyArchive))!==spec.lossy.sha256)throw Error('Lite Lossy source archive identity differs.');
   await execute(python,['-I','-B',path.join(root,'tools/fsr412/fetch_lossy_weights.py'),'--root',root,'--archive',context.lossyArchive],context.signal);
   if(!profiles.includes('int8-lite-lossy'))profiles.push('int8-lite-lossy');
 }
 if(installed.profiles.includes('int8-lite-rg'))profiles.push('int8-lite-rg');
 await execute(python,['-I','-B',path.join(root,'tools/prepare-model.py'),root,installed.directory,...profiles],context.signal);
 Writable.atomicWrite(path.join(root,'runtime.json'),JSON.stringify({version:source.version,archiveSha256:source.archiveSha256,sourceSpec:source,preparation:1,profiles,files,helpers}),{root:context.userDataDir});return read(context.userDataDir,source.version);
}
async function importRuntime(context={}){const source=context.sourceSpec||spec;if(!Releases.validEntry(source))throw Error('Choose an available FSR model source.');const input=fs.realpathSync(context.runtimePath),root=directory(context.userDataDir,source.version);if(input===root||input.startsWith(root+path.sep))throw Error('Choose model data outside its managed storage.');
 return withRuntimeMutation({...descriptor,version:source.version,sourcePath:input},async()=>{
  if(fs.statSync(input).isDirectory()){const model=await findModel(input);if(model)return prepareData(source.archiveSha256?context:{...context,sourceSpec:spec},model);throw Error('Choose the upstream model data directory or release zip.');}
  const archiveBytes=await fs.promises.readFile(input),observed=sha(archiveBytes),expected=Upstream.readDigest(source.digest);if(source.archiveSha256&&observed!==source.archiveSha256||expected&&crypto.createHash(expected.algorithm).update(archiveBytes).digest('hex')!==expected.value)throw Error('The FSR model archive differs from the selected release.');
  const selectedSource={...source,archiveSha256:observed};
  const scratch=path.join(root,'.import-'+crypto.randomUUID());Writable.assertOwnDirectory(context.userDataDir,scratch);
  try{await require('../../../runtime/safe-archive').extractArchive(input,scratch,context.signal);const model=await findModel(scratch);if(!model)throw Error('The upstream archive has no usable Lite model data.');return await prepareData({...context,sourceSpec:selectedSource,verifiedArchive:true},model);}
  finally{await fs.promises.rm(scratch,{recursive:true,force:true});}
 },{userDataDir:context.userDataDir});}
async function downloadArchive(source,file,signal,onProgress){
 const limit=new AbortController(),bounded=signal?AbortSignal.any([signal,limit.signal]):limit.signal;let oversized=false;
 await Upstream.download(Upstream.listedFile({filename:source.filename,url:source.url,bytes:source.bytes,sha256:source.sha256,digest:source.digest}),file,{signal:bounded,onProgress:progress=>{if(progress.downloaded>256*1024*1024||progress.total>256*1024*1024){oversized=true;limit.abort();}onProgress?.(progress);}}).catch(error=>{if(oversized&&!signal?.aborted)throw Error('The FSR model download exceeds its declared size.');throw error;});
 const stat=await fs.promises.stat(file),data=await fs.promises.readFile(file),observed=sha(data),expected=Upstream.readDigest(source.digest);if(source.bytes&&stat.size!==source.bytes||source.sha256&&observed!==source.sha256||expected&&crypto.createHash(expected.algorithm).update(data).digest('hex')!==expected.value)throw Error('The FSR model download differs from its pinned release.');
 return {bytes:stat.size,sha256:observed};
}
async function install(context={}){
 const source=context.sourceSpec||spec;if(!Releases.validEntry(source))throw Error('Choose an available FSR model source.');
 const current=read(context.userDataDir,source.version),needsLossy=context.fsr4Profile==='int8-lite-lossy';
 if(current&&context.fsr4Profile==='int8-lite-rg'&&!current.profiles.includes('int8-lite-rg'))return prepareReducedGrid(context,current);
 if(current&&(!needsLossy||current.profiles.includes('int8-lite-lossy')))return current;
 if(!await downloadApproved(context,{...descriptor,version:source.version,downloadBytes:source.archiveBytes+(needsLossy?spec.lossy.archiveBytes:0),message:'Download FSR 4.1.2 model data?',detail:'Downloads the selected release and prepares its compatible Lite model data in the launcher profile.',requiresDownload:true,kind:'tool',confirmLabel:'Download and Continue'}))return null;
 return runDownloadTask(context.downloads,{...descriptor,version:source.version,kind:'download',dedupeKey:'fsr4-models:'+context.userDataDir+':'+source.version},async task=>{
  const root=directory(context.userDataDir,source.version);Writable.assertOwnDirectory(context.userDataDir,root);const file=path.join(root,'.release-'+crypto.randomUUID()+'.zip');
  const signal=context.signal&&task.signal?AbortSignal.any([context.signal,task.signal]):context.signal||task.signal;
  let lossyArchive;
  try{
    if(needsLossy){const extension=path.extname(new URL(spec.lossy.url).pathname);lossyArchive=path.join(root,'.lite-lossy-'+crypto.randomUUID()+extension);await downloadArchive({filename:'fsr4-lite-lossy'+extension,url:spec.lossy.url,bytes:spec.lossy.archiveBytes,sha256:spec.lossy.sha256},lossyArchive,signal);}
    const fetched=await downloadArchive({filename:path.basename(new URL(source.url).pathname),url:source.url,bytes:source.archiveBytes,sha256:source.archiveSha256,digest:source.digest},file,signal,task.onProgress);
    // Import uses the same bounded verification as a local release archive.
    const temporary=path.join(path.dirname(root),'.release-'+crypto.randomUUID()+'.zip');await fs.promises.rename(file,temporary);
    try{return await importRuntime({...context,sourceSpec:{...source,archiveSha256:fetched.sha256},signal,lossyArchive,runtimePath:temporary});}finally{await fs.promises.rm(temporary,{force:true});}
  }finally{await fs.promises.rm(file,{force:true});if(lossyArchive)await fs.promises.rm(lossyArchive,{force:true});}
 },{onProgress:context.onProgress});
}
// Lite RG needs only its heads from Lite data prepared by an earlier provider.
async function prepareReducedGrid(context,current){
 const installed=require('./index').inspect(context.root);if(!installed?.profiles.includes('int8-lite-rg'))throw Error('The installed FSR 4 provider does not contain the Lite RG profile.');
 const root=current.directory;Writable.assertOwnDirectory(context.userDataDir,root);
 return withRuntimeMutation({...descriptor,version:current.version,sourcePath:root},async()=>{
 await fs.promises.cp(path.join(installed.directory,'preparation'),path.join(root,'tools'),{recursive:true});
 const Python=require('../../../runtime/python'),python=Python.resolveEmbeddedPythonBinary(Python.resolveEmbeddedPythonRoot());if(!python)throw Error('The included Python interpreter is unavailable.');
 await execute(python,['-I','-B',path.join(root,'tools/prepare-model.py'),root,installed.directory,'int8-lite-rg'],context.signal);
 const file=path.join(root,'runtime.json'),receipt=JSON.parse(fs.readFileSync(file,'utf8'));receipt.profiles=[...receipt.profiles.filter(id=>id!=='int8-lite-rg'),'int8-lite-rg'];
 Writable.atomicWrite(file,JSON.stringify(receipt),{root:context.userDataDir});return read(context.userDataDir,current.version);
 });
}
function environment(userDataDir,profile,version){const current=path.isAbsolute(version||'')?readDirectory(version):read(userDataDir,version);if(!current?.profiles.includes(profile))throw Error('Download or import the selected FSR 4.1.2 model data.');return {FSR4_MODEL_ROOT:current.directory,FSR4_MODEL_BUILD_DIR:current.build};}
function inspectCustom(runtimePath){const current=readDirectory(runtimePath);if(!current)throw Error('Choose a prepared FSR 4 model directory with compatible initializer arenas.');return current;}
module.exports={descriptor,directory,read,readDirectory,listInstalled,verify,importRuntime,install,environment,inspectCustom,downloadArchive};
