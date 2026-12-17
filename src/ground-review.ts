export type GroundFrame={time:number;lowestY:number};
export type GroundWindow={id:string;from:number;to:number;minOffset:number;maxOffset:number};
export type GroundReview={floor:number;windows:readonly GroundWindow[]};
const f=Number.isFinite;
/**
 * Audit measured vertex extrema against authored contact/air windows.
 * Inputs must be in the gameplay coordinate frame, not local bone positions.
 * The output describes only the samples supplied, not between-frame motion.
 */
export function reviewGrounding(frames:readonly GroundFrame[],options:GroundReview){
 if(!options||!f(options.floor)||!Array.isArray(options.windows)||!options.windows.length||options.windows.length>48||
   !Array.isArray(frames)||frames.length<2||frames.length>10000)
  throw new RangeError('Provide a floor, 1–48 windows, and 2–10,000 measured frames.');
 const tol=1e-7;
 let prev=-Infinity;
 for(const v of frames){
  if(!v||!f(v.time)||!f(v.lowestY)||v.time<0||v.time<=prev)throw new RangeError('Frame times must be finite, sorted, unique and non-negative.');
  prev=v.time;
 }
 const ids=new Set<string>();
 const windows=Array.from(options.windows,w=>{
  if(!w||typeof w.id!=='string'||!w.id.trim()||ids.has(w.id)||![w.from,w.to,w.minOffset,w.maxOffset].every(f)||
    w.from<frames[0].time-tol||w.to>frames.at(-1)!.time+tol||w.from>w.to||w.minOffset>w.maxOffset)
   throw new RangeError('Use unique window IDs, in-range times, and ordered clearance limits.');
  ids.add(w.id);
  let n=0,min=Infinity,max=-Infinity,worst=0,worstAt:number|null=null,c=0;
  for(const sample of frames)if(sample.time>=w.from-tol&&sample.time<=w.to+tol){
   const y=sample.lowestY-options.floor;
   n++; min=Math.min(min,y);max=Math.max(max,y);
   const e=Math.max(w.minOffset-y,y-w.maxOffset);
   if(e>tol){c++;if(e>worst){worst=e;worstAt=sample.time;}}
  }
  return {id:w.id,frames:n,violations:c,min:n?min:null,max:n?max:null,worstOffset:worst,worstAt,ok:n>0&&c===0};
 });
 return {floor:options.floor,samples:frames.length,windows,ok:windows.every(w=>w.ok)};
}
