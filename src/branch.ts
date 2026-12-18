/**
 * Branch: one closed mesh along a tree of nodes with radii. Chains of nodes
 * become swept tubes on rotation-minimizing frames (shared with sweep); each
 * fork becomes the convex hull of the rings that meet there, with the ring
 * faces removed, so tubes and joints share every boundary vertex and the
 * result is watertight by construction. Everything is deterministic: seeded
 * growth hashes each node's path, and nothing here calls pow, exp or log.
 */
import {GeometryError,cross,dot,minus,plus,times,unit,type Triangle} from './geometry.js';
import {sweepCenterline,sweepFrames} from './sweep.js';
import type {Shape,V3} from './types.js';

export type BranchShape=Extract<Shape,{shape:'branch'}>;
/** A resolved node: explicit or grown. depth counts forks between it and its root. */
export type BranchGraphNode={at:V3;radius:number;parent:number;base?:number;via:readonly V3[];sides?:number;depth:number};
export type BranchTip={node:number;at:V3;direction:V3;radius:number;depth:number};
export type BranchStats={nodes:number;segments:number;joints:number;tips:number;maxDepth:number;triangles:number};
export type BranchMesh={faces:Triangle[];stats:BranchStats;tips:BranchTip[];nodes:BranchGraphNode[]};

const fail=(field:string,message:string,code='BRANCH'):never=>{throw new GeometryError(field,message,code);};
const len=(v:V3)=>Math.hypot(v[0],v[1],v[2]);
const round=(v:number)=>Math.round(v*1e9)/1e9+0;
const roundV=(v:V3):V3=>[round(v[0]),round(v[1]),round(v[2])];
export const branchNodeLimit=512;
export const branchTriangleLimit=80000;

