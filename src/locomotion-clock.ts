export type JumpBeats={takeoff:number;apex:number;contact:number;settle:number};
export type JumpPhase='rise'|'fall'|'land';
export type SoleSample={time:number;lowestY:number};
const cap=(n:number)=>Math.max(0,Math.min(1,n));
/** Retimes authored poses using the independent gameplay clock for each phase. */
export function jumpPoseClock(beats:JumpBeats){
 if(!beats||![beats.takeoff,beats.apex,beats.contact,beats.settle].every(Number.isFinite)||
  beats.takeoff<0||beats.takeoff>=beats.apex||beats.apex>=beats.contact||beats.contact>=beats.settle)
  throw new RangeError('Provide ordered, finite takeoff, apex, contact and settle times.');
 const windows={rise:[beats.takeoff,beats.apex],fall:[beats.apex,beats.contact],land:[beats.contact,beats.settle]};
 return (phase:JumpPhase,progress:number)=>{
  if(!['rise','fall','land'].includes(phase)||!Number.isFinite(progress))throw new RangeError('Provide rise, fall or land and finite progress.');
  const [a,b]=windows[phase];return a+(b-a)*cap(progress);
 };
}
/** A bounded sampled vertical correction. Subtract it from the render root
 * when game physics already supplies height. It does not change collision or solve IK. */
export function soleCurve(input:readonly SoleSample[]){
 if(!Array.isArray(input)||input.length<2||input.length>10000)throw new RangeError('Use 2–10,000 measured sole samples.');
 const frames=Array.from(input,(v,i)=>{
  if(!v||!Number.isFinite(v.time)||!Number.isFinite(v.lowestY)||v.time<0||(i&&v.time<=input[i-1].time))
   throw new RangeError('Use sorted, finite samples with unique non-negative times.');
  return {time:v.time,lowestY:v.lowestY};
 });
 return (t:number)=>{
  if(!Number.isFinite(t))throw new RangeError('Use a finite clip time.');
  const first=frames[0],last=frames[frames.length-1];
  if(t<=first.time)return first.lowestY;
  if(t>=last.time)return last.lowestY;
  let l=0,r=frames.length-1;
  while(r-l>1){const mid=(l+r)>>>1;if(frames[mid].time>t)r=mid;else l=mid;}
  const a=frames[l],b=frames[r];return a.lowestY+(b.lowestY-a.lowestY)*(t-a.time)/(b.time-a.time);
 };
}
