// The no-MeshMint path (`prepare --via none`). Three parts, none of them shown to the agent:
// - start files: each task's start recipe built once, at prepare time, into a plain GLB with no
//   trace of the tool that made it (the agent gets engine files, never a recipe);
// - small GLB and PNG writers the no-MeshMint reference solutions use, standing in for what an
//   agent would do with general packages (@gltf-transform/core, three, pngjs);
// - the transcript audit that flags a no-MeshMint run that touched MeshMint anyway.
import zlib from 'node:zlib';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {sdk,readJSON,exists,list} from './lib.mjs';

export function readGlb(bytes){
 const b=Buffer.from(bytes),n=b.readUInt32LE(12),o=20+n;
 return {json:JSON.parse(b.toString('utf8',20,o)),bin:o+8<=b.length?Buffer.from(b.subarray(o+8,o+8+b.readUInt32LE(o))):Buffer.alloc(0)};
}
export function writeGlb({json,bin=Buffer.alloc(0)}){
 const pad=(x,c)=>Buffer.concat([x,Buffer.alloc((4-x.length%4)%4,c)]),data=pad(bin,0);
 if(data.length)json.buffers=[{byteLength:data.length}];else delete json.buffers;
 const chunk=(type,d)=>{const h=Buffer.alloc(8);h.writeUInt32LE(d.length);h.writeUInt32LE(type,4);return Buffer.concat([h,d]);};
 const body=Buffer.concat([chunk(0x4e4f534a,pad(Buffer.from(JSON.stringify(json)),0x20)),...(data.length?[chunk(0x004e4942,data)]:[])]),head=Buffer.alloc(12);
 head.writeUInt32LE(0x46546c67);head.writeUInt32LE(2,4);head.writeUInt32LE(12+body.length,8);
 return Buffer.concat([head,body]);
}
/** sRGB hex to the linear factors glTF stores in baseColorFactor. */
export const linear=hex=>[1,3,5].map(i=>{const c=parseInt(hex.slice(i,i+2),16)/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;});

/**
 * A GLB from world-space triangles. `roots` are scene nodes {name, tris?:[[a,b,c],...], material?, children?};
 * `materials` are glTF material objects. Non-indexed positions only: enough for any engine importer.
 */
export function glbFrom(roots,materials,scene='Scene'){
 const json={asset:{version:'2.0'},scene:0,scenes:[{name:scene}],nodes:[],meshes:[],materials,accessors:[],bufferViews:[]},chunks=[];let size=0;
 const add=n=>{
  const i=json.nodes.push({name:n.name})-1;
  if(n.tris?.length){
   const p=new Float32Array(n.tris.flat(2)),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
   p.forEach((x,k)=>{min[k%3]=Math.min(min[k%3],x);max[k%3]=Math.max(max[k%3],x);});
   json.bufferViews.push({buffer:0,byteOffset:size,byteLength:p.byteLength,target:34962});chunks.push(Buffer.from(p.buffer));size+=p.byteLength;
   json.accessors.push({bufferView:json.bufferViews.length-1,componentType:5126,count:p.length/3,type:'VEC3',min,max});
   json.nodes[i].mesh=json.meshes.push({primitives:[{attributes:{POSITION:json.accessors.length-1},material:n.material}]})-1;
  }
  if(n.children?.length)json.nodes[i].children=n.children.map(add);
  return i;
 };
 json.scenes[0].nodes=roots.map(add);
 return writeGlb({json,bin:Buffer.concat(chunks)});
}
export const box=([sx,sy,sz],[cx,cy,cz]=[0,0,0])=>{const v=i=>[cx+(i&1?sx:-sx)/2,cy+(i&2?sy:-sy)/2,cz+(i&4?sz:-sz)/2];
 return [[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5]].flatMap(([a,b,c,d])=>[[v(a),v(b),v(c)],[v(a),v(c),v(d)]]);};
