import {RecipeError} from './compile.js';
import type {Part,Socket,V2,V3} from './types.js';

export type BoxRow=readonly [id:string,material:string,at:V3,size:V3,bevel?:number];
export type AnchorRow=readonly [id:string,at:V3,tag?:string];
type Box=Extract<Part,{shape:'box'}>;
export type BoxSeries={id:string;count:number;index?:number;first:V3;step:V3;material:string;size:V3;bevel?:number};
export type OpeningOptions={
 ids:readonly [left:string,right:string,head:string];
 /** Outside width, height, depth. */
 size:V3;
 /** Clear width, height. */
 clear:V2;
 /** Center of outer footprint at floor height. */
 at?:V3;
 /** Horizontal offset of opening from frame center. */
 offset?:number;
 materials:readonly [jamb:string,head?:string];
 bevel?:number;
};
const zero:V3=[0,0,0];
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'LAYOUT',path,message,severity:'error'}]);};
const positive=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>0;
const coord=(a:unknown,n:number)=>Array.isArray(a)&&a.length===n&&a.every(x=>typeof x==='number'&&Number.isFinite(x));
const id=(s:unknown)=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(s)&&s.length<=100;
const label=(s:unknown)=>typeof s==='string'&&s.length>0&&s.length<=100;
const obj=(x:unknown)=>typeof x==='object'&&x!==null&&!Array.isArray(x);
const only=(x:object,names:string[])=>Object.keys(x).every(k=>names.includes(k));
function safeBox(row:BoxRow,path:string):Box{
 if(!Array.isArray(row)||row.length<4||row.length>5)return fail(path,'Use [id, material, at, size, bevel?].');
 const [name,mat,at,size,bevel]=row;
 if(!id(name))return fail(path+'.0','Use a valid box ID (letters, numbers, periods, hyphens and underscores).');
 if(!label(mat))return fail(path+'.1','Specify a palette material name.');
 if(!coord(at,3))return fail(path+'.2','Box position must be [x,y,z] in meters.');
 if(!coord(size,3)||!size.every(positive))return fail(path+'.3','Box size must have three positive dimensions.');
 if(bevel!==undefined&&(!Number.isFinite(bevel)||bevel<0||2*bevel>=Math.min(...size)))
  return fail(path+'.4','Bevel must be smaller than half the shortest box dimension.');
 return {id:name,shape:'box',material:mat,at,size,...(bevel?{bevel}:{})};
}

/** Concise table of ordinary named boxes. */
export function boxes(...rows:readonly BoxRow[]):Box[]{
 return rows.map((r,i)=>safeBox(r,'$layout.boxes.'+i));
}

/** Repeat a named box with an authored first center and a 3D step. IDs remain stable as count grows. */
export function boxSeries(p:BoxSeries):Box[]{
 if(!obj(p)||!only(p,['id','count','index','first','step','material','size','bevel']))
  return fail('$layout.series','Use {id,count,first,step,material,size,bevel?,index?}.');
 const {id:name,count,index=1,first,step,material,size,bevel}=p;
 if(!id(name))return fail('$layout.series.id','Use a valid box ID prefix.');
 if(!Number.isInteger(count)||count<1||count>256)return fail('$layout.series.count','Use a whole number from 1 to 256.');
 if(!Number.isInteger(index)||index<0||index>100000)return fail('$layout.series.index','Use a starting index from 0 to 100000.');
 if(!coord(first,3)||!coord(step,3))return fail('$layout.series.first','First and step must be [x,y,z] vectors.');
 if(count>1&&step.every(x=>x===0))return fail('$layout.series.step','Use a nonzero step for repeated objects.');
 return Array.from({length:count},(_,i)=>{
  const at:V3=[first[0]+i*step[0],first[1]+i*step[1],first[2]+i*step[2]];
  return safeBox([name+(index+i),material,at,size,bevel],'$layout.series.'+i);
 });
}

/** Independent jamb boxes and a lintel for a level opening running along local X. */
export function opening(p:OpeningOptions){
 if(!obj(p)||!only(p,['ids','size','clear','at','offset','materials','bevel']))
  return fail('$layout.opening','Use {ids,size,clear,materials,at?,offset?,bevel?}.');
 const {ids,size,clear,at=zero,offset=0,materials,bevel}=p;
 if(!Array.isArray(ids)||ids.length!==3||!ids.every(id)||new Set(ids).size!==3)
  return fail('$layout.opening.ids','Use three distinct IDs: left, right, lintel.');
 if(!coord(size,3)||!size.every(positive)||!coord(clear,2)||!clear.every(positive))
  return fail('$layout.opening.size','Use positive [width,height,depth] and [clearWidth,clearHeight].');
 if(!coord(at,3)||!Number.isFinite(offset))return fail('$layout.opening.at','Use a finite base center and opening offset.');
 if(!Array.isArray(materials)||materials.length<1||materials.length>2||!materials.every(label))
  return fail('$layout.opening.materials','Use [jambMaterial, lintelMaterial?].');
 const [w,h,d]=size,[cw,ch]=clear,[x,y,z]=at;
 const wl=w/2+offset-cw/2,wr=w/2-offset-cw/2;
 if(wl<=0||wr<=0||ch>=h)return fail('$layout.opening.clear','The opening must leave positive left/right jambs and lintel.');
 const left=safeBox([ids[0],materials[0],[x-w/2+wl/2,y+h/2,z],[wl,h,d],bevel],'$layout.opening.left');
 const right=safeBox([ids[1],materials[0],[x+w/2-wr/2,y+h/2,z],[wr,h,d],bevel],'$layout.opening.right');
 const head=safeBox([ids[2],materials[1]??materials[0],[x+offset,y+ch+(h-ch)/2,z],[cw,h-ch,d],bevel],'$layout.opening.head');
 return {left,right,head,parts:[left,right,head] as const};
}

/** Named sockets; tag defaults to the ID without an optional _anchor suffix. */
export function anchors(...rows:readonly AnchorRow[]):Socket[]{
 return rows.map((row,i)=>{
  const p='$layout.anchors.'+i;
  if(!Array.isArray(row)||row.length<2||row.length>3)return fail(p,'Use [id, at, tag?].');
  const [name,at,tag]=row,socket=tag??(typeof name==='string'?name.replace(/_anchor$/,''):undefined);
  if(!id(name)||!label(socket)||!coord(at,3))return fail(p,'Use a valid ID, an optional nonempty tag, and [x,y,z].');
  return {id:name,socket:socket!,at};
 });
}
