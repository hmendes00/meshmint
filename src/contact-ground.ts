import type {V2} from './types.js';
import {rotatePlanar,solvePlanarReach} from './planar-reach.js';
export type ContactRig={upper:V2;marker:V2;hull:readonly V2[];bend?:1|-1};
export type ContactGoal={markerX:number;floorY:number};
/** Fit a rigid two-segment leg to a horizontal grip marker and actual boot
 * outline floor height in one unscaled root-local XY frame. Pass a convex
 * hull of the rigid boot geometry in lower-joint space. */
export function solveGroundContact(hip:V2,rig:ContactRig,goal:ContactGoal){
 const {upper,marker,hull,bend=1}=rig,{markerX,floorY}=goal;
 if(!hull.length||hull.length>2048||![...hip,...upper,...marker,markerX,floorY].every(Number.isFinite))
  throw new Error('Use finite rig points and a bounded boot outline.');
 const dx=markerX-hip[0],reach=Math.hypot(...upper)+Math.hypot(...marker)-.00001;
 if(reach<=0)throw new Error('Expected a nonzero reach.');
 const down=Math.sqrt(Math.max(0,reach**2-Math.min(dx*dx,reach**2)));
 const floor=(markerY:number)=>{
  const result=solvePlanarReach(hip,upper,marker,[markerX,markerY],{side:bend,outside:'project',margin:.00001});
  const angle=result.rootAngle+result.midAngle;
  const k=rotatePlanar(upper,result.rootAngle);
  const sin=Math.sin(angle),cos=Math.cos(angle);
  let low=Infinity;
  for(const p of hull)low=Math.min(low,p[0]*sin+p[1]*cos);
  const y=hip[1]+k[1]+low;
  return {...result,y,markerError:result.tip[0]-markerX,floorError:y-floorY};
 };
 // Terrain-facing half of the limb envelope. Sample to bracket the required
 // branch because a tumbling boot can make support height mildly non-monotonic.
 let lo=hip[1]-down, prev=floor(lo),best=prev;
 for(let i=1;i<=8;i++){
  let hi=hip[1]-down+(down-.00002)*i/8;
  const hit=floor(hi);
  if(Math.abs(hit.floorError)<Math.abs(best.floorError))best=hit;
  if(prev.floorError<=0&&hit.floorError>=0){
   for(let j=0;j<17;j++){const mid=(lo+hi)/2,tryAt=floor(mid);
    if(tryAt.floorError<0)lo=mid;else hi=mid;
   }
   return floor(hi);
  }
  lo=hi;prev=hit;
 }
 return best;
}
export function xyConvexHull(points:readonly V2[]):V2[]{
 if(!points.length||points.length>500000||points.some(p=>p.length!==2||!p.every(Number.isFinite)))throw Error('Expected a bounded set of finite XY points.');
 const all=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1]).filter((p,i,v)=>!i||p[0]!==v[i-1][0]||p[1]!==v[i-1][1]);
 if(all.length<2)return all;
 const chain=(p:V2[])=>{
  const s:V2[]=[];
  for(const q of p){
   while(s.length>=2){
    const a=s[s.length-2],b=s[s.length-1];
    if((b[0]-a[0])*(q[1]-a[1])-(b[1]-a[1])*(q[0]-a[0])>0)break;
    s.pop();
   }
   s.push(q);
  }
  return s.slice(0,-1);
 };
 return [...chain(all),...chain(all.reverse())];
}
export type AnkleContactRig={upper:V2;lower:V2;marker:V2;hull:readonly V2[];bend?:1|-1};
/** Solve hip, knee and independently pivoted shoe. In full contact the
 * requested shoe angle is fixed in the common rig plane, so the outsole
 * can stop sliding rather than merely holding a point on a rolling shoe. */
export function solveGroundAnkle(hip:V2,rig:AnkleContactRig,goal:ContactGoal,shoeAngle=0){
 if(!rig.hull.length||rig.hull.length>2048||!Number.isFinite(shoeAngle)||![...rig.marker,goal.markerX,goal.floorY].every(Number.isFinite))
  throw Error('Use finite shoe inputs and a bounded outline.');
 const along=rotatePlanar(rig.marker,shoeAngle)[0],s=Math.sin(shoeAngle),c=Math.cos(shoeAngle);
 let low=Infinity;
 for(const p of rig.hull)low=Math.min(low,p[0]*s+p[1]*c);
 const ankle:V2=[goal.markerX-along,goal.floorY-low];
 const pose=solvePlanarReach(hip,rig.upper,rig.lower,ankle,{side:rig.bend??1,outside:'project',margin:.00001});
 return {...pose,ankleAngle:shoeAngle-pose.rootAngle-pose.midAngle,markerError:pose.tip[0]+along-goal.markerX,floorError:pose.tip[1]+low-goal.floorY};
}
