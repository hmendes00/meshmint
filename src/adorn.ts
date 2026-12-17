import {RecipeError,type Mesh} from './compile.js';
import {compileAsync} from './compile-async.js';
import {makeNearest} from './weight-nearest.js';
import {outcome,type OutcomeWarning} from './outcome.js';
import type {NodeRecipe,Part,Recipe,SkinBinding,V2,V3} from './types.js';

type Attach={on:string;id:string;material?:string;skin?:SkinBinding;sides?:number};
export type PartDetail=Attach&(
 {kind:'trim';path:readonly V3[];radius:number;steps?:number}|
 {kind:'band';center:V3;radius:V2;height:number;wall:number;bevel?:number;axis?:'x'|'y'|'z'}
);
const fail=(p:string,message:string):never=>{throw new RecipeError([{code:'DETAIL',path:p,message,severity:'error'}]);};
const obj=(x:unknown)=>!!x&&typeof x==='object'&&!Array.isArray(x);
const id=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/.test(s);
const positive=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const coord=(v:unknown,n:number)=>Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=10000);
const isPart=(n:NodeRecipe):n is Part=>'shape' in n;
function makeDetail(part:Part,d:PartDetail,p:string):Part{
 const {material=part.material,sides=8}=d;
 if(!Number.isInteger(sides)||sides<3||sides>32)fail(p+'.sides','Choose 3–32 sides.');
 const skin=d.skin??part.skin;
 if(d.skin&&part.skin&&d.skin.rig!==part.skin.rig)fail(p+'.skin','Keep the parent part’s rig so the detail can batch with it.');
 if(skin&&'weights' in skin&&d.skin===undefined)fail(p+'.skin','Explicit vertex weights cannot be inherited. Supply a rigid joint or a blend for the new detail.');
 const shared={id:d.id,material,...(skin?{skin}:{}),at:part.at,rotate:part.rotate,scale:part.scale};
 if(d.kind==='trim'){
  const {path,radius,steps=2}=d;
  if(!Array.isArray(path)||path.length<2||path.length>64||!path.every(x=>coord(x,3)))fail(p+'.path','Provide 2–64 points in the source part’s local frame.');
  if(!positive(radius))fail(p+'.radius','Use a positive trim radius in meters.');
  if(!Number.isInteger(steps)||steps<1||steps>24)fail(p+'.steps','Use 1–24 subdivisions between points.');
  return {...shared,shape:'tube',path:path.map(v=>[v[0],v[1],v[2]] as V3),radius,sides,steps,shade:'smooth',crease:62};
 }
 const {center,radius,height,wall,bevel=0,axis='y'}=d;
 if(!coord(center,3)||!coord(radius,2)||!radius.every(positive))fail(p,'Use center [x,y,z] and positive outer radii [u,v].');
 if(!positive(height)||!positive(wall)||wall>=Math.min(...radius)-.0001)fail(p+'.wall','Use positive height and leave an inside opening.');
 if(!Number.isFinite(bevel)||bevel<0||bevel>=Math.min(height/2,wall))fail(p+'.bevel','Bevel must be smaller than the wall and half the height.');
 if(!['x','y','z'].includes(axis))fail(p+'.axis','Choose x, y or z for the band axis.');
 const h=height/2,rows:V2[]=bevel?[[-h,bevel],[-h+bevel,0],[h-bevel,0],[h,bevel],[h,wall],[-h,wall]]:[[-h,0],[h,0],[h,wall],[-h,wall]];
 const vertices:V3[]=[],faces:{id:string;vertices:number[]}[]=[];
 for(const [y,cut] of rows)for(let i=0;i<sides;i++){
  const a=i*Math.PI*2/sides,x=(radius[0]-cut)*Math.cos(a),z=-(radius[1]-cut)*Math.sin(a);
  const raw:V3=axis==='x'?[y,-x,z]:axis==='z'?[x,-z,y]:[x,y,z];
  vertices.push([raw[0]+center[0],raw[1]+center[1],raw[2]+center[2]]);
 }
 for(let r=0;r<rows.length;r++)for(let i=0;i<sides;i++){
  const j=(i+1)%sides,n=(r+1)%rows.length,a=r*sides+i,b=r*sides+j,c=n*sides+j,e=n*sides+i;
  faces.push({id:'f'+faces.length,vertices:[a,b,c]},{id:'f'+(faces.length+1),vertices:[a,c,e]});
 }
 return {...shared,shape:'mesh',vertices,faces,shade:'smooth',crease:55};
}
/** Attach concise raised trim or an open band in a source part's frame and inherit its bind rule. */
export function adorn(recipe:Recipe,details:readonly PartDetail[]):Recipe{return attach(recipe,details).recipe;}
function attach(recipe:Recipe,details:readonly PartDetail[]){
 if(!Array.isArray(details)||!details.length||details.length>64)fail('$detail','Provide 1–64 detail rows.');
 const named=new Map<string,NodeRecipe[]>(),selected=new Map<Part,Part[]>(),reserved=new Set<string>();
 function inspect(ns:readonly NodeRecipe[]){
  for(const n of ns){
   const list=named.get(n.id)??[];list.push(n);named.set(n.id,list);reserved.add(n.id);
   if('parts' in n)inspect(n.parts);
  }
 }
 inspect(recipe.parts);
 details.forEach((d,i)=>{
  const p='$detail.'+i;
  if(!obj(d)||!['trim','band'].includes(d.kind))fail(p+'.kind','Choose trim or band.');
  const opts=d.kind==='trim'?['path','radius','steps']:['center','radius','height','wall','bevel','axis'];
  for(const k of Object.keys(d))if(!['kind','on','id','material','skin','sides',...opts].includes(k))fail(p+'.'+k,'Unknown detail setting.');
  if(!id(d.on)||!id(d.id)||reserved.has(d.id))fail(p+'.id','Use an authored parent ID and a unique detail ID.');
  const matches=named.get(d.on);
  if(matches?.length!==1||!isPart(matches[0]))return fail(p+'.on','Choose one uniquely named authored mesh part, not a group, instance, or generated node.');
  if(d.material!==undefined&&!Object.hasOwn(recipe.palette,d.material))fail(p+'.material','Choose an existing palette material.');
  if(d.skin!==undefined&&!obj(d.skin))fail(p+'.skin','Supply a valid skin bind object.');
  const source=matches[0],add=selected.get(source)??[];
  add.push(makeDetail(source,d,p));selected.set(source,add);reserved.add(d.id);
 });
 const place=(ns:readonly NodeRecipe[]):NodeRecipe[]=>ns.flatMap<NodeRecipe>(n=>isPart(n)?[n,...(selected.get(n)??[])]:'parts'in n?[{...n,parts:place(n.parts)}]:[n]);
 return {recipe:{...recipe,parts:place(recipe.parts)},parents:new Map([...selected].flatMap(([parent,list])=>list.map(d=>[d.id,parent] as const)))};
}
/**
 * adorn() plus evidence: each detail is compiled and measured against its parent's surface, and
 * details that will not follow an animated parent or that drop the parent's UV region are reported.
 */
