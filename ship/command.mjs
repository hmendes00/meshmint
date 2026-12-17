import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,readFile,rmdir,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {decodePng,encodePng} from '../atlas/png.mjs';
import {preflightShip,shipBuild,ShipError} from '../dist/index.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const version=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version;
const emitJson=x=>JSON.stringify(x,null,2)+'\n';
const PACK=['model.glb','recipe.json','ship-report.json'];
const fail=(stage,code,path,message,hint)=>{throw new ShipError(stage,[{code,path,message,...(hint?{hint}:{}),severity:'error'}]);};
const mkFileDiagnostic=(kind,e)=>({code:e?.code==='ENOENT'?'FILE_NOT_FOUND':'INVALID_JSON',path:kind==='recipe'?'$recipeFile':'$planFile',
 message:e?.code==='ENOENT'?'File not found.':e.message, hint:e?.code==='ENOENT'?'Check the path relative to your current working directory.':'Use readable JSON without comments or trailing commas.',severity:'error'});
async function input(recipeFile,planFile){
 const readJson=async f=>{
  const s=await lstat(f);
  if(!(s.isFile()||s.isSymbolicLink()))throw Error('Expected a JSON file.');
  // Open once, inspect the resolved descriptor, then read. Inputs are explicit user paths.
  const fdr=await open(f,constants.O_RDONLY|constants.O_NONBLOCK);
  try{const v=await fdr.stat();if(!v.isFile()||v.size>64*1024*1024)throw Error('Use a JSON file smaller than 64 MiB.');
   return JSON.parse(await fdr.readFile('utf8'));
  }finally{await fdr.close();}
 };
 const results=await Promise.allSettled([readJson(recipeFile),readJson(planFile)]);
 const bad=results.flatMap((r,i)=>r.status==='rejected'?[mkFileDiagnostic(i?'plan':'recipe',r.reason)]:[]);
 if(bad.length)throw new ShipError('input',bad);
 return results.map(x=>x.value);
}
async function readOwned(path,max){
 let f;
 try{
  f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const s=await f.stat();if(!s.isFile()||s.size>max)throw Error('Not a bounded regular file.');
  return await f.readFile();
 }finally{if(f)await f.close();}
}
async function reuse(out,fingerprint){
 let status;
 try{status=await lstat(out);}catch(e){if(e.code==='ENOENT')return undefined;throw e;}
 if(!status.isDirectory()||status.isSymbolicLink())fail('pack','OUTPUT_EXISTS','$output','The output path is not an ordinary directory.','Use a fresh directory name.');
 let receipt,files;
 try{
  receipt=JSON.parse(await readOwned(join(out,'ship-receipt.json'),8192));
  if(receipt.format!==1||receipt.fingerprint!==fingerprint)throw Error('Different source, plan or version.');
  files=await Promise.all(PACK.map(k=>readOwned(join(out,k),64*1024*1024)));
  if(PACK.some((k,i)=>hash(files[i])!==receipt.files?.[k]))throw Error('Pack digest mismatch.');
 }catch{
  fail('pack','OUTPUT_EXISTS','$output','Output is a different, incomplete or modified pack. Nothing was overwritten.','Use a new output directory for a changed build.');
 }
 return {ok:true,output:out,reused:true,report:JSON.parse(files[2])};
}
export async function shipCommand(recipeFile,planFile,out,check=false){
 const [recipe,plan]=await input(recipeFile,planFile),verify=preflightShip(recipe,plan);
 if(!verify.ok)throw new ShipError('preflight',verify.diagnostics);
 if(check)return {ok:true,stage:'preflight',diagnostics:[],note:'Schema and common mistakes checked; run ship to solve and export.'};
 const path=resolve(out),fingerprint=hash(JSON.stringify([version,recipe,plan]));
 const existing=await reuse(path,fingerprint);
 if(existing)return existing;
 const result=await shipBuild(recipe,plan,{decode:bytes=>decodePng(Buffer.from(bytes)),encode:encodePng});
 // Compilation, constraints and budgets are complete before creating the directory.
 try{await mkdir(path);}catch(e){
  if(e.code==='EEXIST')return await reuse(path,fingerprint)??fail('pack','OUTPUT_EXISTS','$output','Another writer reserved the directory.');
  fail('pack','OUTPUT_CREATE','$output',e.message,'Create the containing directory first, or choose a writable location.');
 }
 const files=[result.glb,emitJson(result.recipe),emitJson(result.report)],created=[];
 const write=async (name,data)=>{
  const file=join(path,name),fd=await open(file,'wx');created.push(file);
  try{await fd.writeFile(data);}finally{await fd.close();}
 };
 try{
  for(let i=0;i<files.length;i++)await write(PACK[i],files[i]);
  // The seal is last. We never cache or treat a half-published directory as complete.
  await write('ship-receipt.json',emitJson({format:1,version,fingerprint,files:Object.fromEntries(PACK.map((k,i)=>[k,hash(files[i])]))}));
 }catch(e){
  for(const p of created.reverse())await unlink(p).catch(()=>{});
  await rmdir(path).catch(()=>{});
  fail('pack','OUTPUT_WRITE','$output',e.message,'Use a writable empty location. A preexisting artifact was not changed.');
 }
 return {ok:true,output:path,reused:false,report:result.report};
}
