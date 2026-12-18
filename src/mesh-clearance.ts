import {RecipeError} from './compile.js';
import {cross,dot,minus} from './geometry.js';
import type {V3} from './types.js';
import {outcome} from './outcome.js';

export type MeshClearancePlan={zones:readonly {id:string;min:V3;max:V3}[]};
type Mat=readonly number[];
type Accessor={componentType:number;count:number;type:string;bufferView:number;byteOffset?:number;normalized?:boolean;sparse?:unknown};
type Primitive={mode?:number;indices?:number;attributes?:{POSITION?:number};targets?:unknown[];extensions?:Record<string,unknown>};
type Node={name?:string;mesh?:number;children?:number[];translation?:V3;rotation?:readonly number[];scale?:V3;matrix?:Mat;skin?:number;weights?:number[];
 extensions?:{EXT_mesh_gpu_instancing?:{attributes?:{TRANSLATION?:number;ROTATION?:number;SCALE?:number}}}};
type Document={scene?:number;scenes?:{nodes?:number[]}[];nodes?:Node[];meshes?:{primitives:Primitive[];weights?:number[];extras?:{meshmint?:{surface?:unknown}}}[];
 buffers?:{byteLength:number;uri?:string}[];bufferViews?:{buffer:number;byteOffset?:number;byteLength:number;byteStride?:number}[];
 accessors?:Accessor[];animations?:unknown[];extensionsRequired?:string[]};
type Triangle=readonly [V3,V3,V3];

