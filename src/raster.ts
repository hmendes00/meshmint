import type {AtlasPixels} from './atlas.js';
import type {BakeCodec} from './bake.js';
import {RecipeError,type Compiled} from './compile.js';
import {makeGLB} from './glb.js';
import {outcome,type Outcome,type OutcomeWarning,type Unchecked} from './outcome.js';
import type {Bounds,V3} from './types.js';

/**
 * Deterministic CPU rasterizer for lit, Chromium-free previews: orthographic cameras, z-buffer, Lambert key plus
 * ambient on the mesh normals, base color factor, vertex colors and (with a PNG decoder) base color, emissive and
 * normal textures. Everything runs in float64 in a fixed order, so the same input gives the same bytes on a Node version.
 */
export type RasterCamera={position:V3;target:V3;orthoHeight:number;near?:number;far?:number};
export type RasterOptions={width:number;height:number;supersample?:number;
 /** 'transparent' (default) or a #rrggbb fill. */
 background?:string;
 /** Light fractions: a surface facing the key shows ambient+key times its base color. */
 ambient?:number;key?:number;
 /** World direction toward the key light. Default: upper left behind the camera, so every view is lit. */
 light?:V3;
 /** Quantize the key light into this many bands (2–8). */
 toon?:number;
 /** Ink depth jumps, creases and the silhouette's inner edge. */
 outline?:boolean|{color?:string;width?:number;creaseDegrees?:number};
};
type Image={width:number;height:number;data:Float32Array;nearest:boolean;wrapS:number;wrapT:number};
type Tex={img:Image;coord:number};
type Mat={base:[number,number,number,number];emissive:V3;baseTex?:Tex;emissiveTex?:Tex;normalTex?:Tex;normalScale:number;mode:0|1|2;cutoff:number;double:boolean;unlit:boolean};
type Prim={pos:Float64Array;nrm?:Float32Array;col?:Float32Array;uv:(Float32Array|undefined)[];tan?:Float32Array;idx:Uint32Array;mat:number;flip:boolean};
export type RasterScene={prims:Prim[];materials:Mat[];bounds:Bounds;triangles:number;warnings:OutcomeWarning[];textures:{sampled:number;skipped:number}};

const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'PREVIEW',path,message,severity:'error'}]);};
const lin=(x:number)=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const srgbLut=Float32Array.from({length:256},(_,i)=>lin(i/255));
const toByte=(x:number)=>x<=0?0:x>=1?255:Math.round(255*(x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055));
const hex=(v:unknown,path:string):V3=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?[1,3,5].map(i=>lin(parseInt(v.slice(i,i+2),16)/255)) as unknown as V3:fail(path,'Use a hex color like #59606b.');
const unit3=(x:number,y:number,z:number):V3=>{const l=Math.hypot(x,y,z)||1;return [x/l,y/l,z/l];};
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const matmul=(a:readonly number[],b:readonly number[])=>identity.map((_,i)=>{const r=i%4,c=i-r;return a[r]*b[c]+a[r+4]*b[c+1]+a[r+8]*b[c+2]+a[r+12]*b[c+3];});
type Node={name?:string;mesh?:number;children?:number[];translation?:number[];rotation?:number[];scale?:number[];matrix?:number[];skin?:number;weights?:number[];
 extensions?:{EXT_mesh_gpu_instancing?:{attributes?:Record<string,number>}}};
function local(n:{translation?:number[];rotation?:number[];scale?:number[];matrix?:number[]}):number[]{
 if(n.matrix)return n.matrix.length===16&&n.matrix.every(Number.isFinite)?n.matrix:fail('$asset.nodes','Use finite 4×4 node matrices.');
 const t=n.translation??[0,0,0],s=n.scale??[1,1,1],q=n.rotation??[0,0,0,1];
 if(![...t,...s,...q].every(Number.isFinite)||t.length!==3||s.length!==3||q.length!==4)fail('$asset.nodes','Use finite translation, rotation and scale.');
 const l=Math.hypot(...q)||1,[x,y,z,w]=q.map(v=>v/l),[a,b,c]=s;
 return [(1-2*(y*y+z*z))*a,2*(x*y+w*z)*a,2*(x*z-w*y)*a,0,2*(x*y-w*z)*b,(1-2*(x*x+z*z))*b,2*(y*z+w*x)*b,0,
  2*(x*z+w*y)*c,2*(y*z-w*x)*c,(1-2*(x*x+y*y))*c,0,t[0],t[1],t[2],1];
}
/** Cofactor of the upper 3×3: the normal matrix up to a positive scale (sign fixed by the determinant). */
function normalMatrix(m:readonly number[]){
 const [a,b,c,,d,e,f,,g,h,i]=m,co=[e*i-f*h,f*g-d*i,d*h-e*g,c*h-b*i,a*i-c*g,b*g-a*h,b*f-c*e,c*d-a*f,a*e-b*d],det=a*co[0]+d*co[3]+g*co[6];
 return {n:det<0?co.map(x=>-x):co,flip:det<0};
}

