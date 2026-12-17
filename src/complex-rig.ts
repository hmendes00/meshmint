import {compileAsync} from './compile-async.js';
import {RecipeError} from './compile.js';
import {clipsOf,sample,slerp,type Channel} from './animation.js';
import {cross,dot,minus,plus,rotate,times} from './geometry.js';
import type {MotionTrack,OrientationKey,Q,Recipe,V3} from './types.js';

type Curve<T extends readonly number[]> = readonly (readonly [seconds:number,...value:T])[];
export type ReachChain={upper:string;lower:string;end:string;target:Curve<V3>;targetNode?:string;orient?:Curve<Q>;endOffset?:V3;weight?:Curve<readonly [number]>;bendPlaneNormal?:{upper?:V3;lower?:V3};pole?:Curve<V3>};
export type ComplexRigPlan={clip:string;chains:readonly ReachChain[];rate?:number;maxContactError?:number;maxOrientationError?:number};
const origin:V3=[0,0,0], up:V3=[0,1,0], identity:Q=[0,0,0,1];
const tol=1e-9;
const norm=(q:Q)=>q.map(v=>v/Math.hypot(...q)) as unknown as Q;
const inverse=(q:Q):Q=>[-q[0],-q[1],-q[2],q[3]];
function compose(a:Q,b:Q):Q{
 const [x,y,z,w]=a,[u,v,h,t]=b;
 return norm([w*u+x*t+y*h-z*v,w*v-x*h+y*t+z*u,w*h+x*v-y*u+z*t,w*t-x*u-y*v-z*h]);
}
const clamp=(x:number,a:number,b:number)=>Math.min(b,Math.max(a,x));
const unit=(v:V3)=>times(v,1/Math.hypot(...v));
const normal=(v:V3,a:V3)=>minus(v,times(a,dot(v,a)));
const perpendicular=(v:V3)=>unit(normal(Math.abs(v[1])<.9?up:[1,0,0],v));
function turn(a:V3,b:V3):Q{
 const x=unit(a),y=unit(b),w=1+dot(x,y);
 return w<1e-12?[...perpendicular(x),0]:norm([...cross(x,y),w]);
}
function aim(current:Q,lengthAxis:V3,desired:V3,localNormal?:V3,plane?:V3):Q{
 const pointing=compose(turn(rotate(lengthAxis,current),desired),current);
 if(!localNormal||!plane)return pointing;
 const axis=unit(desired),projected=normal(rotate(localNormal,pointing),axis);
 if(Math.hypot(...projected)<1e-8)throw Error('Authored bend plane normal is parallel to its local bone axis.');
 const source=unit(projected), angle=Math.atan2(dot(axis,cross(source,plane)),dot(source,plane));
 return compose([...times(axis,Math.sin(angle/2)),Math.cos(angle/2)],pointing);
}
function num(v:unknown,min:number,max:number,path:string):number{
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw Error(path+': expected a finite number in '+min+'–'+max+'.');
 return v;
}
function shape(v:unknown,allowed:string[],path:string){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))throw Error(path+': expected only '+allowed.join(', ')+'.');
}
function curve<N extends readonly number[]>(rows:Curve<N>,size:number,min:number,max:number,duration:number,path:string):Curve<N>{
 if(!Array.isArray(rows)||rows.length<1||rows.length>48)throw Error(path+': use 1–48 time keys.');
 let previous=-1;
 return rows.map((r,i)=>{
  if(!Array.isArray(r)||r.length!==size+1)throw Error(path+'.'+i+': expected seconds followed by '+size+' values.');
  const key=[Math.fround(num(r[0],0,duration,path+'.'+i+'.time')),...r.slice(1).map((v,j)=>num(v,min,max,path+'.'+i+'.'+j))] as unknown as readonly [number,...N];
  if(key[0]<=previous)throw Error(path+': times must increase after float32 rounding.');
  previous=key[0];return key;
 });
}
function at<N extends readonly number[]>(rows:Curve<N>,t:number,interp?:(a:N,b:N,f:number)=>N):N{
 const hi=rows.findIndex(k=>k[0]>=t);
 if(hi<=0)return (hi<0?rows.at(-1)!:rows[0]).slice(1) as unknown as N;
 const a=rows[hi-1],b=rows[hi],f=(t-a[0])/(b[0]-a[0]);
 return interp?interp(a.slice(1) as unknown as N,b.slice(1) as unknown as N,f):a.slice(1).map((v,i)=>v+(b[i+1]-v)*f) as unknown as N;
}
type Frame={p:V3;q:Q};
const worldOrigin:Frame={p:origin,q:identity};
const toWorld=(m:Frame,x:V3)=>plus(m.p,rotate(x,m.q));
const distance=(a:V3,b:V3)=>Math.hypot(...minus(a,b));
/** Bake named world-space two-bone reaches into an existing clip, preserving non-owned channels. */
export async function authorComplexRig(recipe:Recipe,plan:ComplexRigPlan){
 shape(plan,['clip','chains','rate','maxContactError','maxOrientationError'],'Complex rig');
 const asset=await compileAsync(recipe), nodes=asset.nodes;
 const clip=asset.clips.find(c=>c.name===plan.clip), base=recipe.clips?.find(c=>c.name===plan.clip);
 if(!clip||!base)throw Error('clip: name an existing base clip.');
 const duration=clip.duration, rate=num(plan.rate??30,4,120,'rate');
 const contactCap=num(plan.maxContactError??.001,.00001,.5,'maxContactError');
 const orientCap=num(plan.maxOrientationError??1,.01,180,'maxOrientationError');
 if(!Array.isArray(plan.chains)||plan.chains.length<1||plan.chains.length>12)throw Error('chains: provide 1–12 chains.');
 const index=new Map(nodes.map((n,i)=>[n.name,i])), parents=new Map<number,number>();
 nodes.forEach((n,i)=>n.children.forEach(c=>parents.set(c,i)));
 const byId=(s:string,path:string)=>{const i=index.get(s);if(i===undefined)throw Error(path+': unknown node '+JSON.stringify(s)+'.');return i;};
 const restUnit=(i:number)=>nodes[i].scale.every(v=>Math.abs(v-1)<tol);
 const input=new Map<string,Channel>(clip.channels.map(c=>[c.node+':'+c.path,c]));
 const used=new Set<number>(), required=new Set<number>();
 function requireRigid(i:number,path:string){
  for(let j: number|undefined=i;j!==undefined;j=parents.get(j)){
   required.add(j);
   if(nodes[j].skin!==undefined||!restUnit(j)||input.has(j+':scale'))throw Error(path+': scaled ancestors and skinned mesh targets are unsupported; use unscaled joints, groups or sockets.');
   if(input.get(j+':translation')?.interpolation==='STEP'||input.get(j+':rotation')?.interpolation==='STEP')
    throw Error(path+': constrained nodes, targets and ancestors need continuous base channels (not STEP).');
  }
 }
 const chains=(plan.chains as readonly ReachChain[]).map((c,k)=>{
  const path='chains.'+k;
  shape(c,['upper','lower','end','target','targetNode','pole','orient','endOffset','weight','bendPlaneNormal'],path);
  const u=byId(c.upper,path+'.upper'),l=byId(c.lower,path+'.lower'),e=byId(c.end,path+'.end');
  if(parents.get(l)!==u||parents.get(e)!==l)throw Error(path+': use a direct upper → lower → end hierarchy.');
  for(const i of [u,l,e]){if(used.has(i))throw Error(path+': chains cannot share controlled nodes.');used.add(i);}
  requireRigid(e,path);
  const target=curve(c.target,3,-1000,1000,base.duration,path+'.target');
  const pole=c.pole===undefined?undefined:curve(c.pole,3,-1000,1000,base.duration,path+'.pole');
  const targetNode=c.targetNode===undefined?undefined:byId(c.targetNode,path+'.targetNode');
  if(targetNode!==undefined)requireRigid(targetNode,path+'.targetNode');
  const orient=c.orient===undefined?undefined:curve(c.orient,4,-1,1,base.duration,path+'.orient').map((v,i)=>{
   const q=v.slice(1) as unknown as Q;
   if(Math.abs(Math.hypot(...q)-1)>1e-5)throw Error(path+'.orient.'+i+': use a normalized quaternion [x,y,z,w].');
   return [v[0],...norm(q)] as const;
  });
  if(c.endOffset!==undefined&&(!Array.isArray(c.endOffset)||c.endOffset.length!==3||!orient))
   throw Error(path+'.endOffset: provide a 3D local offset and explicit orient keys.');
  const offset:V3=c.endOffset===undefined?origin:c.endOffset.map((v,i)=>num(v,-10,10,path+'.endOffset.'+i)) as unknown as V3;
  const weight=c.weight===undefined?undefined:curve(c.weight,1,0,1,base.duration,path+'.weight');
  const raw=c.bendPlaneNormal;
  function parseNormal(v:V3|undefined,p:string):V3|undefined{
   if(v===undefined)return;
   if(!Array.isArray(v)||v.length!==3)throw Error(p+': expected 3 local-axis numbers.');
   const n=v.map((x,i)=>num(x,-1,1,p+'.'+i)) as unknown as V3;
   if(Math.hypot(...n)<1e-7)throw Error(p+': axis cannot be zero.');
   return unit(n);
  }
  let uNormal:V3|undefined,lNormal:V3|undefined;
  if(raw!==undefined){
   shape(raw,['upper','lower'],path+'.bendPlaneNormal');
   if(!pole||raw.upper===undefined&&raw.lower===undefined)throw Error(path+'.bendPlaneNormal: provide an explicit pole and upper or lower local axis.');
   uNormal=parseNormal(raw.upper,path+'.bendPlaneNormal.upper');
   lNormal=parseNormal(raw.lower,path+'.bendPlaneNormal.lower');
  }
  return {u,l,e,target,pole,targetNode,orient,offset,weight,uNormal,lNormal,path,name:c.end};
 });
 const owners=new Map<number,number>();
 chains.forEach((c,i)=>{for(const j of [c.u,c.l,...(c.orient?[c.e]:[])])owners.set(j,i);});
 const dependencies=chains.map(c=>{
  const deps=new Set<number>();
  for(const start of [parents.get(c.u),c.targetNode])for(let j=start;j!==undefined;j=parents.get(j)){
   const owner=owners.get(j);if(owner!==undefined)deps.add(owner);
  }
  return deps;
 });
 const order:typeof chains=[], pending=new Set(chains.map((_,i)=>i));
 while(pending.size){
  const ready=[...pending].find(i=>[...dependencies[i]].every(j=>!pending.has(j)));
  if(ready===undefined)throw Error('Constraint dependency cycle: '+[...pending].map(i=>chains[i].name).join(', ')+'. Targets cannot follow their own driven joints.');
  order.push(chains[ready]);pending.delete(ready);
 }
 const steps=Math.ceil(duration*rate);
 let grid=[...new Set([0,duration,
  ...clip.channels.filter(c=>required.has(c.node)).flatMap(c=>Array.from(c.times)),
  ...chains.flatMap(c=>[...c.target,...(c.pole??[]),...(c.orient??[]),...(c.weight??[])].map(k=>k[0])),
  ...Array.from({length:steps+1},(_,i)=>Math.fround(i*duration/steps)),
 ])].sort((a,b)=>a-b);
 const initialKeys=grid.length;
 if(initialKeys>256)throw Error('Sampling would exceed 256 keys per channel. Shorten the clip or lower rate.');
 function bake(grid:readonly number[]){
 const rotations=new Map<number,OrientationKey[]>();
 for(const t of grid){
  const getPosition=(i:number)=>(input.has(i+':translation')?sample(input.get(i+':translation')!,t):nodes[i].translation) as V3;
  const getRotation=(i:number)=>(input.has(i+':rotation')?norm(sample(input.get(i+':rotation')!,t) as Q):nodes[i].rotation);
  const staged=new Map<number,Q>();
  const frame=(i:number|undefined):Frame=>{
   if(i===undefined)return worldOrigin;
   const p=frame(parents.get(i));return {p:toWorld(p,getPosition(i)),q:compose(p.q,staged.get(i)??getRotation(i))};
  };
  const emit=(i:number,q:Q)=>{
   staged.set(i,q);const v=compose(inverse(nodes[i].rotation),q);
   const keys=rotations.get(i)??[];keys.push([Math.min(t,base!.duration),...v]);rotations.set(i,keys);
  };
  for(const c of order){
   const owned=c.orient?[c.u,c.l,c.e]:[c.u,c.l];
   const w=c.weight?at(c.weight,t,(a,b,f)=>[a[0]+(b[0]-a[0])*f*f*(3-2*f)] as const)[0]:1;
   if(w===0){for(const i of owned)emit(i,getRotation(i));continue;}
   const anchor=frame(c.targetNode), desired=c.orient?compose(anchor.q,at(c.orient,t,slerp)):undefined;
   const goal=minus(toWorld(anchor,at(c.target,t)),desired?rotate(c.offset,desired):origin), head=frame(c.u), restLower=frame(c.l), reach=minus(goal,head.p),d=Math.hypot(...reach);
   const a=getPosition(c.l),b=getPosition(c.e),A=Math.hypot(...a),B=Math.hypot(...b);
   if(A<.00001||B<.00001)throw Error(c.path+': each segment must be nonzero.');
   if(d<tol||d>A+B+1e-7||d<Math.abs(A-B)-1e-7)
     throw Error(c.path+' ('+c.name+'): unreachable at '+t.toFixed(6)+' s; reach '+d.toFixed(6)+' m, range '+Math.abs(A-B).toFixed(6)+'–'+(A+B).toFixed(6)+' m.');
   const axis=unit(reach),projected=normal(minus(c.pole?at(c.pole,t):restLower.p,head.p),axis);
   const bend=Math.hypot(...projected)>tol?unit(projected):perpendicular(axis);
   const along=(A*A-B*B+d*d)/(2*d),height=Math.sqrt(Math.max(0,A*A-along*along));
   if(c.pole&&height>1e-6&&Math.hypot(...projected)<1e-7)throw Error(c.path+" ("+c.name+"): pole lies on the reach axis at "+t.toFixed(6)+" s; move it away from the shoulder–target line.");
   const elbow=plus(head.p,plus(timesV(axis,along),timesV(bend,height)));
   const plane=unit(cross(axis,bend));
   const upperAim=minus(elbow,head.p), lowerAim=minus(goal,elbow);
   if(c.uNormal&&Math.hypot(...normal(c.uNormal,unit(a)))<1e-8||c.lNormal&&Math.hypot(...normal(c.lNormal,unit(b)))<1e-8)
    throw Error(c.path+' ('+c.name+'): bend plane normal is parallel to a local bone axis at '+t.toFixed(6)+' s.');
   const worldUpper=aim(head.q,a,upperAim,c.uNormal,plane);
   staged.set(c.u,compose(inverse(frame(parents.get(c.u)).q),worldUpper));
   const newLower=frame(c.l);
   const worldLower=aim(newLower.q,b,lowerAim,c.lNormal,plane);
   staged.set(c.l,compose(inverse(worldUpper),worldLower));
   if(desired)staged.set(c.e,compose(inverse(worldLower),desired));
   for(const i of owned)emit(i,w===1?staged.get(i)!:slerp(getRotation(i),staged.get(i)!,w));
  }
 }
 const tracks:MotionTrack[]=[];
 for(const k of base!.tracks){
  if(!rotations.has(byId(k.node,'clip'))){tracks.push(k);continue;}
  const {turn:_,orient:__,...rest}=k;
  if(rest.move||rest.stretch)tracks.push(rest);
 }
 for(const [i,keys] of rotations)tracks.push({node:nodes[i].name,orient:keys});
 const output:Recipe={...recipe,clips:recipe.clips!.map(c=>c.name===base!.name?{...c,tracks}:c)};
 const bakedClip=clipsOf([output.clips!.find(c=>c.name===base!.name)!],nodes,(code,path,message)=>{throw new RecipeError([{code,path,message,severity:'error'}]);})[0];
 const sources=new Map(bakedClip.channels.map(c=>[c.node+':'+c.path,c]));
 const observations=chains.map(c=>({
  node:c.name,checked:0,maxSampleError:null as number|null,maxOrientationError:null as number|null,worstAt:null as number|null,
 }));
 const refine=new Set<number>();
 let failure:string|undefined;
 const bounds=[...new Set([...grid,...grid.slice(1).flatMap((b,i)=>[.25,.5,.75].map(f=>Math.fround(grid[i]+(b-grid[i])*f)))])].sort((a,b)=>a-b);
 for(const t of bounds){
  const cache=new Map<number,Frame>();
  function bakedFrame(i:number|undefined):Frame{
   if(i===undefined)return worldOrigin;
   const cached=cache.get(i);if(cached)return cached;
   const p=bakedFrame(parents.get(i)),move=sources.get(i+':translation'),rot=sources.get(i+':rotation');
   const m={p:toWorld(p,move?sample(move,t) as V3:nodes[i].translation),q:compose(p.q,rot?norm(sample(rot,t) as Q):nodes[i].rotation)};
   cache.set(i,m);return m;
  }
  chains.forEach((c,i)=>{
   if(c.weight&&at(c.weight,t)[0]!==1)return;
   const obs=observations[i],frame=bakedFrame(c.e),goal=bakedFrame(c.targetNode);
   const miss=distance(toWorld(frame,c.offset),toWorld(goal,at(c.target,t)));
   const desired=c.orient?compose(goal.q,at(c.orient,t,slerp)):undefined;
   const angular=desired?360/Math.PI*Math.acos(clamp(Math.abs(desired.reduce((a,d,j)=>a+d*frame.q[j],0)),0,1)):null;
   obs.checked++;
   if(obs.maxSampleError===null||miss>obs.maxSampleError){obs.maxSampleError=miss;obs.worstAt=t;}
   if(angular!==null)obs.maxOrientationError=Math.max(obs.maxOrientationError??0,angular);
   if(miss>contactCap||angular!==null&&angular>orientCap){
    refine.add(t);
    failure??=c.path+' ('+c.name+') at '+t.toFixed(6)+' s: '+miss.toFixed(6)+' m'+(angular!==null?', '+angular.toFixed(4)+'°':'');
   }
  });
 }
 return {output,refine,failure,observations,tracks:[...rotations.keys()].map(i=>nodes[i].name),probes:bounds.length};
 }
 for(let pass=0;pass<=12;pass++){
  const a=bake(grid);
  if(!a.refine.size)return {recipe:a.output,report:{clip:base.name,samples:grid.length,initialKeys,refinementPasses:pass,
    probes:a.probes,solveOrder:order.map(c=>c.name),controlledTracks:a.tracks,reaches:a.observations}};
  const next=[...new Set([...grid,...a.refine])].sort((a,b)=>a-b);
  if(next.length===grid.length||next.length>256||pass===12)
   throw Error('Cannot meet contact tolerance under the 256-keys/channel and 12 refinement-pass limits. '+a.failure+'. Check pole continuity or ease the contact tolerance.');
  grid=next;
 }
 throw Error('Unreachable refinement state.');
}
const timesV=times;
