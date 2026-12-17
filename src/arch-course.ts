import type {Part,V2} from './types.js';
import {RecipeError} from './compile.js';

export type ArchBlock = {material?:string;thickness?:number};
export type ArchCourse={
 id:string; center:V2; radius:V2; thickness:number; material:string;
 z?:number; depth?:number; count?:number; gap?:number; samples?:number;
 blocks?:Readonly<Record<number,ArchBlock>>;
};
const error=(p:string,m:string):never=>{throw new RecipeError([{path:'$arch'+p,code:'ARCH_COURSE',message:m,severity:'error'}]);};
const num=(v:unknown,a:number,b:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
const name=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,39}$/.test(v);
const point=(v:unknown,a:number,b:number):v is V2=>Array.isArray(v)&&v.length===2&&num(v[0],a,b)&&num(v[1],a,b);
/** An editable elliptical half-arch course, from right spring stone, index 0 toward the left spring. */
export function archCourse(o:ArchCourse):Extract<Part,{shape:'extrude'}>[]{
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!['id','center','radius','thickness','material','z','depth','count','gap','samples','blocks'].includes(k)))
  return error('','Use an arch course settings object.');
 const {id,center,radius,thickness,material,z=0,depth=.12,count=9,gap=.017,samples=3,blocks={}}=o;
 if(!name(id)||!name(material))return error('.id','Use a stable ID and palette material.');
 if(!point(center,-10000,10000)||!point(radius,.01,1000))return error('.radius','Use a finite center and positive XY radii.');
 if(!num(thickness,.001,10)||!num(z,-10000,10000)||!num(depth,.001,10))
  return error('.depth','Use positive thickness and depth, with a finite Z.');
 if(!Number.isInteger(count)||count<3||count>32||!Number.isInteger(samples)||samples<2||samples>8)
  return error('.count','Use 3–32 sections and 2–8 samples.');
 if(!num(gap,0,.25))return error('.gap','Use a fraction from 0 to 0.25 of each angular block width.');
 if(!blocks||typeof blocks!=='object'||Array.isArray(blocks))return error('.blocks','Use sparse block-indexed overrides.');
 for(const [k,b] of Object.entries(blocks)){
  if(!/^(0|[1-9][0-9]*)$/.test(k)||+k>=count||!b||typeof b!=='object'||Array.isArray(b)||
   Object.keys(b).some(k=>!['material','thickness'].includes(k))||
   (b.material!==undefined&&!name(b.material))||(b.thickness!==undefined&&!num(b.thickness,.001,10)))
   return error('.blocks.'+k,'Choose an existing block index and optional material or positive thickness.');
 }
 return Array.from({length:count},(_,i)=>{
  const b=blocks[i],t=b?.thickness??thickness;
  const x=(k:number)=>Math.PI*(i+gap/2+k*(1-gap)/samples)/count;
  const row=(d:number)=>Array.from({length:samples+1},(_,k):V2=>[
   center[0]+(radius[0]+d)*Math.cos(x(k)),center[1]+(radius[1]+d)*Math.sin(x(k))
  ]);
  return {id:id+'-'+i,shape:'extrude',outline:row(t).concat(row(0).reverse()),depth,material:b?.material??material,at:[0,0,z]};
 });
}
