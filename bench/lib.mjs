// Grading helpers. They read GLB bytes directly instead of reusing MeshMint's
// own readers, so a defect in the library cannot grade its own output as correct.
import {readFile,writeFile,mkdir,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';

export const SDK=new URL('..',import.meta.url).pathname.replace(/\/$/,'');
export const sdk=()=>import(SDK+'/dist/index.js');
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

const mul=(a,b)=>{const o=new Array(16).fill(0);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)o[c*4+r]+=a[k*4+r]*b[c*4+k];return o;};
function local(n){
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
 const width={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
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