/** Read the active scene of a self-contained GLB into world-space triangles at rest pose (skins and GPU instances applied). */
export function readRasterScene(bytes:Uint8Array,codec?:Pick<BakeCodec,'decode'>):RasterScene{
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length<20||v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(8,true)!==bytes.length||v.getUint32(16,true)!==0x4e4f534a)
  return fail('$asset','Expected a self-contained GLB 2.0.');
 const jsonEnd=20+v.getUint32(12,true);
 if(jsonEnd>bytes.length)return fail('$asset','Invalid GLB JSON chunk length.');
 let g:any;
 try{g=JSON.parse(new TextDecoder().decode(bytes.subarray(20,jsonEnd)));}catch{return fail('$asset','Malformed GLB JSON.');}
 const binStart=jsonEnd+8<=bytes.length&&v.getUint32(jsonEnd+4,true)===0x004e4942?jsonEnd+8:-1,binLength=binStart<0?0:v.getUint32(jsonEnd,true);
 if(binStart>=0&&binStart+binLength>bytes.length)return fail('$asset','Invalid GLB BIN chunk length.');
 if((g.buffers??[]).some((b:any)=>b.uri!==undefined)||(g.images??[]).some((x:any)=>x.uri!==undefined))return fail('$asset','Use a self-contained GLB: external or data URIs are not read.');
 for(const x of g.extensionsRequired??[])if(!['EXT_mesh_gpu_instancing','KHR_materials_unlit'].includes(x))fail('$asset','Unsupported required extension '+x+'.');
 const warnings:OutcomeWarning[]=[];
 const size=(c:number)=>c===5120||c===5121?1:c===5122||c===5123?2:c===5125||c===5126?4:0;
 const lanes:Record<string,number>={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
 function floats(i:number):{count:number;n:number;data:Float32Array}{
  const a=g.accessors?.[i],bv=g.bufferViews?.[a?.bufferView],n=lanes[a?.type],w=size(a?.componentType);
  if(!a||!bv||!n||!w||a.sparse||binStart<0||bv.buffer!==0||!Number.isSafeInteger(a.count)||a.count<1||a.count>4_000_000)return fail('$asset.accessors.'+i,'Unsupported accessor: use dense, embedded accessors.');
  const stride=bv.byteStride??n*w,start=(bv.byteOffset??0)+(a.byteOffset??0);
  if(start+(a.count-1)*stride+n*w>(bv.byteOffset??0)+bv.byteLength||(bv.byteOffset??0)+bv.byteLength>binLength)return fail('$asset.accessors.'+i,'Accessor exceeds its buffer.');
  const out=new Float32Array(a.count*n),c=a.componentType,norm=!!a.normalized&&c!==5126;
  for(let j=0;j<a.count;j++)for(let k=0;k<n;k++){
   const p=binStart+start+j*stride+k*w;
   let x=c===5126?v.getFloat32(p,true):c===5125?v.getUint32(p,true):c===5123?v.getUint16(p,true):c===5121?v.getUint8(p):c===5122?v.getInt16(p,true):v.getInt8(p);
   if(norm)x=c===5121?x/255:c===5123?x/65535:c===5120?Math.max(x/127,-1):c===5122?Math.max(x/32767,-1):x/4294967295;
   out[j*n+k]=x;
  }
  return {count:a.count,n,data:out};
 }
 const nodes:Node[]=g.nodes??[],parent=new Int32Array(nodes.length).fill(-1);
 nodes.forEach((n,i)=>{for(const c of n.children??[]){if(!Number.isInteger(c)||c<0||c>=nodes.length||parent[c]>=0)fail('$asset.nodes','Invalid node hierarchy.');parent[c]=i;}});
 const worlds=new Map<number,number[]>();
 const world=(i:number):number[]=>{
  const chain:number[]=[];
  for(let k=i;k>=0&&!worlds.has(k);k=parent[k]){chain.push(k);if(chain.length>nodes.length)fail('$asset.nodes','Cyclic node hierarchy.');}
  for(let j=chain.length-1;j>=0;j--){const k=chain[j],p=parent[k];worlds.set(k,p<0?local(nodes[k]):matmul(worlds.get(p)!,local(nodes[k])));}
  return worlds.get(i)!;
 };
 const images=new Map<string,Image|null>();
 let sampled=0,skipped=0;
 const texture=(info:any,srgb:boolean,path:string):Tex|undefined=>{
  if(!info)return undefined;
  const t=g.textures?.[info.index],source=t?.source,im=g.images?.[source],key=source+':'+srgb;
  if(!images.has(key)){
   let img:Image|null=null;
   if(!codec||im?.mimeType!=='image/png'||!g.bufferViews?.[im.bufferView])
    warnings.push({code:'PREVIEW_TEXTURE_SKIPPED',path,message:!codec?'No PNG decoder was supplied, so this texture is not drawn.':'Only embedded PNG textures are drawn; this one is not.'});
   else{
    const bv=g.bufferViews[im.bufferView];
    try{
     const px=codec.decode(bytes.subarray(binStart+(bv.byteOffset??0),binStart+(bv.byteOffset??0)+bv.byteLength)),data=new Float32Array(px.width*px.height*4);
     for(let p=0;p<px.rgba.length;p++)data[p]=(p&3)===3||!srgb?px.rgba[p]/255:srgbLut[px.rgba[p]];
     const s=g.samplers?.[t.sampler]??{};
     img={width:px.width,height:px.height,data,nearest:s.magFilter===9728,wrapS:s.wrapS??10497,wrapT:s.wrapT??10497};
    }catch(e){warnings.push({code:'PREVIEW_TEXTURE_SKIPPED',path,message:'The texture did not decode: '+(e instanceof Error?e.message:String(e))});}
   }
   images.set(key,img);if(img)sampled++;else skipped++;
  }
  const img=images.get(key);
  return img?{img,coord:info.texCoord??0}:undefined;
 };
 const materials:Mat[]=(g.materials??[]).map((m:any,i:number)=>{
  const p=m.pbrMetallicRoughness??{},path='$asset.materials.'+i,f=p.baseColorFactor??[1,1,1,1];
  return {base:[f[0],f[1],f[2],f[3]],emissive:(m.emissiveFactor??[0,0,0]) as V3,baseTex:texture(p.baseColorTexture,true,path+'.baseColorTexture'),
   emissiveTex:texture(m.emissiveTexture,true,path+'.emissiveTexture'),normalTex:texture(m.normalTexture,false,path+'.normalTexture'),
   normalScale:m.normalTexture?.scale??1,mode:m.alphaMode==='MASK'?1:m.alphaMode==='BLEND'?2:0,cutoff:m.alphaCutoff??.5,double:!!m.doubleSided,
   unlit:!!m.extensions?.KHR_materials_unlit};
 });
 const fallback=materials.push({base:[1,1,1,1],emissive:[0,0,0],normalScale:1,mode:0,cutoff:.5,double:false,unlit:false})-1;
 const scene=g.scenes?.[g.scene??0];
 if(!scene||!Array.isArray(scene.nodes))return fail('$asset.scenes','No active scene.');
 const prims:Prim[]=[],seen=new Set<number>(),stack=[...scene.nodes].reverse();
 let triangles=0,minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity,skippedPrimitives=0,morphs=0;
 while(stack.length){
  const id=stack.pop()!,n=nodes[id];
  if(!n||seen.has(id))return fail('$asset.nodes','Invalid active node hierarchy.');
  seen.add(id);
  for(let c=(n.children??[]).length-1;c>=0;c--)stack.push(n.children![c]);
  const mesh=n.mesh===undefined?undefined:g.meshes?.[n.mesh];
  if(n.mesh!==undefined&&!mesh)return fail('$asset.nodes.'+id,'Missing mesh.');
  if(!mesh)continue;
  const base=world(id),at=n.extensions?.EXT_mesh_gpu_instancing?.attributes;
  let frames=[base];
  if(at){
   const t=at.TRANSLATION===undefined?undefined:floats(at.TRANSLATION),r=at.ROTATION===undefined?undefined:floats(at.ROTATION),s=at.SCALE===undefined?undefined:floats(at.SCALE);
   const count=t?.count??r?.count??s?.count??0;
   frames=Array.from({length:count},(_,j)=>matmul(base,local({translation:t&&[...t.data.subarray(3*j,3*j+3)],rotation:r&&[...r.data.subarray(4*j,4*j+4)],scale:s&&[...s.data.subarray(3*j,3*j+3)]})));
  }
  const skin=n.skin===undefined?undefined:g.skins?.[n.skin];
  if(n.skin!==undefined&&(!skin||!Array.isArray(skin.joints)))return fail('$asset.nodes.'+id,'Missing skin.');
  // Three.js binds a glTF skin at the mesh node's world matrix, so that matrix applies before the joints.
  const jointMatrices=skin?(()=>{const ibm=skin.inverseBindMatrices===undefined?undefined:floats(skin.inverseBindMatrices);
   return skin.joints.map((j:number,k:number)=>matmul(matmul(world(j),ibm?[...ibm.data.subarray(16*k,16*k+16)]:identity),base));})():undefined;
  if((n.weights??mesh.weights??[]).some((w:number)=>w!==0))morphs++;
  mesh.primitives.forEach((pr:any,pi:number)=>{
   const mode=pr.mode??4,path='$asset.meshes.'+n.mesh+'.primitives.'+pi;
   if(![4,5,6].includes(mode)){skippedPrimitives++;return;}
   if(pr.extensions?.KHR_draco_mesh_compression)return fail(path,'Draco-compressed geometry is not read. Export without compression.');
   const P=floats(pr.attributes?.POSITION??-1),N=pr.attributes?.NORMAL===undefined?undefined:floats(pr.attributes.NORMAL);
   const C=pr.attributes?.COLOR_0===undefined?undefined:floats(pr.attributes.COLOR_0),T=pr.attributes?.TANGENT===undefined?undefined:floats(pr.attributes.TANGENT);
   const uv=[0,1].map(k=>pr.attributes?.['TEXCOORD_'+k]===undefined?undefined:floats(pr.attributes['TEXCOORD_'+k]).data);
   const count=P.count,raw=pr.indices===undefined?Uint32Array.from({length:count},(_,i)=>i):Uint32Array.from(floats(pr.indices).data);
   if(raw.some(i=>i>=count))return fail(path,'Index out of range.');
   let idx=raw;
   if(mode!==4){
    const list:number[]=[];
    for(let i=0;i+2<raw.length;i++)if(mode===5)list.push(raw[i],raw[i+1+i%2],raw[i+2-i%2]);else list.push(raw[i+1],raw[i+2],raw[0]);
    idx=Uint32Array.from(list);
   }
   idx=idx.subarray(0,idx.length-idx.length%3);
   const col=C?new Float32Array(count*4):undefined;
   if(C)for(let i=0;i<count;i++){col!.set(C.data.subarray(i*C.n,i*C.n+3),i*4);col![i*4+3]=C.n===4?C.data[i*4+3]:1;}
   const J=skin?floats(pr.attributes?.JOINTS_0??-1):undefined,W=skin?floats(pr.attributes?.WEIGHTS_0??-1):undefined;
   for(const frame of frames){
    const pos=new Float64Array(count*3),nrm=N?new Float32Array(count*3):undefined,tan=T?new Float32Array(count*4):undefined;
    let m=frame,nm=normalMatrix(frame);
    for(let i=0;i<count;i++){
     if(J&&W){
      m=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
      for(let k=0;k<4;k++){const w=W.data[i*4+k];if(!w)continue;const jm=jointMatrices[J.data[i*4+k]];if(!jm)fail(path,'Joint index out of range.');for(let e=0;e<16;e++)m[e]+=w*jm[e];}
      nm=normalMatrix(m);
     }
     const x=P.data[3*i],y=P.data[3*i+1],z=P.data[3*i+2];
     const wx=m[0]*x+m[4]*y+m[8]*z+m[12],wy=m[1]*x+m[5]*y+m[9]*z+m[13],wz=m[2]*x+m[6]*y+m[10]*z+m[14];
     pos[3*i]=wx;pos[3*i+1]=wy;pos[3*i+2]=wz;
     if(wx<minX)minX=wx;if(wy<minY)minY=wy;if(wz<minZ)minZ=wz;if(wx>maxX)maxX=wx;if(wy>maxY)maxY=wy;if(wz>maxZ)maxZ=wz;
     if(nrm){const a=N!.data[3*i],b=N!.data[3*i+1],c=N!.data[3*i+2],q=nm.n;const r=unit3(q[0]*a+q[1]*b+q[2]*c,q[3]*a+q[4]*b+q[5]*c,q[6]*a+q[7]*b+q[8]*c);nrm.set(r,3*i);}
     if(tan){const a=T!.data[4*i],b=T!.data[4*i+1],c=T!.data[4*i+2];tan.set(unit3(m[0]*a+m[4]*b+m[8]*c,m[1]*a+m[5]*b+m[9]*c,m[2]*a+m[6]*b+m[10]*c),4*i);tan[4*i+3]=T!.data[4*i+3];}
    }
    const mat=pr.material===undefined?fallback:pr.material;
    if(!materials[mat]||mat===fallback&&pr.material!==undefined)return fail(path,'Missing material.');
    prims.push({pos,nrm,col,uv,tan,idx,mat,flip:!J&&nm.flip});
    triangles+=idx.length/3;
    if(triangles>2_000_000)return fail('$asset.meshes','Use at most 2,000,000 triangles in the active scene.');
   }
  });
 }
 if(!prims.length||!triangles)return fail('$asset.meshes','The active scene draws no triangles.');
 if(skippedPrimitives)warnings.push({code:'PREVIEW_PRIMITIVE_SKIPPED',path:'$asset.meshes',message:skippedPrimitives+' point or line primitives are not drawn.'});
 if(morphs)warnings.push({code:'PREVIEW_MORPH_IGNORED',path:'$asset.meshes',message:'Default morph target weights are not applied; the preview shows the base shape.'});
 const min:V3=[minX,minY,minZ],max:V3=[maxX,maxY,maxZ];
 return {prims,materials,bounds:{min,max,size:[maxX-minX,maxY-minY,maxZ-minZ]},triangles,warnings,textures:{sampled,skipped}};
}

