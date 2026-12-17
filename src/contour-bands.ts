import type {V2} from './types.js';
import {RecipeError} from './compile.js';
import {polygon} from './geometry.js';

export type BandStation=readonly [x:number,y:number,left:number,right:number];
export type BandRegion={id:string; across:V2; range?:V2; taper?:number};
export type ContourBands={id:string;stations:readonly BandStation[];samples?:number;bands?:readonly BandRegion[]};
export type FilledContour={id:string;outline:V2[]};
const fail=(key:string,message:string):never=>{
 throw new RecipeError([{path:'$bands'+key,code:'CONTOUR_BANDS',message,severity:'error'}]);
};
const num=(v:unknown,a:number,b:number,p:string):number=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b?v:fail(p,`Use a finite number from ${a} to ${b}.`);
const name=(v:unknown,p:string):string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,39}$/.test(v)?v:fail(p,'Use a short stable ID, with letters, numbers, underscores, dots or dashes.');
const interval=(v:unknown,a:number,b:number,p:string):V2=>{
 if(!Array.isArray(v)||v.length!==2)return fail(p,'Use [start,end].');
 const x=num(v[0],a,b,p+'.0'),y=num(v[1],a,b,p+'.1');
 return y-x>=.005?[x,y]:fail(p,'Start must be at least 0.005 before end.');
};
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
function prune(pts:V2[]):V2[]{
 let again=true;
 while(again&&pts.length>3){
  again=false;
  for(let i=0;i<pts.length;i++){
   const prev=pts[(i+pts.length-1)%pts.length],p=pts[i],q=pts[(i+1)%pts.length];
   const ux=p[0]-prev[0],uy=p[1]-prev[1],vx=q[0]-p[0],vy=q[1]-p[1];
   if(Math.hypot(vx,vy)<1e-9||((ux*vx+uy*vy)>=0&&Math.abs(ux*vy-uy*vx)<1e-9)){
    pts.splice(i,1);again=true;break;
   }
  }
 }
 return pts;
}
/** Filled layered contours that share a single independently sized two-sided spine.
 * The body uses the full spine. Raised color faces and recessed accents use named bands. */
export function contourBands(input:ContourBands):FilledContour[]{
 if(!input||typeof input!=='object'||Array.isArray(input))return fail('','Use an object with id and stations.');
 const id=name(input.id,'.id');
 if(!Array.isArray(input.stations)||input.stations.length<2||input.stations.length>16)
  return fail('.stations','Use 2–16 [x,y,left,right] stations.');
 const stations:BandStation[]=input.stations.map((s,i)=>{
  const p='.stations.'+i;
  if(!Array.isArray(s)||s.length!==4)return fail(p,'Use [x,y,left,right].');
  const x=num(s[0],-10000,10000,p+'.0'),y=num(s[1],-10000,10000,p+'.1'),
   l=num(s[2],0,1000,p+'.2'),r=num(s[3],0,1000,p+'.3');
  if(l+r<.001&&i!==0&&i!==input.stations.length-1)return fail(p,'Only the first and last stations may taper to a point.');
  return [x,y,l,r];
 });
 const steps=num(input.samples??4,1,12,'.samples'),d=stations.length-1;
 if(!Number.isInteger(steps)||d*steps>60)return fail('.samples','Use a whole number and at most 60 sampled segments per band.');
 for(let i=1;i<stations.length;i++)if(Math.hypot(stations[i][0]-stations[i-1][0],stations[i][1]-stations[i-1][1])<.001)
  return fail('.stations.'+i,'Keep consecutive stations distinct.');
 const bands=input.bands??[];
 if(!Array.isArray(bands)||bands.length>16)return fail('.bands','Use up to 16 named bands.');
 const used=new Set(['body']);
 const spec=[{id:'body',across:[-1,1] as V2,range:[0,1] as V2,taper:0},...bands.map((b,i)=>{
  const p='.bands.'+i;
  if(!b||typeof b!=='object'||Array.isArray(b))return fail(p,'Use an object with id and across.');
  const tag=name(b.id,p+'.id');
  if(used.has(tag))return fail(p+'.id','Band ID must be unique; body is reserved.');
  used.add(tag);
  return {id:tag,across:interval(b.across,-1,1,p+'.across'),range:b.range===undefined?[0,1] as V2:interval(b.range,0,1,p+'.range'),
   taper:num(b.taper??0,0,.5,p+'.taper')};
 })];
 const sample=(t:number)=>{
  const i=Math.min(d-1,Math.floor(t*d)),u=t*d-i,p=stations[Math.max(0,i-1)],a=stations[i],b=stations[i+1],q=stations[Math.min(d,i+2)];
  const c=(j:0|1)=>.5*(2*a[j]+(-p[j]+b[j])*u+(2*p[j]-5*a[j]+4*b[j]-q[j])*u*u+(-p[j]+3*a[j]-3*b[j]+q[j])*u*u*u);
  const v=(j:0|1)=>.5*((-p[j]+b[j])+2*(2*p[j]-5*a[j]+4*b[j]-q[j])*u+3*(-p[j]+3*a[j]-3*b[j]+q[j])*u*u);
  const dx=v(0),dy=v(1),len=Math.hypot(dx,dy);
  if(len<1e-7)return fail('.stations','The spine doubles back at a station. Move it to restore tangent continuity.');
  return [c(0),c(1),-dy/len,dx/len,mix(a[2],b[2],u),mix(a[3],b[3],u)] as const;
 };
 return spec.map((b,i)=>{
  const [lo,hi]=b.range,[a,z]=b.across,mid=(a+z)/2,head:V2[]=[],tail:V2[]=[];
  const grid=d*steps,ts=[lo,...Array.from({length:grid-1},(_,j)=>(j+1)/grid).filter(t=>t>lo+1e-10&&t<hi-1e-10),hi];
  if(ts.length===2)ts.splice(1,0,(lo+hi)/2);
  for(const t of ts){
   const [px,py,nx,ny,l,r]=sample(t),u=(t-lo)/(hi-lo);
   const s=b.taper?Math.max(0,Math.min(1,u/b.taper,(1-u)/b.taper)):1;
   for(const [side,ring] of [[mix(mid,a,s),head],[mix(mid,z,s),tail]] as const){
    const v=side<0?side*l:side*r;ring.push([px+nx*v,py+ny*v]);
   }
  }
  const outline=prune(head.concat(tail.reverse())),p=i===0?'.stations':'.bands.'+(i-1);
  try{return {id:id+'-'+b.id,outline:polygon(outline).p};}
  catch(e){return fail(p,(e instanceof Error?e.message:'Invalid outline.')+' Reduce the local width or loosen the bend.');}
 });
}
