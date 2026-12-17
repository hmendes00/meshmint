type Foot='left'|'right';
export type StridePlan={duration:number;reach:number;stance:number;scale:number;ankleY:number;swingLift:number;toeAngle?:number};
const wrap=(n:number)=>((n%1)+1)%1;
const valid=(n:unknown,lo:number,hi:number):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=lo&&n<=hi;
/** Authors a two-step sprint. Tie the clip to actual distance, not attempted velocity. */
export function createStride(p:StridePlan){
 if(!p||!valid(p.duration,.05,10)||!valid(p.reach,.01,10)||!valid(p.stance,.05,.5)||
   !valid(p.scale,.01,100)||!valid(p.ankleY,0,10)||!valid(p.swingLift,.005,10)||!valid(p.toeAngle??20,0,70))
  throw new RangeError('Provide duration, reach, stance (5–50% per foot), scale, ankleY and swingLift.');
 const {duration,reach,stance,scale,ankleY,swingLift,toeAngle=20}=p;
 const distancePerCycle=2*reach*scale/stance;
 const norm=(time:number,foot:Foot)=>{
  if(!Number.isFinite(time)||!['left','right'].includes(foot))throw new RangeError('Use a finite time and left or right foot.');
  return wrap(time/duration+(foot==='right'?.5:0));
 };
 return {
  distancePerCycle,duration,
  advance:(time:number,distance:number)=>{
   if(!Number.isFinite(time)||!Number.isFinite(distance)||distance<0)throw new RangeError('Use finite time and nonnegative actual distance.');
   return duration*wrap(time/duration+distance/distancePerCycle);
  },
  sample:(time:number,foot:Foot)=>{
   const phase=norm(time,foot);
   if(phase<=stance)return {x:reach*(1-2*phase/stance),y:ankleY,angle:0,contact:true};
   const u=(phase-stance)/(1-stance),s=u*u*(3-2*u);
   return {x:reach*(2*s-1),y:ankleY+swingLift*Math.sin(Math.PI*u)**1.2,
    angle:-toeAngle*Math.sin(2*Math.PI*u),contact:false};
  },
  contacts:(time:number):readonly Foot[]=>(['left','right'] as const).filter(k=>norm(time,k)<=stance),
 };
}
export type PlantPoint={x:number;y:number};
export type PlantFrame={time:number;groundY:number;left?:PlantPoint;right?:PlantPoint};
export type PlantLimits={vertical:number;drift:number;minSamples?:number};
/** Report same-foot motion only during contiguous, explicitly labelled contact.
 * Values must come from evaluated world-space sole markers, not rig-local joints. */
export function reviewStrideContact(frames:readonly PlantFrame[],limits:PlantLimits){
 const {vertical,drift,minSamples=3}=limits??{};
 if(!Array.isArray(frames)||frames.length<2||frames.length>100000||!valid(vertical,0,10)||!valid(drift,0,10)||
 !Number.isInteger(minSamples)||minSamples<2||minSamples>100)
  throw new RangeError('Provide ordered frames, nonnegative drift/vertical tolerances and at least 2 samples per contact.');
 let last=-Infinity;
 for(const f of frames){
  if(!f||!Number.isFinite(f.time)||!Number.isFinite(f.groundY)||f.time<=last||
   [f.left,f.right].some(v=>v!==undefined&&(!v||!Number.isFinite(v.x)||!Number.isFinite(v.y))))
   throw new RangeError('Use finite world points and unique, ascending frame times.');
  last=f.time;
 }
 const contacts:{foot:Foot;start:number;end:number;samples:number;xSpan:number;maxVertical:number;ok:boolean}[]=[];
 for(const foot of ['left','right'] as const){
  let n=0,min=Infinity,max=-Infinity,height=0,start=0,end=0;
  const flush=()=>{
   if(n>=minSamples)contacts.push({foot,start,end,samples:n,xSpan:max-min,maxVertical:height,ok:max-min<=drift+1e-9&&height<=vertical+1e-9});
   n=0;min=Infinity;max=-Infinity;height=0;
  };
  for(const f of frames){
   const v=f[foot];if(!v){flush();continue;}
   if(!n)start=f.time;
   n++;end=f.time;min=Math.min(min,v.x);max=Math.max(max,v.x);height=Math.max(height,Math.abs(v.y-f.groundY));
  }
  flush();
 }
 return {contacts,count:contacts.length,maxHorizontal:Math.max(0,...contacts.map(x=>x.xSpan)),
  maxVertical:Math.max(0,...contacts.map(x=>x.maxVertical)),ok:contacts.length>0&&contacts.every(x=>x.ok)};
}