function sample(t:Tex,prim:Prim,ids:Uint32Array,o:number,l0:number,l1:number,l2:number,out:Float64Array){
 const uv=prim.uv[t.coord],{img}=t;
 if(!uv){out[0]=out[1]=out[2]=out[3]=1;return;}
 const a=ids[o],b=ids[o+1],c=ids[o+2],u=uv[2*a]*l0+uv[2*b]*l1+uv[2*c]*l2,w=uv[2*a+1]*l0+uv[2*b+1]*l1+uv[2*c+1]*l2;
 const wrap=(i:number,n:number,mode:number)=>mode===33071?Math.min(n-1,Math.max(0,i)):mode===33648?(()=>{const p=((i%(2*n))+2*n)%(2*n);return p<n?p:2*n-1-p;})():((i%n)+n)%n;
 const W=img.width,H=img.height,d=img.data;
 if(img.nearest){
  const p=4*(wrap(Math.floor(u*W),W,img.wrapS)+W*wrap(Math.floor(w*H),H,img.wrapT));
  out[0]=d[p];out[1]=d[p+1];out[2]=d[p+2];out[3]=d[p+3];return;
 }
 const x=u*W-.5,y=w*H-.5,x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0;
 const xa=wrap(x0,W,img.wrapS),xb=wrap(x0+1,W,img.wrapS),ya=wrap(y0,H,img.wrapT)*W,yb=wrap(y0+1,H,img.wrapT)*W;
 for(let k=0;k<4;k++)out[k]=(d[4*(ya+xa)+k]*(1-fx)+d[4*(ya+xb)+k]*fx)*(1-fy)+(d[4*(yb+xa)+k]*(1-fx)+d[4*(yb+xb)+k]*fx)*fy;
}

export function cameraBasis(position:V3,target:V3){
 const z=unit3(position[0]-target[0],position[1]-target[1],position[2]-target[2]);
 const up:V3=Math.abs(z[1])>.999?[0,0,-1]:[0,1,0];
 const x=unit3(up[1]*z[2]-up[2]*z[1],up[2]*z[0]-up[0]*z[2],up[0]*z[1]-up[1]*z[0]);
 return {x,y:[z[1]*x[2]-z[2]*x[1],z[2]*x[0]-z[0]*x[2],z[0]*x[1]-z[1]*x[0]] as V3,z};
}

export type FixedCameraOptions={
 /** Degrees around the vertical (+Y) axis through origin. 0 puts the camera on +Z, looking at the +Z (front) side; 90 puts it on +X.
  * Yaw grows from +Z toward +X: counterclockwise seen from above. */
 yaw?:number;
 /** Degrees above the horizon, -85 to 85 (default 30). */
 elevation?:number;
 pixelsPerMeter:number;
 /** Frame size in pixels. */
 width:number;height:number;
 /** Frame pixel where origin is drawn: x right and y down from the frame's top-left corner. Default [width/2, height*3/4]. */
 pivot?:readonly number[];
 /** World point drawn at the pivot, and the point the camera turns around (default [0,0,0]). */
 origin?:readonly number[];
};
export type FixedCamera=RasterCamera&{near:number;far:number;yaw:number;elevation:number;pixelsPerMeter:number;pivot:[number,number];origin:V3;
 /** Unit vector from origin toward the camera. */
 from:V3};
/** The orthographic camera sits this many meters from its target; near and far span the asset on both sides. */
export const FIXED_CAMERA_DISTANCE=100;
// Exact sine and cosine on the quarter turns, so 0/90/180/270 degree views have no 1e-17 drift.
const sinCos=(deg:number):[number,number]=>{
 const r=((deg%360)+360)%360;
 if(r===0)return [0,1];if(r===90)return [1,0];if(r===180)return [0,-1];if(r===270)return [-1,0];
 const t=deg*Math.PI/180;return [Math.sin(t),Math.cos(t)];
};
const r9=(x:number)=>+x.toFixed(9)||0;
/**
 * A fixed game camera: orthographic, `elevation` degrees down, turned `yaw` degrees around the vertical axis through `origin`,
 * at `pixelsPerMeter`, with `origin` drawn at frame pixel `pivot` in every direction. The same math drives the sprite
 * directions, preview's fixed views and capture shots made from it, so a game camera matches across them.
 */