// ---------------------------------------------------------------- seeded growth
function hash(seed:number,key:string){
 let h=(0x811c9dc5^seed)>>>0;
 for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619);
 h^=h>>>16;h=Math.imul(h,0x85ebca6b);h^=h>>>13;h=Math.imul(h,0xc2b2ae35);h^=h>>>16;return h>>>0;
}
function random(seed:number){
 let s=seed|0;
 return ()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
}
/** Two unit vectors perpendicular to d (and to each other), fixed for a given d. */
function basis(d:V3):[V3,V3]{
 const ref:V3=Math.abs(d[1])<.9?[0,1,0]:[1,0,0];
 const u=unit(cross(ref,d)),v=cross(d,u);
 return [u,v];
}
/** Nodes a grow block makes, before validation limits. */
export function grownCount(depth:number,splits:number){let n=2,k=1;for(let l=1;l<=depth;l++){k*=splits;n+=k;}return n;}
type Grow=NonNullable<BranchShape['grow']>;
function grow(g:Grow):BranchGraphNode[]{
 const depth=g.depth,splits=g.splits??2,angle=(g.angle??35)*Math.PI/180,L=g.length??1,R=g.radius??.1;
 const lf=g.lengthFalloff??.75,rf=g.radiusFalloff??.65,seed=g.seed??1,gravity=g.gravity??0,gnarl=g.gnarl??.2,spin=g.spin??137.5,leader=g.leader===true;
 const dir0=unit(g.direction??[0,1,0]);
 const nodes:BranchGraphNode[]=[{at:[0,0,0],radius:R,parent:-1,via:[],depth:0}];
 const down:V3=[0,-1,0];
 // A bend through the segment's midpoint: gnarl wanders sideways, gravity sags or lifts.
 const via=(a:V3,b:V3,dir:V3,length:number,r:()=>number):V3[]=>{
  const w1=r(),w2=r();
  if(gnarl===0&&gravity===0)return [];
  const [u,v]=basis(dir),turn=w1*Math.PI*2,amount=gnarl*length*.16*(.4+.6*w2);
  const side=plus(times(u,Math.cos(turn)*amount),times(v,Math.sin(turn)*amount));
  return [roundV(plus(plus(times(plus(a,b),.5),side),times(down,gravity*length*.1)))];
 };
 const trunkRandom=random(hash(seed,'trunk'));
 const trunkEnd=roundV(times(dir0,L));
 nodes.push({at:trunkEnd,radius:R*rf,parent:0,via:via(nodes[0].at,trunkEnd,dir0,L,trunkRandom),depth:0});
 // The azimuth reference is carried down the tree, so spin turns each level about its parent.
 const carry=(u:V3,d:V3):V3=>{const w=minus(u,times(d,dot(u,d)));return len(w)>1e-6?unit(w):basis(d)[0];};
 const expand=(parent:number,dir:V3,ref:V3,length:number,level:number,azimuth:number,key:string)=>{
  if(level>depth)return;
  const p=nodes[parent],u=carry(ref,dir),v=cross(dir,u);
  for(let j=0;j<splits;j++){
   const r=random(hash(seed,key+'/'+j)),w=[r(),r(),r()];
   const lead=leader&&j===0;
   const theta=(lead?angle*.15:angle)*(1+gnarl*.45*(w[0]*2-1));
   const phi=(azimuth+j*360/splits+gnarl*Math.min(40,90/splits)*(w[1]*2-1))*Math.PI/180;
   let c=plus(times(dir,Math.cos(theta)),times(plus(times(u,Math.cos(phi)),times(v,Math.sin(phi))),Math.sin(theta)));
   if(gravity!==0)c=unit(plus(c,times(down,gravity*.55*level/Math.max(depth,1))));
   const l=length*lf*(1+gnarl*.3*(w[2]*2-1)),end=roundV(plus(p.at,times(c,l)));
   // A grown branch stays at most a tenth as thick as it is long, so its forks have room.
   nodes.push({at:end,radius:Math.min(p.radius*rf,.1*l),parent,via:via(p.at,end,c,l,r),depth:level});
   expand(nodes.length-1,c,u,l,level+1,azimuth+spin+j*360/splits,key+'/'+j);
  }
 };
 expand(1,dir0,basis(dir0)[0],L,1,0,'t');
 return nodes;
}
/** The node graph of a branch shape: its explicit nodes, or the nodes grow makes. */
export function branchGraph(s:BranchShape):BranchGraphNode[]{
 if(s.grow)return grow(s.grow);
 const ids=new Map<string,number>(),nodes:BranchGraphNode[]=[];
 const list=s.nodes??[];
 list.forEach((n,i)=>{
  let parent=-1;
  if(n.parent!==undefined){
   parent=typeof n.parent==='number'?n.parent:ids.get(n.parent)??-1;
   if(parent<0||parent>=i)fail('nodes.'+i+'.parent',`Parent ${JSON.stringify(n.parent)} must name an earlier node by id or index.`,'BRANCH_NODES');
  }
  if(n.id!==undefined){if(ids.has(n.id))fail('nodes.'+i+'.id','Node id '+JSON.stringify(n.id)+' is used twice.','BRANCH_NODES');ids.set(n.id,i);}
  nodes.push({at:n.at,radius:n.radius,parent,...(n.base!==undefined?{base:n.base}:{}),via:n.via??[],...(n.sides!==undefined?{sides:n.sides}:{}),depth:0});
 });
 const kids=nodes.map(()=>0);for(const n of nodes)if(n.parent>=0)kids[n.parent]++;
 for(const n of nodes)if(n.parent>=0)n.depth=nodes[n.parent].depth+(kids[n.parent]>=2?1:0);
 return nodes;
}

