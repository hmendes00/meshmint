import type {V2} from './types.js';
export type PlanarReachOptions={
 /** Positive/negative side of the shoulder-to-target vector. */
 side:1|-1;
 /** Reserve this much reach inward from both singularities. */
 margin?:number;
 /** Either fail or project an out-of-reach target onto the permitted radial range. */
 outside?:'error'|'project';
};
const sub=([x,y]:V2,[a,b]:V2):V2=>[x-a,y-b];
const norm=(a:V2)=>Math.hypot(...a);
const angle=(a:V2)=>Math.atan2(a[1],a[0]);
const add=([x,y]:V2,[a,b]:V2):V2=>[x+a,y+b];
export const rotatePlanar=([x,y]:V2,rad:number):V2=>[x*Math.cos(rad)-y*Math.sin(rad),x*Math.sin(rad)+y*Math.cos(rad)];
const tau=2*Math.PI;
export const nearestPlanarAngle=(r:number,previous:number)=>r+Math.round((previous-r)/tau)*tau;
/** Fixed-pivot two-bone IK for planar rigs. Offset vectors are the authored
 * local translations before rotation. Returned angles are local radians. */
export function solvePlanarReach(shoulder:V2,segmentA:V2,segmentB:V2,target:V2,options:PlanarReachOptions){
  const {side,margin=0,outside='error'}=options;
  if([shoulder,segmentA,segmentB,target].some(a=>a.length!==2||a.some(x=>!Number.isFinite(x)))||
   ![1,-1].includes(side)||!['error','project'].includes(outside)||!Number.isFinite(margin)||margin<0)
   throw RangeError('Planar reach needs finite XY vectors, side ±1 and a nonnegative margin.');
  const a=norm(segmentA),b=norm(segmentB),low=Math.max(1e-8,Math.abs(a-b)+margin),high=a+b-margin;
  const aim=sub(target,shoulder),dist=norm(aim);
  if(![a,b,dist].every(Number.isFinite)||Math.min(a,b)<1e-8||dist<1e-8||low>high)throw RangeError('Planar reach requires a nonzero goal and positive segment lengths.');
  if(outside==='error'&&(dist<low-1e-10||dist>high+1e-10))
   throw RangeError('Planar target outside fixed-limb reach.');
  const d=Math.max(low,Math.min(high,dist)),ux=aim[0]/dist,uy=aim[1]/dist;
  const x=(d*d+a*a-b*b)/(2*d),height=side*Math.sqrt(Math.max(0,a*a-x*x));
  const mid=add(shoulder,[x*ux-height*uy,x*uy+height*ux]);
  const tip=add(shoulder,[d*ux,d*uy]);
  const rootAngle=angle(sub(mid,shoulder))-angle(segmentA);
  const midAngle=angle(sub(tip,mid))-angle(segmentB)-rootAngle;
  return {mid,tip,rootAngle,midAngle,projectedBy:Math.abs(d-dist),range:[low,high] as V2};
}
