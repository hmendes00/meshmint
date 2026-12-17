import type {GroundFrame} from './ground-review.js';
import type {MotionKey} from './types.js';

export type SoleFitWindow={
 start:number;full:number;release:number;end:number;
 /** Target vertex clearance in world meters. */
 target:number;
 /** Lift only to a minimum clearance, without clamping higher poses down. */
 onlyUp?:boolean;
};
export type SoleFitOptions={
 /** World-space Y change from translating the selected root one local meter up. */
 worldYPerLocalY:number;
 windows:readonly SoleFitWindow[];
};
const smooth=(t:number)=>t*t*t*(t*(6*t-15)+10);
function ramp(t:number,{start,full,release,end}:SoleFitWindow){
 if(t<=start||t>=end)return 0;
 if(t<full)return smooth((t-start)/(full-start));
 if(t>release)return smooth((end-t)/(end-release));
 return 1;
}
function bracket<T>(list:readonly T[],t:number,timeAt:(q:T)=>number):[T,T,number]{
 let lo=0,hi=list.length;
 while(lo<hi){const m=(lo+hi)>>>1;if(timeAt(list[m])<t)lo=m+1;else hi=m;}
 if(lo>=list.length)return [list.at(-1)!,list.at(-1)!,0];
 if(lo===0)return [list[0],list[0],0];
 const a=list[lo-1],b=list[lo];
 return [a,b,(t-timeAt(a))/(timeAt(b)-timeAt(a))];
}
/**
 * Fit local root Y to sampled authored export clearance with smoothly weighted
 * control windows. Existing key times and the interpolated X/Z curve survive.
 * Use a root whose local Y aligns with world Y; this is not horizontal IK.
 */
export function fitSoleTrack(keys:readonly MotionKey[],frames:readonly GroundFrame[],options:SoleFitOptions):MotionKey[]{
 if(keys.length<2||frames.length<2||frames.length>10_000||keys.length>10_000)
  throw new RangeError('Use 2–10,000 root keys and measured frames.');
 const {worldYPerLocalY,windows}=options;
 if(!Number.isFinite(worldYPerLocalY)||worldYPerLocalY<=0||!windows?.length||windows.length>48)
  throw new RangeError('Use a positive world-per-local Y factor and 1–48 correction windows.');
 let last=-Infinity;
 for(const k of keys){
  if(k.length!==4||!k.every(Number.isFinite)||k[0]<0||k[0]<=last)throw new RangeError('Root keys must be finite, non-negative and ordered.');
  last=k[0];
 }
 last=-Infinity;
 for(const f of frames){
  if(!Number.isFinite(f.time)||!Number.isFinite(f.lowestY)||f.time<0||f.time<=last)throw new RangeError('Clearance samples must be finite, non-negative in time and ordered.');
  last=f.time;
 }
 last=-Infinity;
 // Allow the ordinary export-time Float32 rounding at the ends of a clip.
 const tol=1e-6,start=Math.max(keys[0][0],frames[0].time-tol),end=Math.min(keys.at(-1)![0],frames.at(-1)!.time+tol);
 for(const w of windows){
  if(![w.start,w.full,w.release,w.end,w.target].every(Number.isFinite)||w.start<start||w.end>end||
    !(w.start<w.full&&w.full<=w.release&&w.release<w.end)||w.start<last)
   throw new RangeError('Use ordered non-overlapping correction windows within the keys and samples, with positive ramps.');
  last=w.end;
 }
 const times=new Set(keys.map(k=>k[0]));
 for(const {time} of frames){
  const t=Number(time.toFixed(7));
  if(windows.some(w=>t>w.start&&t<w.end)){
   const [a,b]=bracket(keys,t,k=>k[0]);
   if(Math.min(Math.abs(t-a[0]),Math.abs(t-b[0]))>=tol)times.add(t);
  }
 }
 return [...times].sort((a,b)=>a-b).map(t=>{
  const [a,b,k]=bracket(keys,t,q=>q[0]);
  const [c,d,h]=bracket(frames,t,q=>q.time);
  const y=c.lowestY+(d.lowestY-c.lowestY)*h;
  let shift=0;
  for(const w of windows){
   const gap=w.target-y;
   shift+=ramp(t,w)*(w.onlyUp?Math.max(0,gap):gap);
  }
  return [t,a[1]+k*(b[1]-a[1]),a[2]+k*(b[2]-a[2])+shift/worldYPerLocalY,a[3]+k*(b[3]-a[3])];
 });
}
