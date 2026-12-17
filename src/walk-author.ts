import {compileAsync} from './compile-async.js';
import {link} from './skin.js';
import {sample} from './animation.js';
import type {Instance} from './compile.js';
import type {MotionClip,MotionKey,MotionTrack,Recipe,V2,V3,Q} from './types.js';

type Contact={start:number;end:number;x:number};
type Foot=readonly [x:number,y:number,pitch:number];
type Leg={upper:string;lower:string;foot:string;sole:V2;bend:1|-1;plants:readonly Contact[]};
export type WalkPlan={clip?:string;mode?:'walk'|'run';duration:number;travel:number;body:string;bodyPivot?:V2;rate?:number;maxPlantError?:number;legs:{near:Leg;far:Leg};poses:readonly {phase:number;body?:V2;pitch?:number;feet:{near:Foot;far:Foot}}[]};
const feet=['near','far'] as const;
const identity:Instance['world']=v=>v;
const small=1e-9;
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
const set=(v:unknown,ks:string[],p:string)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!ks.includes(k)))throw Error(p+': provide object with fields '+ks.join(', ')+'.');};
function number(v:unknown,a:number,b:number,p:string):number{
 if(typeof v!=='number'||!Number.isFinite(v)||v<a||v>b)throw Error(p+': expected a number '+a+'–'+b+'.');
 return v;
}
const vec=(x:unknown,len:number,p:string)=>{if(!Array.isArray(x)||x.length!==len)throw Error(p+': expected '+len+' numbers.');return x.map(y=>number(y,-100,100,p));};
const compatible=(a:readonly number[],b:readonly number[])=>a.every((x,i)=>Math.abs(x-b[i])<small);
function interpolate<T extends readonly number[]>(keys:{at:number;value:T}[],at:number):T{
 const next=keys.findIndex(k=>k.at>=at-small);
 if(next<=0)return (next<0?keys.at(-1)!:keys[0]).value;
 const a=keys[next-1],b=keys[next],f=clamp((at-a.at)/(b.at-a.at),0,1);
 return a.value.map((v,i)=>v+(b.value[i]-v)*f) as unknown as T;
}
const normal=(a:number)=>((a+180)%360+360)%360-180;
const degrees=(y:number,x:number)=>Math.atan2(y,x)*180/Math.PI;
const where=(p:Contact,q:number)=>{
 const d=p.end>p.start?p.end-p.start:1-p.start+p.end;
 const dt=q>=p.start-small?q-p.start:q+1-p.start;
 return dt>=-small&&dt<=d+small?clamp(dt,0,d):undefined;
};
function stance(leg:Leg,t:number,travel:number):Foot|undefined{
 if(t===1)t=0;
 for(const p of leg.plants){const dt=where(p,t);if(dt!==undefined)return [p.x-travel*dt,0,0];}
}
const sort=(n:number[])=>n.sort((a,b)=>a-b).filter((v,i,a)=>!i||v-a[i-1]>small);
const hz=(a:V2)=>Math.hypot(...a);
const rotateXY=(p:V2,d:number):V2=>{const a=d*Math.PI/180,c=Math.cos(a),s=Math.sin(a);return [c*p[0]-s*p[1],s*p[0]+c*p[1]];};

