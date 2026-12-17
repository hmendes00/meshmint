import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {buildFile,check,glbTriangles,boundsOf,list,readJSON} from '../../lib.mjs';
export async function grade(dir,start){
 const brief=await readJSON(join(start,'brief.json'));
 const files=(await list(join(dir,'out/props'))).filter(f=>f.endsWith('.json'));
 const problems={build:[],palette:[],finishes:[],budget:[],size:[],ground:[]},names=new Map(),shapes=new Map();
 const want=JSON.stringify(Object.entries(brief.palette).sort());
 for(const f of files){
  const r=await buildFile(join(dir,'out/props',f));
  if(r.error){problems.build.push(f+': '+r.error.slice(0,120));continue;}
  if(JSON.stringify(Object.entries(r.recipe.palette??{}).sort())!==want)problems.palette.push(f);
  const {json,tris}=glbTriangles(r.asset.glb),b=boundsOf(tris);
  if(new Set(tris.map(t=>t.material)).size<2||json.materials.length<2)problems.finishes.push(f);
  if(tris.length>brief.maxTrianglesEach)problems.budget.push(f+' ('+tris.length+')');
  if(b.size.some(s=>s>brief.maxSize+1e-6))problems.size.push(f);
  if(Math.abs(b.min[1])>0.001)problems.ground.push(f+' (min Y '+b.min[1].toFixed(3)+')');
  names.set(r.recipe.name,[...(names.get(r.recipe.name)??[]),f]);
  // Same model = same triangles once placed on the ground and centered, regardless of names or part order.
  const c=[(b.min[0]+b.max[0])/2,b.min[1],(b.min[2]+b.max[2])/2];
  const key=createHash('sha256').update(tris.map(t=>t.v.map(v=>v.map((x,k)=>Math.round((x-c[k])*1e3)).join(',')).sort().join(';')).sort().join('|')).digest('hex');
  shapes.set(key,[...(shapes.get(key)??[]),f]);
 }
 const dupes=[...shapes.values()].filter(v=>v.length>1).map(v=>v.join(' = '));
 const sameName=[...names].filter(([,v])=>v.length>1).map(([n])=>n);
 const show=(k,label)=>check(k,!problems[k].length,problems[k].length?label+': '+problems[k].slice(0,6).join(', '):undefined);
 return [
  check('count',files.length===brief.count,files.length+' recipes'),
  show('build','Did not build'),show('palette','Palette differs from the brief'),show('finishes','Uses fewer than two finishes'),
  show('budget','Over the triangle budget'),show('size','Larger than 2 m'),show('ground','Not on the ground'),
  check('distinct-models',!dupes.length,dupes.length?'Same model: '+dupes.slice(0,4).join('; '):undefined),
  check('distinct-names',!sameName.length,sameName.length?'Shared names: '+sameName.join(', '):undefined),
 ];
}
