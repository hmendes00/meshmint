import {outlinePath,outlineVertexLimit} from './outline-path.js';
import {resolveKnobs} from './knobs.js';
import {buildEditable,supportsFaceTopology,type ChartFrame} from './editing.js';
import {prepareSkins,type Binding,type Skin} from './skin.js';
import type {GpuInstance} from './instancing.js';
import {clipsOf,type Clip} from './animation.js';
import type {SolidKernel} from './solid.js';
import type {Recipe,PointLightRecipe,Part,FaceEdit,FaceTopology,FaceSurface,UVOptions,V2,V3,Q,Diagnostic,Report,OperatorReport,SolidOperand} from './types.js';
import {sweepMesh,type SweepMesh} from './sweep.js';
import {branchMesh,grownCount,branchNodeLimit,branchTriangleLimit} from './branch.js';
import {loftMesh} from './loft.js';
import {attach,branchTips,fracture,indexFrames,measureAttach,mirrorRotation,operatorOf,scatter,type AttachRecord,type OperatorContext} from './operators.js';
import {GeometryError,bounds,cross,dot,minus,mul,plus,quat,rotate,times,triangles,unit,zero} from './geometry.js';
export type Mesh={ positions:Float32Array; normals:Float32Array; colors?:Float32Array; uvs?:Float32Array; compactUV?:true; uvs2?:Float32Array; tangents?:Float32Array; jointIndices?:Uint8Array; jointWeights?:Float32Array; compactWeights?:true; smooth?:boolean; surface?:'open'; indices:Uint16Array|Uint32Array; material:number; name:string; topology?:FaceTopology; triangleMaterials?:Uint16Array };
export type Mat={name:string;color:string;roughness:number;metallic:number;texture?:number;uvTile?:number;normal?:number;normalScale?:number;orm?:number;occlusionStrength?:number;emissive?:string;emissiveMap?:number;alphaMode?:'OPAQUE'|'MASK'|'BLEND';alphaCutoff?:number;opacity?:number;doubleSided?:boolean};
export type Node={name:string; exportName?:string; translation:V3; rotation:Q; scale:V3; mesh?:number; skin?:number; children:number[]; extras?:object; gpuInstances?:GpuInstance[]};
export type Instance={id:string;mesh:number;world:(v:V3)=>V3};
export type Compiled={recipe:Recipe; nodes:Node[]; roots:number[]; meshes:Mesh[]; materials:Mat[]; images:{name:string;bytes:Uint8Array;nearest?:true}[]; lights?:PointLightRecipe[]; clips:Clip[]; skins:Skin[]; instances:Instance[]; report:Report};
export class RecipeError extends Error{
 constructor(public diagnostics:Diagnostic[]){super(diagnostics.map(d=>d.path+': '+d.message).join('\n'));this.name='RecipeError'}
}
/** An X/Z origin move by ground: true larger than this (meters) is reported as GROUND_SHIFTED. */
export const GROUND_SHIFT_NOTICE=0.01;
const error=(code:string,path:string,message:string):never=>{throw new RecipeError([{code,path,message,severity:'error'}])};
const obj=(v:unknown,p:string):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:error('OBJECT',p,'Expected an object.');
const keys=(x:Record<string,unknown>,allowed:string[],p:string)=>{for(const k of Object.keys(x))if(!allowed.includes(k))error('UNKNOWN_KEY',p+'.'+k,'Unknown key. Allowed: '+allowed.join(', ')+'.')};
const num=(v:unknown,p:string,min=-10000,max=10000):number=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:error('NUMBER',p,'Expected a finite number from '+min+' to '+max+'.');
const txt=(v:unknown,p:string):string=>typeof v==='string'&&v.trim().length>0&&v.length<=100?v:error('TEXT',p,'Expected a non-empty string of up to 100 characters.');
const arr=(v:unknown,p:string,min=1,max=128):unknown[]=>Array.isArray(v)&&v.length>=min&&v.length<=max?v:error('ARRAY',p,`Expected an array with ${min}–${max} items.`);
const vec=(v:unknown,p:string,min=-10000,max=10000):V3=>arr(v,p,3,3).map((n,i)=>num(n,p+'.'+i,min,max)) as unknown as V3;
const xy=(v:unknown,p:string,min?:number):V2=>{const a=arr(v,p,2,2);return [num(a[0],p+'.0',min),num(a[1],p+'.1')]};
const positive=(v:unknown,p:string)=>num(v,p,.0001,10000);
const int=(v:unknown,p:string,min:number,max:number)=>{const n=num(v,p,min,max);return Number.isInteger(n)?n:error('INTEGER',p,'Expected a whole number.')};
const hex=(v:unknown,p:string)=>{const q=txt(v,p);return /^#[a-f0-9]{6}$/i.test(q)?q.toLowerCase():error('COLOR',p,'Use a hex color like #74b682.')};
function uvOptions(value:unknown,path:string):UVOptions{
 const a=obj(value,path);keys(a,['mode','repeat','offset','rotate','region'],path);
 const mode=a.mode;
 if(mode!==undefined&&mode!=='auto'&&mode!=='xy'&&mode!=='xz'&&mode!=='yz'&&mode!=='cylindrical'&&mode!=='face')error('UV',path+'.mode','Choose auto, xy, xz, yz, cylindrical, or face.');
 const pair=(q:unknown,p:string,min:number):V2=>{const [x,y]=arr(q,p,2,2);return [num(x,p+'.0',min,128),num(y,p+'.1',min,128)]};
 const region=a.region===undefined?undefined:arr(a.region,path+'.region',4,4).map((n,i)=>num(n,path+'.region.'+i,0,1)) as unknown as UVOptions['region'];
 if(region&&(region[0]>=region[2]||region[1]>=region[3]))error('UV_ATLAS',path+'.region','Use [u0,v0,u1,v1] with positive width and height.');
 return {...(mode!==undefined?{mode:mode as UVOptions['mode']}:{}),...(a.repeat!==undefined?{repeat:pair(a.repeat,path+'.repeat',.001)}:{}),...(a.offset!==undefined?{offset:pair(a.offset,path+'.offset',-128)}:{}),...(a.rotate!==undefined?{rotate:num(a.rotate,path+'.rotate',-3600,3600)}:{}),...(region?{region}:{})};
}
function atlasCheck(uv:UVOptions|undefined,path:string){
 if(!uv?.region)return;
 if(uv.mode!=='face'||uv.repeat?.some(v=>v!==1)||uv.offset?.some(v=>v!==0)||(uv.rotate??0)%90!==0)
   error('UV_ATLAS',path,'Atlas regions require face projection, quarter-turn rotations, and no repeat or offset.');
}
type Paint={index:number;style:Mat;uv?:UVOptions;frame?:ChartFrame;id?:string};
function surfaceRules(raw:unknown,path:string):Readonly<Record<string,FaceSurface>>|undefined{
 if(raw===undefined)return;
 const data=obj(raw,path),out:Record<string,FaceSurface>=Object.create(null);
 if(Object.keys(data).length>128)error('LIMIT',path,'Use at most 128 face finish selectors.');
 for(const [selector,v] of Object.entries(data)){
  const p=path+'.'+selector;
  if(!selector||selector.length>100||(!/^[a-zA-Z0-9][a-zA-Z0-9_.~/-]*(?:\/\*)?$/.test(selector)&&selector!=='*'))error('SURFACE_SELECTOR',p,'Use an exact face ID, a slash prefix such as front/rim/*, or * for all faces. Other wildcards are not supported.');
  if(typeof v==='string'){out[selector]=txt(v,p);continue;}
  const s=obj(v,p);keys(s,['material','uv'],p);
  if(s.material===undefined&&s.uv===undefined)error('SURFACE',p,'Set material, uv, or both.');
  out[selector]={...(s.material!==undefined?{material:txt(s.material,p+'.material')}:{}),...(s.uv!==undefined?{uv:uvOptions(s.uv,p+'.uv')}:{})};
 }
 return Object.fromEntries(Object.entries(out).sort(([a],[b])=>a<b?-1:a>b?1:0));
}
const table:Record<string,string[]>={box:['size','bevel','faceOps'],cylinder:['radius','height','topRadius','sides'],sphere:['radius','sides','rings'],extrude:['outline','holes','depth','bevel','curveTolerance'],lathe:['profile','sides'],tube:['path','radius','innerRadius','sides','steps'],sweep:['path','curve','steps','closed','profile','holes','radius','innerRadius','sides','twist','taper','caps','up','curveTolerance'],solid:['operation','operands'],mesh:['vertices','faces','faceOps','surface'],
 branch:['nodes','grow','sides','minSides','curve','steps','tipCap','rootCap','maxTriangles'],loft:['path','curve','steps','up','sections','interpolation','divisions','sides','caps','curveTolerance']};
function shape(x:Record<string,unknown>,p:string,id:string,material:string,depth=0,tally={nodes:0}):Part{
 if(++tally.nodes>256)error('LIMIT',p,'A solid assembly can contain at most 256 operand nodes.');
 const f={id,material};
 const amount=x.bevel===undefined?0:num(x.bevel,p+'.bevel',0,10000);
 if(amount>0&&amount<.0001)error('BEVEL',p+'.bevel','Use zero or a bevel of at least 0.0001 m.');
 const bevel=amount?{bevel:amount}:{};
 const name=(v:unknown,q:string)=>{const k=txt(v,q);return /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(k)?k:error('FACE',q,'Use a stable ID made of letters, digits, dots, dashes, or underscores.')};
 const parseEdits=():FaceEdit[]=>x.faceOps===undefined?[]:arr(x.faceOps,p+'.faceOps',0,64).map((v,i)=>{
  const q=p+'.faceOps.'+i,a=obj(v,q);keys(a,['id','face','inset','extrude'],q);
  return {id:name(a.id,q+'.id'),face:txt(a.face,q+'.face'),...(a.inset!==undefined?{inset:num(a.inset,q+'.inset',0,10000)}:{}),...(a.extrude!==undefined?{extrude:num(a.extrude,q+'.extrude')}:{})};
 });
 if(x.shape==='box'){
  const faceOps=parseEdits();
  if(faceOps.length&&amount)error('FACE',p+'.bevel','Named face edits target un-beveled boxes. Use bevel on separate trim parts.');
  return {...f,shape:'box',size:vec(x.size,p+'.size',.0001),...bevel,...(faceOps.length?{faceOps}:{})};
 }
 if(x.shape==='mesh'){
  const surface=x.surface===undefined||x.surface==='closed'?undefined:x.surface==='open'?'open' as const:error('MESH_SURFACE',p+'.surface','Choose "closed" (default: a watertight shell with positive volume) or "open" (cards, leaves, banners, decals).');
  const vertices=arr(x.vertices,p+'.vertices',surface?3:4,4096).map((v,i)=>vec(v,p+'.vertices.'+i));
  const used=new Set<number>(),faces=arr(x.faces,p+'.faces',surface?1:4,2048).map((v,i)=>{
   const q=p+'.faces.'+i,face=obj(v,q);keys(face,['id','vertices'],q);
   const indices=arr(face.vertices,q+'.vertices',3,128).map((v,j)=>int(v,q+'.vertices.'+j,0,vertices.length-1));indices.forEach(k=>used.add(k));
   return {id:name(face.id,q+'.id'),vertices:indices};
  });
  if(used.size!==vertices.length)error('FACE',p+'.vertices','Remove unused vertices from the editable mesh.');
  return {...f,shape:'mesh',vertices,faces,faceOps:parseEdits(),...(surface?{surface}:{})};
 }
 const sides=x.sides===undefined?12:int(x.sides,p+'.sides',3,48);
 if(x.shape==='cylinder')return {...f,shape:'cylinder',radius:positive(x.radius,p+'.radius'),height:positive(x.height,p+'.height'),sides,...(x.topRadius!==undefined?{topRadius:num(x.topRadius,p+'.topRadius',0)}:{})};
 if(x.shape==='tube'){
   const path=arr(x.path,p+'.path',2,64).map((q,i)=>vec(q,p+'.path.'+i));
   const radius=positive(x.radius,p+'.radius'),innerRadius=x.innerRadius===undefined?0:num(x.innerRadius,p+'.innerRadius',0,radius);
   if(innerRadius>0&&radius-innerRadius<.0001)error('TUBE',p+'.innerRadius','Leave at least 0.0001 m wall thickness.');
   const steps=x.steps===undefined?5:int(x.steps,p+'.steps',1,24);
   const count=sides*((innerRadius?4:2)*((path.length-1)*steps)+(innerRadius?4:2));
   if(count>80000)error('LIMIT',p+'.steps','This tube exceeds 80,000 triangles. Reduce sides, steps, or path length.');
   return {...f,shape:'tube',path,radius,innerRadius,sides,steps};
 }
 if(x.shape==='solid'){
  if(depth>=8)error('LIMIT',p+'.operands','Use at most eight nested solid operations.');
  const operation=x.operation==='union'||x.operation==='subtract'||x.operation==='intersection'?x.operation:error('SOLID',p+'.operation','Choose union, subtract, or intersection.');
  const operands=arr(x.operands,p+'.operands',2,24).map((value,i)=>{
   const path=p+'.operands.'+i,o=obj(value,path);
   const kind=typeof o.shape==='string'&&Object.hasOwn(table,o.shape)?o.shape:error('SHAPE',path+'.shape','Specify a supported operand shape.');
   keys(o,['shape','at','rotate','scale',...table[kind]],path);
   const {id:_,material:__,...a}=shape(o,path,id,material,depth+1,tally);
   if(a.shape==='mesh'&&a.surface==='open')error('OPEN_OPERAND',path+'.surface','Boolean operands must be closed solids; an open sheet has no inside to add or cut. Remove surface "open", or place the sheet as its own part beside the solid.');
   return {...a,...(o.at!==undefined?{at:vec(o.at,path+'.at')}:{}),...(o.rotate!==undefined?{rotate:vec(o.rotate,path+'.rotate')}:{}),...(o.scale!==undefined?{scale:vec(o.scale,path+'.scale',.001,100)}:{})};
  });
  return {...f,shape:'solid',operation,operands};
 }
 if(x.shape==='sphere')return {...f,shape:'sphere',radius:positive(x.radius,p+'.radius'),sides,rings:x.rings===undefined?8:int(x.rings,p+'.rings',2,32)};
 const outlineLoop=(tolerance:number)=>(v:unknown,at:string):V2[]=>{
  if(typeof v!=='string')return arr(v,at,3,outlineVertexLimit).map((q,i)=>xy(q,at+'.'+i));
  try{return outlinePath(v,tolerance);}
  catch(e){return error('OUTLINE_PATH',at,`Part ${JSON.stringify(id)}: ${e instanceof Error?e.message:'Invalid outline path.'}`);}
 };
 if(x.shape==='sweep')return sweepShape(x,p,f,outlineLoop);
 if(x.shape==='loft')return loftShape(x,p,f,outlineLoop);
 if(x.shape==='branch')return branchShape(x,p,f);
 if(x.shape==='extrude'){
   const tolerance=x.curveTolerance===undefined?.002:num(x.curveTolerance,p+'.curveTolerance',.00001,100);
   const loop=outlineLoop(tolerance);
   const holes=x.holes===undefined?[]:arr(x.holes,p+'.holes',0,16).map((v,i)=>loop(v,p+'.holes.'+i));
   if(holes.length&&amount)error('BEVEL',p+'.bevel','Beveled extrusions do not yet support holes. Leave the frame unbeveled or bevel separate trim pieces.');
   if(holes.reduce((sum,h)=>sum+h.length,0)>1024)error('LIMIT',p+'.holes','Use at most 1,024 total hole vertices.');
   return {...f,shape:'extrude',outline:loop(x.outline,p+'.outline'),depth:positive(x.depth,p+'.depth'),...(holes.length?{holes}:{}),...bevel};
 }
 if(x.shape==='lathe'){
  const profile=arr(x.profile,p+'.profile',3,80).map((v,i)=>xy(v,p+'.profile.'+i,0));
  if(profile[0][0]!==0||profile.at(-1)![0]!==0||profile.slice(1,-1).some(v=>v[0]<.0001))error('PROFILE',p+'.profile','Start and end on the axis, keep interior radii positive, and list bottom to top.');
  for(let j=1;j<profile.length;j++)if(profile[j][1]<profile[j-1][1]||(profile[j][0]===profile[j-1][0]&&profile[j][1]===profile[j-1][1]))error('PROFILE',p+'.profile.'+j,'List the profile from bottom to top with distinct points. Use a mesh for profiles that return to lower heights.');
  return {...f,shape:'lathe',profile,sides};
 }
 return error('SHAPE',p+'.shape','Choose box, cylinder, sphere, extrude, lathe, tube, sweep, loft, branch, solid, or mesh.');
}
function sweepShape(x:Record<string,unknown>,p:string,f:{id:string;material:string},outlineLoop:(tolerance:number)=>(v:unknown,at:string)=>V2[]):Part{
 const curve=x.curve===undefined?undefined:x.curve==='linear'||x.curve==='catmull-rom'||x.curve==='bezier'?x.curve:error('SWEEP',p+'.curve','Choose linear, catmull-rom (default) or bezier.');
 const path=arr(x.path,p+'.path',2,256).map((q,i)=>vec(q,p+'.path.'+i));
 const steps=x.steps===undefined?undefined:int(x.steps,p+'.steps',1,64);
 const flag=(k:string)=>x[k]===undefined?undefined:typeof x[k]==='boolean'?x[k] as boolean:error('BOOLEAN',p+'.'+k,'Expected true or false.');
 const closed=flag('closed'),caps=flag('caps');
 if(closed&&caps!==undefined)error('SWEEP',p+'.caps','A closed sweep has no ends to cap. Remove caps.');
 if((x.profile===undefined)===(x.radius===undefined))error('SWEEP_PROFILE',p+'.profile','Give a profile outline or a radius (a circle), not both.');
 const tolerance=x.curveTolerance===undefined?undefined:num(x.curveTolerance,p+'.curveTolerance',.00001,100);
 const loop=outlineLoop(tolerance??.002);
 let shape:Record<string,unknown>;
 if(x.profile!==undefined){
  for(const k of ['sides','innerRadius'])if(x[k]!==undefined)error('SWEEP_PROFILE',p+'.'+k,k+' goes with radius. With a profile, draw the outline (and holes) instead.');
  const holes=x.holes===undefined?[]:arr(x.holes,p+'.holes',0,16).map((v,i)=>loop(v,p+'.holes.'+i));
  shape={profile:loop(x.profile,p+'.profile'),...(holes.length?{holes}:{})};
 }else{
  if(x.holes!==undefined)error('SWEEP_PROFILE',p+'.holes','holes go with profile. With radius, use innerRadius for a hollow pipe.');
  const radius=positive(x.radius,p+'.radius'),innerRadius=x.innerRadius===undefined?0:num(x.innerRadius,p+'.innerRadius',0,radius);
  if(innerRadius>0&&radius-innerRadius<.0001)error('SWEEP',p+'.innerRadius','Leave at least 0.0001 m wall thickness.');
  shape={radius,...(innerRadius?{innerRadius}:{}),...(x.sides!==undefined?{sides:int(x.sides,p+'.sides',3,48)}:{})};
 }
 const twist=x.twist===undefined?undefined:num(x.twist,p+'.twist',-36000,36000);
 if(closed&&twist!==undefined&&Math.abs(twist/360-Math.round(twist/360))>1e-9)error('SWEEP_TWIST',p+'.twist','A closed sweep must twist by whole turns (a multiple of 360) so its seam meets.');
 const taper=x.taper===undefined?undefined:arr(x.taper,p+'.taper',2,2).map((v,i)=>num(v,p+'.taper.'+i,.001,100)) as unknown as readonly [number,number];
 if(closed&&taper&&taper[0]!==taper[1])error('SWEEP_TAPER',p+'.taper','A closed sweep has no start or end; use equal taper values.');
 const up=x.up===undefined?undefined:vec(x.up,p+'.up');
 if(up&&Math.hypot(...up)<1e-9)error('SWEEP',p+'.up','Use a nonzero up direction.');
 const n=path.length,mode=curve??'catmull-rom',per=steps??(mode==='linear'?1:8);
 const segments=mode==='bezier'?Math.max(1,Math.floor((closed?n:n-1)/3)):closed?n:n-1;
 const loops=shape.profile?[shape.profile as V2[],...((shape.holes as V2[][]|undefined)??[])]:[[],...(shape.innerRadius?[[]]:[])].map(()=>new Array((shape.sides as number|undefined)??12));
 const points=loops.reduce((a,l)=>a+l.length,0),rings=segments*per+(closed?0:1);
 if(2*(closed?rings:rings-1)*points+2*(points+2*loops.length)>80000)error('LIMIT',p+'.steps','This sweep exceeds 80,000 triangles. Reduce steps, profile points or path length.');
 return {...f,shape:'sweep',path,...(curve?{curve}:{}),...(steps!==undefined?{steps}:{}),...(closed!==undefined?{closed}:{}),...shape,
  ...(twist!==undefined?{twist}:{}),...(taper?{taper}:{}),...(caps!==undefined?{caps}:{}),...(up?{up}:{}),...(tolerance!==undefined?{curveTolerance:tolerance}:{})} as Part;
}
const choice=<T extends string>(v:unknown,p:string,options:readonly T[],code:string):T|undefined=>v===undefined?undefined:options.includes(v as T)?v as T:error(code,p,'Choose '+options.join(' or ')+'.');
function loftShape(x:Record<string,unknown>,p:string,f:{id:string;material:string},outlineLoop:(tolerance:number)=>(v:unknown,at:string)=>V2[]):Part{
 const curve=choice(x.curve,p+'.curve',['linear','catmull-rom','bezier'] as const,'LOFT');
 const path=arr(x.path,p+'.path',2,256).map((q,i)=>vec(q,p+'.path.'+i));
 const steps=x.steps===undefined?undefined:int(x.steps,p+'.steps',1,64);
 const up=x.up===undefined?undefined:vec(x.up,p+'.up');
 if(up&&Math.hypot(...up)<1e-9)error('LOFT',p+'.up','Use a nonzero up direction.');
 const interpolation=choice(x.interpolation,p+'.interpolation',['linear','smooth'] as const,'LOFT');
 const divisions=x.divisions===undefined?undefined:int(x.divisions,p+'.divisions',0,32);
 const sides=x.sides===undefined?undefined:int(x.sides,p+'.sides',3,128);
 if(x.caps!==undefined&&typeof x.caps!=='boolean')error('BOOLEAN',p+'.caps','Expected true or false.');
 const tolerance=x.curveTolerance===undefined?undefined:num(x.curveTolerance,p+'.curveTolerance',.00001,100);
 const loop=outlineLoop(tolerance??.002);
 const sections=arr(x.sections,p+'.sections',2,32).map((v,i)=>{
  const q=p+'.sections.'+i,o=obj(v,q);keys(o,['at','profile','radius','ellipse','rotate','scale'],q);
  const kinds=['profile','radius','ellipse'].filter(k=>o[k]!==undefined);
  if(kinds.length!==1)error('LOFT_SECTION',q,'Give exactly one of profile (an extrude outline), radius (a circle) or ellipse ([x, y] radii).');
  const at=o.at===undefined?undefined:num(o.at,q+'.at',0,1);
  const scale=o.scale===undefined?undefined:typeof o.scale==='number'?num(o.scale,q+'.scale',.001,1000):xy(o.scale,q+'.scale',.001);
  if(Array.isArray(scale)&&scale[1]<.001)error('NUMBER',q+'.scale.1','Expected a finite number from 0.001 to 10000.');
  return {...(at!==undefined?{at}:{}),
   ...(o.profile!==undefined?{profile:loop(o.profile,q+'.profile')}:o.radius!==undefined?{radius:positive(o.radius,q+'.radius')}:{ellipse:[positive((arr(o.ellipse,q+'.ellipse',2,2))[0],q+'.ellipse.0'),positive((o.ellipse as unknown[])[1],q+'.ellipse.1')] as V2}),
   ...(o.rotate!==undefined?{rotate:num(o.rotate,q+'.rotate',-3600,3600)}:{}),...(scale!==undefined?{scale}:{})};
 });
 if(sections.some(q=>q.at!==undefined)&&sections.some(q=>q.at===undefined))error('LOFT_SECTION',p+'.sections','Give at on every section or on none (then they are evenly spaced).');
 return {...f,shape:'loft',path,...(curve?{curve}:{}),...(steps!==undefined?{steps}:{}),...(up?{up}:{}),sections,...(interpolation?{interpolation}:{}),
  ...(divisions!==undefined?{divisions}:{}),...(sides!==undefined?{sides}:{}),...(x.caps!==undefined?{caps:x.caps as boolean}:{}),...(tolerance!==undefined?{curveTolerance:tolerance}:{})} as Part;
}
function branchShape(x:Record<string,unknown>,p:string,f:{id:string;material:string}):Part{
 if((x.nodes===undefined)===(x.grow===undefined))error('BRANCH',p+(x.nodes===undefined?'':'.grow'),x.nodes===undefined?'Give nodes (an explicit graph of points and radii) or grow (seeded growth such as {"depth":3,"splits":2}).':'Give nodes (an explicit graph) or grow (seeded growth), not both.');
 const flag=(v:unknown,q:string)=>v===undefined?undefined:typeof v==='boolean'?v:error('BOOLEAN',q,'Expected true or false.');
 let shape:Record<string,unknown>;
 if(x.nodes!==undefined){
  const ids=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
  const nodes=arr(x.nodes,p+'.nodes',2,branchNodeLimit).map((v,i)=>{
   const q=p+'.nodes.'+i,o=obj(v,q);keys(o,['id','parent','at','radius','base','via','sides'],q);
   if(o.id!==undefined&&(typeof o.id!=='string'||!ids.test(o.id)))error('BRANCH_NODES',q+'.id','Use a node id of letters, digits, dots, dashes or underscores.');
   const parent=o.parent===undefined?undefined:typeof o.parent==='number'?int(o.parent,q+'.parent',0,branchNodeLimit):typeof o.parent==='string'?o.parent:error('BRANCH_NODES',q+'.parent','Name an earlier node by id or index.');
   return {...(o.id!==undefined?{id:o.id as string}:{}),...(parent!==undefined?{parent}:{}),at:vec(o.at,q+'.at'),radius:num(o.radius,q+'.radius',.0005,1000),
    ...(o.base!==undefined?{base:num(o.base,q+'.base',.0005,1000)}:{}),...(o.via!==undefined?{via:arr(o.via,q+'.via',0,8).map((w,j)=>vec(w,q+'.via.'+j))}:{}),
    ...(o.sides!==undefined?{sides:int(o.sides,q+'.sides',3,48)}:{})};
  });
  if(nodes[0].parent!==undefined)error('BRANCH_NODES',p+'.nodes.0.parent','The first node is a root: remove its parent.');
  shape={nodes};
 }else{
  const g=obj(x.grow,p+'.grow'),q=p+'.grow';
  keys(g,['depth','splits','angle','length','radius','lengthFalloff','radiusFalloff','seed','gravity','gnarl','spin','leader','direction'],q);
  const depth=int(g.depth,q+'.depth',0,8),splits=g.splits===undefined?2:int(g.splits,q+'.splits',1,4);
  const made=grownCount(depth,splits);
  if(made>branchNodeLimit)error('BRANCH_LIMIT',q+'.depth',`depth ${depth} with ${splits} splits grows ${made} nodes; the limit is ${branchNodeLimit}. Lower depth or splits.`);
  const opt=(k:string,min:number,max:number)=>g[k]===undefined?{}:{[k]:num(g[k],q+'.'+k,min,max)};
  const direction=g.direction===undefined?undefined:vec(g.direction,q+'.direction');
  if(direction&&Math.hypot(...direction)<1e-9)error('BRANCH_GROW',q+'.direction','Use a nonzero direction.');
  const leader=flag(g.leader,q+'.leader');
  shape={grow:{depth,...(g.splits!==undefined?{splits}:{}),...opt('angle',0,120),...opt('length',.001,1000),...opt('radius',.0005,1000),...opt('lengthFalloff',.2,1.5),...opt('radiusFalloff',.2,1),
   ...(g.seed!==undefined?{seed:int(g.seed,q+'.seed',0,4294967295)}:{}),...opt('gravity',-1,1),...opt('gnarl',0,1),...opt('spin',-360,360),...(leader!==undefined?{leader}:{}),...(direction?{direction}:{})}};
 }
 const sides=x.sides===undefined?undefined:int(x.sides,p+'.sides',3,48),minSides=x.minSides===undefined?undefined:int(x.minSides,p+'.minSides',3,48);
 if(minSides!==undefined&&minSides>(sides??8))error('BRANCH',p+'.minSides',`minSides ${minSides} is above sides ${sides??8}.`);
 const curve=choice(x.curve,p+'.curve',['linear','catmull-rom'] as const,'BRANCH');
 const steps=x.steps===undefined?undefined:int(x.steps,p+'.steps',1,16);
 const tipCap=choice(x.tipCap,p+'.tipCap',['round','flat'] as const,'BRANCH'),rootCap=choice(x.rootCap,p+'.rootCap',['round','flat'] as const,'BRANCH');
 const maxTriangles=x.maxTriangles===undefined?undefined:int(x.maxTriangles,p+'.maxTriangles',1,branchTriangleLimit);
 return {...f,shape:'branch',...shape,...(sides!==undefined?{sides}:{}),...(minSides!==undefined?{minSides}:{}),...(curve?{curve}:{}),...(steps!==undefined?{steps}:{}),
  ...(tipCap?{tipCap}:{}),...(rootCap?{rootCap}:{}),...(maxTriangles!==undefined?{maxTriangles}:{})} as Part;
}
const positions=(mesh:Mesh):V3[]=>{const a:V3[]=[];for(let i=0;i<mesh.positions.length;i+=3)a.push([mesh.positions[i],mesh.positions[i+1],mesh.positions[i+2]]);return a};
const detUV=([a,b,c]:readonly V2[]) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
export function tangentData(pos:number[],uv:number[],norm:number[],idx:number[]):Float32Array{
 const tan:V3[]=Array.from({length:pos.length/3},()=>zero),bit:V3[]=[...tan];
 const p=(i:number):V3=>[pos[3*i],pos[3*i+1],pos[3*i+2]],u=(i:number):V2=>[uv[2*i],uv[2*i+1]];
 for(let j=0;j<idx.length;j+=3){
  const [a,b,c]=idx.slice(j,j+3),[u0,u1,u2]=[u(a),u(b),u(c)], det=detUV([u0,u1,u2]);
  if(Math.abs(det)<1e-12)continue;
  const e1=minus(p(b),p(a)),e2=minus(p(c),p(a)),v1=u1[1]-u0[1],v2=u2[1]-u0[1],w1=u1[0]-u0[0],w2=u2[0]-u0[0];
  const t=times(minus(times(e1,v2),times(e2,v1)),1/det),q=times(minus(times(e2,w1),times(e1,w2)),1/det);
  for(const i of [a,b,c]){tan[i]=plus(tan[i],t);bit[i]=plus(bit[i],q)}
 }
 const out=new Float32Array(tan.length*4);
 for(let i=0;i<tan.length;i++){
  const n:V3=[norm[3*i],norm[3*i+1],norm[3*i+2]],sub=minus(tan[i],times(n,dot(n,tan[i])));
  const t=Math.hypot(...sub)>1e-9?unit(sub):unit(cross(Math.abs(n[1])<.9?[0,1,0]:[1,0,0],n));
  out.set([...t,dot(cross(n,t),bit[i])<0?-1:1],4*i);
 }
 return out;
}
function makeMesh(p:Part,path:string,sign:V3,material:(k:string,p:string)=>{index:number;style:Mat},kernel?:SolidKernel):Mesh{
 const vertex=new Map<string,number>(),pos:number[]=[],norm:number[]=[],idx:number[]=[],uv:number[]=[];
 let faces,topology:FaceTopology|undefined,frames:ChartFrame[]|undefined,native:SweepMesh|undefined;
 try{
  if(supportsFaceTopology(p)){
   const q=buildEditable(p);topology=q.topology;frames=q.frames;
   faces=p.shape==='box'&&!p.faceOps?.length?triangles(p,kernel):q.triangles;
  }else if(p.shape==='sweep'){native=sweepMesh(p);faces=native.faces;}
  else if(p.shape==='loft'){native=loftMesh(p);faces=native.faces;}
  else faces=triangles(p,kernel);
 }catch(e){
  const field=e instanceof GeometryError?e.field:'outline',message=e instanceof Error?e.message:'Invalid geometry.';
  return error(e instanceof GeometryError&&e.code?e.code:field==='bevel'?'BEVEL':'GEOMETRY',path+'.'+field,
   p.shape==='extrude'||(p.shape==='solid'&&/\.(?:outline|holes)(?:\.|$)/.test(field))?`Part ${JSON.stringify(p.id)}: ${message}`:message);
 }
 const selectors=Object.entries(p.surfaces??{}).sort(([a],[b])=>(a.includes('*')?-1:0)-(b.includes('*')?-1:0)||a.length-b.length||(a<b?-1:1));
 if(selectors.length&&!topology)error('SURFACE',path+'.surfaces','Face finishes require an un-beveled box or an authored mesh.');
 if(p.uv?.mode==='face'&&!topology)error('UV',path+'.uv.mode','Face projection needs named polygon topology.');
 const surfacePath=path+'.surfaces';
 const matches=(key:string,id:string)=>key==='*'||(key.endsWith('/*')?id.startsWith(key.slice(0,-1)):id===key);
 if(topology)for(const [key] of selectors)if(!topology.faces.some(f=>matches(key,f.id)))error('SURFACE_SELECTOR',surfacePath+'.'+key,'No face matches this selector. Use the faces command to list IDs.');
 const paint:Paint[]=new Array(faces.length);
 if(topology){
   topology={...topology,faces:topology.faces.map((f,i)=>{
    let materialKey=p.material,matPath=path+'.material',uv=p.uv,uvPath=path+'.uv';
    for(const [key,a] of selectors)if(matches(key,f.id)){
     if(typeof a==='string'||a.material!==undefined){materialKey=typeof a==='string'?a:a.material!;matPath=surfacePath+'.'+key+(typeof a==='string'?'':'.material')}
     if(typeof a!=='string'&&a.uv){uv={...uv,...a.uv};uvPath=surfacePath+'.'+key+'.uv'}
    }
    atlasCheck(uv,uvPath);
    const {index,style}=material(materialKey,matPath);
    const chart:Paint={index,style,uv,id:f.id,frame:frames?.[i]};
    paint.fill(chart,f.triangleStart,f.triangleStart+f.triangles);
    return {...f,finish:{material:materialKey,...(uv?{uv}:{})}};
   })};
 }else{
  atlasCheck(p.uv,path+'.uv');const a=material(p.material,path+'.material');paint.fill({...a,uv:p.uv});
 }
 const flip=sign[0]*sign[1]*sign[2]<0;
 const hasMap=(s:Mat)=>[s.texture,s.normal,s.orm,s.emissiveMap].some(i=>i!==undefined);
 const needsUV=paint.some(q=>q.uv!==undefined||hasMap(q.style));
 const bnd=needsUV?bounds(faces.flat()):undefined;
 const oriented=faces.map(face=>{
   const a=mul(face[0],sign),b=mul(face[flip?2:1],sign),c=mul(face[flip?1:2],sign);
   const n=unit(cross(minus(b,a),minus(c,a)));if(!Number.isFinite(n[0]))error('DEGENERATE',path,'Shape contains a zero-area triangle.');
   return {vs:[a,b,c],n};
 });
 const positionKey=(v:V3)=>v.map(n=>Math.round(n*1e8)).join(',');
 const shared=new Map<string,{n:V3;angle:number}[]>();
 if(p.shade==='smooth')for(const {vs,n} of oriented)for(let i=0;i<3;i++){
   const key=positionKey(vs[i]),u=unit(minus(vs[(i+1)%3],vs[i])),v=unit(minus(vs[(i+2)%3],vs[i]));
   const angle=Math.acos(Math.max(-1,Math.min(1,dot(u,v))));
   const list=shared.get(key)??[];list.push({n,angle});shared.set(key,list);
 }
 const threshold=Math.cos((p.crease??55)*Math.PI/180)-1e-9,tanIndices:number[]=[];
 for(let f=0;f<oriented.length;f++){
   const {vs,n}=oriented[f],{style,uv:opts,frame,id,index}=paint[f],mode=opts?.mode??'auto';
   const theta=(opts?.rotate??0)*Math.PI/180,cc=Math.cos(theta),ss=Math.sin(theta),rep=opts?.repeat??[1,1],off=opts?.offset??[0,0],region=opts?.region;
   const uvTransform=([x,y]:V2):V2=>{
     const u=(x-.5)*cc-(y-.5)*ss+.5+off[0],v=(x-.5)*ss+(y-.5)*cc+.5+off[1];
     return region?[region[0]+(region[2]-region[0])*u,region[1]+(region[3]-region[1])*v]:[u,v];
   };
   const frameUV=(v:V3):V2=>{
     const q=minus(mul(v,sign),frame!.origin);
     return [(dot(q,frame!.axis)-frame!.min[0])/(frame!.max[0]-frame!.min[0]||1),1-(dot(q,frame!.side)-frame!.min[1])/(frame!.max[1]-frame!.min[1]||1)];
   };
   const spin=mode==='cylindrical'&&Math.abs(n[1])<.8;
   const tex=(v:V3):V2=>{
     if(mode==='face')return frameUV(v);
     const q=mul(v,sign),nn=mul(n,sign),a=nn.map(Math.abs),dominant=a[0]>=a[1]&&a[0]>=a[2]?0:a[1]>=a[2]?1:2;
     if(spin){const u=Math.atan2(q[2],q[0])/(2*Math.PI)+.5;const y=style.uvTile!==undefined?q[1]/style.uvTile:(q[1]-bnd!.min[1])/(bnd!.size[1]||1);return [u,1-y]}
     const [u,vv]=mode==='xy'?[0,1]:mode==='xz'||mode==='cylindrical'?[0,2]:mode==='yz'?[2,1]:dominant===0?[2,1]:dominant===1?[0,2]:[0,1];
     const value=(i:number)=>style.uvTile!==undefined?q[i]/style.uvTile:(q[i]-bnd!.min[i])/(bnd!.size[i]||1);
     return [mode==='auto'&&nn[dominant]<0?1-value(u):value(u),1-value(vv)];
   };
   // Sweeps and lofts carry their own UVs: around the profile and along the path, in meters.
   const sweepUV=():V2[]=>{
     const w=native!.uv[f],order=[w[0],w[flip?2:1],w[flip?1:2]],tile=style.uvTile;
     if(native!.cap[f])return order.map(([x,y]):V2=>tile!==undefined?[x/tile,y/tile]:[(x-native!.profileMin[0])/(native!.profileSize[0]||1),1-(y-native!.profileMin[1])/(native!.profileSize[1]||1)]);
     const k=tile??native!.perimeter;return order.map(([u,v]):V2=>[u/k,v/k]);
   };
   const uvFace=opts||hasMap(style)?(native&&mode==='auto'?sweepUV():vs.map(tex)):undefined;
   const seam=spin&&uvFace&&Math.max(...uvFace.map(q=>q[0]))-Math.min(...uvFace.map(q=>q[0]))>.5;
   const xy=uvFace?.map(raw=>uvTransform([(raw[0]+(seam&&raw[0]<.5?1:0))*rep[0],raw[1]*rep[1]]));
   const hand=style.normal!==undefined&&xy?Math.sign(detUV(xy)):null;
   for(let j=0;j<3;j++){
     const v=vs[j],u=xy?.[j];const near=shared.get(positionKey(v));
     const sum=near?.filter(a=>dot(a.n,n)>=threshold).reduce((acc,b)=>plus(acc,times(b.n,b.angle)),zero);
     const smooth=sum&&Math.hypot(...sum)>1e-10?unit(sum):n;
     const weld=[...v,...smooth,...(u??[]),...(hand===null?[]:[hand])].map(x=>x.toFixed(9)).join(',')+(mode==='face'?'|face:'+id:hand!==null?'|n:'+index:'');
     let i=vertex.get(weld);
     if(i===undefined){i=vertex.size;vertex.set(weld,i);pos.push(...v);norm.push(...smooth);if(needsUV)uv.push(...(u??[0,0]))}
     idx.push(i);if(hand!==null)tanIndices.push(i);
   }
 }
 const first=paint[0].index,many=paint.some(a=>a.index!==first);
 return {name:p.id,...(topology?{topology}:{}),...(topology?.surface?{surface:topology.surface}:native?.open?{surface:'open' as const}:{}),positions:new Float32Array(pos),normals:new Float32Array(norm),...(p.shade==='smooth'?{smooth:true}:{}),...(uv.length?{uvs:new Float32Array(uv)}:{}),...(tanIndices.length?{tangents:tangentData(pos,uv,norm,tanIndices)}:{}),indices:vertex.size>65535?new Uint32Array(idx):new Uint16Array(idx),material:first,...(many?{triangleMaterials:Uint16Array.from(paint.map(a=>a.index))}:{})};
}
export function compile(input:Recipe,kernel?:SolidKernel):Compiled{
 const r=obj(input,'$');keys(r,['name','palette','parts','ground','budget','components','images','clips','rigs','lights','knobs'],'$');
 const name=txt(r.name,'$.name');
 // Knobs are checked against the parts they write, then ignored: geometry never reads them.
 if(r.knobs!==undefined)resolveKnobs(r.knobs,r,'$.knobs',error);
 const lightIds=new Set<string>(),lights=r.lights===undefined?[]:arr(r.lights,'$.lights',0,16).map((v,i)=>{
  const p='$.lights.'+i,l=obj(v,p);keys(l,['id','at','color','intensity','range'],p);
  const id=txt(l.id,p+'.id');
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,59}$/.test(id)||lightIds.has(id))
   return error('LIGHT_ID',p+'.id','Use a unique light ID made of letters, digits, dots, dashes or underscores.');
  lightIds.add(id);
  return {id,at:vec(l.at,p+'.at'),color:hex(l.color,p+'.color'),intensity:num(l.intensity,p+'.intensity',0,10000),
   range:num(l.range,p+'.range',.001,10000)};
 });

 const components=r.components===undefined?{}:obj(r.components,'$.components');
 if(Object.keys(components).length>128)error('LIMIT','$.components','Define at most 128 components.');
 for(const k of Object.keys(components))arr(components[k],'$.components.'+k,1,1024);
 if(r.ground!==undefined&&typeof r.ground!=='boolean'&&r.ground!=='y'&&r.ground!=='center')error('GROUND','$.ground','Use true, false, "center" (lift to the floor and center the X/Z bounds on the origin) or "y" (lift to the floor only; keep the authored X/Z origin).');
 const budget=r.budget===undefined?{}:obj(r.budget,'$.budget');keys(budget,['triangles','materials','textures','primitives','bytes','maxSize'],'$.budget');
 for(const k of ['triangles','materials','textures','primitives','bytes'])if(budget[k]!==undefined)int(budget[k],'$.budget.'+k,1,1e9);
 if(budget.maxSize!==undefined)vec(budget.maxSize,'$.budget.maxSize',.0001);
 const palette=obj(r.palette,'$.palette'),names=Object.keys(palette);if(names.length<1||names.length>64)error('PALETTE','$.palette','Define 1–64 named colors.');
 const sourceImages=r.images===undefined?{}:obj(r.images,'$.images');
 const images:{name:string;bytes:Uint8Array;nearest?:true}[]=[], imageIds=new Map<string,number>();let imageBytes=0;
 if(Object.keys(sourceImages).length>32)error('LIMIT','$.images','Define at most 32 PNGs.');
 function imageIndex(name:string,path:string){
  const found=imageIds.get(name);if(found!==undefined)return found;
  const data=sourceImages[name], p='$.images.'+name;
  if(!Object.hasOwn(sourceImages,name))return error('IMAGE',path,'Unknown PNG key '+name+'.');
  if(typeof data!=='string'||!data.startsWith('data:image/png;base64,')||data.length>2_800_000)return error('IMAGE',p,'Use an embedded base64 PNG under 2 MiB.');
  let bytes;try{bytes=Uint8Array.from(atob(data.slice(22)), c=>c.charCodeAt(0))}catch{return error('IMAGE',p,'Invalid base64 PNG.')}
  if(bytes.length<45||bytes.length>2097152||![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((n,i)=>bytes[i]===n))return error('IMAGE',p,'PNG signature or IHDR is invalid.');
  const d=new DataView(bytes.buffer),x=d.getUint32(16),y=d.getUint32(20);
  if(!x||!y||x>4096||y>4096)return error('IMAGE',p,'PNG dimensions must be within 1–4096 pixels.');
  imageBytes+=bytes.length;if(imageBytes>16_777_216)error('LIMIT',p,'Images exceed the 16 MiB asset limit.');
  images.push({name,bytes});const index=images.length-1;imageIds.set(name,index);return index;
 }
 const mats=new Map<string,Mat>();
 for(const k of names){
  const p='$.palette.'+k,v=palette[k];
  if(typeof v==='string'){mats.set(k,{name:k,color:hex(v,p),roughness:.78,metallic:0});continue}
  const o=obj(v,p);keys(o,['color','roughness','metallic','texture','uvTile','normal','normalScale','orm','occlusionStrength','emissive','emissiveMap','alphaMode','alphaCutoff','opacity','doubleSided'],p);
  const map=(key:string)=>o[key]===undefined?undefined:imageIndex(txt(o[key],p+'.'+key),p+'.'+key);
  const texture=map('texture'),normal=map('normal'),orm=map('orm'),emissiveMap=map('emissiveMap');
  if(o.uvTile!==undefined&&[texture,normal,orm,emissiveMap].every(v=>v===undefined))error('UV',p+'.uvTile','Reference a texture map before setting UV tile size.');
  if(o.normalScale!==undefined&&normal===undefined)error('MATERIAL',p+'.normalScale','Add a normal texture before setting its scale.');
  if(o.occlusionStrength!==undefined&&orm===undefined)error('MATERIAL',p+'.occlusionStrength','Add an ORM texture before setting occlusion strength.');
  const alphaMode=o.alphaMode===undefined?'OPAQUE':o.alphaMode==='OPAQUE'||o.alphaMode==='MASK'||o.alphaMode==='BLEND'?o.alphaMode:error('MATERIAL',p+'.alphaMode','Choose OPAQUE, MASK, or BLEND.');
  const opacity=o.opacity===undefined?undefined:num(o.opacity,p+'.opacity',0,1);
  if(o.alphaCutoff!==undefined&&alphaMode!=='MASK')error('MATERIAL',p+'.alphaCutoff','Alpha cutoff requires MASK mode.');
  if(opacity!==undefined&&opacity<1&&alphaMode==='OPAQUE')error('MATERIAL',p+'.opacity','Reduced opacity requires BLEND or MASK mode.');
  if(o.doubleSided!==undefined&&typeof o.doubleSided!=='boolean')error('BOOLEAN',p+'.doubleSided','Expected true or false.');
  mats.set(k,{name:k,color:hex(o.color,p+'.color'),roughness:o.roughness===undefined?.78:num(o.roughness,p+'.roughness',0,1),metallic:o.metallic===undefined?0:num(o.metallic,p+'.metallic',0,1),
   texture,normal,orm,emissiveMap,alphaMode,opacity,doubleSided:o.doubleSided===true,
   ...(o.uvTile!==undefined?{uvTile:positive(o.uvTile,p+'.uvTile')}:{}),
   ...(o.normalScale!==undefined?{normalScale:num(o.normalScale,p+'.normalScale',0,4)}:{}),
   ...(o.occlusionStrength!==undefined?{occlusionStrength:num(o.occlusionStrength,p+'.occlusionStrength',0,1)}:{}),
   ...(o.emissive!==undefined?{emissive:hex(o.emissive,p+'.emissive')}:{}),
   ...(o.alphaCutoff!==undefined?{alphaCutoff:num(o.alphaCutoff,p+'.alphaCutoff',0,1)}:{})
  });
 }
 const materials:Mat[]=[],used=new Map<string,number>(),meshes:Mesh[]=[],meshKeys=new Map<string,number>(),nodes:Node[]=[],instances:Instance[]=[],roots:number[]=[],seen=new Set<string>();
 const anchors:{id:string;tag:string;sign:V3;world:Instance['world']}[]=[];
 const colliders:{id:string;size:V3;world:Instance['world']}[]=[];
 const material=(name:string,path:string)=>{
   const style=mats.get(name);
   if(!style)return error('MATERIAL',path,'Unknown palette key '+name+'. Use: '+names.join(', ')+'.');
   let index=used.get(name);if(index===undefined){index=materials.length;used.set(name,index);materials.push(style)}
   return {index,style};
 };
 const bindings:Binding[]=[];
 // Operators expand while walking. Generated nodes carry exact rotations here instead of Euler degrees.
 const presetRotation=new WeakMap<object,Q>(),fracturePieces=new WeakSet<object>(),operatorReports:OperatorReport[]=[],operatorWarnings=new Map<string,Diagnostic>(),attachRecords:AttachRecord[]=[],instanceSigns=new Map<string,V3>();
 let opContext:OperatorContext|undefined;
 const operators=()=>opContext??=({fail:error,kernel,components:components as Record<string,unknown>,shapeKeys:table,
  frames:indexFrames(r.parts,components as Record<string,unknown>),
  parse:(raw,path,id)=>{
   if(typeof raw.shape!=='string'||!Object.hasOwn(table,raw.shape))error('SHAPE',path+'.shape','Choose box, cylinder, sphere, extrude, lathe, tube, sweep, loft, branch, solid, or mesh.');
   return shape(raw,path,id,txt(raw.material,path+'.material'));
  }});
 let count=0, shift:V3=zero;
 const root=(p:V3)=>plus(p,shift);
 const unitSign:V3=[1,1,1];
 const reserve=(id:string,path:string,field='id')=>{
   if(seen.has(id))error('DUPLICATE_ID',path+'.'+field,'ID already used: '+id+'. Choose a unique asset name.');seen.add(id);
   if(nodes.length>=1024)error('LIMIT',path,'The asset exceeds 1,024 nodes after expanding mirror groups.');
 };
 const walk=(value:unknown,path:string,parent:(p:V3)=>V3,depth:number,sign:V3=unitSign,suffix='',prefix='',stack:readonly string[]=[]):number=>{
   const x=obj(value,path),base=txt(x.id,path+'.id'),id=prefix+base+suffix;
   if(base.includes('~'))error('ID',path+'.id','The tilde is reserved for generated mirror IDs.');
   if(depth>12)error('LIMIT',path,'Use at most 12 nested group levels per asset.');
   if(x.attach!==undefined){
     // The attach node becomes its placed item: same id, transform from the surface.
     keys(x,['id','attach'],path);
     const a=attach(x.attach,path+'.attach',x,stack,operators());
     presetRotation.set(a.placed.node,a.placed.rotation);
     attachRecords.push({...a,id,stem:prefix+base,suffix,target:prefix+a.to+suffix,fallback:prefix+a.to,path});
     return walk(a.placed.node,path+'.attach.item',parent,depth,sign,suffix,prefix,stack);
   }
   reserve(id,path);
   const det=sign[0]*sign[1]*sign[2],preset=presetRotation.get(x),angles=x.rotate===undefined?zero:vec(x.rotate,path+'.rotate');
   const n:Node={name:id,translation:mul(x.at===undefined?zero:vec(x.at,path+'.at'),sign),rotation:preset?mirrorRotation(preset,sign):quat([angles[0]*det*sign[0],angles[1]*det*sign[1],angles[2]*det*sign[2]]),scale:x.scale===undefined?[1,1,1]:vec(x.scale,path+'.scale',.001,100),children:[]};
   const world=(v:V3)=>parent(plus(n.translation,rotate(mul(v,n.scale),n.rotation)));
   const nodeId=nodes.push(n)-1,common=['id','at','rotate','scale'];
   if(x.use!==undefined){
     keys(x,[...common,'use','repeat'],path);
     const use=txt(x.use,path+'.use');
     if(!Object.hasOwn(components,use))error('COMPONENT',path+'.use','Unknown component '+use+'.');
     if(stack.includes(use))error('COMPONENT_CYCLE',path+'.use',[...stack,use].join(' → ')+'. Remove the recursive use.');
     const children=arr(components[use],'$.components.'+use,1,1024), childPrefix=prefix+base+'/';
     const append=(w:Instance['world'],p:string)=>children.map((part,i)=>walk(part,'$.components.'+use+'.'+i,w,depth+1,sign,suffix,p,[...stack,use]));
     if(x.repeat===undefined){n.children=append(world,childPrefix);return nodeId}
     const repeat=obj(x.repeat,path+'.repeat');keys(repeat,['count','step'],path+'.repeat');const repeats=int(repeat.count,path+'.repeat.count',1,64),step=vec(repeat.step,path+'.repeat.step');
     if(repeats>1&&step.every(x=>x===0))error('REPEAT',path+'.repeat.step','Use a nonzero step for repeated components.');
     for(let j=0;j<repeats;j++){
       const branchId=childPrefix+j+suffix;reserve(branchId,path+'.repeat');
       const offset=times(mul(step,sign),j),branch:Node={name:branchId,rotation:[0,0,0,1],translation:offset,scale:unitSign,children:[]};
       n.children.push(nodes.push(branch)-1);
       branch.children=append(v=>world(plus(v,offset)),childPrefix+j+'/');
     }
     return nodeId;
   }
   const op=operatorOf(x);
   if(op==='scatter'||op==='fracture'){
     keys(x,[...common,op],path);
     const where=path+'.'+op,warn=(d:Omit<Diagnostic,'severity'>)=>{if(!operatorWarnings.has(d.code+d.path))operatorWarnings.set(d.code+d.path,{...d,severity:'warning'});};
     let placed;
     if(op==='scatter'){
      const s=scatter(x.scatter,where,x,stack,operators());
      operatorReports.push({...s.report,id});if(s.warning)warn(s.warning);placed=s.copies;
     }else{
      const s=fracture(x.fracture,where,x,operators());
      operatorReports.push({...s.report,id,pieces:s.report.pieces.map(q=>({...q,id:prefix+q.id+suffix}))});placed=[...s.pieces,...s.colliders.map(node=>({node,rotation:[0,0,0,1] as Q}))];for(const q of s.pieces)fracturePieces.add(q.node);
     }
     n.extras={meshmint:{operator:op}};
     n.children=placed.map(c=>{presetRotation.set(c.node,c.rotation);return walk(c.node,where+(op==='scatter'?'.item':c.node.collider?'':'.source'),world,depth+1,sign,suffix,prefix,stack);});
     return nodeId;
   }
   if(x.socket!==undefined){
     keys(x,[...common,'socket'],path);
     const tag=txt(x.socket,path+'.socket');anchors.push({id,tag,sign,world});
     n.extras={meshmint:{kind:'socket',tag,handedness:sign}};return nodeId;
   }
   if(x.collider!==undefined){
     keys(x,[...common,'collider'],path);
     const c=obj(x.collider,path+'.collider');keys(c,['box','allowOutside'],path+'.collider');
     const size=vec(c.box,path+'.collider.box',.0001);colliders.push({id,size,world});
     // Parts that may stick out of the colliders (coverage check); kept in the GLB so any later check sees them.
     const allowOutside=c.allowOutside===undefined?undefined:arr(c.allowOutside,path+'.collider.allowOutside',1,256).map((v,i)=>txt(v,path+'.collider.allowOutside.'+i));
     n.extras={meshmint:{kind:'collider',shape:'box',size,...(allowOutside?{allowOutside}:{})}};return nodeId;
   }
   if(x.parts!==undefined||x.shape==='group'){
     if(x.shape==='group')error('GROUP',path+'.shape','Omit shape on a group. Use {id, parts:[...]} with optional transforms.');
     keys(x,[...common,'parts','mirror','pivot'],path);const parts=arr(x.parts,path+'.parts',1,1024);
     const pivot=x.pivot===undefined?zero:mul(vec(x.pivot,path+'.pivot'),sign);
     let contents=n,contentWorld=world;
     if(pivot.some(v=>v!==0)){
       // Keep the authored group ID as the GLB animation target. Translate the
       // hidden hierarchy in the opposite direction so child offsets stay authored.
       n.translation=plus(n.translation,pivot);
       const innerId=id+'~pivot-origin',offset=times(pivot,-1);
       reserve(innerId,path+'.pivot');
       contents={name:innerId,translation:offset,rotation:[0,0,0,1],scale:unitSign,children:[]};
       n.children=[nodes.push(contents)-1];
       contentWorld=v=>world(plus(v,offset));
     }
     let mirror:{axis:string;at:number;index:number}|undefined;
     if(x.mirror!==undefined){
       const m=obj(x.mirror,path+'.mirror');keys(m,['axis','at'],path+'.mirror');
       const axis=m.axis==='x'||m.axis==='y'||m.axis==='z'?m.axis:error('MIRROR',path+'.mirror.axis','Choose x, y, or z.');
       mirror={axis,index:'xyz'.indexOf(axis),at:m.at===undefined?0:num(m.at,path+'.mirror.at')};
     }
     contents.children=parts.map((part,i)=>walk(part,path+'.parts.'+i,contentWorld,depth+1,sign,suffix,prefix,stack));
     if(mirror){
       const {axis,at,index}=mirror,offset=[0,0,0] as [number,number,number],next=[...sign] as [number,number,number];
       next[index]*=-1;offset[index]=2*at*sign[index];
       const tag='~'+base+'-'+axis,branchId=id+tag;
       reserve(branchId,path+'.mirror');
       const branch:Node={name:branchId,rotation:[0,0,0,1],translation:offset,scale:unitSign,children:[]};
       contents.children.push(nodes.push(branch)-1);
       branch.children=parts.map((part,i)=>walk(part,path+'.parts.'+i,v=>contentWorld(plus(v,offset)),depth+1,next,suffix+tag,prefix,stack));
     }
     return nodeId;
   }
   const kind=typeof x.shape==='string'&&Object.hasOwn(table,x.shape)?x.shape:error('SHAPE',path+'.shape','Choose box, cylinder, sphere, extrude, lathe, tube, sweep, loft, branch, solid, or mesh; or make a group, use, socket, collider, scatter, fracture or attach node.');
   keys(x,[...common,'shape','material','shade','crease','uv','skin','surfaces',...table[kind],...(kind==='branch'?['tips']:[])],path);
   const shade=x.shade===undefined||x.shade==='flat'?'flat':x.shade==='smooth'?'smooth':error('SHADE',path+'.shade','Choose flat or smooth.');
   if(x.crease!==undefined&&shade!=='smooth')error('SHADE',path+'.crease','Set shade to smooth before choosing a crease angle.');
   const crease=x.crease===undefined?undefined:num(x.crease,path+'.crease',0,180);
   const uv=x.uv===undefined?undefined:uvOptions(x.uv,path+'.uv'),surfaces=surfaceRules(x.surfaces,path+'.surfaces');
   const mat=txt(x.material,path+'.material');
   if(!mats.has(mat))return error('MATERIAL',path+'.material','Unknown palette key '+mat+'. Use: '+names.join(', ')+'.');
   if(x.skin!==undefined&&depth!==0)error('SKIN',path+'.skin','Place skinned mesh parts at recipe root. Animate their rig joints, not a parent transform.');
   const p:Part={...shape(x,path,id,mat),...(shade==='smooth'?{shade,crease}: {}),...(uv?{uv}:{}),...(surfaces?{surfaces}:{})},{id:_id,...data}=p,key=JSON.stringify([data,sign,x.skin!==undefined?id:null]);
   let mesh=meshKeys.get(key);if(mesh===undefined){mesh=meshes.length;meshKeys.set(key,mesh);meshes.push(makeMesh(p,path,sign,material,kernel))}
   n.mesh=mesh;count+=meshes[mesh].indices.length/3;
   if(count>200000)error('LIMIT',path,'More than 200,000 expanded triangles. Reduce sides or split the asset.');
   const instance={id,mesh,world};instances.push(instance);if(sign.some(v=>v<0))instanceSigns.set(id,sign);
   if(p.shape==='branch'){
     // Branch and loft report what they built; a branch may also place items at its tips.
     const b=branchMesh(p),stats={id,kind:'branch' as const,...b.stats};
     if(x.tips!==undefined){
       const t=branchTips(x.tips,path+'.tips',x,b.tips,operators());
       operatorReports.push({...stats,placed:t.copies.length});
       n.children=t.copies.map(c=>{presetRotation.set(c.node,c.rotation);return walk(c.node,path+'.tips.item',world,depth+1,sign,suffix,prefix,stack);});
     }else operatorReports.push(stats);
   }else if(p.shape==='loft')operatorReports.push({id,kind:'loft',...loftMesh(p).stats});
   else if(p.shape==='solid'&&!fracturePieces.has(x)){
    // Lofts and branches cut or joined by an authored solid report under its id, with the operand path.
    // A fracture piece is an intersection with its source, which the fracture report already covers.
    const nested=(o:SolidOperand,at:string):void=>{
     if(o.shape==='loft')operatorReports.push({id,operand:at,kind:'loft',...loftMesh(o).stats});
     else if(o.shape==='branch')operatorReports.push({id,operand:at,kind:'branch',...branchMesh(o).stats});
     else if(o.shape==='solid')o.operands.forEach((q,i)=>nested(q,at+'.operands.'+i));
    };
    p.operands.forEach((q,i)=>nested(q,'operands.'+i));
   }
   if(x.skin!==undefined)bindings.push({node:nodeId,instance,value:x.skin,path:path+'.skin',...(p.shape==='mesh'&&!p.faceOps?.length?{authoredVertices:p.vertices}:{})});
   return nodeId;
 };
 arr(r.parts,'$.parts',1,1024).forEach((p,i)=>roots.push(walk(p,'$.parts.'+i,root,0)));
 if(!meshes.length)error('GEOMETRY','$.parts','An asset must contain at least one visible mesh.');
 if(attachRecords.length){const m=measureAttach(attachRecords,meshes,instances,id=>instanceSigns.get(id)??unitSign);operatorReports.push(...m.reports);for(const w of m.warnings)if(!operatorWarnings.has(w.code+w.path))operatorWarnings.set(w.code+w.path,w);}
 const local=meshes.map(positions);
 const partBounds=()=>instances.map(o=>({id:o.id,triangles:meshes[o.mesh].indices.length/3,bounds:bounds(local[o.mesh].map(o.world)),...(meshes[o.mesh].topology?{topology:meshes[o.mesh].topology}:{})}));
 const union=(p:ReturnType<typeof partBounds>)=>bounds(p.flatMap(v=>[v.bounds.min,v.bounds.max]));
 let all=partBounds(),total=union(all);
 if(total.size.some(v=>v>100000)||[...total.min,...total.max].some(v=>!Number.isFinite(v)||Math.abs(v)>100000))error('LIMIT','$.parts','World bounds exceed ±100,000 m. Check nested scales and positions.');
 // ground true and "center" lift the bounds to y=0 and center X/Z on them; "y" only lifts, keeping the authored X/Z origin.
 // The bounds include every part, so an accessory on one side moves a centered origin: say so (GROUND_SHIFTED).
 let groundWarning:Diagnostic|undefined;
 if(r.ground){
  const before=all,center=r.ground!=='y';
  shift=[center?-(total.min[0]+total.max[0])/2:0,-total.min[1],center?-(total.min[2]+total.max[2])/2:0];all=partBounds();total=union(all);
  const moved=Math.hypot(shift[0],shift[2]);
  if(r.ground===true&&moved>GROUND_SHIFT_NOTICE){
   const m=(v:number)=>+v.toFixed(3),side=(k:0|2)=>{
    const lo=before.reduce((a,b)=>b.bounds.min[k]<a.bounds.min[k]?b:a),hi=before.reduce((a,b)=>b.bounds.max[k]>a.bounds.max[k]?b:a);
    return (k?'Z':'X')+' runs from '+m(lo.bounds.min[k])+' ('+lo.id+') to '+m(hi.bounds.max[k])+' ('+hi.id+')';
   };
   const axes=([0,2] as const).filter(k=>Math.abs(shift[k])>GROUND_SHIFT_NOTICE/2);
   groundWarning={code:'GROUND_SHIFTED',path:'$.ground',severity:'warning',
    message:`ground: true moved the origin ${m(moved)} m in X/Z (x ${m(shift[0])}, z ${m(shift[2])}) to center the bounds of every part: ${axes.map(side).join('; ')}. `+
     'The asset\'s origin is no longer the authored [0,0,0]: sockets, colliders, sprite origins and engine pivots follow the shifted one. '+
     'Use "ground": "y" to lift to the floor and keep the authored X/Z origin, or "ground": "center" to keep this centering without the warning.'};
  }
 }
 if(r.ground)for(const id of roots)nodes[id]={...nodes[id],translation:plus(nodes[id].translation,shift)};
 const skins=prepareSkins(r.rigs,bindings,nodes,roots,meshes,shift,reserve,error,(id,tag,world)=>anchors.push({id,tag,world,sign:unitSign}));
 const clips=clipsOf(r.clips,nodes,error);
 const groups=(m:Mesh)=>m.triangleMaterials?new Set(m.triangleMaterials).size:1;
 const mapKeys=['texture','normal','orm','emissiveMap'] as const;
 const imageIndexes=[...new Set(materials.flatMap(m=>mapKeys.flatMap(k=>m[k]===undefined?[]:[m[k]!])) )].sort((a,b)=>a-b);
 const remap=new Map(imageIndexes.map((image,i)=>[image,i]));
 const finalMaterials=materials.map(m=>{const out={...m};for(const k of mapKeys)if(out[k]!==undefined)out[k]=remap.get(out[k]!);return out});
 const finalImages=imageIndexes.map(i=>images[i]);
 const report:Report={name,primitives:instances.reduce((sum,v)=>sum+groups(meshes[v.mesh]),0),uniquePrimitives:meshes.reduce((sum,m)=>sum+groups(m),0),rigs:skins.map(x=>({name:x.name,joints:x.joints.map(i=>nodes[i].name),parts:x.parts,vertices:x.vertices,blendedVertices:x.blendedVertices,maxInfluences:x.maxInfluences})),animations:clips.map(c=>({name:c.name,duration:+c.duration.toFixed(6),loop:c.loop,channels:c.channels.length,keys:c.channels.reduce((sum,t)=>sum+t.times.length,0),targets:[...new Set(c.channels.map(t=>nodes[t.node].name))]})),units:'m',up:'+Y',front:'+Z',bounds:total,triangles:count,uniqueTriangles:meshes.reduce((n,m)=>n+m.indices.length/3,0),vertices:meshes.reduce((n,m)=>n+m.positions.length/3,0),meshInstances:instances.length,uniqueMeshes:meshes.length,materials:materials.length,bytes:0,textures:finalImages.length,uvMeshes:meshes.filter(m=>m.uvs!==undefined).length,parts:all,diagnostics:[],sockets:anchors.map(v=>{
   const position=v.world(zero), axis=(point:V3)=>unit(minus(v.world(mul(point,v.sign)),position));
   return {id:v.id,tag:v.tag,position,right:axis([1,0,0]),up:axis([0,1,0]),front:axis([0,0,1])};
 }),colliders:colliders.map(v=>{
   const corners:V3[]=[];for(const a of [-1,1])for(const b of [-1,1])for(const c of [-1,1])corners.push(v.world(mul(v.size,[a/2,b/2,c/2])));
   return {id:v.id,size:v.size,corners,bounds:bounds(corners)};
 })};
 if(r.ground)report.ground={mode:r.ground==='y'?'y':'center',shift:[+shift[0].toFixed(6),+shift[1].toFixed(6),+shift[2].toFixed(6)]};
 if(groundWarning)report.diagnostics.push(groundWarning);
 const openParts=instances.filter(o=>meshes[o.mesh].surface).length;if(openParts)report.openParts=openParts;
 if(operatorReports.length){report.operators=operatorReports;report.diagnostics.push(...operatorWarnings.values());}
 const sceneLights=lights.map(l=>({...l,at:plus(l.at,shift)}));
 if(sceneLights.length)report.lights=sceneLights;
 return {recipe:input,nodes,roots,meshes,materials:finalMaterials,images:finalImages,
  ...(sceneLights.length?{lights:sceneLights}:{}),clips,skins,instances,report};
}
