import {RecipeError} from './compile.js';
import type {Recipe} from './types.js';

/** Recipe-level simplifications a LOD level may request before triangle collapse. */
export type LODEdits={
 /** Part or group IDs to remove; `*` matches any run of characters. Sockets and colliders cannot be dropped. */
 drop?:readonly string[];
 /** Cap on radial `sides` for cylinder, sphere, lathe, tube, round sweep, loft and branch parts (sphere `rings` scale with it), including scatter, attach and branch tip items and fracture sources. */
 sides?:number;
 /** false removes `bevel` from boxes and extrusions. */
 bevel?:false;
};
type Part=Record<string,unknown>&{id?:string;parts?:Part[]};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'LOD_EDIT',path,message,severity:'error'}])};
const radial=new Set(['cylinder','sphere','lathe','tube']);

/** Apply one level's edits to a copy of the recipe and say what changed. */
export function applyLODEdits(recipe:Recipe,edits:LODEdits,path:string){
 const globs=(edits.drop??[]).map((g,i)=>{
  if(typeof g!=='string'||!g||g.length>100)return fail(path+'.drop.'+i,'Use part ID patterns of 1–100 characters.');
  return {g,used:false,re:new RegExp('^'+g.split('*').map(x=>x.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*')+'$')};
 });
 if(edits.sides!==undefined&&(!Number.isInteger(edits.sides)||edits.sides<3||edits.sides>48))fail(path+'.sides','Use a whole number of sides from 3 to 48.');
 if(edits.bevel!==undefined&&edits.bevel!==false)fail(path+'.bevel','Only false is supported (remove bevels).');
 const dropped:string[]=[],resided:string[]=[],unbeveled:string[]=[];
 const markers=(p:Part):string[]=>[...(p.socket!==undefined||p.collider!==undefined?[p.id??'?']:[]),...(p.parts??[]).flatMap(markers)];
 const walk=(parts:Part[]):Part[]=>parts.flatMap(p=>{
  const hit=typeof p.id==='string'?globs.find(x=>x.re.test(p.id as string)):undefined;
  if(hit){
   hit.used=true;
   const kept=markers(p);
   if(kept.length)return fail(path+'.drop','Dropping '+p.id+' would remove socket or collider '+kept.join(', ')+'. Drop its geometry parts instead.');
   dropped.push(p.id!);return [];
  }
  const q:Part={...p};
  const reside=(x:Part,id:string)=>{
   if(edits.sides!==undefined&&x.shape==='branch'){
    // Branch limbs cap at sides; explicit per-node sides cap too.
    const cap=edits.sides,nodes=x.nodes as Part[]|undefined,over=((x.sides as number|undefined)??8)>cap||((x.minSides as number|undefined)??0)>cap||nodes?.some(n=>((n.sides as number|undefined)??0)>cap);
    if(!over)return x;
    const y:Part={...x,sides:Math.min((x.sides as number|undefined)??8,cap)};
    if(x.minSides!==undefined)y.minSides=Math.min(x.minSides as number,cap);
    if(nodes)y.nodes=nodes.map(n=>n.sides!==undefined&&(n.sides as number)>cap?{...n,sides:cap}:n);
    resided.push(id);return y;
   }
   if(edits.sides===undefined||!(radial.has(x.shape as string)||x.shape==='sweep'&&x.radius!==undefined||x.shape==='loft'))return x;
   const sides=(x.sides as number|undefined)??12;
   if(sides<=edits.sides)return x;
   const y:Part={...x,sides:edits.sides};
   if(x.shape==='sphere')y.rings=Math.max(2,Math.round(((x.rings as number|undefined)??8)*edits.sides/sides));
   resided.push(id);return y;
  };
  Object.assign(q,reside(q,q.id??'?'));
  // Operator items are parts too: cap them the same way.
  for(const [op,key] of [['scatter','item'],['attach','item'],['fracture','source'],['tips','item']] as const){
   const o=q[op] as Record<string,unknown>|undefined,x=o?.[key] as Part|undefined;
   if(x&&typeof x==='object'&&typeof x.shape==='string'){const y=reside(x,(q.id??'?')+'.'+key);if(y!==x)q[op]={...o,[key]:y};}
  }
  if(edits.bevel===false&&q.bevel!==undefined&&(q.shape==='box'||q.shape==='extrude')){delete q.bevel;unbeveled.push(q.id??'?');}
  if(q.parts){
   q.parts=walk(q.parts);
   // A group whose children were all dropped has nothing left to draw.
   if(!q.parts.length){dropped.push(q.id??'?');return [];}
  }
  return [q];
 });
 // A LOD is a derived build, not a revision source: drop knobs, which may bind parts this level removes.
 const {knobs:_knobs,...r}=recipe as Recipe&{components?:Record<string,Part[]>};
 const out={...r,parts:walk(r.parts as unknown as Part[]),
  ...(r.components?{components:Object.fromEntries(Object.entries(r.components).map(([k,v])=>[k,walk(v)]))}:{})} as unknown as Recipe;
 const unused=globs.filter(x=>!x.used).map(x=>x.g);
 return {recipe:out,dropped,resided,unbeveled,unused};
}
