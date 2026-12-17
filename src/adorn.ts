import {RecipeError} from './compile.js';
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
export function adorn(recipe:Recipe,details:readonly PartDetail[]):Recipe{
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
 return {...recipe,parts:place(recipe.parts)};
}
