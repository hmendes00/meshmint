import {deform,link} from './skin.js';
import type {Compiled,Instance,Node} from './compile.js';
import type {Q,V3} from './types.js';
import {bounds,mul,plus,quat,rotate} from './geometry.js';
export type AnimPath = 'translation'|'rotation'|'scale';
export type Channel={node:number;path:AnimPath;times:Float32Array;values:Float32Array;interpolation:'LINEAR'|'STEP'};
export type Clip={name:string;duration:number;loop:boolean;channels:Channel[]};
type Fail=(code:string,path:string,message:string)=>never;
type TransformValue=V3|Q;
const reset:Record<AnimPath,V3>={translation:[0,0,0],rotation:[0,0,0],scale:[1,1,1]};
const names={move:'translation',turn:'rotation',orient:'rotation',stretch:'scale'} as const;
const norm=(q:Q):Q=>{const n=Math.hypot(...q);return [q[0]/n,q[1]/n,q[2]/n,q[3]/n]};
const dot4=(a:Q,b:Q)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3];
const negate=(q:Q):Q=>[-q[0],-q[1],-q[2],-q[3]];
const isQ=(v:TransformValue):v is Q=>v.length===4;
const hamilton=(a:Q,b:Q):Q=>[
 a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
 a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
 a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
 a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]
];
function absolute(rest:Node,path:AnimPath,v:V3):TransformValue{
 return path==='translation'?plus(rest.translation,v):path==='scale'?mul(rest.scale,v):norm(hamilton(rest.rotation,quat(v)));
}
function match(a:TransformValue,b:TransformValue){
 return isQ(a)&&isQ(b)?Math.abs(dot4(a,b))>1-1e-8:a.every((v,i)=>Math.abs(v-b[i])<1e-8);
}
export function clipsOf(raw:unknown,nodes:Node[],fail:Fail):Clip[]{
 const obj=(v:unknown,p:string)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:fail('CLIP',p,'Expected an object.');
 const arr=(v:unknown,p:string,min:number,max:number)=>Array.isArray(v)&&v.length>=min&&v.length<=max?v:fail('CLIP',p,`Expected ${min}–${max} entries.`);
 const str=(v:unknown,p:string)=>typeof v==='string'&&v.trim().length&&v.length<=100?v:fail('CLIP',p,'Provide a name of 1–100 characters.');
 const num=(v:unknown,p:string,min:number,max:number)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:fail('CLIP',p,`Use a number from ${min} to ${max}.`);
 const keys=(o:Record<string,unknown>,allowed:string[],p:string)=>{for(const k of Object.keys(o))if(!allowed.includes(k))fail('UNKNOWN_KEY',p+'.'+k,'Allowed: '+allowed.join(', ')+'.')};
 const id=new Map(nodes.map((n,i)=>[n.name,i])),taken=new Set<string>();let total=0;
 return arr(raw===undefined?[]:raw,'$.clips',0,64).map((c,i)=>{
  const p='$.clips.'+i,o=obj(c,p);keys(o,['name','duration','loop','tracks'],p);
  const name=str(o.name,p+'.name'),duration=Math.fround(num(o.duration,p+'.duration',.001,600));
  if(taken.has(name))fail('CLIP',p+'.name','Clip names must be unique.');taken.add(name);
  if(o.loop!==undefined&&typeof o.loop!=='boolean')fail('CLIP',p+'.loop','Expected true or false.');
  const loop=o.loop===true,channels:Channel[]=[],used=new Set<string>();
  arr(o.tracks,p+'.tracks',1,256).forEach((r,j)=>{
   const q=p+'.tracks.'+j,t=obj(r,q);keys(t,['node','interpolation',...Object.keys(names)],q);
   const target=str(t.node,q+'.node'),n=id.get(target);
   if(n!==undefined&&nodes[n].skin!==undefined)return fail('ANIMATION_NODE',q+'.node','Animate the rig joints, not the skinned mesh node.');
   if(n===undefined)return fail('ANIMATION_NODE',q+'.node','Unknown node '+target+'. Available examples: '+[...id.keys()].slice(0,6).join(', ')+'.');
   const interpolation=t.interpolation===undefined||t.interpolation==='linear'?'LINEAR':t.interpolation==='step'?'STEP':fail('CLIP',q+'.interpolation','Use linear or step.');
   if(!Object.keys(names).some(k=>t[k]!==undefined))fail('CLIP',q,'Add move, turn, orient, or stretch keys.');
   for(const field of Object.keys(names) as (keyof typeof names)[]){
    const input=t[field];if(input===undefined)continue;
    const path=names[field],tag=n+':'+path;
    if(used.has(tag))return fail('ANIMATION_DUPLICATE',q+'.'+field,'This node already has a channel for '+field+' in this clip.');
    used.add(tag);
    const times:number[]=[],values:TransformValue[]=[];
    arr(input,q+'.'+field,1,256).forEach((entry,k)=>{
     const loc=q+'.'+field+'.'+k,arity=field==='orient'?5:4,row=arr(entry,loc,arity,arity);
     const time=Math.fround(num(row[0],loc+'.0',0,Number(o.duration)));
     if(times.length&&time<=times.at(-1)!)return fail('ANIMATION_TIME',loc+'.0','Key times must increase, including after glTF float32 rounding.');
     if(field==='orient'){
      const v=[1,2,3,4].map(j=>num(row[j],loc+'.'+j,-1.00001,1.00001)) as unknown as Q;
      if(Math.abs(Math.hypot(...v)-1)>1e-4)return fail('ANIMATION_ROTATION',loc,'Use a unit quaternion [x,y,z,w].');
      times.push(time);values.push(norm(hamilton(nodes[n].rotation,v)));return;
     }
     const limit=path==='scale'?[.001,100]:[-10000,10000],v:V3=[1,2,3].map(j=>num(row[j],loc+'.'+j,limit[0],limit[1])) as unknown as V3;
     times.push(time);values.push(absolute(nodes[n],path,v));
    });
    if(times[0]>0){times.unshift(0);values.unshift(absolute(nodes[n],path,reset[path]))}
    if(times.at(-1)!<duration){times.push(duration);values.push(loop?values[0]:values.at(-1)!)}
    else if(loop&&!match(values[0],values.at(-1)!)){
     let hint='';
     if(path==='rotation'){
      const degrees= Math.acos(Math.min(1,Math.abs(dot4(values[0] as Q,values.at(-1)! as Q))))*360/Math.PI;
      hint=' Rotation endpoints differ by '+Number(degrees.toFixed(3))+'°. For sprite-only symmetry, compile with loop:false and set loop:true for this clip in sprites settings; both rendered endpoints must match.';
     }
     fail('ANIMATION_LOOP',q+'.'+field,'A loop must end in its first pose. Match the final key or omit it to close automatically.'+hint);
    }
    for(let k=1;k<values.length;k++){const a=values[k-1],b=values[k];if(isQ(a)&&isQ(b)&&dot4(a,b)<0)values[k]=negate(b)}
    total+=times.length;if(total>100000)fail('LIMIT',q,'Use at most 100,000 animation keys per asset.');
    channels.push({node:n,path,times:Float32Array.from(times),values:Float32Array.from(values.flat()),interpolation});
   }
  });
  return {name,duration,loop,channels};
 });
}
export function slerp(a:Q, b:Q, t:number):Q{
 const raw=dot4(a,b);if(raw<0)b=negate(b);
 const dot=Math.min(1,Math.abs(raw));
 if(dot>.9995)return norm(a.map((n,i)=>n+(b[i]-n)*t) as unknown as Q);
 const angle=Math.acos(dot),d=Math.sin(angle),u=Math.sin((1-t)*angle)/d,v=Math.sin(t*angle)/d;
 return norm(a.map((n,i)=>n*u+b[i]*v) as unknown as Q);
}
export function sample(channel:Channel,t:number):TransformValue{
 const times=channel.times;let lo=0,hi=times.length-1;
 while(hi-lo>1){const mid=(lo+hi)>>1;if(times[mid]<=t)lo=mid;else hi=mid}
 if(t>=times[hi])lo=hi;
 const size=channel.path==='rotation'?4:3;
 const at=(i:number)=>Array.from(channel.values.slice(i*size,(i+1)*size)) as unknown as TransformValue;
 const a=at(lo);
 if(lo===hi||t<=times[lo]||channel.interpolation==='STEP')return a;
 const b=at(hi),f=(t-times[lo])/(times[hi]-times[lo]);
 return isQ(a)&&isQ(b)?slerp(a,b,f):a.map((v,i)=>v+(b[i]-v)*f) as unknown as V3;
}
/** Take a read-only snapshot of the same node transforms exported to glTF. */
export function posed(s:Compiled,clip:Clip,time:number):Compiled{
 if(!Number.isFinite(time)||time<0||time>clip.duration+1e-5)throw RangeError('Pose time must be within the clip duration.');
 const nodes=s.nodes.map(n=>({...n}));
 for(const k of clip.channels){
  const v=sample(k,Math.min(time,clip.duration)),n=nodes[k.node];
  if(k.path==='rotation')n.rotation=norm(v as Q);
  else if(k.path==='translation')n.translation=v as V3;
  else n.scale=v as V3;
 }
 const instances:Instance[]=[],worlds:Instance['world'][]=[],skinNodes:number[]=[],meshes=[...s.meshes];
 const identity=(v:V3)=>v;
 const walk=(i:number,parent:Instance['world'])=>{
  const n=nodes[i],world=link(n,parent);worlds[i]=world;
  if(n.skin!==undefined)skinNodes.push(i);
  if(n.mesh!==undefined)instances.push({id:n.name,mesh:n.mesh,world:n.skin===undefined?world:identity});
  n.children.forEach(j=>walk(j,world));
 };
 s.roots.forEach(i=>walk(i,identity));
 for(const i of skinNodes){const n=nodes[i];meshes[n.mesh!]=deform(meshes[n.mesh!],s.skins[n.skin!],worlds)}
 return {...s,nodes,instances,meshes};
}
export function sceneBounds(s:Compiled){
 const points:V3[]=[];
 for(const instance of s.instances){
  const v=s.meshes[instance.mesh].positions;
  for(let i=0;i<v.length;i+=3)points.push(instance.world([v[i],v[i+1],v[i+2]]));
 }
 return bounds(points);
}
