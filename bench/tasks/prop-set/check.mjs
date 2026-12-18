import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {buildFile,check,glbTriangles,boundsOf,list,readJSON} from '../../lib.mjs';
const linear=hex=>[1,3,5].map(i=>{const c=parseInt(hex.slice(i,i+2),16)/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;});
// Delivered without MeshMint, a prop is a GLB: its palette is its materials (each named after a brief
// entry, with that color as glTF's linear baseColorFactor; no textures or vertex colors) and its name is its scene's.
const plainPalette=(json,palette)=>json.materials?.length>0&&!json.textures?.length&&
 json.materials.every(m=>palette[m.name]&&linear(palette[m.name]).every((c,k)=>Math.abs((m.pbrMetallicRoughness?.baseColorFactor??[1,1,1])[k]-c)<=0.002))&&
 json.meshes.every(m=>m.primitives.every(p=>p.material!==undefined&&p.attributes.COLOR_0===undefined));
async function prop(path,via,brief){
 if(via!=='none'){const r=await buildFile(path);return r.error?r:{...glbTriangles(r.asset.glb),name:r.recipe.name,palette:JSON.stringify(Object.entries(r.recipe.palette??{}).sort())===JSON.stringify(Object.entries(brief.palette).sort())};}
 try{const g=glbTriangles(await readFile(path));return {...g,name:g.json.scenes?.[g.json.scene??0]?.name,palette:plainPalette(g.json,brief.palette)};}
 catch(e){return {error:e.message};}
}
export async function grade(dir,start,{via}={}){
 const brief=await readJSON(join(start,'brief.json'));
 const files=(await list(join(dir,'out/props'))).filter(f=>f.endsWith(via==='none'?'.glb':'.json'));
 const problems={build:[],palette:[],finishes:[],budget:[],size:[],ground:[]},names=new Map(),shapes=new Map();
 for(const f of files){
  const r=await prop(join(dir,'out/props',f),via,brief);
  if(r.error){problems.build.push(f+': '+r.error.slice(0,120));continue;}
  if(!r.palette)problems.palette.push(f);
  const {json,tris}=r,b=boundsOf(tris);
  if(new Set(tris.map(t=>t.material)).size<2||json.materials.length<2)problems.finishes.push(f);
  if(tris.length>brief.maxTrianglesEach)problems.budget.push(f+' ('+tris.length+')');
  if(b.size.some(s=>s>brief.maxSize+1e-6))problems.size.push(f);
  if(Math.abs(b.min[1])>0.001)problems.ground.push(f+' (min Y '+b.min[1].toFixed(3)+')');
  names.set(r.name,[...(names.get(r.name)??[]),f]);
  // Same model = same triangles once placed on the ground and centered, regardless of names or part order.
  const c=[(b.min[0]+b.max[0])/2,b.min[1],(b.min[2]+b.max[2])/2];
  const key=createHash('sha256').update(tris.map(t=>t.v.map(v=>v.map((x,k)=>Math.round((x-c[k])*1e3)).join(',')).sort().join(';')).sort().join('|')).digest('hex');
  shapes.set(key,[...(shapes.get(key)??[]),f]);
 }
 const dupes=[...shapes.values()].filter(v=>v.length>1).map(v=>v.join(' = '));
 const sameName=[...names].filter(([n,v])=>v.length>1||via==='none'&&!n).map(([n,v])=>n||'unnamed: '+v.join(', '));
 const show=(k,label)=>check(k,!problems[k].length,problems[k].length?label+': '+problems[k].slice(0,6).join(', '):undefined);
 return [
  check('count',files.length===brief.count,files.length+(via==='none'?' GLB files':' recipes')),
  show('build','Did not build'),show('palette','Palette differs from the brief'),show('finishes','Uses fewer than two finishes'),
  show('budget','Over the triangle budget'),show('size','Larger than 2 m'),show('ground','Not on the ground'),
  check('distinct-models',!dupes.length,dupes.length?'Same model: '+dupes.slice(0,4).join('; '):undefined),
  check('distinct-names',!sameName.length,sameName.length?'Shared names: '+sameName.join(', '):undefined),
 ];
}
