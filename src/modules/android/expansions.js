const fs=require("node:fs"),path=require("node:path");
const { copyOriginal } = require("./package-files");
const {withApk,LIMITS}=require("./apk");
const Writable=require("../shared/writable-input");

const standardName = /^(?:main|patch)\.\d+\.(.+)\.obb$/i;
function expansionName(name,packageName,{archive=false}={}){
  const filename=path.posix.basename(name),standard=standardName.exec(filename);
  const parent=/(?:^|\/)Android\/obb\/([^/]+)\//.exec(name);
  if(standard&&standard[1]!==packageName||parent&&parent[1]!==packageName){
    if(archive)throw new Error("An Android expansion file belongs to a different package.");
    return null;
  }
  return filename;
}
async function optionalStat(file){try{return await fs.promises.lstat(file);}catch(error){if(error.code==="ENOENT")return null;throw error;}}

/** Seed expansion storage once. Application downloads and updates remain owned
 * by the application; runtime replacement never restores old expansion bytes. */
async function installExpansions(input,packageName,dataRoot,{archive=false,signal,destination:requestedDestination}={}){
  async function install(entries,copy){
    if(!entries.length)return [];
    const destination=requestedDestination||path.join(dataRoot,"obb");Writable.assertOwnDirectory(dataRoot,destination);
    const names=new Set(),selected=[];let bytes=0;
    for(const entry of entries){
      const name=expansionName(entry.name,packageName,{archive});if(!name)continue;
      const key=name.normalize("NFC").toLowerCase();if(names.has(key))throw new Error("Android expansion filenames collide on macOS.");names.add(key);
      bytes+=entry.bytes;if(bytes>LIMITS.extractedBytes)throw new Error("Android expansion files exceed the supported size.");
      if(entry.linked)throw new Error("Android expansion files must be regular files.");
      selected.push({...entry,name});
    }
    const result=[];
    for(const entry of selected){
      signal?.throwIfAborted();const output=path.join(destination,entry.name),existing=await optionalStat(output);
      if(existing){
        if(!existing.isFile()||existing.isSymbolicLink())throw new Error("Android expansion storage must contain regular files.");
        result.push({name:entry.name,bytes:existing.size,existing:true});continue;
      }
      const temporary=await fs.promises.mkdtemp(path.join(destination,".import-")),staged=path.join(temporary,"expansion");
      try{
        const copied=await copy(entry,staged);signal?.throwIfAborted();
        // link publishes a complete file without replacing an application file
        // that may have appeared while extraction was in flight.
        try{await fs.promises.link(staged,output);result.push({name:entry.name,...copied});}
        catch(error){if(error.code!=="EEXIST")throw error;const current=await optionalStat(output);if(!current?.isFile()||current.isSymbolicLink())throw new Error("Android expansion storage must contain regular files.");result.push({name:entry.name,bytes:current.size,existing:true});}
      }finally{await fs.promises.rm(temporary,{recursive:true,force:true});}
    }
    return result;
  }
  if(archive)return withApk(input,container=>install(container.entries.filter(entry=>/\.obb$/i.test(entry.name)).map(entry=>({name:entry.name,source:entry.name,bytes:entry.uncompressedSize,linked:(entry.externalAttributes>>>16&0xf000)===0xa000})),(entry,output)=>container.copy(entry.source,output,{signal})));
  const stat=await fs.promises.lstat(input),root=stat.isDirectory()?input:path.dirname(input),entries=[];
  for(const directory of [root,path.join(root,"Android","obb",packageName)]){
    const folder=await optionalStat(directory);if(!folder)continue;if(!folder.isDirectory()||folder.isSymbolicLink())throw new Error("Android expansion sources must be regular folders.");
    const contents=await fs.promises.readdir(directory,{withFileTypes:true});
    let shared;
    for(const entry of contents){
      if(!/\.obb$/i.test(entry.name))continue;
      // An unqualified expansion next to unrelated APKs has no game owner.
      // Archives, package-specific folders and dedicated sets are unambiguous.
      if(directory===root && !standardName.test(entry.name)){
        if(shared===undefined){
          const packages=contents.filter(item=>/\.(?:apk|apks|xapk|apkm)$/i.test(item.name));
          const selected=new Set(require("./package-set").directFiles(input).map(file=>path.basename(file)));
          shared=packages.some(item=>!selected.has(item.name));
        }
        if(shared)continue;
      }
      const file=path.join(directory,entry.name),details=await fs.promises.lstat(file);
      entries.push({name:entry.name,source:file,bytes:details.size,linked:!details.isFile()||details.isSymbolicLink()});
    }
  }
  return install(entries,(entry,output)=>copyOriginal(entry.source,output,null,signal,{bytes:entry.bytes}));
}
module.exports={installExpansions};
