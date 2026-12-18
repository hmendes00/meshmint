import {readFile,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

export const spriteDigest=b=>createHash('sha256').update(b).digest('hex');
const signature=v=>spriteDigest(JSON.stringify(v));
const files=['command.mjs','recolor.mjs','incremental.mjs','trim.mjs','camera.mjs','../atlas/png.mjs','../capture/command.mjs','../capture/page.mjs','../capture/mask.mjs','../dist/ink-sprite.js','../dist/character-art.js','../dist/vendor/render/build/three.module.js','../dist/vendor/render/build/three.core.js',...['loaders/GLTFLoader.js','environments/RoomEnvironment.js','utils/SkeletonUtils.js','utils/BufferGeometryUtils.js'].map(f=>'../dist/vendor/render/examples/jsm/'+f)];
async function localFile(path,max){
 const info=await lstat(path);
 if(!info.isFile()||info.size>max)throw Error('Not a bounded ordinary cache file.');
 return readFile(path);
}
export async function incrementalSprites({plan,sourceSHA256,reuseFrom}){
 // A full GLB digest is conservative by design: animation changes can move
 // unkeyed parts via hierarchy, bounds, skins, materials, and shared accessors.
 let browser;
 try{browser=execFileSync(process.env.MESHMINT_CHROME??'chromium',['--version'],{encoding:'utf8',timeout:4000,maxBuffer:4096,stdio:['ignore','pipe','ignore']}).trim();}
 catch{browser=null;}
 const tools=await Promise.all(files.map(f=>readFile(new URL(f,import.meta.url)).then(spriteDigest)));
 const {clips,...shared}=plan;
 const base=signature({shared,tools,node:process.version,zlib:process.versions.zlib,browser,os:process.platform,arch:process.arch,sourceSHA256});
 const report={reused:[],rendered:[],...(browser?{}:{cacheDisabled:'Could not identify Chromium version.'})}, receipt=Object.create(null);
 let prior,previous;
 if(browser&&reuseFrom!==undefined){
  try{
   prior=resolve(reuseFrom);
   if(!(await lstat(prior)).isDirectory())throw Error('Not an ordinary output directory.');
   previous=JSON.parse(await localFile(join(prior,'sprite-build.json'),128*1024));
   if(previous.format!=='meshmint.sprite-build.v1')throw Error('Unknown cache format.');
   previous.manifest=JSON.parse(await localFile(join(prior,'sprite-sheet.json'),512*1024));
  }catch{previous=undefined;report.cacheMiss='Previous build receipt or manifest missing or invalid.';}
 }
 const key=clip=>signature([base,clip]);
 return {
  report,receipt,
  async hit(clip){
   if(!previous||!Object.hasOwn(previous.clips??{},clip.id)||!Object.hasOwn(previous.manifest.clips??{},clip.id))return;
   const old=previous.clips[clip.id],entry=previous.manifest.clips[clip.id];
   if(!old||!entry||old.key!==key(clip)||old.metadata!==signature(entry)||entry.image!==clip.id+'.png')return;
   try{
    const png=await localFile(join(prior,entry.image),20*1024*1024);
    if(png.length!==entry.bytes||spriteDigest(png)!==entry.sha256)return;
    report.reused.push(clip.id);
    return {png,entry};
   }catch{return;}
  },
  finish(clip,entry,reused){
   if(!reused)report.rendered.push(clip.id);
   receipt[clip.id]={key:key(clip),metadata:signature(entry)};
  },
  build(){return {format:'meshmint.sprite-build.v1',clips:receipt,...report};}
 };
}