const fail=(p:string,m:string):never=>{throw new RecipeError([{code:'MESH_CLEARANCE',path:p,message:m,severity:'error'}])};
const plain=(x:unknown):x is Record<string,unknown>=>typeof x==='object'&&x!==null&&!Array.isArray(x);
const finite=(x:unknown,limit=1e6):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=limit;
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1] as const;
const matmul=(a:Mat,b:Mat):Mat=>identity.map((_,i)=>{const r=i%4,c=i-r;return a[r]*b[c]+a[r+4]*b[c+1]+a[r+8]*b[c+2]+a[r+12]*b[c+3]});
function local(n:Node):Mat{
 const vec=(x:readonly number[],k:number)=>Array.isArray(x)&&x.length===k&&x.every(a=>finite(a));
 if(n.matrix!==undefined){
  if(!vec(n.matrix,16)||n.matrix[3]!==0||n.matrix[7]!==0||n.matrix[11]!==0||n.matrix[15]!==1)fail('$asset.nodes','Use finite affine static transforms.');
  return n.matrix;
 }
 const t=n.translation??[0,0,0],s=n.scale??[1,1,1],q=n.rotation??[0,0,0,1];
 if(!vec(t,3)||!vec(s,3)||!vec(q,4)||Math.abs(Math.hypot(...q)-1)>1e-4)fail('$asset.nodes','Use finite static TRS with a unit quaternion.');
 const [x,y,z,w]=q,[a,b,c]=s;
 return [(1-2*(y*y+z*z))*a,2*(x*y+w*z)*a,2*(x*z-w*y)*a,0,
   2*(x*y-w*z)*b,(1-2*(x*x+z*z))*b,2*(y*z+w*x)*b,0,
   2*(x*z+w*y)*c,2*(y*z-w*x)*c,(1-2*(x*x+y*y))*c,0,...t,1];
}
function triangleStream(bytes:Uint8Array){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length<28||v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(8,true)!==bytes.length||v.getUint32(16,true)!==0x4e4f534a)
  return fail('$asset','Expected a self-contained GLB 2.0.');
 const len=v.getUint32(12,true),end=20+len;
 if(len>32*1024*1024||len%4||end+8>bytes.length||v.getUint32(end+4,true)!==0x004e4942||end+8+v.getUint32(end,true)!==bytes.length)
  return fail('$asset','Expected a JSON chunk plus one embedded BIN chunk.');
 let g:Document;
 try {g=JSON.parse(new TextDecoder().decode(bytes.subarray(20,end)));}catch{ return fail('$asset','Malformed GLB JSON.');}
 if(!g||g.buffers?.length!==1||g.buffers[0].uri!==undefined||!Number.isSafeInteger(g.buffers[0].byteLength)||g.buffers[0].byteLength>v.getUint32(end,true)||
   g.animations?.length||g.extensionsRequired?.some(x=>x!=='EXT_mesh_gpu_instancing'))return fail('$asset','Use a plain static GLB without animations, compressed geometry, or required extensions other than EXT_mesh_gpu_instancing.');
 const positions=new Map<number,V3[]>();
 const readers=new Map<number,{count:number;read:(i:number,lane:number)=>number}>();
 let savedPositions=0;
 function accessor(i:number,position:boolean){
  const cache=readers.get(i);if(cache){
   if((g.accessors![i].type==='VEC3')!==position)return fail('$asset.accessors','Inconsistent accessor use.');
   return cache;
  }
  const a=g.accessors?.[i],b=g.bufferViews?.[a?.bufferView??-1],lanes=position?3:1;
  const c=a?.componentType,w=c===5121?1:c===5123?2:c===5125||c===5126?4:0;
  const offs=a?.byteOffset??0,base=b?.byteOffset??0,stride=b?.byteStride??lanes*w;
  if(!a||!b||b.buffer!==0||a.sparse||a.normalized||a.type!==(position?'VEC3':'SCALAR')||
   (position?c!==5126:![5121,5123,5125].includes(c??0))||![a.count,offs,base,stride,b.byteLength].every(Number.isSafeInteger)||
   a.count<1||a.count>900000||offs<0||base<0||stride<lanes*w||
   offs+(a.count-1)*stride+lanes*w>b.byteLength||base+b.byteLength>g.buffers![0].byteLength)
   return fail('$asset.accessors','Unsupported position/index accessor '+i+'. Use uncompressed float positions and unsigned indices.');
  const start=end+8+base+offs;
  const read=(j:number,k:number)=>{const p=start+j*stride+k*w;return c===5121?v.getUint8(p):c===5123?v.getUint16(p,true):
    c===5125?v.getUint32(p,true):v.getFloat32(p,true)};
  const res={count:a.count,read};readers.set(i,res);return res;
 }
 function points(i:number){
  let p=positions.get(i);if(p)return p;
  const a=accessor(i,true);savedPositions+=a.count;
  if(savedPositions>500000)return fail('$asset.accessors','Use at most 500,000 unique position rows.');
  p=Array.from({length:a.count},(_,j)=>{
   const x=a.read(j,0),y=a.read(j,1),z=a.read(j,2);
   if(![x,y,z].every(a=>finite(a)))return fail('$asset.accessors','Non-finite or oversized position.');
   return [x,y,z];
  });
  positions.set(i,p);return p;
 }
 // EXT_mesh_gpu_instancing: one local TRS per instance, applied before the node's world transform.
 const instanceFrames=(n:Node):Mat[]|undefined=>{
  const at=n.extensions?.EXT_mesh_gpu_instancing?.attributes;if(!at)return undefined;
  const lane=(i:number|undefined,type:string,lanes:number)=>{
   if(i===undefined)return undefined;
   const a=g.accessors?.[i],b=g.bufferViews?.[a?.bufferView??-1];
   const stride=b?.byteStride??lanes*4,base=end+8+(b?.byteOffset??0)+(a?.byteOffset??0);
   if(!a||!b||a.componentType!==5126||a.type!==type||a.sparse||a.count<1||a.count>65536||(a.byteOffset??0)+(a.count-1)*stride+lanes*4>b.byteLength)
    return fail('$asset.nodes','Unsupported EXT_mesh_gpu_instancing accessor '+i+'.');
   return {count:a.count,row:(j:number)=>Array.from({length:lanes},(_,k)=>v.getFloat32(base+j*stride+k*4,true))};
  };
  const t=lane(at.TRANSLATION,'VEC3',3),r=lane(at.ROTATION,'VEC4',4),s=lane(at.SCALE,'VEC3',3),count=t?.count??r?.count??s?.count;
  if(!count||[t,r,s].some(x=>x&&x.count!==count))return fail('$asset.nodes','EXT_mesh_gpu_instancing attributes need one equal, nonzero count.');
  return Array.from({length:count},(_,j)=>local({translation:t?.row(j) as V3|undefined,rotation:r?.row(j),scale:s?.row(j) as V3|undefined}));
 };
 const scene=g.scenes?.[g.scene??0],done=new Set<number>();
 if(!scene||!Array.isArray(scene.nodes))return fail('$asset.scenes','No active scene.');
 const primitives:{node:string;primitive:number;positions:V3[];index?:ReturnType<typeof accessor>;world:Mat;count:number;open:boolean}[]=[];
 const frames:{name:string;world:Mat}[]=[];
 let count=0;
 const stack=scene.nodes.map(id=>({id,world:identity as Mat}));
 while(stack.length){
  const {id,world}=stack.pop()!,n=g.nodes?.[id];
  if(!n||done.has(id)||done.size>=8192)return fail('$asset.nodes','Invalid or oversized active hierarchy.');
  done.add(id);
  const m=matmul(world,local(n));
  if(m.some(x=>!finite(x)))return fail('$asset.nodes','World transform is too large.');
  if(typeof n.name==='string'&&n.name)frames.push({name:n.name,world:m});
  for(const child of n.children??[])stack.push({id:child,world:m});
  if(n.mesh===undefined)continue;
  const mesh=g.meshes?.[n.mesh];
  if(!mesh||!Array.isArray(mesh.primitives)||n.skin!==undefined||n.weights?.length||mesh.weights?.length)return fail('$asset.nodes','Expected static unskinned triangle mesh.');
  const copies=instanceFrames(n)?.map(f=>matmul(m,f))??[m];
  for(const world of copies)mesh.primitives.forEach((p,i)=>{
   const pos=p.attributes?.POSITION;
   if((p.mode??4)!==4||pos===undefined||p.targets?.length||p.extensions?.KHR_draco_mesh_compression)return fail('$asset.meshes','Use plain position triangles without morph targets.');
   const rows=points(pos),ind=p.indices===undefined?undefined:accessor(p.indices,false),num=(ind?.count??rows.length)/3;
   count+=num;
   if(!Number.isInteger(num)||count>300000)return fail('$asset.meshes','Use at most 300,000 complete triangles in the active scene.');
   primitives.push({node:n.name??'node-'+id,primitive:i,positions:rows,index:ind,world,count:num,open:mesh.extras?.meshmint?.surface==='open'});
  });
 }
 if(!count)return fail('$asset.meshes','The active scene contains no triangles.');
 const run=(f:(tri:Triangle,node:string,primitive:number,index:number,open:boolean)=>void)=>{
  for(const p of primitives){
   const m=p.world;
   const at=(ri:number):V3=>{
    const v=p.positions[p.index?p.index.read(ri,0):ri];
    if(!v)return fail('$asset.meshes','Triangle index outside position accessor.');
    const [x,y,z]=v;
    const out:V3=[x*m[0]+y*m[4]+z*m[8]+m[12],x*m[1]+y*m[5]+z*m[9]+m[13],x*m[2]+y*m[6]+z*m[10]+m[14]];
    if(!out.every(x=>finite(x)))return fail('$asset.meshes','World triangle coordinates too large.');
    return out;
   };
   for(let i=0;i<p.count;i++)f([at(i*3),at(i*3+1),at(i*3+2)],p.node,p.primitive,i,p.open);
  }
 };
 return {count,run,frames};
}

