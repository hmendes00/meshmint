import type {V3} from './types.js';
import {outcome} from './outcome.js';
type Matrix=readonly number[];
type JsonNode={name?:string;children?:number[];matrix?:number[];translation?:V3;rotation?:readonly number[];scale?:V3;mesh?:number;extras?:{meshmint?:{kind?:string;tag?:string;handedness?:V3;shape?:string;size?:V3;instances?:string[]}};
 extensions?:{EXT_mesh_gpu_instancing?:{attributes?:{TRANSLATION?:number;ROTATION?:number;SCALE?:number}}}};
type JsonGLB={scene?:number;scenes?:{nodes?:number[]}[];nodes?:JsonNode[];meshes?:{primitives:{mode?:number;indices?:number;attributes:{POSITION:number}}[]}[];accessors?:GlbAccessor[];buffers?:{uri?:string;byteLength:number}[];bufferViews?:{buffer:number;byteOffset?:number;byteLength:number;byteStride?:number}[];textures?:unknown[];animations?:{name?:string;samplers:{input:number;output:number;interpolation?:string}[];channels?:{sampler:number;target:{node?:number;path:string}}[];extras?:{meshmint?:{loop?:boolean}}}[]};
type GlbAccessor={count:number;min?:number[];max?:number[];bufferView?:number;byteOffset?:number;componentType?:number;type?:string;sparse?:unknown};
type Marker={id:string;kind:'socket'|'collider';tag?:string;handedness?:V3;shape?:string;size?:V3;world:Matrix};
type Clip={name:string;from:number;to:number;loop:boolean|null};
export type RevisionBudget=Partial<Record<'bytes'|'triangles'|'draws'|'textures',number>>;
export type RevisionOptions={profile?:RevisionProfile;budget?:RevisionBudget;meters?:number;basis?:number;seconds?:number;exactMotion?:boolean;geometry?:boolean;require?:{markers?:number;clips?:number}};
/**
 * Named starting points for common edits. A profile only fills options that are
 * not given explicitly; the result's checked/unchecked lists show what ran.
 * - art-only: geometry and materials may change; markers, clips and every keyframe stay.
 * - materials-only: only materials, colors and textures may change.
 * - animation-only: keyframes may change; geometry, markers and clip names stay.
 */