export function fixedCamera(o:FixedCameraOptions,path='$camera'):FixedCamera{
 const num=(v:unknown,p:string,lo:number,hi:number)=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi?v:fail(p,`Use a number from ${lo} through ${hi}.`);
 const yaw=num(o.yaw??0,path+'.yaw',-360,360),elevation=num(o.elevation??30,path+'.elevation',-85,85),ppm=num(o.pixelsPerMeter,path+'.pixelsPerMeter',.01,100000);
 const w=num(o.width,path+'.width',1,8192),h=num(o.height,path+'.height',1,8192);
 const pair=(v:unknown,n:number,p:string,msg:string)=>Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e6)?v as number[]:fail(p,msg);
 const pivot=o.pivot===undefined?[w/2,h*3/4]:pair(o.pivot,2,path+'.pivot','Use [x,y] frame pixels: x right, y down from the top-left corner.');
 const origin=(o.origin===undefined?[0,0,0]:pair(o.origin,3,path+'.origin','Use [x,y,z] in meters.')) as unknown as V3;
 const [sy,cy]=sinCos(yaw),[se,ce]=sinCos(elevation);
 const back:V3=[sy*ce,se,cy*ce],right:V3=[cy,0,-sy];
 const up:V3=[back[1]*right[2]-back[2]*right[1],back[2]*right[0]-back[0]*right[2],back[0]*right[1]-back[1]*right[0]];
 const dx=(w/2-pivot[0])/ppm,dy=(pivot[1]-h/2)/ppm,D=FIXED_CAMERA_DISTANCE;
 const target=[0,1,2].map(i=>r9(origin[i]+right[i]*dx+up[i]*dy)) as unknown as V3;
 return {position:[0,1,2].map(i=>r9(target[i]+back[i]*D)) as unknown as V3,target,orthoHeight:h/ppm,near:.01,far:2*D,
  yaw,elevation,pixelsPerMeter:ppm,pivot:[pivot[0],pivot[1]],origin:[origin[0],origin[1],origin[2]],from:back.map(r9) as unknown as V3};
}