/**
 * Read actual active static GLB extents and named node frames. Bounds are
 * computed from world vertices referenced by non-degenerate triangles.
 */
export function inspectStaticGeometry(bytes:Uint8Array){
 const scene=triangleStream(bytes),min:[number,number,number]=[Infinity,Infinity,Infinity],max:[number,number,number]=[-Infinity,-Infinity,-Infinity];
 let degenerate=0;
 scene.run(t=>{
  const n=cross(minus(t[1],t[0]),minus(t[2],t[0]));if(n.every(x=>x===0)){degenerate++;return;}
  for(const v of t)for(let k=0;k<3;k++){min[k]=Math.min(v[k],min[k]);max[k]=Math.max(v[k],max[k]);}
 });
 if(degenerate===scene.count)return fail('$asset.meshes','No non-degenerate world triangles.');
 const size=minus(max,min);
 return {bounds:{min,max,size},triangles:scene.count,degenerateTriangles:degenerate,frames:scene.frames};
}

const axes:readonly V3[]=[[1,0,0],[0,1,0],[0,0,1]];
function hit(t:Triangle,min:V3,max:V3,center:V3,h:V3){
 for(let j=0;j<3;j++)if(Math.max(t[0][j],t[1][j],t[2][j])<min[j]||Math.min(t[0][j],t[1][j],t[2][j])>max[j])return false;
 const a=minus(t[0],center),b=minus(t[1],center),c=minus(t[2],center);
 const e=[minus(b,a),minus(c,b),minus(a,c)] as const;
 const separated=(axis:V3)=>{
  const p=dot(a,axis),q=dot(b,axis),r=dot(c,axis);
  const radius=Math.abs(axis[0])*h[0]+Math.abs(axis[1])*h[1]+Math.abs(axis[2])*h[2];
  return Math.min(p,q,r)>radius||Math.max(p,q,r)<-radius;
 };
 if(separated(cross(e[0],e[1])))return false;
 for(const d of e)for(const axis of axes)if(separated(cross(d,axis)))return false;
 return true;
}
/** Signed solid angle of triangle t seen from p (Van Oosterom–Strackee). */
function solidAngle(t:Triangle,p:V3){
 const a=minus(t[0],p),b=minus(t[1],p),c=minus(t[2],p),la=Math.hypot(...a),lb=Math.hypot(...b),lc=Math.hypot(...c);
 return 2*Math.atan2(dot(a,cross(b,c)),la*lb*lc+dot(a,b)*lc+dot(a,c)*lb+dot(b,c)*la);
}
/**
 * Intersect an axis-aligned play corridor against actual static GLB triangles.
 * A zone no triangle touches is either clear or wholly inside solid art, so each
 * zone's center is also classified with the generalized winding number of the
 * exported surface (tolerant of small gaps in non-watertight art).
 * Meshes MeshMint exported with surface "open" (extras.meshmint.surface) still
 * count as overlap hits but add nothing to the winding number: a card has no
 * inside. Open sheets from other tools are not flagged and still count.
 */
