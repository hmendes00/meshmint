import {RecipeError} from './compile.js';
import {landingLip} from './landing-lip.js';
import type {LandingSpan,LandingLipOptions} from './landing-lip.js';
import type {PointLightRecipe} from './types.js';

export type ProtectedLanding=LandingSpan&{front:number;depth:number};
export type StageLight=PointLightRecipe&{protectRoute?:boolean};
export type RouteStage={
 landings:readonly ProtectedLanding[];
 edge:Omit<LandingLipOptions,'front'|'depth'|'profile'> & {drop:number};
 lights?:readonly StageLight[]; buffer?:number;
};
const bad=(path:string,message:string):never=>{throw new RecipeError([{code:'ROUTE_STAGE',path:'$stage'+path,message,severity:'error'}]);};
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=10000;
/** Build exact-span marker lips and optionally limit accent lights before the route. */
export function routeStage({landings,edge,lights=[],buffer=.05}:RouteStage){
 if(!Array.isArray(landings)||landings.length<1||landings.length>64||!edge||!finite(edge.drop))
  return bad('.landings','Provide 1–64 ledges and an edge style with a finite drop.');
 if(!Array.isArray(lights)||lights.length>32||!finite(buffer)||buffer<0)return bad('.lights','Use up to 32 lights and a nonnegative route buffer.');
 const ids=new Set<string>();
 const parts=landings.map((l,i)=>{
  if(!l||typeof l.id!=='string'||ids.has(l.id))return bad('.landings.'+i,'Give each landing a unique ID.');
  ids.add(l.id);
  return landingLip(l,{...edge,front:l.front,depth:l.depth,profile:[[0,edge.drop],[1,edge.drop]]});
 });
 ids.clear();
 const report:{id:string;range:number;requested:number;limited:boolean}[]=[];
 const lamps=lights.map((l,i):PointLightRecipe=>{
  const p='.lights.'+i;
  if(!l||typeof l.id!=='string'||!l.id.trim()||ids.has(l.id)||!Array.isArray(l.at)||l.at.length!==3||![...l.at].every(finite)||
   typeof l.color!=='string'||!/^#[0-9a-f]{6}$/i.test(l.color)||!finite(l.range)||l.range<=0||!finite(l.intensity)||l.intensity<0||
   (l.protectRoute!==undefined&&typeof l.protectRoute!=='boolean'))
   return bad(p,'Use a unique light ID, finite XYZ, hex color, positive range, and nonnegative intensity.');
  ids.add(l.id);
  const [x,y,z]=l.at;
  const distance=(s:ProtectedLanding)=>Math.hypot(Math.max(s.x0-x,0,x-s.x1),y-s.y,Math.max(s.front-s.depth-z,0,z-s.front));
  const range=l.protectRoute?Math.min(l.range,...landings.map(distance).map(d=>d-buffer)):l.range;
  if(range<.01)return bad(p+'.range','Move this accent away from the protected landing, or mark it as a route light.');
  const {protectRoute:_routing,...light}=l;
  report.push({id:l.id,range,requested:l.range,limited:range<l.range});
  return {...light,range};
 });
 return {parts,lights:lamps,report};
}