/** Draw a scene with one orthographic camera into straight-alpha sRGB RGBA. */
export function rasterize(scene:RasterScene,camera:RasterCamera,o:RasterOptions):AtlasPixels&{supersample:number}{
 const ss=o.supersample??2,W=o.width*ss,H=o.height*ss,n=W*H;
 if(!Number.isInteger(o.width)||!Number.isInteger(o.height)||o.width<1||o.height<1||!Number.isInteger(ss)||ss<1||ss>4||n>16_777_216)
  return fail('$preview','Use whole-pixel frames and a supersample from 1 to 4, with at most 16,777,216 samples per view.');
 const {x:X,y:Y,z:Z}=cameraBasis(camera.position,camera.target),[ex,ey,ez]=camera.position;
 const half=camera.orthoHeight/2,halfW=half*o.width/o.height,b=scene.bounds,radius=Math.max(1e-3,Math.hypot(...b.size)/2);
 const range=Math.max(radius*.01,Math.hypot(ex-camera.target[0],ey-camera.target[1],ez-camera.target[2]));
 const near=camera.near??Math.max(1e-5,range/1000),far=camera.far??range+radius*32;
 const ambient=o.ambient??.3,key=o.key??.7,bands=o.toon??0;
 const L=o.light?unit3(...o.light):unit3(-.45*X[0]+.55*Y[0]+.7*Z[0],-.45*X[1]+.55*Y[1]+.7*Z[1],-.45*X[2]+.55*Y[2]+.7*Z[2]);
 // 2×2 supersampling uses the rotated-grid 4× MSAA pattern GPUs use; other rates sample sub-pixel centers.
 const jitter=ss===2?[[.75,.75],[.75,.25],[.25,.75],[.25,.25]]:[[.5,.5],[.5,.5],[.5,.5],[.5,.5]];
 const depth=new Float32Array(n).fill(Infinity),tri=new Int32Array(n).fill(-1),b0=new Float32Array(n),b1=new Float32Array(n);
 // Global triangle t -> primitive by offset table; the stored id is 2t+back.
 const offsets=new Int32Array(scene.prims.length+1);
 scene.prims.forEach((p,i)=>offsets[i+1]=offsets[i]+p.idx.length/3);
 const primOf=(t:number)=>{let lo=0,hi=scene.prims.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(offsets[m]<=t)lo=m;else hi=m-1;}return lo;};
 const tex=new Float64Array(4);
 const shade=(t:number,back:boolean,l0:number,l1:number,out:Float64Array)=>{
  const pi=primOf(t),p=scene.prims[pi],m=scene.materials[p.mat],o3=3*(t-offsets[pi]),ids=p.idx,a=ids[o3],bb=ids[o3+1],c=ids[o3+2],l2=1-l0-l1;
  let r=m.base[0],g=m.base[1],bl=m.base[2],al=m.base[3];
  if(p.col){const C=p.col;r*=C[4*a]*l0+C[4*bb]*l1+C[4*c]*l2;g*=C[4*a+1]*l0+C[4*bb+1]*l1+C[4*c+1]*l2;bl*=C[4*a+2]*l0+C[4*bb+2]*l1+C[4*c+2]*l2;al*=C[4*a+3]*l0+C[4*bb+3]*l1+C[4*c+3]*l2;}
  if(m.baseTex){sample(m.baseTex,p,ids,o3,l0,l1,l2,tex);r*=tex[0];g*=tex[1];bl*=tex[2];al*=tex[3];}
  out[3]=al;
  if(m.unlit){out[0]=r;out[1]=g;out[2]=bl;return;}
  let [nx,ny,nz]=normalAt(p,o3,l0,l1,l2,back);
  if(m.normalTex&&p.tan){
   sample(m.normalTex,p,ids,o3,l0,l1,l2,tex);
   const T=p.tan,tx0=T[4*a]*l0+T[4*bb]*l1+T[4*c]*l2,ty0=T[4*a+1]*l0+T[4*bb+1]*l1+T[4*c+1]*l2,tz0=T[4*a+2]*l0+T[4*bb+2]*l1+T[4*c+2]*l2,w=T[4*a+3]*l0+T[4*bb+3]*l1+T[4*c+3]*l2;
   const dt=tx0*nx+ty0*ny+tz0*nz;let [tx,ty,tz]=[tx0-nx*dt,ty0-ny*dt,tz0-nz*dt];
   if(Math.hypot(tx,ty,tz)<1e-10)[tx,ty,tz]=Math.abs(ny)<.9?[nz,0,-nx]:[0,-nz,ny];
   [tx,ty,tz]=unit3(tx,ty,tz);
   const s=w<0?-1:1,bx=(ny*tz-nz*ty)*s,by=(nz*tx-nx*tz)*s,bz=(nx*ty-ny*tx)*s;
   const u=(tex[0]*2-1)*m.normalScale,vv=(tex[1]*2-1)*m.normalScale,q=tex[2]*2-1;
   [nx,ny,nz]=unit3(tx*u+bx*vv+nx*q,ty*u+by*vv+ny*q,tz*u+bz*vv+nz*q);
  }
  let lambert=Math.max(0,nx*L[0]+ny*L[1]+nz*L[2]);
  if(bands)lambert=Math.min(bands-1,Math.floor(lambert*bands))/(bands-1);
  const lum=ambient+key*lambert;
  let er=m.emissive[0],eg=m.emissive[1],eb=m.emissive[2];
  if(m.emissiveTex&&(er||eg||eb)){sample(m.emissiveTex,p,ids,o3,l0,l1,l2,tex);er*=tex[0];eg*=tex[1];eb*=tex[2];}
  out[0]=r*lum+er;out[1]=g*lum+eg;out[2]=bl*lum+eb;
 };
 // Triangle setup shared by the opaque and blended passes.
 const sx=new Float64Array(3),sy=new Float64Array(3),sd=new Float64Array(3);
 const each=(blend:boolean,visit:(i:number,t2:number,l0:number,l1:number,d:number)=>void)=>{
  scene.prims.forEach((p,pi)=>{
   const m=scene.materials[p.mat];if((m.mode===2)!==blend)return;
   for(let o3=0;o3<p.idx.length;o3+=3){
    for(let k=0;k<3;k++){
     const q=3*p.idx[o3+k],dx=p.pos[q]-ex,dy=p.pos[q+1]-ey,dz=p.pos[q+2]-ez;
     sx[k]=((dx*X[0]+dy*X[1]+dz*X[2])/halfW*.5+.5)*W;sy[k]=(.5-(dx*Y[0]+dy*Y[1]+dz*Y[2])/half*.5)*H;sd[k]=-(dx*Z[0]+dy*Z[1]+dz*Z[2]);
    }
    const area=(sx[1]-sx[0])*(sy[2]-sy[0])-(sy[1]-sy[0])*(sx[2]-sx[0]);
    if(!area||!Number.isFinite(area))continue;
    const back=p.flip?area<0:area>0;
    if(back&&!m.double)continue;
    const x0=Math.max(0,Math.ceil(Math.min(sx[0],sx[1],sx[2])-.75)),x1=Math.min(W-1,Math.floor(Math.max(sx[0],sx[1],sx[2])-.25));
    const y0=Math.max(0,Math.ceil(Math.min(sy[0],sy[1],sy[2])-.75)),y1=Math.min(H-1,Math.floor(Math.max(sy[0],sy[1],sy[2])-.25));
    if(x0>x1||y0>y1)continue;
    const inv=1/area,a0=(sy[1]-sy[2])*inv,c0=(sx[2]-sx[1])*inv,a1=(sy[2]-sy[0])*inv,c1=(sx[0]-sx[2])*inv;
    const t2=2*(offsets[pi]+o3/3)+(back?1:0),cutoff=m.mode===1?m.cutoff:-1;
    for(let y=y0;y<=y1;y++){
     for(let x=x0;x<=x1;x++){
      const j=jitter[(x&1)+2*(y&1)],px=x+j[0],py=y+j[1],l0=(px-sx[1])*a0+(py-sy[1])*c0,l1=(px-sx[2])*a1+(py-sy[2])*c1,l2=1-l0-l1;
      if(l0<0||l1<0||l2<0)continue;
      const d=l0*sd[0]+l1*sd[1]+l2*sd[2],i=y*W+x;
      if(d<near||d>far||d>=depth[i])continue;
      if(cutoff>=0){shade(t2>>1,back,l0,l1,tex4);if(tex4[3]<cutoff)continue;}
      visit(i,t2,l0,l1,d);
     }
    }
   }
  });
 };
 const tex4=new Float64Array(4);
 each(false,(i,t2,l0,l1,d)=>{depth[i]=d;tri[i]=t2;b0[i]=l0;b1[i]=l1;});
 const color=new Float32Array(n*4),px=new Float64Array(4);
 for(let i=0;i<n;i++)if(tri[i]>=0){shade(tri[i]>>1,(tri[i]&1)===1,b0[i],b1[i],px);color[4*i]=px[0];color[4*i+1]=px[1];color[4*i+2]=px[2];color[4*i+3]=1;}
 if(o.outline){
  const spec=o.outline===true?{}:o.outline,ink=hex(spec.color??'#17181c','$preview.outline.color'),width=Math.max(1,Math.round((spec.width??1)*ss));
  const cos=Math.cos((spec.creaseDegrees??40)*Math.PI/180),step=camera.orthoHeight/H,normals=new Float32Array(n*3),slope=new Float32Array(n),mark=new Uint8Array(n);
  for(let i=0;i<n;i++)if(tri[i]>=0){
   const t=tri[i]>>1,pi=primOf(t),p=scene.prims[pi],o3=3*(t-offsets[pi]),back=(tri[i]&1)===1,v=normalAt(p,o3,b0[i],b1[i],1-b0[i]-b1[i],back);
   // Creases follow the shading normals; the depth slope follows the flat triangle.
   const f=normalAt({...p,nrm:undefined},o3,0,0,1,back),nz=Math.abs(f[0]*Z[0]+f[1]*Z[1]+f[2]*Z[2]);
   normals.set(v,3*i);slope[i]=Math.min(20,Math.sqrt(Math.max(0,1-nz*nz))/Math.max(nz,.05));
  }
  // A depth step beyond what the flatter of two neighbors' surface slopes explains is an occlusion edge; it is inked on the nearer side.
  const pair=(i:number,j:number)=>{
   const ci=tri[i]>=0,cj=tri[j]>=0;
   if(!ci&&!cj)return;
   if(ci!==cj){mark[ci?i:j]=1;return;}
   const dd=depth[j]-depth[i];
   if(Math.abs(dd)>step*(2+1.5*Math.min(slope[i],slope[j]))){mark[dd>0?i:j]=1;return;}
   if(normals[3*i]*normals[3*j]+normals[3*i+1]*normals[3*j+1]+normals[3*i+2]*normals[3*j+2]<cos)mark[i]=1;
  };
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const i=y*W+x;
   if(x+1<W)pair(i,i+1);
   if(y+1<H)pair(i,i+W);
  }
  const r=width-1;
  if(r){
   const tmp=new Uint8Array(n);
   for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(mark[y*W+x])for(let k=Math.max(0,x-r);k<=Math.min(W-1,x+r);k++)tmp[y*W+k]=1;
   mark.fill(0);
   for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(tmp[y*W+x])for(let k=Math.max(0,y-r);k<=Math.min(H-1,y+r);k++)mark[k*W+x]=1;
  }
  for(let i=0;i<n;i++)if(mark[i]&&tri[i]>=0){color[4*i]=ink[0];color[4*i+1]=ink[1];color[4*i+2]=ink[2];}
 }
 each(true,(i,t2,l0,l1)=>{
  shade(t2>>1,(t2&1)===1,l0,l1,px);
  const a=Math.min(1,Math.max(0,px[3])),k=4*i;
  for(let c=0;c<3;c++)color[k+c]=px[c]*a+color[k+c]*(1-a);
  color[k+3]=a+color[k+3]*(1-a);
 });
 // Box-filter the samples: straight alpha over a transparent background, or composite over a solid one.
 const bg=o.background===undefined||o.background==='transparent'?undefined:hex(o.background,'$preview.background');
 const rgba=new Uint8Array(o.width*o.height*4),count=ss*ss;
 for(let y=0;y<o.height;y++)for(let x=0;x<o.width;x++){
  let r=0,g=0,bl=0,a=0;
  for(let v=0;v<ss;v++)for(let u=0;u<ss;u++){const k=4*((y*ss+v)*W+x*ss+u),al=color[k+3];r+=color[k];g+=color[k+1];bl+=color[k+2];a+=al;}
  const q=4*(y*o.width+x);
  if(bg){const f=1-a/count;rgba[q]=toByte(r/count+bg[0]*f);rgba[q+1]=toByte(g/count+bg[1]*f);rgba[q+2]=toByte(bl/count+bg[2]*f);rgba[q+3]=255;}
  else if(a>0){rgba[q]=toByte(r/a);rgba[q+1]=toByte(g/a);rgba[q+2]=toByte(bl/a);rgba[q+3]=Math.round(255*a/count);}
 }
 return {width:o.width,height:o.height,rgba,supersample:ss};
}
function normalAt(p:Prim,o3:number,l0:number,l1:number,l2:number,back:boolean):V3{
 const ids=p.idx,a=ids[o3],b=ids[o3+1],c=ids[o3+2],s=back?-1:1;
 if(p.nrm){const N=p.nrm;return unit3(s*(N[3*a]*l0+N[3*b]*l1+N[3*c]*l2),s*(N[3*a+1]*l0+N[3*b+1]*l1+N[3*c+1]*l2),s*(N[3*a+2]*l0+N[3*b+2]*l1+N[3*c+2]*l2));}
 const P=p.pos,ux=P[3*b]-P[3*a],uy=P[3*b+1]-P[3*a+1],uz=P[3*b+2]-P[3*a+2],vx=P[3*c]-P[3*a],vy=P[3*c+1]-P[3*a+1],vz=P[3*c+2]-P[3*a+2],f=(p.flip?-1:1)*s;
 return unit3(f*(uy*vz-uz*vy),f*(uz*vx-ux*vz),f*(ux*vy-uy*vx));
}

