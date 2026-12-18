import {AuditInputError,coverageLine,boundsOf,iou,materialTextures,readGlbModel,silhouettes,type AuditFinding,type Box,type GlbModel,type SilhouetteView} from './audit.js';
import {outcome,type Unchecked} from './outcome.js';
import type {V3} from './types.js';

/**
 * What changed between two GLBs, however they were made: nodes (added, removed, renamed, moved, reparented),
 * per-node bounds, triangle counts and geometry, materials and their assignment, extras (sockets, colliders),
 * animations, skins, and the silhouette from front, side, top and iso. Declare the changes you meant with allow;
 * everything else is an UNEXPECTED_CHANGE error, so "nothing else changed" is checked, not assumed.
 *
 * allow tokens: all; a category (nodes, transforms, geometry, triangles, materials, extras, animations, skins,
 * silhouette); node:<name> (that node and everything under it; * matches any characters); material:<name>;
 * animation:<name>; or a change code such as NODE_MOVED.
 */
export type DiffOptions={allow?:string[];
 /** Meters a bound or translation may move, and the rotation/scale slack, before it counts as a change. Default 0.0005. */
 tolerance?:number;
 /** Compare silhouettes. Default true. */
 silhouettes?:boolean;
 /** Minimum silhouette overlap (IoU) per view before it counts as a change. Default 0.995. */
 minIoU?:number;
 resources?:Record<string,Uint8Array>;
};
export type DiffCategory='nodes'|'transforms'|'geometry'|'triangles'|'materials'|'extras'|'animations'|'skins'|'silhouette';
export type DiffChange={code:string;category:DiffCategory;where:Record<string,string>;message:string;before?:unknown;after?:unknown;allowed:boolean;allowWith:string};
type Side={triangles:number;nodes:number;materials:number;animations:number;bounds:{min:V3;max:V3;size:V3}|null};
export type DiffReport=ReturnType<typeof outcome>&{warnings:AuditFinding[];changes:DiffChange[];summary:{before:Side;after:Side};
 /** One line for people: what was found, and what was not verified. */
 coverage:string;
 silhouettes?:{view:string;iou:number;changedPixels:number}[]};

const CATEGORIES:DiffCategory[]=['nodes','transforms','geometry','triangles','materials','extras','animations','skins','silhouette'];
const CODES=['NODE_ADDED','NODE_REMOVED','NODE_RENAMED','NODE_PARENT_CHANGED','NODE_MOVED','NODE_BOUNDS_CHANGED','NODE_TRIANGLES_CHANGED','NODE_GEOMETRY_CHANGED',
 'NODE_MATERIAL_CHANGED','NODE_EXTRAS_CHANGED','MATERIAL_ADDED','MATERIAL_REMOVED','MATERIAL_CHANGED','ANIMATION_ADDED','ANIMATION_REMOVED','ANIMATION_CHANGED','SKIN_CHANGED','SILHOUETTE_CHANGED'];