export function auditMeshClearance(bytes:Uint8Array,plan:MeshClearancePlan){
 if(!plain(plan)||Object.keys(plan).some(x=>x!=='zones')||!Array.isArray(plan.zones)||plan.zones.length<1||plan.zones.length>64)
  return fail('$zones','Provide 1–64 named world-space axis-aligned clearances.');
 const vec=(a:unknown):a is V3=>Array.isArray(a)&&a.length===3&&a.every(x=>finite(x));
 const used=new Set<string>();
 const zones=plan.zones.map((z,i)=>{
  if(!plain(z)||Object.keys(z).some(x=>!['id','min','max'].includes(x))||typeof z.id!=='string'||!z.id.trim()||z.id.length>100||used.has(z.id)||
   !vec(z.min)||!vec(z.max))return fail('$zones.'+i,'Use a unique ID and strictly increasing world min/max.');
  const min=z.min,max=z.max;
  if(min.some((x,k)=>x>=max[k]))return fail('$zones.'+i,'Use strictly increasing world min/max.');
  used.add(z.id);
  const mid=min.map((x,k)=>(x+max[k])/2) as unknown as V3,half=minus(max,mid);
  return {id:z.id,min,max,mid,half,count:0,angle:0,first:null as null|{node:string;primitive:number;triangle:number;vertices:Triangle}};
 });
 const soup=triangleStream(bytes);
 if(zones.length*soup.count>3_000_000)return fail('$zones','At most three million triangle/zone pairs per run.');
 let degenerate=0,open=0;
 soup.run((t,node,primitive,triangle,sheet)=>{
  const n=cross(minus(t[1],t[0]),minus(t[2],t[0]));if(n.every(x=>x===0)){degenerate++;return;}
  if(sheet)open++;
  for(const z of zones){
   if(!sheet)z.angle+=solidAngle(t,z.mid);
   if(hit(t,z.min,z.max,z.mid,z.half)){z.count++;z.first??={node,primitive,triangle,vertices:t};}
  }
 });
 const results=zones.map(({id,min,max,count,angle,first})=>{
  const windingNumber=Math.round(angle/(4*Math.PI)*1e6)/1e6+0;
  return {id,min,max,hitTriangles:count,firstHit:first,windingNumber,enclosed:count===0&&Math.abs(windingNumber)>=.5};
 });
 return {...outcome({ok:results.every(z=>z.hitTriangles===0&&!z.enclosed),checked:['surface-overlap','center-containment'],
  unchecked:[{area:'swept-motion',reason:'Zones are static boxes; a moving body or capsule was not traced.',enable:'route-clearance'},
   {area:'colliders',reason:'Exported collision boxes were not read; only visible triangles were.',enable:'route-clearance'},
   ...(open?[{area:'open-surface-containment',reason:open+' triangles from open surfaces (cards, foliage) were tested for overlap but do not enclose anything, so they add nothing to center containment.'}]:[])]}),
  format:'meshmint.mesh-clearance.v1',units:'m',triangles:soup.count,degenerateTriangles:degenerate,...(open?{openTriangles:open}:{}),zones:results};
}

/**
 * Exact world triangles whose bounds touch each axis-aligned region, as
 * canonical keys (vertex order rotated, coordinates to a micrometer) with
 * counts. Two snapshots with equal maps have the same surface in that region,
 * whatever node order or indexing the exporter chose.
 */
export function regionTriangles(bytes:Uint8Array,regions:readonly {id:string;min:V3;max:V3}[]){
 const soup=triangleStream(bytes),out=regions.map(r=>({id:r.id,triangles:new Map<string,number>(),count:0}));
 const key=(v:V3)=>v.map(x=>x.toFixed(6)).join(',');
 soup.run(t=>{
  const n=cross(minus(t[1],t[0]),minus(t[2],t[0]));if(n.every(x=>x===0))return;
  const [a,b,c]=t.map(key),a1=a+'/'+b+'/'+c,b1=b+'/'+c+'/'+a,c1=c+'/'+a+'/'+b,k=a1<b1?(a1<c1?a1:c1):(b1<c1?b1:c1);
  regions.forEach((r,i)=>{
   for(let j=0;j<3;j++)if(Math.max(t[0][j],t[1][j],t[2][j])<r.min[j]||Math.min(t[0][j],t[1][j],t[2][j])>r.max[j])return;
   const o=out[i];o.count++;o.triangles.set(k,(o.triangles.get(k)??0)+1);
  });
 });
 return out;
}
