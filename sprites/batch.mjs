import {readFile,mkdir,mkdtemp,rename,rm,writeFile,lstat,realpath} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {spriteSheet} from './command.mjs';
const id=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v)&&!/^(con|aux|nul|prn|com[0-9]|lpt[0-9])$/.test(v);
function fail(path,message){throw Object.assign(Error(message),{diagnostics:[{code:'SPRITE_BATCH',path,message,severity:'error'}]});}
async function json(path){
 const s=await lstat(path);if(!s.isFile()||s.size>128*1024)fail('$spriteBatch','Use a normal JSON file up to 128 KiB.');
 return JSON.parse(await readFile(path,'utf8'));
}
export async function spriteBatch(settingsPath,out,{reuseFrom}={}){
 try{await lstat(out);fail('$spriteBatch.output','Choose a fresh output directory; existing files are untouched.');}
 catch(e){if(e.code!=='ENOENT')throw e;}
 const root=await realpath(dirname(resolve(settingsPath)));
 async function local(p,suffix,field){
  if(typeof p!=='string'||p.length>240||isAbsolute(p)||p.includes('\\')||p.includes(':')||p.split('/').includes('..')||!p.endsWith(suffix))
   fail(field,'Use a local relative '+suffix+' file.');
  const f=await realpath(resolve(root,p)),r=relative(root,f);
  if(isAbsolute(r)||r==='..'||r.startsWith('..'+sep)||!(await lstat(f)).isFile())fail(field,'File must resolve inside the plan folder.');
  return f;
 }
 const settings=await json(settingsPath),seen=new Set();
 if(!settings||Object.keys(settings).some(k=>k!=='actors')||!Array.isArray(settings.actors)||!settings.actors.length||settings.actors.length>32)
  fail('$spriteBatch.actors','Supply 1–32 named actors.');
 const actors=[];
 for(const [i,a] of settings.actors.entries()){
  const p='$spriteBatch.actors.'+i;
  if(!a||typeof a!=='object'||Object.keys(a).some(k=>!['id','asset','plan'].includes(k))||!id(a.id)||seen.has(a.id))
   fail(p,'Use unique portable id, asset and plan.');
  seen.add(a.id);
  actors.push({id:a.id,asset:await local(a.asset,'.glb',p+'.asset'),plan:await json(await local(a.plan,'.json',p+'.plan'))});
 }
 const stage=await mkdtemp(join(dirname(resolve(out)),'.sprite-batch-'));
 const report={format:'meshmint.sprite-batch.v1',actors:Object.create(null),reusedClips:0,renderedClips:0};
 try{
  for(const a of actors){
   let res;
   try{res=await spriteSheet(a.asset,a.plan,join(stage,a.id),{incremental:true,reuseFrom:reuseFrom===undefined?undefined:join(reuseFrom,a.id)});}
   catch(e){if(e.diagnostics)for(const d of e.diagnostics)d.actor=a.id;throw e;}
   report.actors[a.id]={atlas:a.id+'/sprite-sheet.json',...res.incremental};
   report.reusedClips+=res.incremental.reused.length;
   report.renderedClips+=res.incremental.rendered.length;
  }
  await mkdir(out);
  for(const a of actors)await rename(join(stage,a.id),join(out,a.id));
  await writeFile(join(out,'sprite-batch.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  return report;
 }finally{await rm(stage,{recursive:true,force:true});}
}