export type RevisionProfile='art-only'|'materials-only'|'animation-only';
export const revisionProfiles:Record<RevisionProfile,Pick<RevisionOptions,'exactMotion'|'geometry'>>={
 'art-only':{exactMotion:true},
 'materials-only':{exactMotion:true,geometry:true},
 'animation-only':{geometry:true},
};
export type RevisionContract={metrics:Required<RevisionBudget>;markers:Marker[];clips:Clip[]};
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const mul=(a:Matrix,b:Matrix)=>identity.map((_,i)=>{const r=i%4,c=i-r;return a[r]*b[c]+a[r+4]*b[c+1]+a[r+8]*b[c+2]+a[r+12]*b[c+3]});
const maxDelta=(a:readonly number[],b:readonly number[])=>Math.max(...a.map((x,i)=>Math.abs(x-b[i])));
const frame=(n:JsonNode):Matrix=>{
 if(n.matrix)return n.matrix;
 const [x,y,z,w]=n.rotation??[0,0,0,1], [a,b,c]=n.scale??[1,1,1], [tx,ty,tz]=n.translation??[0,0,0];
 return [(1-2*y*y-2*z*z)*a,2*(x*y+w*z)*a,2*(x*z-w*y)*a,0,
  2*(x*y-w*z)*b,(1-2*x*x-2*z*z)*b,2*(y*z+w*x)*b,0,
  2*(x*z+w*y)*c,2*(y*z-w*x)*c,(1-2*x*x-2*y*y)*c,0,tx,ty,tz,1];
};
function readGlb(glb:Uint8Array):JsonGLB{
 const v=new DataView(glb.buffer,glb.byteOffset,glb.byteLength);
 if(glb.byteLength<20||v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(8,true)!==glb.byteLength||v.getUint32(16,true)!==0x4e4f534a)throw Error('Expected a GLB 2.0 with a JSON chunk.');
 const size=v.getUint32(12,true);
 if(size%4||size+20>glb.byteLength||size>32*1024*1024)throw Error('Invalid or oversized GLB JSON chunk.');
 return JSON.parse(new TextDecoder().decode(glb.subarray(20,20+size)));
}
function instanceCount(g:JsonGLB,n:JsonNode){
 const at=n.extensions?.EXT_mesh_gpu_instancing?.attributes;if(!at)return 1;
 const i=at.TRANSLATION??at.ROTATION??at.SCALE,count=i===undefined?undefined:g.accessors?.[i]?.count;
 if(!Number.isSafeInteger(count)||count!<1)throw Error('Invalid EXT_mesh_gpu_instancing attributes on '+n.name+'.');
 return count!;
}
/** Reads the export contract, not mesh quality or full glTF validity. */
export function snapshotRevision(glb:Uint8Array):RevisionContract{
 const g=readGlb(glb), markers:Marker[]=[],clips:Clip[]=[];
 const scene=g.scenes?.[g.scene??0];
 if(!scene)throw Error('Missing the active scene.');
 const visited=new Set<number>(), names=new Set<string>(),
  open=(scene.nodes??[]).map(i=>[i,identity] as [number,Matrix]);
 let draws=0,triangles=0;
 while(open.length){
  const [i,parent]=open.pop()!, n=g.nodes?.[i];
  if(!n||visited.has(i))throw Error('Invalid node or repeated hierarchy entry in active scene.');
  visited.add(i);
  const world=mul(parent,frame(n)), hint=n.extras?.meshmint;
  if(world.some(x=>!Number.isFinite(x)))throw Error('Non-finite world transform.');
  if(hint?.kind==='socket'||hint?.kind==='collider'){
   if(!n.name||names.has(n.name))throw Error('Missing or ambiguous socket/collider ID: '+n.name);
   names.add(n.name);
   if(hint.kind==='collider'&&(hint.shape!=='box'||hint.size?.length!==3||hint.size.some(v=>!Number.isFinite(v)||v<=0)))throw Error('Bad box collider: '+n.name);
   if(hint.kind==='socket'&&!hint.tag)throw Error('Missing socket tag: '+n.name);
   markers.push({id:n.name,kind:hint.kind,tag:hint.tag,handedness:hint.handedness,shape:hint.shape,size:hint.size,world});
  }
  for(const child of n.children??[])open.push([child,world]);
  if(n.mesh===undefined)continue;
  const mesh=g.meshes?.[n.mesh];
  if(!mesh)throw Error('Invalid mesh reference.');
  for(const p of mesh.primitives){
   const count=g.accessors?.[p.indices??p.attributes.POSITION]?.count;
   if(!Number.isSafeInteger(count)||count!<0)throw Error('Invalid primitive count.');
   const mode=p.mode??4;
   if(mode===4&&count!%3!==0)throw Error('Incomplete triangle.');
   const copies=instanceCount(g,n);
   draws++; triangles+=copies*(mode===4?count!/3:mode===5||mode===6?Math.max(0,count!-2):0);
  }
 }
 names.clear();
 for(const c of g.animations??[]){
  if(!c.name||names.has(c.name))throw Error('Missing or ambiguous animation name: '+c.name);
  names.add(c.name);
  let from=Infinity,to=-Infinity;
  for(const s of c.samplers){
   const times=g.accessors?.[s.input], a=times?.min?.[0],b=times?.max?.[0];
   if(a===undefined||b===undefined||!Number.isFinite(a)||!Number.isFinite(b)||a>b)throw Error('Missing or invalid animation timeline bounds: '+c.name);
   from=Math.min(from,a);to=Math.max(to,b);
  }
  if(!Number.isFinite(from)||!Number.isFinite(to))throw Error('Animation has no timeline: '+c.name);
  clips.push({name:c.name,from,to,loop:c.extras?.meshmint?.loop??null});
 }
 markers.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);clips.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 return {metrics:{bytes:glb.byteLength,draws,triangles,textures:g.textures?.length??0},markers,clips};
}
/** Exact comparison of self-contained MeshMint motion channels, not animation equivalence under resampling. */
function motionTracks(glb:Uint8Array){
 const g=readGlb(glb), v=new DataView(glb.buffer,glb.byteOffset,glb.byteLength);
 const tracks=new Map<string,number[]>(), paths=new Map<number,string[]>(), active=new Set<string>();
 const visit=(n:number,parent:string[])=>{
  const node=g.nodes?.[n];if(!node||paths.has(n))throw Error('Invalid active node hierarchy.');
  const path=[...parent,node.name??''];paths.set(n,path);
  for(const child of node.children??[])visit(child,path);
 };
 for(const n of g.scenes?.[g.scene??0]?.nodes??[])visit(n,[]);
 const bin=20+v.getUint32(12,true);
 if(!g.animations?.length)return tracks;
 if(bin+8>glb.length||v.getUint32(bin+4,true)!==0x004e4942||g.buffers?.length!==1||g.buffers[0].uri!==undefined)
  throw Error('Exact motion requires a self-contained GLB with one embedded BIN.');
 const len=v.getUint32(bin,true), start=bin+8;
 if(start+len>glb.length||g.buffers[0].byteLength>len)throw Error('Invalid GLB BIN range.');
 function read(index:number,type:string){
  const a=g.accessors?.[index], view=g.bufferViews?.[a?.bufferView??-1];
  const lanes=({SCALAR:1,VEC3:3,VEC4:4} as Record<string,number>)[type], size=lanes*4;
  const startInView=a?.byteOffset??0, base=view?.byteOffset??0, stride=view?.byteStride??size;
  if(!a||!view||view.buffer!==0||a.sparse||a.componentType!==5126||a.type!==type||
    ![a.count,base,startInView,stride,view.byteLength].every(Number.isSafeInteger)||
    a.count<1||base<0||startInView<0||stride<size||stride%4||
    base+view.byteLength>g.buffers![0].byteLength||startInView+(a.count-1)*stride+size>view.byteLength)
   throw Error('Unsupported or invalid '+type+' motion accessor '+index+'.');
  const data:number[]=[];
  for(let i=0;i<a.count;i++)for(let n=0;n<lanes;n++){
   const value=v.getFloat32(start+base+startInView+i*stride+n*4,true);
   if(!Number.isFinite(value))throw Error('Non-finite motion value.');
   data.push(value);
  }
  return {data,count:a.count};
 }
 const pathCounts=new Map<string,number>();
 for(const path of paths.values()){const key=JSON.stringify(path);pathCounts.set(key,(pathCounts.get(key)??0)+1);}
 for(const anim of g.animations){
  if(!anim.channels?.length)throw Error('Exact motion requires exported channels for '+anim.name+'.');
  for(const c of anim.channels){
   const path=paths.get(c.target.node??-1),sampler=anim.samplers[c.sampler];
   const prop=c.target.path, type=prop==='rotation'?'VEC4':prop==='translation'||prop==='scale'?'VEC3':undefined;
   if(!path||path.includes('')||pathCounts.get(JSON.stringify(path))!==1||!sampler||!type)
    throw Error('Exact motion requires uniquely named active TRS animation targets; unsupported target in '+anim.name+'.');
   const interpolation=sampler.interpolation??'LINEAR';
   const k=JSON.stringify([anim.name,path.join('/'),prop]);
   if(active.has(k)||!['LINEAR','STEP','CUBICSPLINE'].includes(interpolation))throw Error('Ambiguous or unsupported motion channel '+k+'.');
   active.add(k);
   const t=read(sampler.input,'SCALAR'),out=read(sampler.output,type);
   if(t.count*(interpolation==='CUBICSPLINE'?3:1)!==out.count||t.data.some((v,i)=>i>0&&v<=t.data[i-1]))throw Error('Invalid key timing or output count '+k+'.');
   tracks.set(k,[['LINEAR','STEP','CUBICSPLINE'].indexOf(interpolation),t.count,...t.data,...out.data]);
  }
 }
 return tracks;
}
/** World-space positions and triangle indices of every mesh node, keyed by its node-name path. */
function meshGeometry(glb:Uint8Array){
 const g=readGlb(glb),v=new DataView(glb.buffer,glb.byteOffset,glb.byteLength),out=new Map<string,{positions:number[];indices:number[]}>();
 const bin=20+v.getUint32(12,true);
 if(bin+8>glb.length||v.getUint32(bin+4,true)!==0x004e4942||g.buffers?.length!==1||g.buffers[0].uri!==undefined)
  throw Error('Geometry comparison requires a self-contained GLB with one embedded BIN.');
 const start=bin+8;
 const read=(index:number,lanes:number)=>{
  const a=g.accessors?.[index],view=g.bufferViews?.[a?.bufferView??-1],c=a?.componentType;
  const width=c===5126||c===5125?4:c===5123?2:c===5121?1:0;
  if(!a||!view||a.sparse||!width||(lanes>1)!==(c===5126))throw Error('Unsupported geometry accessor '+index+'.');
  const stride=view.byteStride??lanes*width,base=start+(view.byteOffset??0)+(a.byteOffset??0),data:number[]=[];
  if(base-start+(a.count-1)*stride+lanes*width>(g.buffers![0].byteLength))throw Error('Geometry accessor '+index+' is out of range.');
  for(let i=0;i<a.count;i++)for(let k=0;k<lanes;k++){
   const p=base+i*stride+k*width;
   data.push(c===5126?v.getFloat32(p,true):c===5125?v.getUint32(p,true):c===5123?v.getUint16(p,true):v.getUint8(p));
  }
  return data;
 };
 const seen=new Map<string,number>();
 const visit=(i:number,parent:Matrix,path:string)=>{
  const n=g.nodes?.[i];if(!n)throw Error('Invalid node reference.');
  const world=mul(parent,frame(n)),here=path+'/'+(n.name??'#'+i);
  const at=n.extensions?.EXT_mesh_gpu_instancing?.attributes;
  // GPU instances are compared like the separate nodes they replace: parent path plus instance name.
  const copies:{key:string;world:Matrix}[]=n.mesh===undefined?[]:at?Array.from({length:instanceCount(g,n)},(_,k)=>{
   const row=(i:number|undefined,lanes:number)=>i===undefined?undefined:read(i,lanes).slice(k*lanes,(k+1)*lanes);
   const local=frame({translation:row(at.TRANSLATION,3) as V3|undefined,rotation:row(at.ROTATION,4),scale:row(at.SCALE,3) as V3|undefined});
   return {key:path+'/'+(n.extras?.meshmint?.instances?.[k]??(n.name??'#'+i)+'#'+(k+1)),world:mul(world,local)};
  }):[{key:here,world}];
  for(const copy of copies){
   const count=(seen.get(copy.key)??0)+1;seen.set(copy.key,count);
   const key=count>1?copy.key+'#'+count:copy.key,world=copy.world;
   const positions:number[]=[],indices:number[]=[];
   for(const prim of g.meshes?.[n.mesh!]?.primitives??[]){
    const p=read(prim.attributes.POSITION,3),offset=positions.length/3;
    for(let k=0;k<p.length;k+=3){const [x,y,z]=[p[k],p[k+1],p[k+2]];
     positions.push(world[0]*x+world[4]*y+world[8]*z+world[12],world[1]*x+world[5]*y+world[9]*z+world[13],world[2]*x+world[6]*y+world[10]*z+world[14]);}
    const ix=prim.indices===undefined?Array.from({length:p.length/3},(_,k)=>k):read(prim.indices,1);
    for(const x of ix)indices.push(x+offset);
   }
   out.set(key,{positions,indices});
  }
  for(const child of n.children??[])visit(child,world,here);
 };
 for(const i of g.scenes?.[g.scene??0]?.nodes??[])visit(i,identity,'');
 return out;
}
/** Keeps a shipped GLB's marker locations and animation API stable across art-only edits. */
export function checkRevision(before:Uint8Array,next:Uint8Array, options:RevisionOptions={}){
 if(options.profile!==undefined&&!Object.hasOwn(revisionProfiles,options.profile))
  throw Error('Unknown revision profile: '+options.profile+'. Use '+Object.keys(revisionProfiles).join(', ')+'.');
 if(options.profile)options={...revisionProfiles[options.profile],...Object.fromEntries(Object.entries(options).filter(([,v])=>v!==undefined))};
 const a=snapshotRevision(before),b=snapshotRevision(next);
 const meters=options.meters??.001,basis=options.basis??.0001,seconds=options.seconds??.001;
 if([meters,basis,seconds].some(v=>!Number.isFinite(v)||v<0))throw Error('Revision tolerances must be finite and nonnegative.');
 const issues:{code:string;id:string;detail:string}[]=[];
 const add=(code:string,id:string,detail:string)=>{issues.push({code,id,detail})};
 const budget=options.budget??{}, keys=['bytes','draws','triangles','textures'] as const;
 for(const k of Object.keys(budget))if(!(keys as readonly string[]).includes(k))throw Error('Unknown revision budget: '+k);
 for(const k of keys){
  const limit=budget[k];
  if(limit===undefined)continue;
  if(!Number.isSafeInteger(limit)||limit<0)throw Error('Invalid revision budget: '+k);
  if(b.metrics[k]>limit)add('OVER_BUDGET',k,`${b.metrics[k]} exceeds ${limit}`);
 }
 for(const k of ['markers','clips'] as const){
  const min=options.require?.[k]??0;
  if(!Number.isSafeInteger(min)||min<0)throw Error('Invalid required count: '+k);
  if(Math.min(a[k].length,b[k].length)<min)add('MISSING_COVERAGE',k,'Expected at least '+min+' in each asset.');
 }
 const markers=new Map(b.markers.map(m=>[m.id,m]));
 for(const m of a.markers){
  const n=markers.get(m.id);
  if(!n){add('MARKER_REMOVED',m.id,m.kind);continue} markers.delete(m.id);
  if(m.kind!==n.kind||m.tag!==n.tag||((m.handedness??[]).join(",")!==(n.handedness??[]).join(","))||m.shape!==n.shape)add('MARKER_TYPE',m.id,'Socket or collider metadata changed.');
  if(m.size&&n.size&&maxDelta(m.size,n.size)>meters)add('COLLIDER_SIZE',m.id,'Authored box size changed.');
  const dist=Math.hypot(m.world[12]-n.world[12],m.world[13]-n.world[13],m.world[14]-n.world[14]);
  if(dist>meters)add('MARKER_POSITION',m.id,`World position moved ${(dist*1000).toFixed(2)} mm.`);
  if(maxDelta(m.world.slice(0,12),n.world.slice(0,12))>basis)add('MARKER_BASIS',m.id,'World orientation or scale changed.');
 }
 for(const m of markers.values())add('MARKER_ADDED',m.id,m.kind);
 const clips=new Map(b.clips.map(c=>[c.name,c]));
 for(const c of a.clips){
  const n=clips.get(c.name);
  if(!n){add('CLIP_REMOVED',c.name,'Animation name disappeared.');continue} clips.delete(c.name);
  if(Math.abs(c.from-n.from)>seconds||Math.abs(c.to-n.to)>seconds||c.loop!==n.loop)add('CLIP_CONTRACT',c.name,'Timeline bounds or loop mode changed.');
 }
 for(const c of clips.values())add('CLIP_ADDED',c.name,'Animation name added.');
 if(options.exactMotion===true){
  const old=motionTracks(before),nextTracks=motionTracks(next);
  for(const [k,values] of old){
   const nextValues=nextTracks.get(k);
   if(!nextValues)add('TRACK_REMOVED',k,'Animation channel is absent.');
   else if(values.length!==nextValues.length||values.some((v,i)=>v!==nextValues[i]))add('TRACK_CHANGED',k,'Key times, values or interpolation changed.');
   nextTracks.delete(k);
  }
  for(const k of nextTracks.keys())add('TRACK_ADDED',k,'Animation channel was added.');
 }
 if(options.geometry===true){
  const old=meshGeometry(before),nextGeometry=meshGeometry(next);
  for(const [k,x] of old){
   const y=nextGeometry.get(k);nextGeometry.delete(k);
   if(!y){add('GEOMETRY_REMOVED',k,'Mesh node is absent.');continue;}
   if(x.indices.length!==y.indices.length||x.positions.length!==y.positions.length||x.indices.some((v,i)=>v!==y.indices[i])){add('GEOMETRY_CHANGED',k,'Vertex or triangle topology changed.');continue;}
   const moved=maxDelta(x.positions,y.positions);
   if(moved>meters)add('GEOMETRY_CHANGED',k,`A vertex moved ${(moved*1000).toFixed(2)} mm.`);
  }
  for(const k of nextGeometry.keys())add('GEOMETRY_ADDED',k,'Mesh node was added.');
 }
 // Say what this run did not compare, so a pass is never read as broader than it is.
 const checked:string[]=['markers','clips',...keys.filter(k=>budget[k]!==undefined).map(k=>'budget.'+k)];
 const unchecked:{area:string;reason:string;enable?:string}[]=[];
 const animated=a.clips.length||b.clips.length;
 if(options.exactMotion===true)checked.push('animation-curves');
 else if(animated)unchecked.push({area:'animation-curves',reason:'Clip names, timeline bounds and loop mode were compared; keyframe times and values were not.',enable:'exactMotion: true'});
 const unbudgeted=keys.filter(k=>budget[k]===undefined);
 if(unbudgeted.length)unchecked.push({area:'budget',reason:'No limit given for '+unbudgeted.join(', ')+'.',enable:'budget: {'+unbudgeted.map(k=>k+': <max>').join(', ')+'}'});
 if(!a.markers.length&&!a.clips.length)unchecked.push({area:'interface',reason:'The base asset has no sockets, colliders or clips, so there was no interface to protect.'});
 if(options.geometry===true)checked.push('geometry');
 else unchecked.push({area:'geometry',reason:'Mesh shape was not compared.',enable:'geometry: true (or profile "materials-only" / "animation-only")'});
 unchecked.push(
  {area:'materials',reason:'Material, color and texture changes are not compared by this contract.'});
 return {pass:issues.length===0,...outcome({ok:issues.length===0,checked,unchecked}),...(options.profile?{profile:options.profile}:{}),issues,before:a,after:b};
}
