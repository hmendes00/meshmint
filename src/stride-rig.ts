import {RecipeError} from './compile.js';
import {createStride,type StridePlan} from './stride.js';
import type {V2,MotionKey,MotionTrack} from './types.js';

export type PlanarLeg={hip:string;knee:string;ankle:string;upper:number;lower:number;anchor:V2;bend?:-1|1};
type Side='left'|'right';
export type StrideRig={
 stride:StridePlan; legs:{left:PlanarLeg;right:PlanarLeg};
 /** Animated pelvis translation in the stride XY frame, relative to authored rest. */
 pelvisAt?:(time:number)=>V2;
 rate?:number;
};
const f=Number.isFinite,d=180/Math.PI;
const bad=(p:string,m:string):never=>{throw new RecipeError([{code:'STRIDE_RIG',path:'$strideRig'+p,message:m,severity:'error'}]);};
const xy=(v:unknown):v is V2=>Array.isArray(v)&&v.length===2&&[...v].every(f);
/** Generate rigid Z-axis rotations for two nested, downward rest chains.
 * Hips, knees and ankles must have zero authored Z rest rotation. Non-rigid
 * mesh deformation and parent rotation are not inferred. */
export function strideLegTracks(opts:StrideRig):MotionTrack[]{
 if(!opts||!opts.legs||!opts.stride)return bad('','Provide stride and left/right leg chains.');
 const {stride,legs,pelvisAt=()=>[0,0] as const,rate=120}=opts;
 const gait=createStride(stride);
 if(typeof pelvisAt!=='function'||!Number.isInteger(rate)||rate<12||rate>240)return bad('.rate','Use a pelvis sampler and an integer rate of 12–240 Hz.');
 const count=Math.ceil(stride.duration*rate);
 if(count>1200)return bad('.rate','Use at most 1,200 authored intervals.');
 const times=new Set(Array.from({length:count+1},(_,i)=>stride.duration*i/count));
 for(const u of [stride.stance,.5,.5+stride.stance])times.add(u*stride.duration);
 const keys=[...times].sort((a,b)=>a-b).filter((t,i,a)=>i===0||Math.fround(t)>Math.fround(a[i-1]));
 if(keys.at(-1)!==stride.duration)keys[keys.length-1]=stride.duration;
 const ids=new Set<string>(),pelvis=keys.map((t,i)=>{
  const at=pelvisAt(t);
  if(!xy(at))return bad('.pelvisAt.'+i,'Return a finite XY offset.');
  return at;
 });
 return (['left','right'] as const).flatMap((side:Side):MotionTrack[]=>{
  const leg=legs[side],p='.legs.'+side;
  if(!leg||!xy(leg.anchor)||!f(leg.upper)||!f(leg.lower)||leg.upper<.005||leg.lower<.005||
   leg.upper>100||leg.lower>100||(leg.bend!==undefined&&leg.bend!==-1&&leg.bend!==1))
   return bad(p,'Use a finite XY hip anchor, positive leg lengths in meters, and bend ±1.');
  for(const k of ['hip','knee','ankle'] as const){
   const n=leg[k];
   if(typeof n!=='string'||!n.trim()||ids.has(n))return bad(p+'.'+k,'Give each leg joint a unique existing node ID.');
   ids.add(n);
  }
  const {upper:u,lower:v,bend=-1}=leg;
  const hip:MotionKey[]=[],knee:MotionKey[]=[],ankle:MotionKey[]=[];
  keys.forEach((t,i)=>{
   const target=gait.sample(t,side),x=target.x-leg.anchor[0]-pelvis[i][0],y=target.y-leg.anchor[1]-pelvis[i][1];
   const r=Math.hypot(x,y),hi=u+v,lo=Math.abs(u-v);
   if(r<1e-8||r>hi+1e-8||r<lo-1e-8)return bad(p+'.reach',
    'Unreachable '+side+' ankle at '+t.toFixed(4)+'s (distance '+r.toFixed(4)+'m; allowed '+lo.toFixed(4)+'–'+hi.toFixed(4)+'m). Lower the hip, reduce stride reach, or revise bone lengths.');
   const b=bend*Math.acos(Math.max(-1,Math.min(1,(r*r-u*u-v*v)/(2*u*v))));
   const a=Math.atan2(x,-y)-Math.atan2(v*Math.sin(b),u+v*Math.cos(b));
   hip.push([t,0,0,a*d]);knee.push([t,0,0,b*d]);ankle.push([t,0,0,target.angle-(a+b)*d]);
  });
  return [{node:leg.hip,turn:hip},{node:leg.knee,turn:knee},{node:leg.ankle,turn:ankle}];
 });
}