export async function walkAuthor(recipe:Recipe,plan:WalkPlan){
 set(plan,['clip','mode','duration','travel','body','bodyPivot','rate','maxPlantError','legs','poses'],'Walk/run');
 const mode=plan.mode??'walk';
 if(mode!=='walk'&&mode!=='run')throw Error('mode: expected walk or run.');
 const pivot=vec(plan.bodyPivot??[0,0],2,'bodyPivot') as unknown as V2;
 set(plan.legs,['near','far'],'Legs');
 const duration=number(plan.duration,.2,8,'duration'),travel=number(plan.travel,-10,10,'travel');
 if(Math.abs(travel)<.001)throw Error('travel: give signed metres traversed in one cycle.');
 const rate=number(plan.rate??60,16,120,'rate'),cap=number(plan.maxPlantError??.002,.00001,.05,'maxPlantError');
 const clipName=plan.clip??mode;
 if(typeof clipName!=='string'||!clipName.trim()||clipName.length>100)throw Error('clip: expected clip name.');
 if(!Array.isArray(plan.poses)||plan.poses.length<2||plan.poses.length>24)throw Error('poses: provide 2–24 phase poses.');
 const keyPoses=plan.poses.map((row,i)=>{
  set(row,['phase','body','pitch','feet'],'Pose '+i);set(row.feet,['near','far'],'Pose feet '+i);
  return {phase:number(row.phase,0,1,'phase'),body:vec(row.body??[0,0],2,'body pose') as unknown as V2,
   pitch:number(row.pitch??0,-80,80,'body pitch'),feet:{near:vec(row.feet.near,3,'near foot pose') as unknown as Foot,far:vec(row.feet.far,3,'far foot pose') as unknown as Foot}};
 });
 if(keyPoses[0].phase!==0||keyPoses.some((p,i)=>i&&p.phase-keyPoses[i-1].phase<.00001))throw Error('Start at phase 0 and use strictly increasing phase poses.');
 if(keyPoses.at(-1)!.phase===1){
  const a=keyPoses[0],b=keyPoses.at(-1)!;
  if(!compatible(a.body,b.body)||Math.abs(a.pitch-b.pitch)>small||feet.some(n=>!compatible(a.feet[n],b.feet[n])))throw Error('Phase 1 must match phase 0, or omit phase 1.');
 }else keyPoses.push({...keyPoses[0],phase:1});
 const asset=await compileAsync(recipe), nodes=asset.nodes;
 const parent=new Map<number,number>();nodes.forEach((n,i)=>n.children.forEach(c=>parent.set(c,i)));
 const ids=new Map(nodes.map((n,i)=>[n.name,i]));
 const get=(id:unknown,p:string)=>{if(typeof id!=='string'||!ids.has(id))throw Error(p+': unknown node '+id+'.');return ids.get(id)!;};
 const bodyId=get(plan.body,'body'), planned=new Set([bodyId]), steps=Math.ceil(duration*rate);
 const rootPaths=(i:number)=>{const ns:number[]=[];while(i!==undefined){ns.push(i);i=parent.get(i)!;}return ns;};
 function world(i:number):Instance['world']{return rootPaths(i).reverse().reduce<Instance['world']>((fn,k)=>link(nodes[k],fn),identity);}
 const legs=feet.map(name=>{
  const leg=plan.legs[name];
  set(leg,['upper','lower','foot','sole','bend','plants'],name+' chain');
  const u=get(leg.upper,name+' upper'),l=get(leg.lower,name+' lower'),f=get(leg.foot,name+' foot'), path=rootPaths(f);
  const sole=vec(leg.sole,2,name+' sole') as unknown as V2;
  if(parent.get(l)!==u||parent.get(f)!==l||parent.get(u)!==bodyId||path.some(i=>!compatible(nodes[i].scale,[1,1,1])||!compatible(nodes[i].rotation,[0,0,0,1])))
   throw Error(name+': require body → upper → lower → foot, with unrotated, unit-scale rest ancestors and chain.');
  if([u,l,f].some(i=>planned.has(i))||nodes[u].skin!==undefined||nodes[l].skin!==undefined||nodes[f].skin!==undefined)throw Error(name+': specify separate rigid leg nodes.');
  for(const i of [u,l,f])planned.add(i);
  if(leg.bend!==1&&leg.bend!==-1)throw Error(name+': bend must be 1 or -1.');
  if(!Array.isArray(leg.plants)||!leg.plants.length||leg.plants.length>6)throw Error(name+': provide 1–6 stance windows.');
  let overlap=false;
  for(const [i,p] of leg.plants.entries()){
   set(p,['start','end','x'],name+' plant');number(p.start,0,1-small,'start');number(p.end,0,1,'end');number(p.x,-100,100,'x');
   if(Math.abs(p.end-p.start)<.00001||p.start===0&&p.end===1)throw Error(name+': each stance must be shorter than a cycle, with a nonzero swing.');
   overlap||=leg.plants.some((q,j)=>i!==j&&where(q,p.start)!==undefined);
  }
  if(overlap)throw Error(name+': overlapping/touching stance windows on one leg.');
  const r1=nodes[l].translation.slice(0,2) as unknown as V2,r2=nodes[f].translation.slice(0,2) as unknown as V2;
  if(hz(r1)<.001||hz(r2)<.001)throw Error(name+': use nonzero upper/lower lengths in XY.');
  return {name,leg,sole,hip:world(u)([0,0,0]),r1,r2,f};
 });
 const bodyRest=world(bodyId)([0,0,0]);
 const boundaries=sort([0,1,...legs.flatMap(x=>x.leg.plants.flatMap(p=>[p.start,p.end]))]);
 let flights:{start:number;end:number}[]=[];
 for(let i=1;i<boundaries.length;i++){const a=boundaries[i-1],b=boundaries[i],t=(a+b)/2;
  if(!legs.some(x=>stance(x.leg,t,travel))){
   if(mode==='walk')throw Error('Walk has a flight gap at phase '+t.toFixed(4)+'; keep one foot on the ground, or explicitly set mode:"run".');
   flights.push({start:a,end:b});
  }
 }
 if(flights.length>1&&flights[0].start===0&&flights.at(-1)!.end===1){
  flights=[...flights.slice(1,-1),{start:flights.at(-1)!.start,end:flights[0].end+1}];
 }
 if(mode==='run'&&!flights.length)throw Error('Run needs at least one flight gap between stances.');
 for(const f of flights){
  const inside=(p:number)=>{const t=p<f.start?p+1:p;return t>f.start+small&&t<f.end-small;};
  if(!keyPoses.some(p=>inside(p.phase)&&feet.every(n=>p.feet[n][1]>.001)))
   throw Error('Run flight at phase '+f.start.toFixed(4)+' needs an explicit pose with both soles above ground.');
 }
 const controlTimes=sort([...boundaries,...keyPoses.map(k=>k.phase)]);
 const kinetics=legs.map(({leg,name})=>{
  const keys=keyPoses.map(p=>({at:p.phase,value:p.feet[name]}));
  return controlTimes.map(t=>({at:t,value:stance(leg,t,travel)??interpolate(keys,t)}));
 });
 const grid=sort([...controlTimes,...Array.from({length:steps+1},(_,i)=>i/steps)]);
 if(grid.length>256||new Set(grid.map(p=>Math.fround(p*duration))).size!==grid.length)throw Error('Too many or too closely spaced authored samples; reduce rate or separate phases.');
 const tracks:MotionTrack[]=[];
 const bodyKeys=keyPoses.map(p=>({at:p.phase,value:[...p.body,p.pitch] as V3}));
 const bodyAt=(phase:number)=>interpolate(bodyKeys,phase);
 const bodyPitch=keyPoses.some(p=>p.pitch!==0);
 const bodyMove=(phase:number):V3=>{
  const [x,y,angle]=bodyAt(phase),[rx,ry]=rotateXY(pivot,angle);
  return [x+pivot[0]-rx,y+pivot[1]-ry,0];
 };
 tracks.push({node:plan.body,move:grid.map(phase=>[phase*duration,...bodyMove(phase)] as MotionKey),
  ...(bodyPitch?{turn:grid.map(phase=>[phase*duration,0,0,bodyAt(phase)[2]] as MotionKey)}:{})});
 function solve(h:V3,target:Foot,leg:typeof legs[number],t:number,bodyAngle:number){
  const [x,y,pitch]=target,a=pitch*Math.PI/180;
  const ax=x-Math.cos(a)*leg.sole[0]+Math.sin(a)*leg.sole[1],ay=y-Math.sin(a)*leg.sole[0]-Math.cos(a)*leg.sole[1];
  const dx=ax-h[0],dy=ay-h[1],d=Math.hypot(dx,dy),Lu=hz(leg.r1),Ll=hz(leg.r2);
  if(d<Math.abs(Lu-Ll)+1e-7||d>Lu+Ll-1e-7)
   throw Error(leg.name+' sole unreachable at phase '+t.toFixed(5)+': hip-to-ankle '+d.toFixed(4)+'m; chain reaches '+(Lu+Ll).toFixed(4)+'m. Lower the hip, shorten the reach or change the pitch.');
  const u=(Lu*Lu-Ll*Ll+d*d)/(2*d),v=leg.leg.bend*Math.sqrt(Math.max(0,Lu*Lu-u*u));
  const kx=(dx*u-dy*v)/d,ky=(dy*u+dx*v)/d;
  const upper=normal(degrees(ky,kx)-degrees(leg.r1[1],leg.r1[0]));
  const lowerAbs=normal(degrees(dy-ky,dx-kx)-degrees(leg.r2[1],leg.r2[0]));
  return [normal(upper-bodyAngle),normal(lowerAbs-upper),normal(pitch-lowerAbs)];
 }
 for(const [i,L] of legs.entries()){
  const rows=grid.map(t=>{
   const [bx,by]=bodyMove(t),bodyAngle=bodyAt(t)[2];
   const [hx,hy]=rotateXY([L.hip[0]-bodyRest[0],L.hip[1]-bodyRest[1]],bodyAngle);
   const p=stance(L.leg,t,travel)??interpolate(kinetics[i],t);
   if(p[1]<-small)throw Error(L.name+' swing sole is below ground at phase '+t.toFixed(4)+'.');
   return solve([bodyRest[0]+hx+bx,bodyRest[1]+hy+by,L.hip[2]],p,L,t,bodyAngle);
  });
  [L.leg.upper,L.leg.lower,L.leg.foot].forEach((node,j)=>tracks.push({node,turn:rows.map((r,k)=>[grid[k]*duration,0,0,r[j]] as MotionKey)}));
 }
 const old=recipe.clips?.find(c=>c.name===clipName);
 const forbidden=new Set(legs.flatMap(L=>rootPaths(L.f)).filter(i=>!planned.has(i)).map(i=>nodes[i].name));
 const kept=(old?.tracks??[]).filter(t=>!planned.has(ids.get(t.node)??-1));
 if(kept.some(t=>forbidden.has(t.node)))throw Error('A retained ancestor track changes the world frame; place the chain under an unanimated ancestor.');
 const generated:MotionClip={name:clipName,duration,loop:true,tracks:[...kept,...tracks]};
 const out:Recipe={...recipe,clips:old?recipe.clips!.map(c=>c===old?generated:c):[...(recipe.clips??[]),generated]};
 const built=await compileAsync(out), compiled=built.clips.find(c=>c.name===clipName)!;
 const channels=new Map<number,typeof compiled.channels>();for(const ch of compiled.channels){const list=channels.get(ch.node)??[];list.push(ch);channels.set(ch.node,list);}
 function actual(i:number,p:V3,t:number):V3{
  const fn=rootPaths(i).reverse().reduce<Instance['world']>((par,j)=>{
   const n={...built.nodes[j]};for(const c of channels.get(j)??[]){const v=sample(c,t);if(c.path==='rotation')n.rotation=v as Q;else if(c.path==='translation')n.translation=v as V3;else n.scale=v as V3;}return link(n,par);
  },identity);
  return fn(p);
 }
 const evalGrid=sort([...grid,...grid.slice(1).flatMap((p,i)=>[.25,.5,.75].map(f=>grid[i]+(p-grid[i])*f))]);
 const stanceChecks=legs.map(L=>{
  let maxError=0, evals=0;
  for(const phase of evalGrid){const target=stance(L.leg,phase,travel);if(!target)continue;
   const [x,y]=actual(L.f,[...L.sole,0],phase*compiled.duration);
   maxError=Math.max(maxError,Math.hypot(x-target[0],y-target[1]));evals++;
  }
  if(maxError>cap)throw Error(L.name+' planted sole drifts '+(maxError*1000).toFixed(2)+'mm between emitted keys. Raise rate or ease the stance.');
  return {foot:L.name,sampledPlantError:maxError,plantSamples:evals};
 });
 const flightChecks=flights.map(f=>{
  const t=((f.start+f.end)/2)%1;
  const soles=Object.fromEntries(legs.map(L=>[L.name,actual(L.f,[...L.sole,0],t*compiled.duration)[1]]));
  if(legs.some(L=>soles[L.name]<=.001))throw Error('Run flight at phase '+f.start.toFixed(4)+' loses its airborne clearance between keys.');
  let minimum=Infinity,samples=0;
  for(const phase of evalGrid){
   const tp=phase<f.start?phase+1:phase;
   if(tp<f.start-small||tp>f.end+small)continue;
   minimum=Math.min(minimum,...legs.map(L=>actual(L.f,[...L.sole,0],phase*compiled.duration)[1]));samples++;
  }
  if(minimum< -cap)throw Error('Run flight at phase '+f.start.toFixed(4)+' dips below ground between keys.');
  return {start:f.start,end:f.end>1?f.end-1:f.end,...(f.end>1?{wraps:true}:{}),duration:(f.end-f.start)*duration,midpointSoles:soles,minSampledSoleHeight:minimum,samples};
 });
 return {recipe:out,report:{ok:true,clip:clipName,...(mode==='run'?{mode,flight:flightChecks}:{}),...(bodyPitch?{minBodyPitch:Math.min(...keyPoses.map(p=>p.pitch)),maxBodyPitch:Math.max(...keyPoses.map(p=>p.pitch))}:{}),duration,travel,speed:travel/duration,keys:grid.length,retainedWalkTracks:kept.length,unchangedClips:(recipe.clips??[]).filter(c=>c!==old).map(c=>c.name),stance:stanceChecks,scope:'side-on rigid-leg marker positions, sampled emitted interpolation; no general collision or runtime root motion'}};
}
