import {readFile,stat,writeFile,mkdir,realpath} from 'node:fs/promises';
import {dirname,resolve,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {RecipeError} from '../dist/index.js';
import {paintDimensions,paintFrame} from '../dist/paint.js';
import {decodePng,encodePng} from '../atlas/png.mjs';

const fail=(path,message)=>{throw new RecipeError([{path,message,code:'PAINT',severity:'error'}]);};
const safe=(p)=>typeof p==='string'&&p.length<240&&!p.startsWith('/')&&!p.includes('\\')&&!p.includes(':')&&!p.split('/').includes('..')&&/[.]png$/i.test(p);
export async function paintCommand(file,out){
 const raw=JSON.parse(await readFile(file,'utf8'));
 if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('$paint','Expected paint configuration.');
 const {rasters,...spec}=raw;
 if(!rasters||typeof rasters!=='object'||Array.isArray(rasters)||Object.keys(rasters).length>20)fail('$paint.rasters','Use up to 20 named relative PNG paths.');
 const {width,height}=paintDimensions(spec.width,spec.height);
 const layers=new Map(),files=new Map(),dir=await realpath(dirname(resolve(file)));
 let decodedBytes=0;
 for(const [id,relative] of Object.entries(rasters)){
  if(!safe(relative))fail('$paint.rasters.'+id,'Use a relative PNG within the settings directory.');
  const at='$paint.rasters.'+id;
  let path;
  try{path=await realpath(resolve(dir,relative));}
  catch(e){if(e?.code==='ENOENT')fail(at,'PNG not found: '+relative+'.');throw e;}
  if(!path.startsWith(dir+sep))fail(at,'PNG must resolve within the settings directory.');
  if(!files.has(path)){
   const s=await stat(path);
   if(!s.isFile()||s.size>40*1024*1024)fail(at,'Use a PNG file of at most 40 MiB.');
   decodedBytes+=width*height*4;
   if(decodedBytes>256*1024*1024)fail(at,'Decoded raster inputs exceed 256 MiB. Reuse rasters or split this paint job.');
   files.set(path,undefined);
  }
  layers.set(id,path);
 }
 for(const [id,path] of layers){
  if(!files.get(path)){
   const at='$paint.rasters.'+id,bytes=await readFile(path);
   if(bytes.length<24||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)
    fail(at,'PNG dimensions must match the '+width+'×'+height+' frame.');
   try{files.set(path,decodePng(bytes));}catch(e){fail(at,e instanceof Error?e.message:'Could not decode PNG.');}
  }
  layers.set(id,files.get(path));
 }
 const bitmap=paintFrame(spec,layers),encoded=encodePng(bitmap);
 const report={...(spec.background==='transparent'?{background:'transparent'}:{}),width:bitmap.width,height:bitmap.height,operations:spec.ops.length,rasters:[...layers.keys()],
  sha256:createHash('sha256').update(encoded).digest('hex')};
 await mkdir(out);
 await writeFile(resolve(out,'paint.png'),encoded,{flag:'wx'});
 await writeFile(resolve(out,'paint-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 return report;
}
