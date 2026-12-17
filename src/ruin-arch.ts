import {RecipeError} from './compile.js';
import {facetRelief} from './facet-relief.js';
import type {Part,V2} from './types.js';

export type RuinArchPlan={
 id:string;
 /** Clear nominal width and springline height in metres. */
 opening:V2;
 rise:number;thickness:number;depth:number;material:string;
 accent?:string;stones?:number;courses?:number;seed?:number;
 /** 0–1: irregular joints/depth and outer profile, never the nominal opening. */
 weather?:number;
 /** -1–1: opposite distribution of stone masses; positive weights the right. */
 asymmetry?:number;
 /** From right springline to left, removing thickness on the outer face only. */
 breaks?:readonly {stone:number;amount:number}[];
};
const fail=(part:string,message:string):never=>{throw new RecipeError([{code:'RUIN_ARCH',path:'$ruinArch'+part,message,severity:'error'}]);};
const inRange=(x:unknown,a:number,b:number):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=a&&x<=b;
const label=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,29}$/.test(x);
function generator(seed:number){
 let s=seed|0;
 return ()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
}

/**
 * Make a complete ruin, not an arch component: dimensional opening,
 * radially joined voussoirs, courses, intentional chips and independent depth.
 * Standard editable parts are emitted, with stable IDs across seed changes.
 */
export function ruinArch(plan:RuinArchPlan):Part[]{
 if(!plan||typeof plan!=='object'||Array.isArray(plan)||Object.keys(plan).some(k=>!['id','opening','rise','thickness','depth','material','accent','stones','courses','seed','weather','asymmetry','breaks'].includes(k)))return fail('','Use a ruin arch plan.');
 const {id,opening,rise,thickness,depth,material,accent=material,stones=11,courses=5,seed=1,weather=.65,asymmetry=.4,breaks=[]}=plan;
 if(![id,material,accent].every(label))return fail('.id','Use short stable IDs for the arch and palette entries.');
 if(!Array.isArray(opening)||opening.length!==2||!opening.every(v=>inRange(v,.1,20)))return fail('.opening','Use [clear width, springline height] in metres.');
 if(!inRange(rise,.05,20)||!inRange(thickness,.03,10)||!inRange(depth,.02,10))return fail('.depth','Provide positive rise, thickness and depth.');
 if(!Number.isSafeInteger(stones)||stones<5||stones>19||!Number.isSafeInteger(courses)||courses<3||courses>9)return fail('.stones','Use 5–19 radial stones and 3–9 pier courses.');
 if(!Number.isInteger(seed)||!inRange(seed,0,4294967295)||!inRange(weather,0,1)||!inRange(asymmetry,-1,1))return fail('.weather','Use an unsigned 32-bit seed, weather in 0–1 and asymmetry in -1–1.');
 if(!Array.isArray(breaks)||breaks.length>6)return fail('.breaks','Use at most six outer-edge chip overrides.');
 const damages=new Map<number,number>();
 for(const [i,b] of breaks.entries()){
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>k!=='stone'&&k!=='amount')||!Number.isSafeInteger(b.stone)||b.stone<0||b.stone>=stones||!inRange(b.amount,0,.58)||damages.has(b.stone))
   return fail('.breaks.'+i,'Use a unique stone index and an outer thickness fraction from 0 to 0.58.');
  damages.set(b.stone,b.amount);
 }
 const [span,spring]=opening,half=span/2+Math.min(.006,span*.015),rng=generator(seed);
 const noise=()=>rng()*2-1;
 const parts:Part[]=[];
 function relief(name:string,outline:V2[],z:number,r:number):Part{
  try{
   return facetRelief({id:name,outline,material,root:-depth/2,rim:z,peak:z+r*1.04,
    rings:[[.11,z+r,accent]]});
  }catch(e){
   if(e instanceof RecipeError&&e.message.includes('silhouette has no visible center')){
    const h=z+r+depth/2;return {id:name,shape:'extrude',outline,depth:h,at:[0,0,-depth/2+h/2],material};
   }
   throw e;
  }
 }
 // Shared but irregular boundary rays: angular spans differ, and no relief
 // vertex ever strays into a neighbouring sector.
 const joints=Array.from({length:stones+1},(_,i)=>Math.PI*(i+((i===0||i===stones)?0:noise()*.21*weather))/stones);
 for(let i=0;i<stones;i++){
  const a=joints[i],b=joints[i+1],gap=(b-a)*(.017+rng()*.018*weather);
  const aa=a+gap,bb=b-gap,out:V2[]=[],inner:V2[]=[];
  const t=thickness*(1+(.15*noise()*weather+.13*asymmetry*Math.cos((aa+bb)/2)));
  const tendency=rng(),size=rng();
  const chip=damages.get(i)??((tendency<weather*.27)?(.14+size*.17)*weather:0);
  const widths=[t*(1+noise()*.06*weather),t*(1-chip),t*(1+noise()*.07*weather)];
  for(let j=0;j<3;j++){
   const q=aa+(bb-aa)*j/2,c=Math.cos(q),s=Math.sin(q);
   out.push([(half+widths[j])*c,spring+(rise+widths[j])*s]);inner.push([half*c,spring+rise*s]);
  }
  const z=depth*(.31+noise()*.13*weather),facet=depth*(.12+rng()*.045);
  parts.push(relief(id+'-arc-'+i,[...out,...inner.reverse()],z,facet));
 }
 for(const side of [-1,1])for(let i=0;i<courses;i++){
  const v=i/courses,s=(i+1)/courses,y=spring*v,top=spring*s;
  const w=thickness*(1+(1-v)*(.23+.09*side*asymmetry)+noise()*.17*weather);
  const gap=(top-y)*(.013+rng()*.012),x=half+Math.max(0,noise())*thickness*.055*weather;
  const atBottom=i===0?0:y+gap,atTop=i===courses-1?spring+.003:top-gap;
  const cut=(.15+rng()*.13)*Math.min(w,atTop-atBottom)*(.48+weather*.52);
  const outline:V2[]=[[x,atBottom],[x+w-cut,atBottom],[x+w,atBottom+cut*1.2],
   [x+w-cut*.25,atTop-cut*.72],[x+w-cut*1.2,atTop],[x+cut*.27,atTop],[x,atTop-cut*.42]];
  const z=depth*(.34+weather*.12*noise()),r=depth*(.105+rng()*.05);
  parts.push(relief(id+'-'+(side===1?'east':'west')+'-'+i,outline.map(([a,b])=>[a*side,b]),z,r));
 }
 return parts;
}