export const previewViews=['front','back','left','right','top','iso'] as const;
export type PreviewView=typeof previewViews[number];
// iso is the 2:1 pixel-art angle: 45° around Y, 30° down.
const directions:Record<PreviewView,V3>={front:[0,0,1],back:[0,0,-1],left:[-1,0,0],right:[1,0,0],top:[0,1,0],iso:[1,Math.SQRT2*Math.tan(Math.PI/6),1]};
export type PreviewCamera={id:string}&RasterCamera;
export type PreviewOptions={
 /** Named views; defaults to iso, front, right and top when no view, orbit or camera is given. */
 views?:readonly PreviewView[];
 /** Add N views evenly spaced around Y, starting at front and turning toward right, at `elevation` degrees (default 30). */
 orbit?:number;elevation?:number;
 /** Explicit orthographic cameras, as in capture shot files. */
 cameras?:readonly PreviewCamera[];
 /** Fixed game cameras (see fixedCamera): one view per yaw, ids dir-0, dir-1, ..., at one elevation, scale and pivot. */
 fixed?:{yaws?:readonly number[];elevation?:number;pixelsPerMeter:number;pivot?:readonly number[];origin?:readonly number[]};
 /** Square view size in pixels (default 512); width and height override it per side for non-square frames. */
 size?:number;width?:number;height?:number;supersample?:number;
 /** Share of the frame left empty on each side of auto-framed views (default 0.06). */
 margin?:number;
 background?:string;sheetBackground?:string;
 toon?:boolean|number;outline?:RasterOptions['outline'];
 ambient?:number;key?:number;light?:V3;
};
export type PreviewImage={id:string;file:string;camera:RasterCamera;pixels:AtlasPixels;png?:Uint8Array};
const glyphs:Record<string,string>={A:'25755',B:'65656',C:'34443',D:'65556',E:'74647',F:'74644',G:'34553',H:'55755',I:'72227',J:'11152',K:'55655',L:'44447',M:'57755',N:'65555',O:'25552',
 P:'65644',Q:'25563',R:'65655',S:'34216',T:'72222',U:'55557',V:'55552',W:'55775',X:'55255',Y:'55222',Z:'71247',0:'75557',1:'26227',2:'61247',3:'61216',4:'55711',5:'74616',
 6:'34757',7:'71222',8:'75757',9:'75716','-':'00700',_:'00007'};
