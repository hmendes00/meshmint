import {RecipeError} from './compile.js';

type V3=[number,number,number];
type Row=readonly [inputMeters:number,outputMeters:number];
type Axis='x'|'y'|'z';
export type AssetFitPlan={axis:Axis;map:readonly Row[];taper?:{axis:Axis;full:number;stop:number}};
type Mat=number[];
type Reader={count:number;width:number;read:(i:number,k:number)=>number};
type Bounds={min:V3;max:V3};
type Accessor={count:number;type:string;componentType:number;bufferView:number;byteOffset?:number;normalized?:boolean;sparse?:unknown;min?:number[];max?:number[]};
type View={buffer:number;byteLength:number;byteOffset?:number;byteStride?:number;target?:number;extensions?:unknown};
type Primitive={mode?:number;indices?:number;attributes:Record<string,number>;targets?:unknown;extensions?:unknown};
type Mesh={primitives:Primitive[];weights?:unknown};
type Node={name?:string;children?:number[];mesh?:number;skin?:number;weights?:unknown;extensions?:Record<string,unknown>;matrix?:Mat;translation?:V3;rotation?:number[];scale?:V3};
type GLB={asset:{version:string};scene?:number;scenes:{nodes?:number[]}[];nodes:Node[];meshes:Mesh[];accessors:Accessor[];bufferViews:View[];
 buffers:{byteLength:number;uri?:string}[];images?:{bufferView?:number}[];skins?:unknown[];animations?:unknown[];
 extensionsUsed?:string[];extensionsRequired?:string[]};
const err=(path:string,message:string):never=>{throw new RecipeError([{code:'ASSET_FIT',path,message,severity:'error'}]);};
const fin=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e6;
const unit=(a:V3):V3=>{const h=Math.hypot(...a);if(!h)return err('$asset.normals','Zero normal or tangent.');return [a[0]/h,a[1]/h,a[2]/h];};
const xyz=(a:unknown,n:number)=>Array.isArray(a)&&a.length===n&&a.every(fin);
const idMat=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const mult=(a:Mat,b:Mat)=>idMat.map((_,i)=>{const r=i%4,c=i-r;return a[r]*b[c]+a[r+4]*b[c+1]+a[r+8]*b[c+2]+a[r+12]*b[c+3];});
const apply=(m:Mat,[x,y,z]:V3):V3=>[m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]];
function frame(n:Node):Mat{
 if(n.matrix!==undefined){
  if(!xyz(n.matrix,16)||n.matrix[3]!==0||n.matrix[7]!==0||n.matrix[11]!==0||n.matrix[15]!==1)return err('$asset.nodes','Expected a finite affine matrix.');
  return n.matrix;
 }
 const t=n.translation??[0,0,0],s=n.scale??[1,1,1],q=n.rotation??[0,0,0,1];
 if(!xyz(t,3)||!xyz(s,3)||!xyz(q,4)||Math.abs(Math.hypot(...q)-1)>1e-4)return err('$asset.nodes','Expected finite TRS and a unit quaternion.');
 const [x,y,z,w]=q,[a,b,c]=s;
 return [(1-2*(y*y+z*z))*a,2*(x*y+w*z)*a,2*(x*z-w*y)*a,0,2*(x*y-w*z)*b,(1-2*(x*x+z*z))*b,2*(y*z+w*x)*b,0,
 2*(x*z+w*y)*c,2*(y*z-w*x)*c,(1-2*(x*x+y*y))*c,0,...t,1];
}
function axisTerms(m:Mat,k:number){
 const [a,b,c,d,e,f,g,h,i]=[m[0],m[4],m[8],m[1],m[5],m[9],m[2],m[6],m[10]];
 const co=[[e*i-f*h,h*c-i*b,b*f-c*e],[f*g-d*i,i*a-g*c,c*d-a*f],[d*h-e*g,g*b-h*a,a*e-b*d]];
 const det=a*co[0][0]+b*co[1][0]+c*co[2][0];
 if(!Number.isFinite(det)||det===0)return err('$asset.nodes','Cannot fit a singular mesh transform.');
 const localDirection=co.map(row=>row[k]/det) as V3,worldRow:[number,number,number]=[m[k],m[k+4],m[k+8]];
 if(!localDirection.every(fin))return err('$asset.nodes','Mesh transform is ill-conditioned for fitting.');
 return {localDirection,worldRow};
}
const dot=(a:V3,b:V3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const plusScaled=(a:V3,b:V3,t:number):V3=>[a[0]+b[0]*t,a[1]+b[1]*t,a[2]+b[2]*t];
const align=(n:number)=>Math.ceil(n/4)*4;

function load(bytes:Uint8Array){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length<28||bytes.length>128*1024*1024||v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||
    v.getUint32(8,true)!==bytes.length||v.getUint32(16,true)!==0x4e4f534a)return err('$asset','Expected a self-contained GLB 2.0 up to 128 MiB.');
 const n=v.getUint32(12,true),off=20+n;
 if(n>32*1024*1024||n%4||off+8>v.byteLength||v.getUint32(off+4,true)!==0x004e4942||off+8+v.getUint32(off,true)!==v.byteLength)
  return err('$asset','Expected one JSON chunk and one embedded BIN chunk.');
 let g:GLB;
 try{g=JSON.parse(new TextDecoder().decode(bytes.subarray(20,off)));}catch{return err('$asset','Malformed GLB JSON.');}
 if(g?.asset?.version!=='2.0'||g.buffers?.length!==1||g.buffers[0].uri!==undefined||!Number.isSafeInteger(g.buffers[0].byteLength)||
    g.buffers[0].byteLength<0||g.buffers[0].byteLength>v.getUint32(off,true)||g.scenes?.length!==1||(g.scene??0)!==0||
    g.animations?.length||g.skins?.length||g.extensionsRequired?.length||
    ![g.nodes,g.meshes,g.accessors,g.bufferViews].every(Array.isArray))
  return err('$asset','Use a plain static one-scene GLB without animations, skins, or required extensions.');
 return {g,v,start:off+8};
}

