import {readFile,realpath,stat} from 'node:fs/promises';
import {dirname,isAbsolute,relative,resolve,sep} from 'node:path';
import {createAtlas,RecipeError} from '../dist/index.js';
import {decodePng,encodePng} from './png.mjs';

const invalid=(path,message)=>new RecipeError([{code:'ATLAS_PNG',path,message,severity:'error'}]);
export async function atlasFromManifest(recipe,file){
 const manifest=JSON.parse(await readFile(file,'utf8'));
 if(!manifest||typeof manifest!=='object'||Array.isArray(manifest)||!manifest.tiles||typeof manifest.tiles!=='object'||Array.isArray(manifest.tiles))
  throw invalid('$atlas.tiles','Map tile IDs to PNG paths relative to the atlas manifest.');
 const {tiles,...options}=manifest,entries=Object.entries(tiles),dir=await realpath(dirname(file));
 if(entries.length<1||entries.length>128)throw invalid('$atlas.tiles','Use 1–128 PNG tiles.');
 const loaded=new Map();let total=0;
 for(const [id,name] of entries){
  const p='$atlas.tiles['+JSON.stringify(id)+']';
  try{
   if(typeof name!=='string'||!name.toLowerCase().endsWith('.png')||isAbsolute(name))throw Error('Use a relative PNG path inside the manifest directory.');
   const path=await realpath(resolve(dir,name)),rel=relative(dir,path);
   if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('Tile path leaves the manifest directory.');
   const st=await stat(path);
   if(!st.isFile()||st.size>16*1024*1024)throw Error('Use a PNG file under 16 MiB.');
   const image=decodePng(await readFile(path));total+=image.rgba.length;
   if(total>128*1024*1024)throw Error('Total decoded tiles exceed 128 MiB. Resize the inputs.');
   loaded.set(id,image);
  }catch(e){throw invalid(p,e?.code==='ENOENT'?'PNG tile not found: '+name:e.message);}
 }
 let png;
 const result=createAtlas(recipe,Object.fromEntries(loaded),options,bitmap=>{
  png=encodePng(bitmap);
  if(png.length>2097152)throw invalid('$atlas.tiles','Generated PNG exceeds the 2 MiB embedded image limit. Resize tiles or simplify artwork.');
  return 'data:image/png;base64,'+png.toString('base64');
 });
 return {...result,png};
}
