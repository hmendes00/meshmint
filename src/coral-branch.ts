/**
 * coral-growth expressed with the branch operator: the same sampled
 * centerlines and radii, as one watertight branch part instead of one capped
 * tube per branch. The generator itself is unchanged; this reads its report.
 */
import {coralGrowth,type CoralGrowthOptions} from './coral-growth.js';
import type {BranchNode,Part,V3} from './types.js';

type Sample=readonly [number,number,number,number];
const r9=(v:number)=>Math.round(v*1e9)/1e9+0;
/**
 * Build coralGrowth's tree as one branch part (linear segments through the
 * same samples, the same sides). Each fork splits its parent's polyline where
 * it starts. Ridges are not carried over: branch rings are round.
 */
export function coralBranch(o:CoralGrowthOptions):{part:Part;branches:number}{
 const coral=coralGrowth(o),branches=coral.report.branches;
 const rounded=o.profile==='staghorn'||o.profile==='stout';
 const forksOf=new Map<string,{t:number;id:string}[]>();
 for(const b of branches)if(b.parent!==undefined)forksOf.set(b.parent,[...(forksOf.get(b.parent)??[]),{t:b.at!,id:b.id}]);
 const nodes:BranchNode[]=[],startOf=new Map<string,string>();
 for(const b of branches){
  const pts=b.points as readonly Sample[],n=pts.length-1;
  const stops:{t:number;point:Sample;forks:string[]}[]=pts.map((p,i)=>({t:i/n,point:p,forks:[]}));
  for(const f of forksOf.get(b.id)??[]){
   const x=f.t*n,i=Math.min(Math.floor(x),n-1),dt=x-i,p=pts[i],q=pts[i+1];
   const hit=stops.find(s=>Math.abs(s.t-f.t)<1e-12);
   if(hit){hit.forks.push(f.id);continue;}
   stops.push({t:f.t,point:[0,1,2,3].map(k=>p[k]+(q[k]-p[k])*dt) as unknown as Sample,forks:[f.id]});
  }
  stops.sort((a,c)=>a.t-c.t);
  // A fork's first sample is its parent's split node; its first segment starts at the fork's own radius.
  let parent=b.parent!==undefined?startOf.get(b.id):undefined;
  stops.forEach((s,i)=>{
   const id=b.id+'.'+i;
   for(const f of s.forks)startOf.set(f,id);
   if(i===0&&parent!==undefined)return;
   nodes.push({id,...(parent!==undefined?{parent,base:r9(i===1&&b.parent!==undefined?pts[0][3]:stops[i-1].point[3])}:{}),
    at:[r9(s.point[0]),r9(s.point[1]),r9(s.point[2])] as V3,radius:r9(s.point[3])});
   parent=id;
  });
  if(b.parent!==undefined)for(const s of stops.slice(1))for(const f of s.forks)startOf.set(f,b.id+'.'+stops.indexOf(s));
 }
 const sides=o.sides??7;
 const part={id:o.id,material:o.material,shape:'branch',nodes,sides,minSides:sides,curve:'linear',steps:1,tipCap:rounded?'round':'flat',rootCap:'flat',maxTriangles:80000} as Part;
 return {part,branches:branches.length};
}