// ---------------------------------------------------------------- convex hull
/** Incremental 3D convex hull. Returns outward-wound triangles over point indices. */
export function convexHull(P:readonly V3[]):[number,number,number][]{
 const n=P.length;
 if(n<4)throw new Error('A hull needs four points.');
 let lo:V3=[Infinity,Infinity,Infinity],hi:V3=[-Infinity,-Infinity,-Infinity];
 for(const p of P){lo=[Math.min(lo[0],p[0]),Math.min(lo[1],p[1]),Math.min(lo[2],p[2])];hi=[Math.max(hi[0],p[0]),Math.max(hi[1],p[1]),Math.max(hi[2],p[2])];}
 const eps=1e-10*Math.max(len(minus(hi,lo)),1e-9);
 const far=(score:(p:V3)=>number,skip:number[])=>{let best=-1,v=-Infinity;for(let i=0;i<n;i++){if(skip.includes(i))continue;const s=score(P[i]);if(s>v){v=s;best=i;}}return {best,v};};
 const i0=0,i1=far(p=>len(minus(p,P[i0])),[i0]).best;
 const axis=unit(minus(P[i1],P[i0]));
 const i2=far(p=>{const w=minus(p,P[i0]);return len(minus(w,times(axis,dot(w,axis))));},[i0,i1]).best;
 const pn=unit(cross(minus(P[i1],P[i0]),minus(P[i2],P[i0])));
 const t3=far(p=>Math.abs(dot(minus(p,P[i0]),pn)),[i0,i1,i2]);
 if(!(t3.v>eps*10))throw new Error('The joint rings are flat.');
 const i3=t3.best;
 type Face={v:[number,number,number];n:V3;d:number;alive:boolean};
 const faces:Face[]=[],edges=new Map<number,number>();
 const add=(a:number,b:number,c:number)=>{
  const nn=unit(cross(minus(P[b],P[a]),minus(P[c],P[a])));
  const f=faces.push({v:[a,b,c],n:nn,d:dot(nn,P[a]),alive:true})-1;
  edges.set(a*n+b,f);edges.set(b*n+c,f);edges.set(c*n+a,f);
 };
 const center=times(plus(plus(P[i0],P[i1]),plus(P[i2],P[i3])),.25);
 for(const [a,b,c] of [[i0,i1,i2],[i0,i3,i1],[i1,i3,i2],[i2,i3,i0]] as const){
  const nn=cross(minus(P[b],P[a]),minus(P[c],P[a]));
  if(dot(nn,minus(center,P[a]))>0)add(a,c,b);else add(a,b,c);
 }
 for(let p=0;p<n;p++){
  if(p===i0||p===i1||p===i2||p===i3)continue;
  const visible=new Set<number>();
  faces.forEach((f,i)=>{if(f.alive&&dot(f.n,P[p])-f.d>eps)visible.add(i);});
  if(!visible.size)continue;
  const horizon:[number,number][]=[];
  for(const i of visible){
   const [a,b,c]=faces[i].v;
   for(const [x,y] of [[a,b],[b,c],[c,a]] as const){const nb=edges.get(y*n+x);if(nb===undefined||!visible.has(nb))horizon.push([x,y]);}
  }
  for(const i of visible){const f=faces[i];f.alive=false;const [a,b,c]=f.v;for(const k of [a*n+b,b*n+c,c*n+a])if(edges.get(k)===i)edges.delete(k);}
  for(const [x,y] of horizon)add(x,y,p);
 }
 return faces.filter(f=>f.alive).map(f=>f.v);
}