/** Piecewise-affine world-axis fit for baked triangle GLBs; never moves authored node transforms. */
export function fitStaticAsset(glb:Uint8Array,plan:AssetFitPlan){
 const k=['x','y','z'].indexOf(plan?.axis);
 if(!plan||typeof plan!=='object'||Object.keys(plan).some(x=>!['axis','map','taper'].includes(x))||k<0||
    !Array.isArray(plan.map)||plan.map.length<3||plan.map.length>64)return err('$fit','Provide one axis and 3–64 increasing map knots.');
 const taper=plan.taper,other=taper===undefined?-1:['x','y','z'].indexOf(taper?.axis);
 if(taper!==undefined&&(!taper||typeof taper!=='object'||Array.isArray(taper)||Object.keys(taper).some(x=>!['axis','full','stop'].includes(x))||
    other<0||other===k||!fin(taper.full)||!fin(taper.stop)||taper.stop-taper.full<.00001))
  return err('$fit.taper','Use a perpendicular axis and increasing full/stop coordinates at least 0.01 mm apart.');
 const weight=(coordinate:number):[number,number]=>{
  if(!taper||coordinate<=taper.full)return [1,0];
  if(coordinate>=taper.stop)return [0,0];
  const t=(coordinate-taper.full)/(taper.stop-taper.full);
  return [1-t*t*(3-2*t),-6*t*(1-t)/(taper.stop-taper.full)];
 };
 const knots=plan.map,scales:number[]=[];
 for(let i=0;i<knots.length;i++){
  const p=knots[i];
  if(!xyz(p,2))return err('$fit.map.'+i,'Expected two finite world distances in meters.');
  if(i){
   const a=p[0]-knots[i-1][0],b=p[1]-knots[i-1][1],scale=b/a;
   if(a<=0||b<=0||!Number.isFinite(scale)||scale<.00001||scale>100000)
    return err('$fit.map.'+i,'Both coordinates must increase; segment scale must be between .00001 and 100000.');
   scales.push(scale);
  }
 }
 if(knots.at(-1)![0]!==knots.at(-1)![1]||knots[0][0]!==knots[0][1])return err('$fit.map','First and last knots must be anchored (input equals output).');
 const sample=(x:number):[number,number]=>{
  if(x<=knots[0][0]||x>=knots.at(-1)![0])return [x,1];
  let l=0,h=knots.length-1;
  while(l+1<h){const m=(l+h)>>1;if(knots[m][0]<=x)l=m;else h=m;}
  return [scales[l]===1&&knots[l][0]===knots[l][1]?x:knots[l][1]+(x-knots[l][0])*scales[l],scales[l]];
 };
 const {g,v,start}=load(glb),sourceMeshes=g.meshes.slice(),sourceAccessors=g.accessors.slice(),sourceViews=g.bufferViews.slice();
 let length=g.buffers[0].byteLength;
 const originalLength=length, chunks:{offset:number;data:Float32Array}[]=[];
 const readers=new Map<number,Reader>();
 function read(index:number,kind:'VEC3'|'VEC4'|'SCALAR'){
  const shared=readers.get(index),a=sourceAccessors[index];
  if(shared&&a?.type===kind)return shared;
  const b=sourceViews[a?.bufferView??-1],lane=kind==='VEC4'?4:kind==='VEC3'?3:1,
   c=a?.componentType,w=c===5121?1:c===5123?2:c===5125||c===5126?4:0;
  const base=b?.byteOffset??0,off=a?.byteOffset??0,stride=b?.byteStride??w*lane;
  if(!a||!b||b.buffer!==0||b.extensions||a.sparse||a.normalized||a.type!==kind||!(kind==='SCALAR'?[5121,5123,5125].includes(c):c===5126)||
     ![a.count,base,off,b.byteLength,stride].every(Number.isSafeInteger)||a.count<1||a.count>900000||base<0||off<0||stride<w*lane||
     base+b.byteLength>originalLength||off+(a.count-1)*stride+w*lane>b.byteLength)
   return err('$asset.accessors','Unsupported or invalid '+kind+' accessor '+index+'.');
  const begin=start+base+off;
  const f={count:a.count,width:lane,read:(i:number,j:number)=>{const at=begin+i*stride+j*w;
   return c===5126?v.getFloat32(at,true):c===5125?v.getUint32(at,true):c===5123?v.getUint16(at,true):v.getUint8(at);}};
  readers.set(index,f);return f;
 }
 function append(a:Float32Array,type:'VEC3'|'VEC4',range?:Bounds){
  length=align(length);chunks.push({offset:length,data:a});
  g.bufferViews.push({buffer:0,byteOffset:length,byteLength:a.byteLength,target:34962});
  g.accessors.push({bufferView:g.bufferViews.length-1,componentType:5126,count:a.length/(type==='VEC3'?3:4),type,...range});
  length+=a.byteLength;
  return g.accessors.length-1;
 }
 const empty=():Bounds=>({min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]});
 const include=(b:Bounds,p:V3)=>{for(let j=0;j<3;j++){b.min[j]=Math.min(b.min[j],p[j]);b.max[j]=Math.max(b.max[j],p[j]);}};
 const before=empty(),after=empty();
 const hierarchy=new Set<number>(),meshInstances=new Map<string,{mesh:number;triangles:number}>(),initialMeshes=new Set<number>();
 const transformed=new Map<string,{attributes:Partial<Record<'POSITION'|'NORMAL'|'TANGENT',number>>;before:V3[];after:V3[]}>();
 let vertices=0,movedVertices=0,triangles=0;
 const stack=(g.scenes[0].nodes??[]).map(i=>[i,idMat] as [number,Mat]);
 while(stack.length){
  const [i,parent]=stack.pop()!,n=g.nodes[i];
  if(!n||hierarchy.has(i)||hierarchy.size>=8192||n.extensions?.EXT_mesh_gpu_instancing!==undefined)return err('$asset.nodes','Invalid or oversized scene hierarchy; GPU instancing is unsupported.');
  hierarchy.add(i);
  const m=mult(parent,frame(n));
  if(!m.every(fin))return err('$asset.nodes','Non-finite or oversized world transform.');
  for(const j of n.children??[])stack.push([j,m]);
  if(n.mesh===undefined)continue;
  const old=n.mesh,src=sourceMeshes[old],meshKey=JSON.stringify([old,m]),known=meshInstances.get(meshKey);
  if(known){n.mesh=known.mesh;triangles+=known.triangles;if(triangles>300000)return err('$asset.meshes','At most 300,000 instanced triangles.');continue;}
  if(!src||!Array.isArray(src.primitives)||!src.primitives.length||n.skin!==undefined||n.weights!==undefined||src.weights!==undefined)
   return err('$asset.meshes','Expected an unskinned non-morphing triangle mesh.');
  const {localDirection,worldRow}=axisTerms(m,k);
  const taperRow:V3=other<0?[0,0,0]:[m[other],m[other+4],m[other+8]];
  const target=initialMeshes.has(old)?g.meshes.length:old;
  initialMeshes.add(old);
  let meshTriangles=0;
  const primitives=src.primitives.map(p=>{
   if(!p.attributes||p.attributes.POSITION===undefined||(p.mode??4)!==4||p.targets!==undefined||p.extensions!==undefined)
    return err('$asset.meshes','Use plain triangle primitives without morph targets or geometry extensions.');
   const pos=read(p.attributes.POSITION,'VEC3'),nr=p.attributes.NORMAL===undefined?undefined:read(p.attributes.NORMAL,'VEC3'),
    tn=p.attributes.TANGENT===undefined?undefined:read(p.attributes.TANGENT,'VEC4');
   if((nr&&nr.count!==pos.count)||(tn&&tn.count!==pos.count))return err('$asset.meshes','Position, normal and tangent counts differ.');
   const key=JSON.stringify([p.attributes.POSITION,p.attributes.NORMAL??null,p.attributes.TANGENT??null,m]);
   let t=transformed.get(key);
   if(!t){
    vertices+=pos.count;if(vertices>600000)return err('$asset.accessors','At most 600,000 transformed vertex rows.');
    const positions=new Float32Array(pos.count*3),normals=nr?new Float32Array(pos.count*3):undefined,tangents=tn?new Float32Array(pos.count*4):undefined;
    const b:V3[]=[],a:V3[]=[],range=empty();
    let changedPos=false,changedNormal=false,changedTangent=false;
    for(let j=0;j<pos.count;j++){
     const get=(r:Reader):V3=>[r.read(j,0),r.read(j,1),r.read(j,2)];
     const q=get(pos),world=apply(m,q),[y,scale]=sample(world[k]),rawDelta=y-world[k];
     const [w,wPrime]=weight(world[other]),delta=rawDelta*w;
     const jac=taper?plusScaled(plusScaled([0,0,0],worldRow,w*(scale-1)),taperRow,rawDelta*wPrime):undefined;
     const effectiveScale=1+w*(scale-1);
     const newLocal=plusScaled(q,localDirection,delta).map(Math.fround) as V3,newWorld=apply(m,newLocal);
     if(!world.every(fin)||!newWorld.every(fin)||!newLocal.every(fin))return err('$asset.meshes','Non-finite or oversized geometry.');
     b.push(q);a.push(newLocal);include(range,newLocal);include(before,world);include(after,newWorld);
     if(q.some((x,j)=>x!==newLocal[j])){movedVertices++;changedPos=true;}
     positions.set(newLocal,j*3);
     if(nr&&normals){
      const d=get(nr);
      if(!d.every(fin))return err('$asset.normals','Invalid normal.');
      const result=jac?(jac.every(x=>x===0)?d:unit(plusScaled(d,jac,-dot(localDirection,d)/effectiveScale))):
       scale===1?d:unit(plusScaled(d,worldRow,(1/scale-1)*dot(localDirection,d)));
      changedNormal||=result.some((x,k)=>Math.fround(x)!==d[k]);
      normals.set(result,j*3);
     }
     if(tn&&tangents){
      const d=get(tn),w=tn.read(j,3);
      if(!d.every(fin)||!(w===1||w===-1))return err('$asset.tangents','Invalid tangent.');
      const result=jac?(jac.every(x=>x===0)?d:unit(plusScaled(d,localDirection,dot(jac,d)))):
       scale===1?d:unit(plusScaled(d,localDirection,(scale-1)*dot(worldRow,d)));
      changedTangent||=result.some((x,k)=>Math.fround(x)!==d[k]);
      tangents.set([...result,w],j*4);
     }
    }
    const attributes={...(changedPos?{POSITION:append(positions,'VEC3',range)}:{}),
     ...(normals&&changedNormal?{NORMAL:append(normals,'VEC3')}:{}),...(tangents&&changedTangent?{TANGENT:append(tangents,'VEC4')}:{})};
    t={attributes,before:b,after:a};transformed.set(key,t);
   }
   const ix=p.indices===undefined?undefined:read(p.indices,'SCALAR'),num=(ix?.count??pos.count)/3;
   if(!Number.isInteger(num)||triangles+meshTriangles+num>300000)return err('$asset.meshes','At most 300,000 complete triangle instances.');
   meshTriangles+=num;
   const area=(a:V3,b:V3,c:V3)=>{
    const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],u=c[0]-a[0],v=c[1]-a[1],w=c[2]-a[2];
    return (y*w-z*v)**2+(z*u-x*w)**2+(x*v-y*u)**2;
   };
   for(let j=0;j<num*3;j+=3){
    const a=ix?ix.read(j,0):j,b=ix?ix.read(j+1,0):j+1,c=ix?ix.read(j+2,0):j+2;
    if(a>=pos.count||b>=pos.count||c>=pos.count)return err('$asset.indices','Index outside vertex rows.');
    if(area(t.after[a],t.after[b],t.after[c])===0&&area(t.before[a],t.before[b],t.before[c])!==0)
      return err('$fit.map','The requested map collapses a triangle after Float32 export.');
   }
   return {...p,attributes:{...p.attributes,...t.attributes}};
  });
  g.meshes[target]={...src,primitives};n.mesh=target;meshInstances.set(meshKey,{mesh:target,triangles:meshTriangles});triangles+=meshTriangles;
 }
 if(!triangles||g.nodes.some((n,i)=>n.mesh!==undefined&&!hierarchy.has(i)))return err('$asset.nodes','Expected visible triangles and no off-scene mesh nodes.');
 const report={ok:true,format:'meshmint.asset-fit.v1',axis:plan.axis,triangles,vertices,movedVertices,boundsBefore:before,boundsAfter:after,
  bytesBefore:glb.length,bytesAfter:glb.length,compacted:false};
 if(!chunks.length)return {glb:glb.slice(),report};
 let payload=new Uint8Array(align(length));
 payload.set(glb.subarray(start,start+originalLength));
 const pv=new DataView(payload.buffer);
 for(const {offset,data} of chunks)for(let i=0;i<data.length;i++)pv.setFloat32(offset+4*i,data[i],true);
 // Core static glTF only: keep every accessor actually referenced by mesh attributes/indices,
 // including external-style vertex data, and retain all embedded image bufferViews.
 if(initialMeshes.size===sourceMeshes.length&&!g.extensionsUsed?.length&&!g.accessors.some(a=>a.sparse!==undefined)){
  const accessorIds=new Set<number>();
  for(const mesh of g.meshes)for(const p of mesh.primitives){
   for(const a of Object.values(p.attributes))accessorIds.add(a);
   if(p.indices!==undefined)accessorIds.add(p.indices);
  }
  const ordered=[...accessorIds].sort((a,b)=>a-b),newAccessors=ordered.map(i=>g.accessors[i]);
  if(newAccessors.some(a=>!a))return err('$asset.accessors','Missing vertex attribute index.');
  const lookup=new Map(ordered.map((x,i)=>[x,i])),map=(x:number)=>lookup.get(x)!;
  for(const mesh of g.meshes)mesh.primitives=mesh.primitives.map(p=>({...p,
   attributes:Object.fromEntries(Object.entries(p.attributes).map(([k,v])=>[k,map(v)])),
   ...(p.indices===undefined?{}:{indices:map(p.indices)})
  }));
  const viewIds=new Set(newAccessors.map(a=>a.bufferView));
  for(const im of g.images??[])if(im.bufferView!==undefined)viewIds.add(im.bufferView);
  // Sorting keeps compaction deterministic and copies original view slices (never repacks interleaved data).
  const orderedViews=[...viewIds].sort((a,b)=>a-b),byView=new Map<number,number>();
  const newViews:View[]=[],pieces:{off:number;data:Uint8Array}[]=[];
  let bytes=0;
  for(const id of orderedViews){
   const v=g.bufferViews[id],off=v?.byteOffset??0;
   if(!v||v.buffer!==0||![off,v.byteLength].every(Number.isSafeInteger)||off<0||v.byteLength<0||off+v.byteLength>length)
    return err('$asset.bufferViews','Invalid position, attribute or image byte range.');
   bytes=align(bytes);
   byView.set(id,newViews.length);newViews.push({...v,byteOffset:bytes});
   pieces.push({off:bytes,data:payload.subarray(off,off+v.byteLength)});bytes+=v.byteLength;
  }
  for(const a of newAccessors)a.bufferView=byView.get(a.bufferView)!;
  for(const im of g.images??[])if(im.bufferView!==undefined)im.bufferView=byView.get(im.bufferView)!;
  g.accessors=newAccessors;g.bufferViews=newViews;length=bytes;
  const compact=new Uint8Array(align(bytes));
  for(const {off,data} of pieces)compact.set(data,off);
  payload=compact;report.compacted=true;
 }
 g.buffers[0].byteLength=length;
 const json=new TextEncoder().encode(JSON.stringify(g)),j=align(json.length);
 const bin=payload.length,out=new Uint8Array(28+j+bin),d=new DataView(out.buffer);
 d.setUint32(0,0x46546c67,true);d.setUint32(4,2,true);d.setUint32(8,out.length,true);d.setUint32(12,j,true);d.setUint32(16,0x4e4f534a,true);
 out.fill(0x20,20,20+j);out.set(json,20);d.setUint32(20+j,bin,true);d.setUint32(24+j,0x004e4942,true);
 out.set(payload,28+j);report.bytesAfter=out.length;
 return {glb:out,report};
}