/** Draw a dark caption strip with light 3x5 glyphs (A–Z, 0–9, - and _) at x0,y0. */
export function drawLabel(img:AtlasPixels,text:string,x0:number,y0:number,scale:number,room:number){
 const chars=[...text.toUpperCase()].slice(0,Math.floor((room-2*scale)/(4*scale))),w=chars.length*4*scale+scale,h=7*scale;
 for(let y=y0;y<Math.min(img.height,y0+h);y++)for(let x=x0;x<Math.min(img.width,x0+w);x++)img.rgba.set([20,22,28,255],4*(y*img.width+x));
 chars.forEach((c,k)=>{const rows=glyphs[c];if(rows)for(let r=0;r<5;r++)for(let b=0;b<3;b++)if(+rows[r]>>(2-b)&1)
  for(let v=0;v<scale;v++)for(let u=0;u<scale;u++){const x=x0+scale+(4*k+b)*scale+u,y=y0+(r+1)*scale+v;if(x<img.width&&y<img.height)img.rgba.set([236,238,242,255],4*(y*img.width+x));}});
}
const rounded=(v:readonly number[])=>v.map(x=>+x.toFixed(6)) as unknown as V3;
/** Lit orthographic PNG views of a compiled scene or GLB, plus a labeled contact sheet, with no browser. */
export function renderPreview(input:Compiled|Uint8Array,options:PreviewOptions={},codec?:Partial<BakeCodec>){
 const o=options,keys=['views','orbit','elevation','cameras','fixed','size','width','height','supersample','margin','background','sheetBackground','toon','outline','ambient','key','light'];
 if(!o||typeof o!=='object'||Array.isArray(o))return fail('$preview','Expected preview options.');
 for(const k of Object.keys(o))if(!keys.includes(k))fail('$preview.'+k,'Unknown preview option. Use '+keys.join(', ')+'.');
 const num=(v:unknown,path:string,lo:number,hi:number,whole=false)=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi&&(!whole||Number.isInteger(v))?v:fail(path,`Use a ${whole?'whole ':''}number from ${lo} through ${hi}.`);
 const size=num(o.size??512,'$preview.size',16,2048,true),W=num(o.width??size,'$preview.width',16,2048,true),H=num(o.height??size,'$preview.height',16,2048,true),margin=num(o.margin??.06,'$preview.margin',0,.45),elevation=num(o.elevation??30,'$preview.elevation',-89,89);
 const orbit=o.orbit===undefined?0:num(o.orbit,'$preview.orbit',1,36,true);
 let ss=num(o.supersample??2,'$preview.supersample',1,4,true);
 const toon=o.toon===undefined||o.toon===false?0:o.toon===true?3:num(o.toon,'$preview.toon',2,8,true);
 for(const [k,v] of [['ambient',o.ambient],['key',o.key]] as const)if(v!==undefined)num(v,'$preview.'+k,0,4);
 if(o.light!==undefined&&!(Array.isArray(o.light)&&o.light.length===3&&o.light.every(Number.isFinite)&&o.light.some(x=>x!==0)))fail('$preview.light','Use a nonzero [x,y,z] direction toward the light.');
 if(o.background!==undefined&&o.background!=='transparent')hex(o.background,'$preview.background');
 const sheetBg=hex(o.sheetBackground??'#59606b','$preview.sheetBackground');
 if(o.outline!==undefined&&typeof o.outline!=='boolean'){
  if(!o.outline||typeof o.outline!=='object')fail('$preview.outline','Use true or {color?, width?, creaseDegrees?}.');
  for(const k of Object.keys(o.outline))if(!['color','width','creaseDegrees'].includes(k))fail('$preview.outline.'+k,'Use color, width or creaseDegrees.');
  if(o.outline.color!==undefined)hex(o.outline.color,'$preview.outline.color');
  if(o.outline.width!==undefined)num(o.outline.width,'$preview.outline.width',.5,8);
  if(o.outline.creaseDegrees!==undefined)num(o.outline.creaseDegrees,'$preview.outline.creaseDegrees',1,180);
 }
 let fixed:{id:string;camera:FixedCamera}[]=[];
 if(o.fixed!==undefined){
  const f=o.fixed;
  if(!f||typeof f!=='object'||Array.isArray(f)||Object.keys(f).some(k=>!['yaws','elevation','pixelsPerMeter','pivot','origin'].includes(k)))
   fail('$preview.fixed','Use {pixelsPerMeter, yaws?, elevation?, pivot?, origin?}.');
  const yaws=f.yaws??[0];
  if(!Array.isArray(yaws)||yaws.length<1||yaws.length>36)fail('$preview.fixed.yaws','List 1–36 yaw angles in degrees.');
  yaws.forEach((y,k)=>num(y,'$preview.fixed.yaws.'+k,-360,360));
  fixed=yaws.map((yaw,k)=>({id:'dir-'+k,camera:fixedCamera({yaw,elevation:f.elevation,pixelsPerMeter:f.pixelsPerMeter,width:W,height:H,pivot:f.pivot,origin:f.origin},'$preview.fixed')}));
 }
 const named=o.views??(orbit||o.cameras?.length||fixed.length?[]:['iso','front','right','top'] as const);
 if(!Array.isArray(named)||named.some(v=>!previewViews.includes(v))||new Set(named).size!==named.length)fail('$preview.views','List distinct views from '+previewViews.join(', ')+'.');
 const cams=o.cameras??[];
 if(!Array.isArray(cams))fail('$preview.cameras','Use a list of {id, position, target, orthoHeight}.');
 const ids=new Set<string>([...named,...Array.from({length:orbit},(_,k)=>'orbit-'+k),...fixed.map(f=>f.id)]);
 cams.forEach((c,i)=>{
  const p='$preview.cameras.'+i,v3=(x:unknown)=>Array.isArray(x)&&x.length===3&&x.every(Number.isFinite);
  if(!c||typeof c!=='object'||Object.keys(c).some(k=>!['id','position','target','orthoHeight','near','far'].includes(k)))fail(p,'Use {id, position, target, orthoHeight, near?, far?}.');
  if(typeof c.id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(c.id)||ids.has(c.id))fail(p+'.id','Use a unique portable ID.');
  ids.add(c.id);
  if(!v3(c.position)||!v3(c.target)||c.position.every((x:number,k:number)=>x===c.target[k]))fail(p,'Use distinct finite position and target points.');
  num(c.orthoHeight,p+'.orthoHeight',1e-4,1e5);
  if(c.near!==undefined)num(c.near,p+'.near',1e-6,1e6);
  if(c.far!==undefined)num(c.far,p+'.far',1e-6,1e7);
 });
 if(!ids.size)fail('$preview','Request at least one view, orbit turn or camera.');
 if(ids.size>48)fail('$preview','Use at most 48 views per preview.');
 const warnings:OutcomeWarning[]=[];
 if(W*H*ss*ss>4_194_304){
  const fit=Math.max(1,Math.floor(Math.sqrt(4_194_304/(W*H))));
  if(o.supersample!==undefined)warnings.push({code:'PREVIEW_SUPERSAMPLE_REDUCED',path:'$preview.supersample',message:`A ${W===H?W+' px':W+'x'+H} view allows supersample ${fit}, not ${ss}.`});
  ss=fit;
 }
 const glb=input instanceof Uint8Array?input:makeGLB(input),scene=readRasterScene(glb,codec?.decode?{decode:codec.decode}:undefined);
 warnings.push(...scene.warnings);
 const b=scene.bounds,c=[0,1,2].map(k=>(b.min[k]+b.max[k])/2) as unknown as V3,radius=Math.max(1e-3,Math.hypot(...b.size)/2);
 const auto:{id:string;dir:V3}[]=[...named.map(v=>({id:v as string,dir:directions[v as PreviewView]})),...Array.from({length:orbit},(_,k)=>{
  const t=2*Math.PI*k/orbit,e=elevation*Math.PI/180;return {id:'orbit-'+k,dir:[Math.sin(t)*Math.cos(e),Math.sin(e),Math.cos(t)*Math.cos(e)] as V3};})];
 // One shared scale for every auto view, so pixels per meter match across views and turns.
 // A non-square frame fits the wider of the vertical extent and the horizontal extent scaled to the frame's height.
 let extent=0;
 for(const {dir} of auto){
  const {x,y}=cameraBasis(dir,[0,0,0]);
  for(const p of scene.prims)for(let i=0;i<p.pos.length;i+=3){
   const dx=p.pos[i]-c[0],dy=p.pos[i+1]-c[1],dz=p.pos[i+2]-c[2];
   extent=Math.max(extent,Math.abs(dx*x[0]+dy*x[1]+dz*x[2])*(W===H?1:H/W),Math.abs(dx*y[0]+dy*y[1]+dz*y[2]));
  }
 }
 const orthoHeight=2*(extent||radius)/(1-2*margin);
 const cameras:{id:string;kind:string;camera:RasterCamera}[]=[
  ...auto.map(({id,dir})=>{const d=unit3(...dir),r=3*radius;return {id,kind:id.startsWith('orbit-')?'orbit':'view',camera:{position:[c[0]+d[0]*r,c[1]+d[1]*r,c[2]+d[2]*r] as V3,target:c,orthoHeight}};}),
  ...cams.map(({id,...camera})=>({id,kind:'camera',camera})),...fixed.map(({id,camera})=>({id,kind:'fixed',camera}))];
 const raster:RasterOptions={width:W,height:H,supersample:ss,background:o.background,ambient:o.ambient,key:o.key,light:o.light,toon,outline:o.outline};
 const images:PreviewImage[]=[],rows:object[]=[];
 for(const {id,kind,camera} of cameras){
  const {supersample:_s,...pixels}=rasterize(scene,camera,raster),file=id+'.png';
  let count=0,l=W,t=H,r=-1,bt=-1;const edges=new Set<string>(),alpha=o.background===undefined||o.background==='transparent';
  if(alpha)for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(pixels.rgba[4*(y*W+x)+3]>=128){
   count++;l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);bt=Math.max(bt,y);
   if(x===0)edges.add('left');if(x===W-1)edges.add('right');if(y===0)edges.add('top');if(y===H-1)edges.add('bottom');
  }
  if(alpha&&!count)warnings.push({code:'PREVIEW_EMPTY',path:'$preview.'+(kind==='camera'?'cameras':'views'),message:`View ${id} shows nothing. Check the camera position, target and orthoHeight.`});
  if(edges.size)warnings.push({code:'PREVIEW_TOUCHES_FRAME',path:'$preview.cameras',message:`View ${id} touches the ${[...edges].join(', ')} edge; part of the asset may be cut off.`});
  images.push({id,file,camera,pixels,...(codec?.encode?{png:codec.encode(pixels)}:{})});
  const game=kind==='fixed'?camera as FixedCamera:undefined;
  rows.push({id,kind,file,camera:{position:rounded(camera.position),target:rounded(camera.target),orthoHeight:+camera.orthoHeight.toFixed(6)},pixelsPerMeter:+(H/camera.orthoHeight).toFixed(4),
   ...(game?{yaw:game.yaw,elevation:game.elevation,pivot:game.pivot,origin:game.origin,from:game.from}:{}),
   ...(alpha?{foreground:{pixels:count,bounds:count?[l,t,r-l+1,bt-t+1]:null,edges:[...edges]}}:{})});
 }
 const columns=Math.ceil(Math.sqrt(images.length)),lines=Math.ceil(images.length/columns),f=Math.ceil(Math.max(W*columns,H*lines)/4096),cellW=Math.floor(W/f),cellH=Math.floor(H/f),cell=cellH,gap=2;
 const sw=columns*cellW+(columns+1)*gap,sh=lines*cellH+(lines+1)*gap,sheet:AtlasPixels={width:sw,height:sh,rgba:new Uint8Array(sw*sh*4)};
 const bg=sheetBg.map(toByte);
 for(let i=0;i<sw*sh;i++)sheet.rgba.set([bg[0],bg[1],bg[2],255],4*i);
 images.forEach(({id,pixels},k)=>{
  const ox=gap+(k%columns)*(cellW+gap),oy=gap+Math.floor(k/columns)*(cellH+gap);
  for(let y=0;y<cellH;y++)for(let x=0;x<cellW;x++){
   const sum=[0,0,0,0];
   for(let v=0;v<f;v++)for(let u=0;u<f;u++){const q=4*((y*f+v)*W+x*f+u),a=pixels.rgba[q+3];for(let ch=0;ch<3;ch++)sum[ch]+=pixels.rgba[q+ch]*a;sum[3]+=a;}
   const a=sum[3]/(f*f*255),q=4*((oy+y)*sw+ox+x);
   for(let ch=0;ch<3;ch++)sheet.rgba[q+ch]=Math.round((sum[3]?sum[ch]/sum[3]:0)*a+bg[ch]*(1-a));
  }
  drawLabel(sheet,id,ox,oy,Math.min(cellW,cellH)>=192?2:1,cellW);
 });
 const transparent=o.background===undefined||o.background==='transparent';
 const report={...outcome({ok:true,checked:['rest-pose-render',...(auto.length?['auto-framing']:[]),...(transparent?['frame-coverage']:[])],
   unchecked:[
    {area:'pbr-shading',reason:'Lambert key light plus ambient on base color; roughness, metalness, environment light and shadows are not modeled.',enable:'Use capture with MESHMINT_CHROME for an engine-like PBR render.'},
    {area:'animation',reason:'Draws the rest pose only.',enable:'Use capture with a pose, or motion-preview, for clips.'},
    ...(transparent?[]:[{area:'frame-coverage',reason:'A solid background hides the alpha coverage that empty and cropped views are measured from.',enable:'Use a transparent background.'}])
   ] as Unchecked[],warnings}),
  renderer:'meshmint-cpu',triangles:scene.triangles,bounds:{min:rounded(b.min),max:rounded(b.max),size:rounded(b.size)},
  textures:scene.textures,size,...(W===H&&W===size?{}:{frame:[W,H]}),supersample:ss,background:o.background??'transparent',toon:toon||false,outline:!!o.outline,light:o.light?'world':'camera',
  views:rows,sheet:{file:'sheet.png',width:sw,height:sh,columns,rows:lines,cell,...(cellW===cellH?{}:{cellSize:[cellW,cellH]}),order:images.map(x=>x.id)}};
 return {views:images,sheet:{pixels:sheet,...(codec?.encode?{png:codec.encode(sheet)}:{})},report:report as Outcome&typeof report};
}

