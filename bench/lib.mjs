// Grading helpers. They read GLB bytes directly instead of reusing MeshMint's
// own readers, so a defect in the library cannot grade its own output as correct.
import {readFile,writeFile,mkdir,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import zlib from 'node:zlib';

export const SDK=new URL('..',import.meta.url).pathname.replace(/\/$/,'');
// Graders compile recipes with the SDK a run was prepared against (see useSdk), so a
// stale or newer repository build cannot change a run's grade.
let current=null;
export const useSdk=dir=>{current=dir||null;};
export const sdkDir=()=>current??SDK;
export const sdk=()=>import(sdkDir()+'/dist/index.js');
export const readJSON=async p=>JSON.parse(await readFile(p,'utf8'));
export const writeJSON=async (p,v)=>{await mkdir(join(p,'..'),{recursive:true});await writeFile(p,JSON.stringify(v,null,2)+'\n');};
export const exists=async p=>{try{await stat(p);return true;}catch{return false;}};
export const list=async p=>(await exists(p))?(await readdir(p)).sort():[];

/** One graded check. `pass` false with `detail` explaining what was measured. */
export const check=(id,pass,detail)=>({id,pass:!!pass,...(detail===undefined?{}:{detail})});

/** Build a recipe file; returns {asset} or {error}. */
export async function buildFile(path){
 let recipe;
 try{recipe=await readJSON(path);}catch(e){return {error:'Cannot read '+path+': '+e.message};}
 try{const {buildAsync}=await sdk();return {recipe,asset:await buildAsync(recipe)};}
 catch(e){return {recipe,error:e.message};}
}

/**
 * The delivered model as GLB bytes: the recipe built (CLI and MCP paths), or under `--via none` the
 * GLB file itself. Returns {glb, recipe?, asset?} or {error}.
 */
export async function delivered(dir,via,recipe,glb){
 if(via!=='none'){const r=await buildFile(join(dir,recipe));return r.error?r:{...r,glb:r.asset.glb};}
 try{return {glb:await readFile(join(dir,glb))};}catch(e){return {error:'Cannot read '+glb+': '+e.message};}
}

export const mul=(a,b)=>{const o=new Array(16).fill(0);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]*b[c*4+k];return o;};
export function local(n){
 if(n.matrix)return n.matrix;
 const [x,y,z,w]=n.rotation??[0,0,0,1],[sx,sy,sz]=n.scale??[1,1,1],[tx,ty,tz]=n.translation??[0,0,0];
 return [(1-2*(y*y+z*z))*sx,2*(x*y+z*w)*sx,2*(x*z-y*w)*sx,0,
  2*(x*y-z*w)*sy,(1-2*(x*x+z*z))*sy,2*(y*z+x*w)*sy,0,
  2*(x*z+y*w)*sz,2*(y*z-x*w)*sz,(1-2*(x*x+y*y))*sz,0,tx,ty,tz,1];
}
function parse(bytes){
 const b=Buffer.from(bytes);
 if(b.readUInt32LE(0)!==0x46546c67)throw Error('Not a GLB file.');
 const n=b.readUInt32LE(12),json=JSON.parse(b.toString('utf8',20,20+n));
 const binStart=20+n+8,bin=b.subarray(binStart,binStart+b.readUInt32LE(20+n));
 const width={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
 const read=(i,comps=width[json.accessors[i].type])=>{
  const a=json.accessors[i],v=json.bufferViews[a.bufferView],off=(v.byteOffset??0)+(a.byteOffset??0);
  const size={5121:1,5123:2,5125:4,5126:4}[a.componentType],stride=v.byteStride??size*comps,out=[];
  for(let k=0;k<a.count;k++)for(let c=0;c<comps;c++){
   const p=off+k*stride+c*size;
   out.push(a.componentType===5126?bin.readFloatLE(p):a.componentType===5125?bin.readUInt32LE(p):a.componentType===5123?bin.readUInt16LE(p):bin.readUInt8(p));
  }
  return out;
 };
 return {json,read};
}
/** The parsed JSON and an accessor reader (`read(index)` returns a flat array), for checks on attributes, skins and extras. */
export const glbParse=bytes=>parse(bytes);
/** Animation channels by clip, target node name and path, with their key times and values. */
export function glbAnimations(bytes){
 const {json,read}=parse(bytes);
 return Object.fromEntries((json.animations??[]).map(a=>[a.name,Object.fromEntries(a.channels.map(c=>{
  const s=a.samplers[c.sampler];
  return [json.nodes[c.target.node].name+'.'+c.target.path,{times:read(s.input),values:read(s.output),interpolation:s.interpolation??'LINEAR'}];
 }))]));
}
/** Parse a static GLB into world-space triangles tagged with their node name, plus its JSON. */
export function glbTriangles(bytes){
 const {json,read}=parse(bytes);
 const tris=[];
 const visit=(i,parent)=>{
  const node=json.nodes[i],m=mul(parent,local(node));
  if(node.extensions?.EXT_mesh_gpu_instancing)throw Error('GPU-instanced GLBs are not graded.');
  if(node.mesh!==undefined)for(const p of json.meshes[node.mesh].primitives){
   if((p.mode??4)!==4)throw Error('Only triangle lists are graded.');
   const pos=read(p.attributes.POSITION,3),ix=p.indices===undefined?pos.map((_,k)=>k).slice(0,pos.length/3):read(p.indices,1);
   const w=k=>{const x=pos[k*3],y=pos[k*3+1],z=pos[k*3+2];return [m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]];};
   for(let t=0;t<ix.length;t+=3)tris.push({node:node.name??String(i),material:p.material,v:[w(ix[t]),w(ix[t+1]),w(ix[t+2])]});
  }
  for(const c of node.children??[])visit(c,m);
 };
 for(const r of json.scenes[json.scene??0].nodes)visit(r,[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
 return {json,tris};
}
export function boundsOf(tris){
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const t of tris)for(const v of t.v)for(let k=0;k<3;k++){min[k]=Math.min(min[k],v[k]);max[k]=Math.max(max[k],v[k]);}
 return {min,max,size:max.map((x,k)=>x-min[k])};
}
/** Nearest hit distance along a ray (Möller–Trumbore, both faces), or Infinity. */
export function cast(tris,o,d){
 let best=Infinity,who;
 for(const t of tris){
  const [a,b,c]=t.v,e1=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],e2=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
  const p=[d[1]*e2[2]-d[2]*e2[1],d[2]*e2[0]-d[0]*e2[2],d[0]*e2[1]-d[1]*e2[0]],det=e1[0]*p[0]+e1[1]*p[1]+e1[2]*p[2];
  if(Math.abs(det)<1e-12)continue;
  const s=[o[0]-a[0],o[1]-a[1],o[2]-a[2]],u=(s[0]*p[0]+s[1]*p[1]+s[2]*p[2])/det;if(u<0||u>1)continue;
  const q=[s[1]*e1[2]-s[2]*e1[1],s[2]*e1[0]-s[0]*e1[2],s[0]*e1[1]-s[1]*e1[0]],v=(d[0]*q[0]+d[1]*q[1]+d[2]*q[2])/det;if(v<0||u+v>1)continue;
  const dist=(e2[0]*q[0]+e2[1]*q[1]+e2[2]*q[2])/det;if(dist>1e-9&&dist<best){best=dist;who=t;}
 }
 return {dist:best,node:who?.node};
}
/**
 * Orthographic coverage mask. `axis` is the view direction: 'z' looks along -Z from the front,
 * 'x' along -X from the right, 'y' down from above. `frame` is [minU,minV,maxU,maxV] in world meters.
 * `turn` first spins the asset about Y by that many degrees, for in-between views.
 */
