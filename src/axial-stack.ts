import {RecipeError} from './compile.js';
import type {Part,V3} from './types.js';

export type AxisStage = {
 id:string; end:number; radius:number; endRadius?:number; material:string;
};
export type AxialStack = {
 id:string; from:V3; to:V3; stages:readonly AxisStage[]; sides?:number;
};
const bad=(p:string,m:string):never=>{throw new RecipeError([{path:'$axial'+p,code:'AXIAL_STACK',message:m,severity:'error'}]);};
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const label=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,39}$/.test(v);
const point=(v:unknown):v is V3=>Array.isArray(v)&&v.length===3&&[...v].every(x=>finite(x)&&Math.abs(x)<=10000);

/** Lay out a contiguous turned assembly between two named-in-source drawing points.
 * Each stage is a regular editable cylinder/cone part. No collision or physics is inferred. */
export function axialStack(opts:AxialStack):Extract<Part,{shape:'cylinder'}>[]{
 if(!opts||typeof opts!=='object'||Array.isArray(opts)||
  Object.keys(opts).some(k=>!['id','from','to','stages','sides'].includes(k)))
  return bad('','Use {id,from,to,stages,sides?}.');
 const {id,from,to,stages,sides=16}=opts;
 if(!label(id))return bad('.id','Use a short stable assembly ID.');
 if(!point(from)||!point(to))return bad(!point(from)?'.from':'.to','Use three finite coordinates within ±10000.');
 const d:V3=[to[0]-from[0],to[1]-from[1],to[2]-from[2]];
 const length=Math.hypot(...d);
 if(length<.001)return bad('.to','Separate the endpoints by at least 0.001 m.');
 if(!Number.isInteger(sides)||sides<3||sides>64)return bad('.sides','Use 3–64 sides.');
 if(!Array.isArray(stages)||!stages.length||stages.length>24)return bad('.stages','Use 1–24 contiguous stages.');
 const deg=180/Math.PI;
 const rotate:V3=[Math.atan2(d[2],Math.hypot(d[0],d[1]))*deg,0,Math.atan2(-d[0],d[1])*deg];
 const ids=new Set<string>();let start=0;
 const result:Array<Extract<Part,{shape:'cylinder'}>>=Array.from(stages,(s,i)=>{
  const key='.stages.'+i;
  if(!s||typeof s!=='object'||Array.isArray(s)||Object.keys(s).some(k=>!['id','end','radius','endRadius','material'].includes(k)))return bad(key,'Use {id,end,radius,endRadius?,material}.');
  if(!label(s.id)||ids.has(s.id))return bad(key+'.id','Use a unique stable stage ID.');
  ids.add(s.id);
  if(!label(s.material))return bad(key+'.material','Use a stable palette ID.');
  if(!finite(s.end)||s.end>1||s.end<=start||(s.end-start)*length<.00001)
   return bad(key+'.end','Use increasing fractions no greater than 1, with at least 0.00001 m per stage.');
  if(!finite(s.radius)||s.radius<.00001||s.radius>1000||
    (s.endRadius!==undefined&&(!finite(s.endRadius)||s.endRadius<0||s.endRadius>1000)))
   return bad(key+'.radius','Use a positive start radius and a nonnegative optional end radius.');
  const mid=(start+s.end)/2,at:V3=[from[0]+d[0]*mid,from[1]+d[1]*mid,from[2]+d[2]*mid];
  const height=(s.end-start)*length;start=s.end;
  return {id:id+'-'+s.id,shape:'cylinder',material:s.material,radius:s.radius,
   ...(s.endRadius===undefined?{}:{topRadius:s.endRadius}),sides,height,at,rotate};
 });
 if(start!==1)return bad('.stages.'+(stages.length-1)+'.end','The final stage must end at 1 to reach both endpoints.');
 return result;
}
