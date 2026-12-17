import {bounds,cross,dot,minus,plus,times,unit} from './geometry.js';
import type {MeshFace,Part,V3} from './types.js';
import type {SculptBrush} from './hero-sculpt.js';

interface ShapeStyle {
 /** Final radius / base radius. */ readonly tip?:number;
 /** Sideways arc / total length, in the local growth plane. */ readonly bend?:number;
 /** Out-of-plane tip drift / length. Ramps in toward the tip. */
 readonly curl?:number;
 /** Extra root radius as a fraction of the unflared radius, dissipating along the lower branch. */
 readonly flare?:number;
 readonly sprigs?:CoralSprigs;
 readonly forks?:readonly CoralFork[];
}
export interface CoralRoot extends ShapeStyle {
 readonly id:string;
 readonly at:V3;
 /** Direction only; does not encode the length. */ readonly aim:V3;
 readonly length:number;
 readonly radius:number;
}
export interface CoralFork extends ShapeStyle {
 readonly id:string;
 /** Position along parent, root=0 and tip=1. */ readonly at:number;
 /** Parent-length multiplier. */ readonly length:number;
 /** Parent radius at attachment multiplier. */ readonly radius:number;
 /** Angle away from the parent tangent, in degrees. */ readonly spread?:number;
 /** Around the local tangent: 0 right, 180 left, 90 toward the normal. */ readonly azimuth?:number;
}
export interface CoralSprigs {
 readonly count:number;
 readonly from?:number;
 readonly to?:number;
 readonly length?:number;
 readonly radius?:number;
 readonly spread?:number;
 /** Direction of the first sprig; subsequent ones alternate sides. */ readonly azimuth?:number;
 /** Fractional length/spacing/spread variation, off at 0. */ readonly variation?:number;
}
export interface CoralGrowthOptions {
 readonly id:string;
 readonly material:string;
 readonly roots:readonly CoralRoot[];
 /** Staghorn adds spare-budget fans; stout adds bulk but never any branches. */
 readonly profile?:'staghorn'|'stout';
 /** Geometric rib amplitude relative to local radius; 0 disables it. */
 readonly ridges?:number;
 readonly normal?:V3;
 readonly seed?:number;
 readonly sides?:number;
 readonly segments?:number;
 readonly maxTriangles?:number;
}
type Sample=readonly [number,number,number,number];
interface Branch {
 readonly id:string;
 readonly parent?:string;
 readonly at?:number;
 readonly points:readonly Sample[];
 readonly triangles:number;
}
type Arc={points:Sample[];length:number;frame:V3; tangent:(at:number)=>V3};
const eps=1e-9;
const rad=Math.PI/180;
function number(v:unknown,min:number,max:number,path:string):number{
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new Error(path+': expected '+min+'–'+max);
 return v;
}
function integer(v:unknown,min:number,max:number,path:string){
 const x=number(v,min,max,path);if(!Number.isInteger(x))throw new Error(path+': expected integer');return x;
}
function id(v:unknown,path:string){if(typeof v!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,27}$/.test(v))throw new Error(path+': expected 1–28 letters, digits, hyphens or underscores');return v;}
function vec(v:unknown,path:string):V3{
 if(!Array.isArray(v)||v.length!==3)throw new Error(path+': expected three coordinates');
 return [number(v[0],-1e4,1e4,path),number(v[1],-1e4,1e4,path),number(v[2],-1e4,1e4,path)];
}
function direction(v:unknown,path:string):V3{const a=vec(v,path);if(Math.hypot(...a)<eps)throw new Error(path+': direction cannot be zero');return unit(a);}
const fields=(value:unknown,allowed:string[],path:string)=>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(path+': expected object');
 for(const key of Object.keys(value))if(!allowed.includes(key))throw new Error(path+'.'+key+': unknown property');
};
function right(t:V3,n:V3):V3{
 const r=cross(t,n);return unit(Math.hypot(...r)>eps?r:cross(t,Math.abs(t[0])<.7?[1,0,0]:[0,1,0]));
}
function curve(at:V3,aim:V3,side:V3,length:number,radius:number,tip:number,bend:number,n:number,flare=0,curl=0):Arc{
 const frame=unit(cross(side,aim));
 const tangent=(t:number)=>{const v=plus(aim,times(side,2*t*bend));return unit(curl?plus(v,times(frame,3*curl*t*t)):v);};
 const points:Sample[]=Array.from({length:n+1},(_,i)=>{
  const t=i/n, rr=radius*(tip+(1-tip)*Math.pow(1-t,1.32)+(flare?flare*Math.pow(1-t,5):0));
  const point=plus(at,plus(times(aim,length*t),times(side,length*bend*t*t)));
  return [...(curl?plus(point,times(frame,length*curl*t*t*t)):point),rr] as Sample;
 });
 return {points,length,frame,tangent};
}
function sample(a:Arc,t:number):Sample{
 const x=t*(a.points.length-1),i=Math.floor(x),dt=x-i,p=a.points[i],q=a.points[i+1]??p;
 return [p[0]+(q[0]-p[0])*dt,p[1]+(q[1]-p[1])*dt,p[2]+(q[2]-p[2])*dt,p[3]+(q[3]-p[3])*dt];
}
function mesh(id:string,material:string,a:Arc,sides:number,rounded=false,ridges=0):Part&{shape:'mesh'}{
 const vertices:V3[]=[],faces:MeshFace[]=[];
 // A few uneven longitudinal ribs, with restrained changes along the sweep.
 // Derive the phase from the stable branch key, not traversal order.
 const phase=ridges?hash(id,307)*2*Math.PI:0;
 const rib=(angle:number,t:number)=>1+ridges*(.72*Math.cos(3*angle+phase+t*.9)+.28*Math.cos(2*angle-phase+t*5.2));
 for(let i=0;i<a.points.length;i++){
  const [x,y,z,r]=a.points[i],forward=a.tangent(i/(a.points.length-1)),u=right(forward,a.frame),v=cross(forward,u);
  for(let j=0;j<sides;j++){
   const ang=j*2*Math.PI/sides;
   const rr=ridges?r*rib(ang,i/(a.points.length-1)):r;
   vertices.push(plus([x,y,z],plus(times(u,rr*Math.cos(ang)),times(v,rr*Math.sin(ang)))));
  }
 }
 for(let i=0;i<a.points.length-1;i++)for(let j=0;j<sides;j++){
  const lo=i*sides+j,nx=i*sides+(j+1)%sides,up=lo+sides,ne=nx+sides;
  faces.push({id:'wall-'+i+'-'+j+'-a',vertices:[lo,nx,ne]},{id:'wall-'+i+'-'+j+'-b',vertices:[lo,ne,up]});
 }
 const end=(a.points.length-1)*sides;
 faces.push({id:'root-cap',vertices:Array.from({length:sides},(_,j)=>sides-1-j)});
 if(rounded){
  const [x,y,z,r]=a.points[a.points.length-1],forward=a.tangent(1),u=right(forward,a.frame),v=cross(forward,u);
  const center=plus([x,y,z],times(forward,r*.68));
  for(let j=0;j<sides;j++){
   const ang=j*2*Math.PI/sides;
   const rr=ridges?r*.66*rib(ang,1):r*.66;
   vertices.push(plus(center,plus(times(u,rr*Math.cos(ang)),times(v,rr*Math.sin(ang)))));
  }
  const pole=vertices.length;
  vertices.push(plus([x,y,z],times(forward,r*.96)));
  for(let j=0;j<sides;j++){
   const current=end+j,next=end+(j+1)%sides;
   faces.push({id:'round-tip-'+j+'-a',vertices:[current,next,next+sides]},
    {id:'round-tip-'+j+'-b',vertices:[current,next+sides,current+sides]},
    {id:'round-tip-'+j+'-c',vertices:[current+sides,next+sides,pole]});
  }
 }else faces.push({id:'tip-cap',vertices:Array.from({length:sides},(_,j)=>end+j)});
 return {id,material,shape:'mesh',vertices,faces};
}
function hash(s:string,n:number){
 let h=(0x811c9dc5^n)>>>0;
 for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);
 h^=h>>>16;h=Math.imul(h,0x85ebca6b);h^=h>>>13;h=Math.imul(h,0xc2b2ae35);h^=h>>>16;return (h>>>0)/4294967296;
}
const baseKeys=['id','tip','bend','curl','flare','forks','sprigs'];
/** Build a controllable seeded tree of tapered faceted branches, rooted on the parent sweep. */
export function coralGrowth(o:CoralGrowthOptions){
 fields(o,['id','material','roots','normal','seed','sides','segments','maxTriangles','profile','ridges'],'coralGrowth');
 if(o.profile!==undefined&&o.profile!=='staghorn'&&o.profile!=='stout')throw new Error('profile: expected staghorn or stout');
 const staghorn=o.profile==='staghorn',stout=o.profile==='stout',round=staghorn||stout;
 const ridges=number(o.ridges===undefined?(stout ? .14 : 0):o.ridges,0,.24,'ridges');
 const name=id(o.id,'id');
 if(typeof o.material!=='string'||!o.material.length)throw new Error('material: expected palette key');
 if(!Array.isArray(o.roots)||o.roots.length<1||o.roots.length>12)throw new Error('roots: provide 1–12 distinct roots');
 const normal=direction(o.normal??[0,0,1],'normal'),seed=integer(o.seed??7,0,4294967295,'seed');
 const sides=integer(o.sides??7,4,16,'sides'),seg=integer(o.segments??5,2,12,'segments');
 const tri=2*sides*seg+(sides-2)+(round?3*sides:sides-2),budget=integer(o.maxTriangles??(round?3000:3200),1,50000,'maxTriangles');
 const parts:(Part&{shape:'mesh'})[]=[],brushes:SculptBrush[]=[],branches:Branch[]=[];
 const ids=new Set<string>();
 const terminals:{key:string;a:Arc;depth:number}[]=[];
 function emit(s:CoralRoot|CoralFork,a:Arc,key:string,depth:number,parent?:string,at?:number,automatic=false){
  if(depth>4||parts.length>=64)throw new Error('growth exceeds 5 levels or 64 branches');
  if((parts.length+1)*tri>budget)throw new Error('maxTriangles exceeded at '+key+'; reduce branches, sides, or segments');
  if(ids.has(key))throw new Error('duplicate branch id '+key);
  ids.add(key);
  parts.push(mesh(key,o.material,a,sides,round,ridges));
  // HeroSculpt is intentionally optional: its brush and field limits may be tighter than fast mesh parts.
  brushes.push({id:key,shape:'stroke',points:a.points,blend:Math.min(.12,a.points[0][3]*.28)});
  branches.push({id:key,...(parent!==undefined?{parent,at}:{}),points:a.points,triangles:tri});
  if(s.forks!==undefined&&(!Array.isArray(s.forks)||s.forks.length>10))throw new Error(key+': provide up to 10 explicit forks');
  const forks:CoralFork[]=[...(s.forks??[])];
  if(s.sprigs!==undefined){
   const v=s.sprigs;
   fields(v,['count','from','to','length','radius','spread','azimuth','variation'],key+'.sprigs');
   const count=integer(v.count,1,8,'sprigs.count'),from=number(v.from??.28,.12,.92,'sprigs.from'),to=number(v.to??.83,from,.92,'sprigs.to');
   if(count>1&&to-from<.08)throw new Error('sprigs needs at least 0.08 of parent span');
   const variation=number(v.variation??.14,0,.45,'sprigs.variation');
   const length=number(v.length??.39,.12,.8,'sprigs.length'),radius=number(v.radius??.55,.12,.72,'sprigs.radius');
   const spread=number(v.spread??42,12,80,'sprigs.spread'),azimuth=number(v.azimuth??0,-360,360,'sprigs.azimuth');
   for(let i=0;i<count;i++){
    const token=key+'-sprig'+(i+1),rand=(field:string)=>2*hash(token+field,seed)-1;
    const step=(to-from)/Math.max(count-1,1),t=count===1?(from+to)*.5:from+(i+rand('at')*variation)*step;
    forks.push({id:'sprig'+(i+1),at:Math.max(.12,Math.min(.92,t)),
     length:length*(1+variation*rand('len'))*(1-.28*i/Math.max(count-1,1)),
     radius,spread:spread*(1+.4*variation*rand('spread')),
     azimuth:azimuth+(i%2===0?0:180)+20*variation*rand('az'),bend:.22});
   }
  }
  if(staghorn&&!automatic&&depth<4){
   // A proximal fork does not dress a bare crown. Leave true authored end fans alone.
   const upperAuthored=forks.some(f=>f.at>.73);
   if(!upperAuthored)terminals.push({key,a,depth});
  }
  for(const f of forks)fork(f,a,key,depth);
 }
 function fork(f:CoralFork,a:Arc,key:string,depth:number,automatic=false){
   fields(f,[...baseKeys,'at','length','radius','spread','azimuth'],key+'.fork');
   const child=key+'-'+id(f.id,key+'.id');
   if(child.length>79)throw new Error('combined branch id too long: '+child);
   const t=number(f.at,.12,.92,child+'.at'),len=a.length*number(f.length,.08,1,child+'.length');
   const [x,y,z,pr]=sample(a,t),radius=pr*number(f.radius,.08,stout ? .94 : .76,child+'.radius');
   if(len<.008||radius<.0002)throw new Error(child+': branch too small; increase parent or fork proportions');
   const forward=a.tangent(t),localRight=right(forward,a.frame),localFront=times(cross(forward,localRight),-1);
   const angle=number(f.azimuth??0,-720,720,child+'.azimuth')*rad;
   const spread=number(f.spread??40,6,85,child+'.spread')*rad;
   const lateral=plus(times(localRight,Math.cos(angle)),times(localFront,Math.sin(angle)));
   const aim=plus(times(forward,Math.cos(spread)),times(lateral,Math.sin(spread)));
   const outward=unit(minus(lateral,times(aim,dot(lateral,aim))));
   emit(f,curve([x,y,z],aim,outward,len,radius,number(f.tip??(stout ? .69 : .16),.04,.85,child+'.tip'),
    number(f.bend??.18,-.57,.57,child+'.bend'),seg,number(f.flare===undefined?(stout ? .18 : 0):f.flare,0,.8,child+'.flare'),number(f.curl??0,-.62,.62,child+'.curl')),child,depth+1,key,t,automatic);
 }
 for(const r of o.roots){
  fields(r,[...baseKeys,'at','aim','length','radius'],'root');
  const key=name+'-'+id(r.id,'root.id'),aim=direction(r.aim,key+'.aim'),at=vec(r.at,key+'.at');
  const length=number(r.length,.02,100,key+'.length'),radius=number(r.radius,.002,100,key+'.radius');
  emit(r,curve(at,aim,right(aim,normal),length,radius,number(r.tip??(stout ? .64 : .16),.04,.85,key+'.tip'),
   number(r.bend??.14,-.57,.57,key+'.bend'),seg,number(r.flare===undefined?(stout ? .44 : 0):r.flare,0,.8,key+'.flare'),number(r.curl??0,-.62,.62,key+'.curl')),key,0);
 }
 if(staghorn){
  // First pay for all explicitly authored branches, then spread automatic tips among
  // the strongest available axes so a tight budget cannot erase authored choices.
  const ranked=terminals.filter(({key,a})=>key.length<=74&&a.length>=.039&&sample(a,.76)[3]>=.0006)
   .sort((p,q)=>q.a.length-p.a.length||(p.key<q.key?-1:p.key>q.key?1:0));
  for(let i=0;i<3;i++)for(const {key,a,depth} of ranked){
   if(parts.length>=64||(parts.length+1)*tri>budget)break;
   const rand=(f:string)=>hash(key+'-fan'+i+f,seed);
   const yaw=22*(rand('yaw')-.5);
   fork({id:'fan'+(i+1),at:[.66,.75,.83][i]+.035*(rand('at')-.5),
    length:[.37,.31,.25][i]*(.88+.24*rand('len')),radius:.74-.025*i,
    spread:[47,52,35][i]+8*(rand('spread')-.5),azimuth:[12,192,77][i]+yaw,
    tip:.53,bend:.20+.15*rand('bend')},a,key,depth,true);
  }
 }
 return {parts,brushes,report:{branches,triangles:parts.length*tri,bounds:bounds(parts.flatMap(p=>p.vertices)),seed,sides,segments:seg}};
}