export function silhouette(tris,axis,frame,px=96,turn=0){
 const [u,v,w]=axis==='z'?[0,1,2]:axis==='x'?[2,1,0]:[0,2,1],mask=new Uint8Array(px*px);
 const c=Math.cos(turn*Math.PI/180),s=Math.sin(turn*Math.PI/180),spin=q=>[c*q[0]+s*q[2],q[1],-s*q[0]+c*q[2]];
 for(const t of tris){
  const p=t.v.map(spin).map(q=>[(q[u]-frame[0])/(frame[2]-frame[0])*px,(q[v]-frame[1])/(frame[3]-frame[1])*px]);
  const area=(p[1][0]-p[0][0])*(p[2][1]-p[0][1])-(p[2][0]-p[0][0])*(p[1][1]-p[0][1]);if(Math.abs(area)<1e-12)continue;
  const x0=Math.max(0,Math.floor(Math.min(...p.map(q=>q[0])))),x1=Math.min(px-1,Math.ceil(Math.max(...p.map(q=>q[0]))));
  const y0=Math.max(0,Math.floor(Math.min(...p.map(q=>q[1])))),y1=Math.min(px-1,Math.ceil(Math.max(...p.map(q=>q[1]))));
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   const cx=x+.5,cy=y+.5,e=(a,b)=>((b[0]-a[0])*(cy-a[1])-(cx-a[0])*(b[1]-a[1]))/area;
   if(e(p[0],p[1])>=0&&e(p[1],p[2])>=0&&e(p[2],p[0])>=0)mask[y*px+x]=1;
  }
 }
 return mask;
}
export function iou(a,b){let i=0,u=0;for(let k=0;k<a.length;k++){i+=a[k]&b[k];u+=a[k]|b[k];}return u?i/u:1;}
/** Fraction of `reference` empty pixels that stay empty in `candidate` (negative space kept). */
export function openingsKept(reference,candidate){let n=0,k=0;for(let i=0;i<reference.length;i++)if(!reference[i]){n++;if(!candidate[i])k++;}return n?k/n:1;}
/** Per-node world geometry fingerprint, for "this must not change" checks. */
export function nodeGeometry(tris){
 const m=new Map();
 for(const t of tris){const l=m.get(t.node)??[];l.push(t.v.flat());m.set(t.node,l);}
 return m;
}
export function sameGeometry(a,b,tol=1e-4){
 if(!a||!b||a.length!==b.length)return false;
 return a.every((t,i)=>t.every((x,k)=>Math.abs(x-b[i][k])<=tol));
}