/** A surface of revolution around the vertical axis through `at`: profile [[radius,y],...] bottom to top. */
export function lathe(profile,sides,at=[0,0,0],phase=0){
 const tris=[],p=(r,y,k)=>{const a=(phase+k*360/sides)*Math.PI/180;return [at[0]+r*Math.sin(a),at[1]+y,at[2]+r*Math.cos(a)];};
 for(let i=0;i+1<profile.length;i++){const [r0,y0]=profile[i],[r1,y1]=profile[i+1];
  for(let k=0;k<sides;k++){const a=p(r0,y0,k),b=p(r0,y0,k+1),c=p(r1,y1,k+1),d=p(r1,y1,k);
   if(r0>1e-9)tris.push([a,b,c]);if(r1>1e-9)tris.push([a,c,d]);}}
 return tris;
}
/** The profile of round geometry around the vertical axis through (cx, cz): its distinct (radius, height) pairs, bottom to top. */
export function profileOf(tris,[cx,cz]=[0,0]){
 const seen=new Map();
 for(const t of tris)for(const [x,y,z] of t.v){const q=[+Math.hypot(x-cx,z-cz).toFixed(4),+y.toFixed(4)];seen.set(q.join(),q);}
 const left=[...seen.values()].sort((a,b)=>a[1]-b[1]||a[0]-b[0]),out=[left.shift()];
 // Points at one height go nearest-first from the previous point, so steps and caps keep their order.
 while(left.length){const y=left[0][1],same=left.filter(q=>Math.abs(q[1]-y)<1e-4),prev=out.at(-1);
  same.sort((a,b)=>Math.abs(a[0]-prev[0])-Math.abs(b[0]-prev[0]));out.push(...same);left.splice(0,same.length);}
 return out;
}
/**
 * Flat-colored orthographic render at a fixed sprite camera: `yaw` degrees around Y from the front (+Z)
 * toward +X, looking down `elevation` degrees, `ppm` pixels per meter, the origin at pixel `pivot`.
 * Returns RGBA (alpha 255 where covered) and, per pixel, the nearest triangle's node name.
 */