// ---------------------------------------------------------------- limbs and joints
type Limb={
 start:number;end:number;nodes:number[];sides:number;
 samples:V3[];radii:number[];arc:number[];L:number;
 off:[number,number];
};
type End={limb:number;start:boolean};
const cache=new Map<string,BranchMesh>();
/** Round caps: rings at fixed (radius, forward) fractions of the end radius, then a pole. No trig. */
const domes:Record<number,{rings:readonly (readonly [number,number])[];pole:number}>={
 1:{rings:[[.76,.52]],pole:.8},
 2:{rings:[[.92,.36],[.64,.68]],pole:.84},
};
/** Build (or reuse) the branch mesh. Throws GeometryError with a BRANCH_* code. */
export function branchMesh(s:BranchShape):BranchMesh{
 const key=JSON.stringify([s.nodes,s.grow,s.sides,s.minSides,s.curve,s.steps,s.tipCap,s.rootCap,s.maxTriangles]);
 const hit=cache.get(key);if(hit)return hit;
 const out=buildBranch(s);
 if(cache.size>=32)cache.delete(cache.keys().next().value!);
 cache.set(key,out);
 return out;
}
function buildBranch(s:BranchShape):BranchMesh{
 const field=s.grow?'grow':'nodes';
 const nodes=branchGraph(s);
 if(nodes.length>branchNodeLimit)fail(field,`This branch has ${nodes.length} nodes; the limit is ${branchNodeLimit}. Lower grow.depth or grow.splits.`,'BRANCH_LIMIT');
 const children:number[][]=nodes.map(()=>[]);
 nodes.forEach((n,i)=>{if(n.parent>=0)children[n.parent].push(i);});
 nodes.forEach((n,i)=>{if(n.parent<0&&!children[i].length)fail(field+(s.grow?'':'.'+i),'A root needs at least one child node.','BRANCH_NODES');});
 const curve=s.curve??'catmull-rom',steps=s.steps??(curve==='linear'?1:3);
 const maxSides=s.sides??8,minSides=Math.min(s.minSides??4,maxSides);
 const thickest=Math.max(...nodes.map(n=>n.radius),...nodes.map(n=>n.base??0));
 // A child's start radius: explicit base, else the parent's radius shared among siblings by area.
 const baseOf=(c:number)=>{
  const n=nodes[c],p=nodes[n.parent];
  if(n.base!==undefined)return n.base;
  const sib=children[n.parent];if(sib.length<2)return p.radius;
  let sum=0;for(const k of sib)sum+=nodes[k].radius*nodes[k].radius;
  return p.radius*Math.sqrt(nodes[c].radius*nodes[c].radius/sum);
 };
 const autoSides=(r:number)=>Math.max(minSides,Math.min(maxSides,Math.ceil(maxSides*Math.sqrt(Math.max(r,0)/thickest)-1e-9)));
 const limbs:Limb[]=[],joint=new Set<number>();
 const build=(start:number,first:number)=>{
  const chain=[start,first],sides=nodes[first].sides??autoSides(baseOf(first));
  let cur=first;
  while(children[cur].length===1){
   const next=children[cur][0],nx=nodes[next];
   if((nx.sides!==undefined&&nx.sides!==sides)||(nx.base!==undefined&&nx.base!==nodes[cur].radius))break;
   chain.push(next);cur=next;
  }
  // Control points and their radii: each segment runs from its start radius to its end node's radius, via points in between by chord length.
  const pts:V3[]=[nodes[start].at],rad:number[]=[baseOf(first)];
  for(let k=1;k<chain.length;k++){
   const n=nodes[chain[k]],r0=k===1?baseOf(first):nodes[chain[k-1]].radius;
   const seg=[nodes[chain[k-1]].at,...n.via,n.at];
   let total=0;const d=[0];for(let i=1;i<seg.length;i++){const l=len(minus(seg[i],seg[i-1]));if(l<1e-6)fail(field+(s.grow?'':'.'+chain[k]+(i<seg.length-1?'.via.'+(i-1):'.at')),'This point repeats the one before it on the segment from the parent.','BRANCH_NODES');total+=l;d.push(total);}
   for(let i=1;i<seg.length;i++){pts.push(seg[i]);rad.push(r0+(n.radius-r0)*d[i]/total);}
  }
  let samples:V3[];
  try{samples=sweepCenterline({path:pts,curve,steps});}
  catch(e){return fail(field,e instanceof Error?e.message:'Invalid branch path.','BRANCH_NODES');}
  const radii=samples.map((_,i)=>{if(i===samples.length-1)return rad.at(-1)!;const seg=Math.floor(i/steps),t=(i%steps)/steps;return rad[seg]+(rad[seg+1]-rad[seg])*t;});
  const arc=[0];for(let i=1;i<samples.length;i++)arc.push(arc[i-1]+len(minus(samples[i],samples[i-1])));
  limbs.push({start,end:cur,nodes:chain,sides,samples,radii,arc,L:arc.at(-1)!,off:[0,0]});
  if(children[cur].length){joint.add(cur);for(const c of children[cur])build(cur,c);}
 };
 nodes.forEach((n,i)=>{if(n.parent>=0)return;if(children[i].length>=2)joint.add(i);for(const c of children[i])build(i,c);});
 // Arc-length lookups on a limb's sampled centerline.
 const seg=(l:Limb,at:number,before:boolean)=>{
  let i=0;
  while(i<l.samples.length-2&&(before?l.arc[i+1]<at:l.arc[i+1]<=at))i++;
  return i;
 };
 const pointAt=(l:Limb,at:number):V3=>{const i=seg(l,at,false),t=(at-l.arc[i])/(l.arc[i+1]-l.arc[i]||1);return plus(l.samples[i],times(minus(l.samples[i+1],l.samples[i]),t));};
 const radiusAt=(l:Limb,at:number)=>{const i=seg(l,at,false),t=Math.max(0,Math.min(1,(at-l.arc[i])/(l.arc[i+1]-l.arc[i]||1)));return l.radii[i]+(l.radii[i+1]-l.radii[i])*t;};
 const tangentAt=(l:Limb,at:number,before:boolean)=>{const i=seg(l,at,before);return unit(minus(l.samples[i+1],l.samples[i]));};
 const ring=(e:End,d:number)=>{
  const l=limbs[e.limb],at=e.start?d:l.L-d;
  return {c:pointAt(l,at),n:e.start?tangentAt(l,at,false):times(tangentAt(l,at,true),-1),r:radiusAt(l,at)};
 };
 // Group joint nodes into clusters; a limb too short for the joints at both of its ends joins them.
 const parentOf=new Map<number,number>();for(const j of joint)parentOf.set(j,j);
 const find=(j:number):number=>{let r=j;while(parentOf.get(r)!==r)r=parentOf.get(r)!;return r;};
 const internal=new Set<number>();
 const endsOf=(root:number)=>{
  const out:End[]=[];
  limbs.forEach((l,i)=>{
   if(internal.has(i))return;
   if(joint.has(l.start)&&find(l.start)===root)out.push({limb:i,start:true});
   if(joint.has(l.end)&&find(l.end)===root)out.push({limb:i,start:false});
  });
  return out;
 };
 const where=(e:End)=>{const l=limbs[e.limb];return field+(s.grow?'':'.'+(e.start?l.nodes[1]:l.end));};
 const nameOf=(i:number)=>s.grow?'node '+i+' (grown)':'node '+i;
 const solve=(root:number)=>{
  const ends=endsOf(root);
  if(ends.length>16)fail(where(ends[0]),`Too many limbs (${ends.length}) meet at the fork around ${nameOf(root)}: space the forks out along their parent.`,'BRANCH_JOINT');
  const d=ends.map(e=>{const l=limbs[e.limb];return .6*(e.start?l.radii[0]:l.radii.at(-1)!);});
  const rmin=Math.min(...ends.map(e=>{const l=limbs[e.limb];return Math.min(l.radii[0],l.radii.at(-1)!);}));
  const margin=.04*rmin+1e-7;
  let rings=ends.map((e,i)=>ring(e,d[i]));
  for(let round=0;round<80;round++){
   let moved=false;
   ends.forEach((e,i)=>{
    let need=-Infinity;
    rings.forEach((o,j)=>{if(j===i)return;const c=dot(o.n,rings[i].n);need=Math.max(need,dot(minus(o.c,rings[i].c),rings[i].n)+o.r*Math.sqrt(Math.max(0,1-c*c)));});
    need+=margin;
    const l=limbs[e.limb],cap=l.L*.999;
    if(need>0&&d[i]<cap){d[i]=Math.min(d[i]+need*1.02+1e-9,cap);moved=true;rings[i]=ring(e,d[i]);}
   });
   if(!moved)break;
  }
  ends.forEach((e,i)=>{limbs[e.limb].off[e.start?0:1]=d[i];});
  return {ends,d,rings,ok:ends.every((_,i)=>rings.every((o,j)=>{if(j===i)return true;const c=dot(o.n,rings[i].n);return dot(minus(o.c,rings[i].c),rings[i].n)+o.r*Math.sqrt(Math.max(0,1-c*c))<=0;}))};
 };
 for(let pass=0;pass<=limbs.length;pass++){
  const roots=[...new Set([...joint].map(find))];
  const results=new Map(roots.map(r=>[r,solve(r)]));
  // A limb whose two rings overlap (or that a joint ring overran) is too short for its joints.
  let merged=false;
  limbs.forEach((l,i)=>{
   if(internal.has(i)||merged)return;
   const a=joint.has(l.start),b=joint.has(l.end);
   if(!(a&&b?l.off[0]+l.off[1]>=l.L*(1-1e-6):l.off[0]+l.off[1]>.75*l.L))return;
   if(a&&b&&find(l.start)!==find(l.end)){parentOf.set(find(l.end),find(l.start));internal.add(i);merged=true;return;}
   const node=l.end;
   fail(field+(s.grow?'':'.'+node),`The limb to ${nameOf(l.end)} is too short (${round(l.L)} m) for the fork at ${nameOf(l.start)}. ${s.grow?'Raise grow.angle, lower grow.gravity or grow.radius, or try another grow.seed.':'Lengthen it, thin the branches or widen the angle between them.'}`,'BRANCH_JOINT');
  });
  if(merged){for(const l of limbs)l.off=[0,0];continue;}
  for(const [r,res] of results)if(!res.ok){
   const e=res.ends[0];
   fail(where(e),`The branches meeting at ${nameOf(r)} leave at too narrow an angle for their radii and lengths. ${s.grow?'Raise grow.angle, lower grow.gravity or grow.gnarl, or try another grow.seed.':'Widen the angle, thin the branches or lengthen them.'}`,'BRANCH_JOINT');
  }
  break;
 }
 // ------------------------------------------------ rings, tubes and caps
 const V:V3[]=[],F:[number,number,number][]=[];
 const ringsAt=new Map<string,number[]>();
 const tips:BranchTip[]=[];
 const circle=(k:number)=>Array.from({length:k},(_,j)=>{const a=2*Math.PI*j/k;return [Math.cos(a),Math.sin(a)] as const;});
 const tipCap=s.tipCap??'round',rootCap=s.rootCap??'flat';
 limbs.forEach((l,li)=>{
  if(internal.has(li))return;
  const s0=l.off[0],s1=l.L-l.off[1],gap=1e-6*Math.max(l.L,1e-3);
  const stations=[s0,...l.arc.filter(a=>a>s0+gap&&a<s1-gap),s1];
  const pts=stations.map(a=>pointAt(l,a)),rad=stations.map(a=>radiusAt(l,a));
  let frames;
  try{frames=sweepFrames(pts,false);}catch(e){return fail(field+(s.grow?'':'.'+l.nodes[1]),(e instanceof Error?e.message:'Invalid path.')+' (on the limb to '+nameOf(l.end)+')','BRANCH_NODES');}
  const {tangents,r,bends}=frames;
  const table=circle(l.sides);
  const rings=pts.map((p,i)=>{
   const t=tangents[i],up=r[i],side=cross(up,t),{dir,factor}=bends[i];
   return table.map(([x,y])=>{
    let o=plus(times(side,x*rad[i]),times(up,y*rad[i]));
    if(factor!==1)o=plus(o,times(dir,dot(o,dir)*(factor-1)));
    return V.push(plus(p,o))-1;
   });
  });
  const n=l.sides;
  const band=(a:number[],b:number[])=>{for(let k=0;k<n;k++){const k1=(k+1)%n;F.push([a[k],a[k1],b[k1]],[a[k],b[k1],b[k]]);}};
  for(let i=0;i+1<rings.length;i++)band(rings[i],rings[i+1]);
  ringsAt.set(li+':0',rings[0]);ringsAt.set(li+':1',rings.at(-1)!);
  // Free ends: a flat or round cap. The ring is counterclockwise seen from +tangent.
  const cap=(ri:number[],p:V3,t:V3,up:V3,radius:number,style:'round'|'flat',forward:boolean)=>{
   if(style==='flat'){for(let k=1;k+1<n;k++)F.push(forward?[ri[0],ri[k],ri[k+1]]:[ri[0],ri[k+1],ri[k]]);return;}
   const dome=domes[n<=6?1:2],side=cross(up,t),dir=forward?t:times(t,-1);
   let prev=ri;
   for(const [f,ahead] of dome.rings){
    const next=table.map(([x,y])=>V.push(plus(plus(p,times(dir,ahead*radius)),plus(times(side,x*radius*f),times(up,y*radius*f))))-1);
    if(forward)band(prev,next);else band(next,prev);
    prev=next;
   }
   const pole=V.push(plus(p,times(dir,dome.pole*radius)))-1;
   for(let k=0;k<n;k++){const k1=(k+1)%n;F.push(forward?[prev[k],prev[k1],pole]:[prev[k1],prev[k],pole]);}
  };
  const last=pts.length-1;
  if(!joint.has(l.start))cap(rings[0],pts[0],tangents[0],r[0],rad[0],rootCap,false);
  if(!joint.has(l.end)){
   cap(rings[last],pts[last],tangents[last],r[last],rad[last],tipCap,true);
   tips.push({node:l.end,at:nodes[l.end].at,direction:tangents[last],radius:rad[last],depth:nodes[l.end].depth});
  }
 });
 // Joints: hull the rings that meet, drop each ring's own face, keep the rest.
 const clusters=[...new Set([...joint].map(find))];
 for(const root of clusters){
  const ends=endsOf(root),rings=ends.map(e=>ringsAt.get(e.limb+':'+(e.start?0:1))!);
  const local:number[]=rings.flat(),owner=new Map<number,number>();
  rings.forEach((ri,i)=>{for(const v of ri)owner.set(v,i);});
  let hull:[number,number,number][];
  try{hull=convexHull(local.map(i=>V[i]));}
  catch(e){return fail(where(ends[0]),`The joint at ${nameOf(root)} could not be built: ${e instanceof Error?e.message:'hull failed'}`,'BRANCH_JOINT');}
  for(const [a,b,c] of hull){
   const A=local[a],B=local[b],C=local[c],o=owner.get(A);
   if(o===owner.get(B)&&o===owner.get(C))continue;
   F.push([A,B,C]);
  }
 }
 // Closed and consistently wound: every directed edge once, its reverse once.
 const edges=new Map<string,number>();
 for(const [a,b,c] of F)for(const [x,y] of [[a,b],[b,c],[c,a]]){const k=x+','+y;edges.set(k,(edges.get(k)??0)+1);}
 for(const [k,count] of edges){const [x,y]=k.split(',');if(count!==1||edges.get(y+','+x)!==1)fail(field,'A joint did not close. Widen the angles between branches or lengthen them.','BRANCH_JOINT');}
 const cap=s.maxTriangles??20000;
 if(F.length>cap)fail(s.maxTriangles!==undefined?'maxTriangles':field,`This branch has ${F.length} triangles, over its maxTriangles ${cap}. Lower sides, steps, grow.depth or grow.splits, or raise maxTriangles (at most ${branchTriangleLimit}).`,'BRANCH_LIMIT');
 const maxDepth=Math.max(...nodes.map(n=>n.depth));
 return {faces:F.map(([a,b,c])=>[V[a],V[b],V[c]] as Triangle),nodes,tips,
  stats:{nodes:nodes.length,segments:nodes.filter(n=>n.parent>=0).length,joints:clusters.length,tips:tips.length,maxDepth,triangles:F.length}};
}