/** Every node of the active scene with its world matrix, name, extras and top-level root index. */
export function glbNodes(bytes){
 const {json}=parse(bytes),out=[];
 const visit=(i,parent,root,path)=>{
  const node=json.nodes[i],m=mul(parent,local(node)),p=path?path+'/'+(node.name??i):(node.name??String(i));
  out.push({index:i,name:node.name,path:p,root,matrix:m,position:[m[12],m[13],m[14]],rotation:node.rotation??[0,0,0,1],mesh:node.mesh,extras:node.extras,children:node.children??[]});
  for(const c of node.children??[])visit(c,m,root,p);
 };
 for(const r of json.scenes[json.scene??0].nodes)visit(r,[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],r,'');
 return out;
}
/**
 * Every primitive of the active scene with its node's name and world matrix, its material index, every
 * attribute's data (flat arrays by attribute name) and its indices (0..n-1 when it has none).
 */
export function glbPrimitives(bytes){
 const {json,read}=parse(bytes),prims=[];
 for(const n of glbNodes(bytes))if(n.mesh!==undefined)for(const p of json.meshes[n.mesh].primitives){
  const attr=Object.fromEntries(Object.entries(p.attributes).map(([k,i])=>[k,read(i)]));
  prims.push({node:n.name,matrix:n.matrix,material:p.material,mode:p.mode??4,attr,indices:p.indices===undefined?[...Array(attr.POSITION.length/3).keys()]:read(p.indices)});
 }
 return {json,prims};
}
/** World-space bounds of a box of `size` centered on a node with world matrix `m`. */
export function boxBounds(m,size){
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<8;i++){const p=[0,1,2].map(k=>(i>>k&1?0.5:-0.5)*size[k]),w=[0,1,2].map(r=>m[r]*p[0]+m[4+r]*p[1]+m[8+r]*p[2]+m[12+r]);
  for(let k=0;k<3;k++){min[k]=Math.min(min[k],w[k]);max[k]=Math.max(max[k],w[k]);}}
 return {min,max};
}
/** Triangles grouped by the top-level scene node they hang under (for multi-level files). */
export function glbTrianglesByRoot(bytes){
 const {json,read}=parse(bytes),groups=new Map();
 const visit=(i,parent,root)=>{
  const node=json.nodes[i],m=mul(parent,local(node));
  if(node.mesh!==undefined)for(const p of json.meshes[node.mesh].primitives){
   if((p.mode??4)!==4)throw Error('Only triangle lists are graded.');
   const pos=read(p.attributes.POSITION,3),ix=p.indices===undefined?pos.map((_,k)=>k).slice(0,pos.length/3):read(p.indices,1);
   const w=k=>{const x=pos[k*3],y=pos[k*3+1],z=pos[k*3+2];return [m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]];};
   const list=groups.get(root)??[];
   for(let t=0;t<ix.length;t+=3)list.push({node:node.name??String(i),material:p.material,v:[w(ix[t]),w(ix[t+1]),w(ix[t+2])]});
   groups.set(root,list);
  }
  for(const c of node.children??[])visit(c,m,root);
 };
 for(const r of json.scenes[json.scene??0].nodes)visit(r,[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],r);
 return {json,groups};
}