const r4=(x:number)=>Math.round(x*1e4)/1e4;
const v3r=(v:readonly number[])=>[r4(v[0]),r4(v[1]),r4(v[2])] as V3;
const glob=(p:string)=>new RegExp('^'+p.split('*').map(s=>s.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*')+'$');
const stable=(v:unknown):string=>v===undefined?'':Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable((v as any)[k])).join(',')+'}':JSON.stringify(v);
function hash(values:Iterable<number>,seed=2166136261){
 let h=seed>>>0;
 for(const x of values){const s=Number.isFinite(x)?Math.round(x*1e5):0;h=Math.imul(h^(s&0xffff),16777619)>>>0;h=Math.imul(h^(s>>>16&0xffff),16777619)>>>0;}
 return h.toString(16);
}
const hex=(f:number[]|undefined)=>{
 if(!f)return '#ffffff';
 const s=(x:number)=>Math.round(255*(x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055)).toString(16).padStart(2,'0');
 return '#'+f.slice(0,3).map(x=>s(Math.min(1,Math.max(0,x)))).join('')+(f[3]!==undefined&&f[3]!==1?' alpha '+r4(f[3]):'');
};

type NodeInfo={key:string;name:string;path:string;parent:string;world:number[];mesh?:string;triangles:number;bounds:Box|null;materials:string[];extras:string;marker:string};
function describe(m:GlbModel){
 const g=m.g,arr=(k:string):any[]=>Array.isArray(g[k])?g[k]:[];
 const imageHash=(i:number)=>{const b=m.image(i);return b?hash(b):'external:'+i;};
 const matKeys=arr('materials').map((x:any,i:number)=>typeof x?.name==='string'&&x.name&&arr('materials').filter((y:any)=>y?.name===x.name).length===1?x.name:'material #'+i);
 const materials=new Map<string,any>();
 arr('materials').forEach((x:any,i:number)=>{
  const copy=structuredClone(x??{});delete copy.name;
  const slots:Record<string,string>={};
  for(const t of materialTextures(x)){const tx=arr('textures')[t.texture],src=[tx?.source,...Object.values(tx?.extensions??{}).map((e:any)=>e?.source)].find(Number.isInteger);slots[t.slot]=src===undefined?'none':imageHash(src)+(tx?.sampler!==undefined?'/'+stable(arr('samplers')[tx.sampler]):'');}
  const strip=(o:any)=>{if(o&&typeof o==='object')for(const k of Object.keys(o)){if(/texture$/i.test(k)&&o[k]&&typeof o[k]==='object')o[k]={...o[k],index:undefined};else strip(o[k]);}};
  strip(copy);
  materials.set(matKeys[i],{props:copy,slots,color:hex(x?.pbrMetallicRoughness?.baseColorFactor)});
 });
 const meshHash=new Map<number,string>();
 const mh=(mi:number)=>{
  if(meshHash.has(mi))return meshHash.get(mi)!;
  let h='';
  for(const p of arr('meshes')[mi]?.primitives??[]){
   const P=p.attributes?.POSITION===undefined?undefined:m.accessor(p.attributes.POSITION),I=p.indices===undefined?undefined:m.accessor(p.indices);
   h+=hash(P?.data??[])+':'+hash(I?.data??[])+':'+(p.mode??4)+';';
  }
  meshHash.set(mi,h);return h;
 };
 const nodes=new Map<string,NodeInfo>();
 for(const id of m.sceneNodes){
  const n=m.nodes[id],draws=m.draws.filter(d=>d.node===id);
  nodes.set(n.key,{key:n.key,name:n.name,path:n.path,parent:n.parent>=0?m.nodes[n.parent].key:'',world:n.world,...(n.mesh!==undefined?{mesh:mh(n.mesh)}:{}),
   triangles:draws.reduce((s,d)=>s+d.triangles,0),bounds:boundsOf(draws),
   materials:n.mesh===undefined?[]:(arr('meshes')[n.mesh]?.primitives??[]).map((p:any)=>Number.isInteger(p.material)?matKeys[p.material]??'missing':'default'),
   extras:stable(arr('nodes')[id]?.extras),marker:n.marker});
 }
 const animations=new Map<string,{duration:number;targets:string;data:string}>();
 arr('animations').forEach((a:any,i:number)=>{
  const key=typeof a?.name==='string'&&a.name?a.name:'animation #'+i;let lo=Infinity,hi=-Infinity,data='';
  for(const s of a?.samplers??[]){const I=m.accessor(s?.input),O=m.accessor(s?.output);if(I){lo=Math.min(lo,I.data[0]);hi=Math.max(hi,I.data[I.count-1]);}data+=hash(I?.data??[])+hash(O?.data??[])+(s?.interpolation??'')+';';}
  const targets=(a?.channels??[]).map((c:any)=>(m.nodes[c?.target?.node]?.key??'?')+'.'+c?.target?.path).sort().join(',');
  animations.set(key,{duration:Number.isFinite(hi-lo)?r4(hi-lo):0,targets,data});
 });
 const skins=new Map<string,string[]>();
 arr('skins').forEach((s:any,i:number)=>skins.set(typeof s?.name==='string'&&s.name?s.name:'skin #'+i,(s?.joints??[]).map((j:number)=>m.nodes[j]?.key??'?')));
 const body=m.draws.filter(d=>m.nodes[d.node].render&&m.nodes[d.node].level===0);
 return {nodes,materials,animations,skins,body,model:m};
}

/** Compare two GLBs. ok is false when any change is not covered by allow, or either file is unreadable. */
export function diffGlb(before:Uint8Array,after:Uint8Array,options:DiffOptions={}):DiffReport{
 const o=options;
 if(o===null||typeof o!=='object'||Array.isArray(o))throw new AuditInputError('$options','Expected an options object.');
 for(const k of Object.keys(o))if(!['allow','tolerance','silhouettes','minIoU','resources'].includes(k))throw new AuditInputError('$options.'+k,'Unknown option. Use allow, tolerance, silhouettes, minIoU or resources.');
 if(o.tolerance!==undefined&&!(Number.isFinite(o.tolerance)&&o.tolerance>=0&&o.tolerance<=1))throw new AuditInputError('$options.tolerance','Use meters from 0 to 1.');
 if(o.minIoU!==undefined&&!(Number.isFinite(o.minIoU)&&o.minIoU>=0&&o.minIoU<=1))throw new AuditInputError('$options.minIoU','Use a number from 0 to 1.');
 const allow=o.allow??[];
 if(!Array.isArray(allow)||allow.some(a=>typeof a!=='string'))throw new AuditInputError('$options.allow','Use a list of allow tokens.');
 const cats=new Set<string>(),codes=new Set<string>(),nodePats:RegExp[]=[],matPats:RegExp[]=[],animPats:RegExp[]=[];
 allow.forEach((a,i)=>{
  const m=a.match(/^(node|material|animation):(.+)$/);
  if(a==='all')CATEGORIES.forEach(c=>cats.add(c));
  else if((CATEGORIES as string[]).includes(a))cats.add(a);
  else if(CODES.includes(a))codes.add(a);
  else if(m)(m[1]==='node'?nodePats:m[1]==='material'?matPats:animPats).push(glob(m[2]));
  else throw new AuditInputError('$options.allow.'+i,'Unknown allow token "'+a+'". Use all, '+CATEGORIES.join(', ')+', node:<name>, material:<name>, animation:<name>, or a change code ('+CODES.join(', ')+').');
 });
 const tol=o.tolerance??0.0005,findings:AuditFinding[]=[],checked:string[]=[],unchecked:Unchecked[]=[];
 const read=(b:Uint8Array,label:string)=>{
  const m=readGlbModel(b,o.resources);
  if(!('g' in m)){findings.push({...m,path:'$'+label,message:label+': '+m.message});return undefined;}
  for(const f of m.findings)if(f.severity==='error')findings.push({...f,path:'$'+label+'.'+f.path.replace(/^\$/,''),message:label+': '+f.message});
  unchecked.push(...m.unchecked.map(u=>({...u,area:label+':'+u.area})));
  return describe(m);
 };
 const A=read(before,'before'),B=read(after,'after');
 const side=(d:ReturnType<typeof describe>|undefined):Side=>{const b=d&&boundsOf(d.body);return {triangles:d?d.body.reduce((s,x)=>s+x.triangles,0):0,nodes:d?.nodes.size??0,materials:d?.materials.size??0,animations:d?.animations.size??0,
  bounds:b?{min:v3r(b.min),max:v3r(b.max),size:v3r([0,1,2].map(k=>b.max[k]-b.min[k]))}:null};};
 const summary={before:side(A),after:side(B)};
 const NOT_JUDGED=[
  {area:'allowed-changes',reason:'Changes covered by allow pass without being judged: whether they are the changes the task asked for, and look right, is not checked.',enable:'Preview the revised asset and compare it with the request.'},
  {area:'asset-checks',reason:'Diff only compares the two files; it does not audit the revised one (scale, pivot, normals, budgets, colliders, LODs, skin weights).',enable:'Also run audit on the revised file.'},
 ];
 const counts=(f:AuditFinding[])=>{const e=f.filter(x=>x.severity==='error').length;return {errors:e,warnings:f.length-e};};
 if(!A||!B){unchecked.push(...NOT_JUDGED);return {...outcome({ok:false,checked,unchecked,warnings:findings}),warnings:findings,changes:[],summary,coverage:coverageLine(counts(findings),unchecked)};}
 const changes:DiffChange[]=[];
 const pathMatch=(path:string|undefined)=>!!path&&path.split('/').some(seg=>nodePats.some(p=>p.test(seg)));
 const push=(code:string,category:DiffCategory,where:Record<string,string>,message:string,before?:unknown,after?:unknown,paths:string[]=[])=>{
  const allowWith=where.node?'node:'+where.node:where.material?'material:'+where.material:where.animation?'animation:'+where.animation:category;
  const allowed=cats.has(category)||codes.has(code)||
   (code==='NODE_GEOMETRY_CHANGED'&&cats.has('triangles'))||(category==='silhouette'&&cats.has('geometry'))||
   paths.some(pathMatch)||(!!where.material&&where.material.split(' -> ').some(n=>matPats.some(p=>p.test(n))))||(!!where.animation&&animPats.some(p=>p.test(where.animation)));
  changes.push({code,category,where,message,...(before!==undefined?{before}:{}),...(after!==undefined?{after}:{}),allowed,allowWith});
 };
 // Nodes: matched by key; a removed and an added node with the same mesh data and place is a rename.
 checked.push('nodes','transforms','geometry','materials','extras','animations','skins');
 const removed=[...A.nodes.values()].filter(n=>!B.nodes.has(n.key)),added=[...B.nodes.values()].filter(n=>!A.nodes.has(n.key));
 const sameWorld=(a:number[],b:number[])=>a.every((x,i)=>Math.abs(x-b[i])<=tol);
 const renamed=new Map<string,string>();
 for(const r of removed){const m=added.find(x=>!renamed.has(x.key)&&![...renamed.values()].includes(x.key)&&x.mesh===r.mesh&&sameWorld(x.world,r.world)&&x.extras===r.extras);if(m)renamed.set(m.key,r.key);}
 const back=new Map([...renamed].map(([a,b])=>[b,a]));
 const fmtBox=(b:Box|null)=>b?{min:v3r(b.min),max:v3r(b.max)}:null;
 for(const r of removed)if(!back.has(r.key))push('NODE_REMOVED','nodes',{node:r.key},'Node "'+r.key+'"'+(r.marker?' ('+r.marker+')':'')+(r.triangles?' with '+r.triangles+' triangles':'')+' was removed.',r.path,undefined,[r.path]);
 for(const a of added)if(!renamed.has(a.key))push('NODE_ADDED','nodes',{node:a.key},'Node "'+a.key+'"'+(a.marker?' ('+a.marker+')':'')+(a.triangles?' with '+a.triangles+' triangles':'')+' was added.',undefined,a.path,[a.path]);
 for(const [to,from] of renamed)push('NODE_RENAMED','nodes',{node:from+' -> '+to},'Node "'+from+'" was renamed "'+to+'". Code and engine settings that find it by name lose it.',from,to,[A.nodes.get(from)!.path,B.nodes.get(to)!.path]);
 const pairs:[NodeInfo,NodeInfo][]=[...A.nodes.values()].filter(n=>B.nodes.has(n.key)).map(n=>[n,B.nodes.get(n.key)!]);
 for(const [to,from] of renamed)pairs.push([A.nodes.get(from)!,B.nodes.get(to)!]);
 for(const [a,b] of pairs){
  const where={node:b.key},paths=[a.path,b.path],label=(b.marker?b.marker+' ':'')+'"'+b.key+'"';
  const parentA=back.get(a.parent)??a.parent;
  if(parentA!==b.parent&&!(renamed.get(b.parent)===a.parent))push('NODE_PARENT_CHANGED','nodes',where,'Node '+label+' moved from parent "'+a.parent+'" to "'+b.parent+'".',a.parent,b.parent,paths);
  const moved=!sameWorld(a.world,b.world);
  if(moved){
   const t=(w:number[])=>v3r([w[12],w[13],w[14]]);
   push('NODE_MOVED','transforms',where,'Node '+label+' moved: world translation '+t(a.world).join(', ')+' -> '+t(b.world).join(', ')+(a.world.slice(0,12).every((x,i)=>Math.abs(x-b.world[i])<=tol)?'':' (rotation or scale changed too)')+'.',
    {translation:t(a.world),bounds:fmtBox(a.bounds)},{translation:t(b.world),bounds:fmtBox(b.bounds)},paths);
  }
  if(a.triangles!==b.triangles)push('NODE_TRIANGLES_CHANGED','triangles',where,'Node '+label+' has '+b.triangles+' triangles; it had '+a.triangles+'.',a.triangles,b.triangles,paths);
  const boxMoved=(a.bounds===null)!==(b.bounds===null)||!!a.bounds&&!!b.bounds&&[0,1,2].some(k=>Math.abs(a.bounds!.min[k]-b.bounds!.min[k])>tol||Math.abs(a.bounds!.max[k]-b.bounds!.max[k])>tol);
  if(boxMoved&&!(moved&&a.mesh===b.mesh)){
   const d=a.bounds&&b.bounds?[0,1,2].map(k=>Math.max(Math.abs(a.bounds!.min[k]-b.bounds!.min[k]),Math.abs(a.bounds!.max[k]-b.bounds!.max[k]))):[0,0,0];
   push('NODE_BOUNDS_CHANGED','geometry',where,'Node '+label+'\'s bounds changed by up to '+r4(Math.max(...d))+' m (x '+r4(d[0])+', y '+r4(d[1])+', z '+r4(d[2])+').',fmtBox(a.bounds),fmtBox(b.bounds),paths);
  }else if(a.mesh!==b.mesh&&a.triangles===b.triangles)push('NODE_GEOMETRY_CHANGED','geometry',where,'Node '+label+'\'s vertices or triangles changed inside the same bounds and triangle count.',undefined,undefined,paths);
  if(a.materials.join('|')!==b.materials.join('|'))push('NODE_MATERIAL_CHANGED','materials',{node:b.key,material:[...new Set([...a.materials,...b.materials])].join(' -> ')},'Node '+label+' uses materials ['+b.materials.join(', ')+']; it used ['+a.materials.join(', ')+'].',a.materials,b.materials,paths);
  if(a.extras!==b.extras)push('NODE_EXTRAS_CHANGED','extras',where,'Node '+label+'\'s extras (sockets, colliders, custom data) changed.',a.extras?JSON.parse(a.extras):null,b.extras?JSON.parse(b.extras):null,paths);
 }
 // Materials.
 for(const [k,a] of A.materials){
  const b=B.materials.get(k);
  if(!b){push('MATERIAL_REMOVED','materials',{material:k},'Material "'+k+'" ('+a.color+') was removed.');continue;}
  const diff:string[]=[];
  if(a.color!==b.color)diff.push('base color '+a.color+' -> '+b.color);
  const keys=new Set([...Object.keys(a.props),...Object.keys(b.props)]);
  for(const key of keys)if(stable(a.props[key])!==stable(b.props[key])){
   if(key==='pbrMetallicRoughness'){for(const s of new Set([...Object.keys(a.props[key]??{}),...Object.keys(b.props[key]??{})]))if(s!=='baseColorFactor'&&stable(a.props[key]?.[s])!==stable(b.props[key]?.[s]))diff.push(s+' '+stable(a.props[key]?.[s])+' -> '+stable(b.props[key]?.[s]));}
   else diff.push(key+' '+(stable(a.props[key])||'unset')+' -> '+(stable(b.props[key])||'unset'));
  }
  for(const s of new Set([...Object.keys(a.slots),...Object.keys(b.slots)]))if(a.slots[s]!==b.slots[s])diff.push(s+(a.slots[s]===undefined?' added':b.slots[s]===undefined?' removed':' image changed'));
  if(diff.length)push('MATERIAL_CHANGED','materials',{material:k},'Material "'+k+'" changed: '+diff.join('; ')+'.',a.color,b.color);
 }
 for(const [k,b] of B.materials)if(!A.materials.has(k))push('MATERIAL_ADDED','materials',{material:k},'Material "'+k+'" ('+b.color+') was added.');
 // Animations and skins.
 for(const [k,a] of A.animations){
  const b=B.animations.get(k);
  if(!b){push('ANIMATION_REMOVED','animations',{animation:k},'Clip "'+k+'" was removed; code that plays it by name breaks.');continue;}
  const d:string[]=[];
  if(a.duration!==b.duration)d.push('duration '+a.duration+' s -> '+b.duration+' s');
  if(a.targets!==b.targets)d.push('animated channels differ');
  else if(a.data!==b.data)d.push('keyframes differ');
  if(d.length)push('ANIMATION_CHANGED','animations',{animation:k},'Clip "'+k+'" changed: '+d.join('; ')+'.',a.duration,b.duration);
 }
 for(const k of B.animations.keys())if(!A.animations.has(k))push('ANIMATION_ADDED','animations',{animation:k},'Clip "'+k+'" was added.');
 for(const [k,a] of A.skins){
  const b=B.skins.get(k);
  if(!b||a.join('|')!==b.join('|'))push('SKIN_CHANGED','skins',{skin:k},b?'Skin "'+k+'" joints changed ('+a.length+' -> '+b.length+'); animations made for the old skeleton may not fit.':'Skin "'+k+'" was removed.',a.length,b?.length);
 }
 for(const k of B.skins.keys())if(!A.skins.has(k))push('SKIN_CHANGED','skins',{skin:k},'Skin "'+k+'" was added.',undefined,B.skins.get(k)!.length);
 // Silhouettes without the nodes allowed to change.
 let sil:DiffReport['silhouettes'];
 if(o.silhouettes===false||A.model.compressed||B.model.compressed)unchecked.push({area:'silhouette',reason:o.silhouettes===false?'silhouettes: false.':'Geometry is compressed.'});
 else{
  checked.push('silhouette');
  const keep=(d:ReturnType<typeof describe>)=>d.body.filter(x=>!pathMatch(d.model.nodes[x.node].path));
  const da=keep(A),db=keep(B),ba=boundsOf(da),bb=boundsOf(db);
  if(ba||bb){
   const box:Box={min:[0,1,2].map(k=>Math.min(ba?.min[k]??Infinity,bb?.min[k]??Infinity)) as unknown as V3,max:[0,1,2].map(k=>Math.max(ba?.max[k]??-Infinity,bb?.max[k]??-Infinity)) as unknown as V3};
   const views:SilhouetteView[]=[{id:'front',yaw:0,elevation:0},{id:'side',yaw:90,elevation:0},{id:'top',yaw:0,elevation:90},{id:'iso',yaw:45,elevation:35.264}];
   const ma=silhouettes(da,box,views,128),mb=silhouettes(db,box,views,128),min=o.minIoU??0.995;
   unchecked.push({area:'silhouette-detail',reason:'Silhouettes are compared at 128 px from front, side, top and iso (one pixel is about '+r4(Math.hypot(...[0,1,2].map(k=>box.max[k]-box.min[k]))*1.05/128)+' m here), with IoU '+min+' per view. Smaller outline changes, and changes hidden inside the outline from all four views, are caught only by the per-node bounds and geometry checks.'});
   sil=views.map((v,i)=>{let c=0;for(let k=0;k<ma[i].length;k++)if(ma[i][k]!==mb[i][k])c++;return {view:v.id,iou:r4(iou(ma[i],mb[i])),changedPixels:c};});
   const worse=sil.filter(s=>s.iou<min);
   if(worse.length)push('SILHOUETTE_CHANGED','silhouette',{view:worse.map(s=>s.view).join(',')},'The silhouette'+(nodePats.length?' without the allowed nodes':'')+' changed: '+worse.map(s=>s.view+' IoU '+s.iou+' ('+s.changedPixels+' of 16384 px)').join(', ')+'.',
    undefined,worse.map(s=>s.iou));
  }
 }
 for(const c of changes)if(!c.allowed)findings.push({code:'UNEXPECTED_CHANGE',severity:'error',path:'$changes.'+changes.indexOf(c),message:c.code+': '+c.message,
  fix:'Revert it if it was not meant to change; if it was, declare it with --allow '+c.allowWith+(c.allowWith!==c.category?' (or '+c.category+')':'')+'.',where:{change:c.code,...c.where}});
 const errors=findings.filter(f=>f.severity==='error').length;
 unchecked.push(...NOT_JUDGED);
 return {...outcome({ok:errors===0,checked,unchecked,warnings:findings}),warnings:findings,changes,summary,coverage:coverageLine(counts(findings),unchecked),...(sil?{silhouettes:sil}:{})};
}