export type PreviewSetItem={id:string;glb:Uint8Array};
export type PreviewSetOptions={
 /** Pixels per thumbnail; default 96. */
 size?:number;
 /** One named view per thumbnail; default iso. */
 view?:PreviewView;
 /** shared (default): one scale for every thumbnail, so sizes compare; each: every item fills its cell. */
 frame?:'shared'|'each';
 /** Grid columns; default ceil(sqrt(n)). */
 columns?:number;
 margin?:number;supersample?:number;sheetBackground?:string;
 toon?:boolean|number;outline?:RasterOptions['outline'];
};
/**
 * One labeled grid of thumbnails, one per GLB, for looking at a set of assets at once. Every thumbnail uses the
 * same camera direction; with frame "shared" (the default) they also share one scale, so relative sizes read true.
 */
export function renderPreviewSet(items:readonly PreviewSetItem[],options:PreviewSetOptions={},codec?:Partial<BakeCodec>){
 const o=options,keys=['size','view','frame','columns','margin','supersample','sheetBackground','toon','outline'];
 if(!o||typeof o!=='object'||Array.isArray(o))return fail('$previewSet','Expected preview set options.');
 for(const k of Object.keys(o))if(!keys.includes(k))fail('$previewSet.'+k,'Unknown preview set option. Use '+keys.join(', ')+'.');
 if(!Array.isArray(items)||items.length<1||items.length>64)fail('$previewSet.items','Give 1–64 items.');
 const num=(v:unknown,path:string,lo:number,hi:number,whole=false)=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi&&(!whole||Number.isInteger(v))?v:fail(path,`Use a ${whole?'whole ':''}number from ${lo} through ${hi}.`);
 const size=num(o.size??96,'$previewSet.size',16,512,true),margin=num(o.margin??.06,'$previewSet.margin',0,.45),ss=num(o.supersample??2,'$previewSet.supersample',1,4,true);
 const view=o.view??'iso',frame=o.frame??'shared';
 if(!previewViews.includes(view))fail('$previewSet.view','Use one of '+previewViews.join(', ')+'.');
 if(frame!=='shared'&&frame!=='each')fail('$previewSet.frame','Use shared or each.');
 const columns=num(o.columns??Math.ceil(Math.sqrt(items.length)),'$previewSet.columns',1,64,true),lines=Math.ceil(items.length/columns);
 const toon=o.toon===undefined||o.toon===false?0:o.toon===true?3:num(o.toon,'$previewSet.toon',2,8,true);
 const sheetBg=hex(o.sheetBackground??'#59606b','$previewSet.sheetBackground').map(toByte);
 const dir=unit3(...directions[view]),warnings:OutcomeWarning[]=[];
 const read=items.map((item,i)=>{
  if(!item||typeof item.id!=='string'||!(item.glb instanceof Uint8Array))fail('$previewSet.items.'+i,'Expected {id, glb}.');
  return {id:item.id,scene:readRasterScene(item.glb,codec?.decode?{decode:codec.decode}:undefined)};
 });
 // A shared frame also puts every item's floor center at the same spot in its cell, so items stand on one baseline.
 const tallest=Math.max(...read.map(r=>r.scene.bounds.size[1]));
 const scenes=read.map(({id,scene})=>{
  const b=scene.bounds,{x,y}=cameraBasis(dir,[0,0,0]);
  const c=[(b.min[0]+b.max[0])/2,frame==='shared'?b.min[1]+tallest/2:(b.min[1]+b.max[1])/2,(b.min[2]+b.max[2])/2] as unknown as V3;
  let extent=0;
  for(const p of scene.prims)for(let j=0;j<p.pos.length;j+=3){
   const dx=p.pos[j]-c[0],dy=p.pos[j+1]-c[1],dz=p.pos[j+2]-c[2];
   extent=Math.max(extent,Math.abs(dx*x[0]+dy*x[1]+dz*x[2]),Math.abs(dx*y[0]+dy*y[1]+dz*y[2]));
  }
  return {id,scene,center:c,extent:extent||Math.max(1e-3,Math.hypot(...b.size)/2)};
 });
 const shared=Math.max(...scenes.map(s=>s.extent));
 const cell=size,gap=2,sw=columns*cell+(columns+1)*gap,sh=lines*cell+(lines+1)*gap;
 const sheet:AtlasPixels={width:sw,height:sh,rgba:new Uint8Array(sw*sh*4)};
 for(let i=0;i<sw*sh;i++)sheet.rgba.set([sheetBg[0],sheetBg[1],sheetBg[2],255],4*i);
 const rows=scenes.map(({id,scene,center,extent},k)=>{
  const orthoHeight=2*(frame==='shared'?shared:extent)/(1-2*margin),r=3*Math.max(1e-3,Math.hypot(...scene.bounds.size)/2);
  const camera:RasterCamera={position:[center[0]+dir[0]*r,center[1]+dir[1]*r,center[2]+dir[2]*r],target:center,orthoHeight};
  const {supersample:_s,...px}=rasterize(scene,camera,{width:size,height:size,supersample:ss,toon,outline:o.outline});
  warnings.push(...scene.warnings.map(w=>({...w,path:'$previewSet.items.'+k+(w.path.startsWith('$asset')?w.path.slice(6):'')})));
  const ox=gap+(k%columns)*(cell+gap),oy=gap+Math.floor(k/columns)*(cell+gap);
  let count=0;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const p=4*(y*size+x),a=px.rgba[p+3]/255,q=4*((oy+y)*sw+ox+x);
   if(px.rgba[p+3]>=128)count++;
   for(let ch=0;ch<3;ch++)sheet.rgba[q+ch]=Math.round(px.rgba[p+ch]*a+sheetBg[ch]*(1-a));
  }
  if(!count)warnings.push({code:'PREVIEW_EMPTY',path:'$previewSet.items.'+k,message:`Item ${id} shows nothing at this scale.`});
  drawLabel(sheet,id,ox,oy,1,cell);
  const b=scene.bounds;
  return {id,triangles:scene.triangles,bounds:{min:rounded(b.min),max:rounded(b.max),size:rounded(b.size)},pixelsPerMeter:+(size/orthoHeight).toFixed(4),foreground:{pixels:count}};
 });
 const report={...outcome({ok:true,checked:['rest-pose-render','set-framing'],
   unchecked:[{area:'pbr-shading',reason:'Lambert key light plus ambient on base color; roughness, metalness, environment light and shadows are not modeled.',enable:'Use capture with MESHMINT_CHROME for an engine-like PBR render.'},
    {area:'other-sides',reason:`Each thumbnail shows one ${view} view; the back and underside are not drawn.`,enable:'Preview single items with orbit 8.'}] as Unchecked[],warnings}),
  renderer:'meshmint-cpu',view,frame,size,supersample:ss,items:rows,
  sheet:{file:'sheet.png',width:sw,height:sh,columns,rows:lines,cell,order:rows.map(r=>r.id)}};
 return {sheet:{pixels:sheet,...(codec?.encode?{png:codec.encode(sheet)}:{})},report:report as Outcome&typeof report};
}