/**
 * A fixed orthographic sprite camera: `yaw` degrees around Y from the front (+Z) toward +X,
 * looking down `elevation` degrees, `ppm` pixels per meter, with world `origin` drawn at pixel `pivot`.
 * Returns a coverage mask (pixel centers inside a triangle) and, per pixel, the nearest triangle's node and its
 * depth toward the camera (-Infinity where empty).
 */
export function spriteView(tris,{width,height,yaw,elevation,ppm,pivot,origin=[0,0,0]}){
 const t=yaw*Math.PI/180,e=elevation*Math.PI/180;
 const back=[Math.sin(t)*Math.cos(e),Math.sin(e),Math.cos(t)*Math.cos(e)],right=[Math.cos(t),0,-Math.sin(t)];
 const up=[back[1]*right[2]-back[2]*right[1],back[2]*right[0]-back[0]*right[2],back[0]*right[1]-back[1]*right[0]];
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 const mask=new Uint8Array(width*height),depth=new Float64Array(width*height).fill(-Infinity),node=new Array(width*height);
 for(const tri of tris){
  const p=tri.v.map(q=>{const d=[q[0]-origin[0],q[1]-origin[1],q[2]-origin[2]];return [pivot[0]+dot(d,right)*ppm,pivot[1]-dot(d,up)*ppm,dot(d,back)];});
  const area=(p[1][0]-p[0][0])*(p[2][1]-p[0][1])-(p[2][0]-p[0][0])*(p[1][1]-p[0][1]);if(Math.abs(area)<1e-12)continue;
  const x0=Math.max(0,Math.floor(Math.min(p[0][0],p[1][0],p[2][0]))),x1=Math.min(width-1,Math.ceil(Math.max(p[0][0],p[1][0],p[2][0])));
  const y0=Math.max(0,Math.floor(Math.min(p[0][1],p[1][1],p[2][1]))),y1=Math.min(height-1,Math.ceil(Math.max(p[0][1],p[1][1],p[2][1])));
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   const cx=x+.5,cy=y+.5,e0=((p[2][0]-p[1][0])*(cy-p[1][1])-(cx-p[1][0])*(p[2][1]-p[1][1]))/area,
    e1=((p[0][0]-p[2][0])*(cy-p[2][1])-(cx-p[2][0])*(p[0][1]-p[2][1]))/area,e2=1-e0-e1;
   if(e0<0||e1<0||e2<0)continue;
   const k=y*width+x,z=e0*p[0][2]+e1*p[1][2]+e2*p[2][2];mask[k]=1;
   if(z>depth[k]){depth[k]=z;node[k]=tri.node;}
  }
 }
 return {mask,node,depth,width,height,extent(){let a=[width,height,-1,-1];for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(mask[y*width+x]){a[0]=Math.min(a[0],x);a[1]=Math.min(a[1],y);a[2]=Math.max(a[2],x);a[3]=Math.max(a[3],y);}return a;}};
}