export async function adornWithReport(recipe:Recipe,details:readonly PartDetail[]){
 const {recipe:next,parents}=attach(recipe,details),warnings:OutcomeWarning[]=[];
 const s=await compileAsync(next);
 // Skinned meshes are already in bind space; rigid ones are placed by their instance transform.
 const world=(id:string)=>{
  const inst=s.instances.find(x=>x.id===id)!,mesh:Mesh=s.meshes[inst.mesh];
  const points=Array.from({length:mesh.positions.length/3},(_,i)=>{const v:V3=[mesh.positions[i*3],mesh.positions[i*3+1],mesh.positions[i*3+2]];return mesh.jointIndices?v:inst.world(v);});
  return {points,mesh};
 };
 const animated=new Set((recipe.clips??[]).flatMap(c=>c.tracks.map(t=>t.node)));
 const gaps=details.map((d,i)=>{
  const path='$detail.'+i,parent=parents.get(d.id)!;
  const a=world(parent.id),b=world(d.id);
  const nearest=makeNearest(Array.from({length:a.mesh.indices.length/3},(_,t)=>({index:t,xyz:[0,1,2].map(k=>a.points[a.mesh.indices[t*3+k]]) as [V3,V3,V3]})));
  const gap=Math.sqrt(Math.min(...b.points.map(v=>nearest(v).distance2)));
  const thickness=d.kind==='trim'?d.radius:d.wall;
  if(gap>thickness+0.002)warnings.push({code:'DETAIL_DETACHED',path,message:`${d.id} is ${gap.toFixed(4)} m from ${parent.id}'s surface at its closest point. Detail points are in ${parent.id}'s local frame; check them against the faces command.`});
  if(animated.has(parent.id))warnings.push({code:'DETAIL_NOT_ANIMATED',path,message:`A clip moves ${parent.id} directly; ${d.id} is a sibling and will stay still. Group ${parent.id} with its details and animate the group, or skin both to a joint.`});
  if(parent.uv!==undefined&&(d.material===undefined||d.material===parent.material))warnings.push({code:'DETAIL_UV_NOT_INHERITED',path,message:`${parent.id} sets uv options that ${d.id} does not inherit, so a textured or atlased material may sample other texels. Give ${d.id} its own material or uv settings.`});
  return {id:d.id,on:parent.id,gap:+gap.toFixed(6)};
 });
 return {recipe:next,report:{details:gaps,...outcome({ok:true,checked:['surface-contact','animated-parent','uv-inheritance'],
  unchecked:[{area:'interpenetration',reason:'Details may still cut through other parts than their parent.',enable:'mesh-clearance'}],warnings})}};
}