export function drawOrtho(tris,{width,height,yaw,elevation,ppm,pivot},colorOf){
 const t=yaw*Math.PI/180,e=elevation*Math.PI/180,f=[Math.sin(t)*Math.cos(e),Math.sin(e),Math.cos(t)*Math.cos(e)],r=[Math.cos(t),0,-Math.sin(t)];
 const u=[f[1]*r[2]-f[2]*r[1],f[2]*r[0]-f[0]*r[2],f[0]*r[1]-f[1]*r[0]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 const rgba=new Uint8Array(width*height*4),depth=new Float64Array(width*height).fill(-Infinity),node=new Array(width*height);
 for(const tri of tris){
  const [a,b,c]=tri.v.map(q=>[pivot[0]+dot(q,r)*ppm,pivot[1]-dot(q,u)*ppm,dot(q,f)]),area=(b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);
  if(Math.abs(area)<1e-12)continue;
  for(let y=Math.max(0,Math.floor(Math.min(a[1],b[1],c[1])));y<=Math.min(height-1,Math.ceil(Math.max(a[1],b[1],c[1])));y++)
   for(let x=Math.max(0,Math.floor(Math.min(a[0],b[0],c[0])));x<=Math.min(width-1,Math.ceil(Math.max(a[0],b[0],c[0])));x++){
    const px=x+.5,py=y+.5,w0=((c[0]-b[0])*(py-b[1])-(px-b[0])*(c[1]-b[1]))/area,w1=((a[0]-c[0])*(py-c[1])-(px-c[0])*(a[1]-c[1]))/area,w2=1-w0-w1;
    const k=y*width+x,d=w0*a[2]+w1*b[2]+w2*c[2];
    if(w0>=0&&w1>=0&&w2>=0&&d>depth[k]){depth[k]=d;node[k]=tri.node;rgba.set([...colorOf(tri),255],k*4);}
   }
 }
 return {rgba,node};
}
/** A triangle's base color as sRGB bytes, for flat (unlit) sprites. */
export const baseColor=json=>tri=>(json.materials?.[tri.material]?.pbrMetallicRoughness?.baseColorFactor??[1,1,1]).slice(0,3)
 .map(c=>Math.round(255*(c<=0.0031308?c*12.92:1.055*c**(1/2.4)-0.055)));
/** Minimal RGBA8 PNG writer. */
export function encodePng({width,height,rgba}){
 const crcTable=[...Array(256)].map((_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
 const crc=b=>{let c=~0;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (~c)>>>0;};
 const chunk=(type,d)=>{const t=Buffer.from(type,'latin1'),o=Buffer.alloc(12+d.length);o.writeUInt32BE(d.length);t.copy(o,4);Buffer.from(d).copy(o,8);o.writeUInt32BE(crc(Buffer.concat([t,d])),8+d.length);return o;};
 const raw=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)Buffer.from(rgba.buffer,rgba.byteOffset+y*width*4,width*4).copy(raw,y*(width*4+1)+1);
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(height,4);ihdr.set([8,6,0,0,0],8);
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

/**
 * Build a start recipe into the GLB the agent gets: the tool's name and its extras namespace are
 * removed (socket and collider nodes keep their data as plain `extras`), so nothing in the files
 * points the agent at MeshMint. Prepare-time only; the agent never runs this.
 */
export async function startGlb(recipe,out){
 const {buildAsync}=await sdk(),g=readGlb((await buildAsync(await readJSON(recipe))).glb);
 g.json.asset={version:'2.0'};
 for(const list of Object.values(g.json))if(Array.isArray(list))for(const x of list)if(x?.extras?.meshmint){x.extras={...x.extras,...x.extras.meshmint};delete x.extras.meshmint;}
 if(/meshmint/i.test(JSON.stringify(g.json)))throw Error('A start file for --via none still names MeshMint: '+recipe);
 await mkdir(join(out,'..'),{recursive:true});await writeFile(out,writeGlb(g));
}

/**
 * Flag every tool call (and tool result) in a no-MeshMint run's transcript that touches MeshMint:
 * its name, its package, its SDK folder or any MCP server. The run directory's own path is masked first, so a run kept
 * under a folder named after the tool is not flagged for that alone.
 */
export const TOUCH=/meshmint|mesh-mint|mcp__/i;
export async function auditTask(dir,mask=[]){
 const file=join(dir,'agent-stream.jsonl');if(!await exists(file))return {transcript:false,hits:[]};
 const hits=[],clean=s=>mask.reduce((t,m)=>m?t.split(m).join('<run>'):t,s);
 for(const line of (await readFile(file,'utf8')).split('\n')){
  let e;try{e=JSON.parse(line);}catch{continue;}
  for(const b of Array.isArray(e.message?.content)?e.message.content:[]){
   const text=b.type==='tool_use'?b.name+' '+JSON.stringify(b.input):b.type==='tool_result'?JSON.stringify(b.content):undefined;
   if(text===undefined)continue;
   const t=clean(text),m=t.match(TOUCH);
   if(m)hits.push({kind:b.type==='tool_use'?'call':'result',...(b.name?{tool:b.name}:{}),excerpt:t.slice(Math.max(0,m.index-80),m.index+80)});
  }
 }
 return {transcript:true,hits};
}
/** Audit every no-MeshMint task under the given run directories. */
export async function audit(roots){
 const out=[];
 for(const root of [roots].flat()){
  let run={};try{run=await readJSON(join(root,'bench-run.json'));}catch{}
  for(const t of await list(root))if(run.tasks?.[t]==='none')out.push({run:root,task:t,...await auditTask(join(root,t),[join(root,t),root])});
 }
 return {ok:out.every(r=>!r.hits.length),tasks:out};
}