/** Minimal PNG reader (8-bit gray, gray+alpha, RGB, RGBA or palette; not interlaced) to straight RGBA8. */
export function readPng(bytes){
 const b=Buffer.from(bytes);
 if(b.length<8||b.readUInt32BE(0)!==0x89504e47||b.readUInt32BE(4)!==0x0d0a1a0a)throw Error('Not a PNG file.');
 let o=8,w,h,depth,type,interlace,palette,trns;const idat=[];
 while(o+8<=b.length){
  const len=b.readUInt32BE(o),kind=b.toString('latin1',o+4,o+8),d=b.subarray(o+8,o+8+len);o+=12+len;
  if(kind==='IHDR'){w=d.readUInt32BE(0);h=d.readUInt32BE(4);depth=d[8];type=d[9];interlace=d[12];}
  else if(kind==='PLTE')palette=d;else if(kind==='tRNS')trns=d;else if(kind==='IDAT')idat.push(d);else if(kind==='IEND')break;
 }
 if(depth!==8||interlace!==0||![0,2,3,4,6].includes(type))throw Error('Only 8-bit, non-interlaced PNGs are graded (got depth '+depth+', type '+type+', interlace '+interlace+').');
 const ch={0:1,2:3,3:1,4:2,6:4}[type],stride=w*ch,raw=zlib.inflateSync(Buffer.concat(idat)),px=new Uint8Array(h*stride);
 for(let y=0;y<h;y++){
  const f=raw[y*(stride+1)],src=raw.subarray(y*(stride+1)+1,(y+1)*(stride+1)),row=y*stride;
  for(let x=0;x<stride;x++){
   const a=x>=ch?px[row+x-ch]:0,up=y?px[row-stride+x]:0,c=x>=ch&&y?px[row-stride+x-ch]:0;
   let v=src[x];
   if(f===1)v+=a;else if(f===2)v+=up;else if(f===3)v+=(a+up)>>1;
   else if(f===4){const p=a+up-c,pa=Math.abs(p-a),pb=Math.abs(p-up),pc=Math.abs(p-c);v+=pa<=pb&&pa<=pc?a:pb<=pc?up:c;}
   else if(f!==0)throw Error('Bad PNG filter '+f+'.');
   px[row+x]=v&255;
  }
 }
 const rgba=new Uint8Array(w*h*4);
 for(let i=0;i<w*h;i++){
  const s=px.subarray(i*ch,i*ch+ch),q=i*4;
  if(type===6)rgba.set(s,q);
  else if(type===2){rgba.set(s,q);rgba[q+3]=255;}
  else if(type===0){rgba[q]=rgba[q+1]=rgba[q+2]=s[0];rgba[q+3]=255;}
  else if(type===4){rgba[q]=rgba[q+1]=rgba[q+2]=s[0];rgba[q+3]=s[1];}
  else{const k=s[0];rgba.set(palette.subarray(k*3,k*3+3),q);rgba[q+3]=trns&&k<trns.length?trns[k]:255;}
 }
 return {width:w,height:h,rgba};
}
/** Hue in degrees (0–360) and saturation (0–1) of an sRGB triple. */
export function hueOf(r,g,b){
 const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;if(!d)return {hue:NaN,sat:0};
 const h=mx===r?((g-b)/d)%6:mx===g?(b-r)/d+2:(r-g)/d+4;
 return {hue:(h*60+360)%360,sat:mx?d/mx:0};
}
/** The capture camera (`position`, `target`, `orthoHeight`) for the same fixed view as `spriteView`. Used by reference solutions. */
export function spriteCamera(id,{width,height,yaw,elevation,ppm,pivot,origin=[0,0,0],distance=10}){
 const t=yaw*Math.PI/180,e=elevation*Math.PI/180,back=[Math.sin(t)*Math.cos(e),Math.sin(e),Math.cos(t)*Math.cos(e)],right=[Math.cos(t),0,-Math.sin(t)];
 const up=[back[1]*right[2]-back[2]*right[1],back[2]*right[0]-back[0]*right[2],back[0]*right[1]-back[1]*right[0]];
 const dx=(width/2-pivot[0])/ppm,dy=(pivot[1]-height/2)/ppm,target=origin.map((o,i)=>+(o+right[i]*dx+up[i]*dy).toFixed(9));
 return {id,target,position:target.map((v,i)=>+(v+back[i]*distance).toFixed(9)),orthoHeight:height/ppm,near:0.1,far:distance*3};
}
/** Build a hero-sculpt plan (as given, or with overrides) to GLB bytes. Graders use it only for the start state. */
export async function buildSculpt(plan,overrides={}){const {buildHeroSculptAsync}=await sdk();return (await buildHeroSculptAsync({...plan,...overrides})).glb;}
