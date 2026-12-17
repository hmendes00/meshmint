import type {Compiled,Mat,Mesh} from './compile.js';

type Bitmap={width:number;height:number;rgba:Uint8Array};
/** Caller provides a deterministic non-color-converting RGBA PNG codec. */
export type AtlasCodec={decode:(png:Uint8Array)=>Bitmap;encode:(rgba:Bitmap)=>Uint8Array};
const maps=['texture','orm','normal','emissiveMap'] as const;
type MapKey=typeof maps[number];
const slots=(m:Mesh)=>[...new Set(m.triangleMaterials??[m.material])];
const edge=8,limit=1024;
const linear=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const srgb=(v:number)=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
const rgb=(hex:string)=>[1,3,5].map(i=>linear(parseInt(hex.slice(i,i+2),16)/255));
const byte=(v:number)=>Math.max(0,Math.min(255,Math.round(v*255)));
const mod=(x:number,n:number)=>(x%n+n)%n;
const pow2=(x:number)=>2**Math.ceil(Math.log2(Math.max(2,x)));
type Tile={id:number;originU:number;originV:number;sn:number;tn:number;w:number;h:number;bitmaps:Partial<Record<MapKey,Bitmap>>};
type UV={material:number;u:(s:number)=>number;v:(t:number)=>number};

function UVvariant(m:Mesh,mapping:Map<number,UV>):Mesh{
 const position:number[]=[],normal:number[]=[],uv:number[]=[],uv2:number[]=[],tangents:number[]=[],indices:number[]=[],face:number[]=[],joint:number[]=[],weight:number[]=[];
 const remap=new Map<number,Map<number,number>>();
 for(let t=0;t<m.indices.length/3;t++){
  const old=m.triangleMaterials?.[t]??m.material,chart=mapping.get(old);
  face.push(chart?.material??old);
  let verts=remap.get(old);if(!verts){verts=new Map();remap.set(old,verts);}
  for(let k=0;k<3;k++){
   const i=m.indices[t*3+k];let j=verts.get(i);
   if(j===undefined){
    j=position.length/3;verts.set(i,j);
    position.push(...m.positions.subarray(i*3,i*3+3));normal.push(...m.normals.subarray(i*3,i*3+3));
    const u=m.uvs![i*2],v=m.uvs![i*2+1];uv.push(chart?chart.u(u):u,chart?chart.v(v):v);
    if(m.uvs2)uv2.push(...m.uvs2.subarray(i*2,i*2+2));
    if(m.tangents)tangents.push(...m.tangents.subarray(i*4,i*4+4));
    if(m.jointIndices&&m.jointWeights){joint.push(...m.jointIndices.subarray(i*4,i*4+4));weight.push(...m.jointWeights.subarray(i*4,i*4+4));}
   }
   indices.push(j);
  }
 }
 return {...m,positions:Float32Array.from(position),normals:Float32Array.from(normal),
  uvs:Float32Array.from(uv),compactUV:undefined,uvs2:m.uvs2?Float32Array.from(uv2):undefined,
  tangents:m.tangents?Float32Array.from(tangents):undefined,
  ...(m.jointIndices&&m.jointWeights?{jointIndices:Uint8Array.from(joint),jointWeights:Float32Array.from(weight)}:{}),
  indices:position.length/3>65535?Uint32Array.from(indices):Uint16Array.from(indices),
  material:face[0],triangleMaterials:new Set(face).size>1?Uint16Array.from(face):undefined};
}

function place(tiles:Tile[],width:number){
 let x=0,y=0,h=0;const placed:{tile:Tile;x:number;y:number}[]=[];
 for(const tile of tiles){
  if(tile.w>width)return;
  if(x+tile.w>width){y+=h;h=x=0;}
  if(y+tile.h>limit)return;
  placed.push({tile,x,y});x+=tile.w;h=Math.max(h,tile.h);
 }
 return {width,height:pow2(y+h),placed};
}

export function mappedAtlas(scene:Compiled,eligible:(node:number)=>boolean,codec:AtlasCodec){
 const candidate=new Set<number>(),ranges=new Map<number,[number,number,number,number]>(),badTangents=new Set<number>();
 const skips:Record<string,string>=Object.create(null);
 for(const [i,n] of scene.nodes.entries()){
  if(n.mesh===undefined||!eligible(i))continue;
  const m=scene.meshes[n.mesh];
  if(!m.uvs||m.compactUV)continue;
  candidate.add(n.mesh);
  for(let j=0;j<m.indices.length;j++){
   const id=m.triangleMaterials?.[Math.floor(j/3)]??m.material;
   if(!maps.some(k=>scene.materials[id][k]!==undefined))continue;
   const v=m.indices[j]*2,u=m.uvs[v],t=m.uvs[v+1],b=ranges.get(id)??[Infinity,Infinity,-Infinity,-Infinity];
   b[0]=Math.min(b[0],u);b[1]=Math.min(b[1],t);b[2]=Math.max(b[2],u);b[3]=Math.max(b[3],t);ranges.set(id,b);
   if(!m.tangents)badTangents.add(id);
  }
 }
 const cache=new Map<number,Bitmap>(),buckets=new Map<string,Tile[]>();
 for(const [id,b] of ranges){
  const m=scene.materials[id],skip=(message:string)=>{skips[m.name]=message;};
  if((m.alphaMode&&m.alphaMode!=='OPAQUE')||(m.opacity??1)!==1){skip('Alpha materials keep their original samplers and sorting.');continue;}
  if(m.normal!==undefined&&badTangents.has(id)){skip('A normal mapped mesh is missing explicit tangents.');continue;}
  const originU=Math.floor(b[0]),originV=Math.floor(b[1]),nx=Math.max(1,Math.ceil(b[2])-originU),ny=Math.max(1,Math.ceil(b[3])-originV);
  if(!b.every(v=>Number.isFinite(v)&&Math.abs(v)<=1024)){skip('UV origin is outside the supported repeat range.');continue;}
  let sn=0,tn=0,reason='';const bitmaps:Tile['bitmaps']={};
  for(const k of maps){
   const index=m[k];if(index===undefined)continue;
   const image=scene.images[index],dv=new DataView(image.bytes.buffer,image.bytes.byteOffset,image.bytes.byteLength);
   const w=dv.getUint32(16),h=dv.getUint32(20);
   if(image.nearest){reason='Nearest-filtered maps are not rebased.';break;}
   if(w*nx+2*edge>limit||h*ny+2*edge>limit){reason='UV repeats at original resolution exceed the 1024 px atlas.';break;}
   if(sn&&(sn!==w||tn!==h)){reason='Maps within one material must have the same pixel dimensions.';break;}
   sn=w;tn=h;
  }
  if(reason){skip(reason);continue;}
  for(const k of maps){
   const index=m[k];if(index===undefined)continue;
   try{
    let bmp=cache.get(index);
    if(!bmp){
     bmp=codec.decode(scene.images[index].bytes);
     if(bmp.width!==sn||bmp.height!==tn||!(bmp.rgba instanceof Uint8Array)||bmp.rgba.length!==sn*tn*4)throw Error('Invalid decoded dimensions.');
     cache.set(index,bmp);
    }
    bitmaps[k]=bmp;
   }catch(e){reason='PNG codec could not decode '+scene.images[index].name+': '+(e instanceof Error?e.message:String(e));break;}
  }
  if(reason){skip(reason);continue;}
  // Normal scale remains an exact shader factor. Never resample tangent frames.
  const key=[!!m.doubleSided,m.normal===undefined?'no-normal':m.normalScale??1].join(':');
  const bucket=buckets.get(key)??[];bucket.push({id,originU,originV,sn,tn,w:sn*nx+edge*2,h:tn*ny+edge*2,bitmaps});buckets.set(key,bucket);
 }
 const images=[...scene.images],materials=[...scene.materials],mapping=new Map<number,UV>();
 const report={limit,gutter:edge,atlases:[] as {size:[number,number];materials:string[];channels:MapKey[]}[],skipped:skips,atlasMeshes:0};
 for(const group of buckets.values()){
  const ordered=[...group].sort((a,b)=>b.h-a.h||b.w-a.w||a.id-b.id);
  while(ordered.length){
   const pool:Tile[]=[];
   let best:ReturnType<typeof place>;
   for(let i=0;i<ordered.length;){
    const trial=[...pool,ordered[i]],attempts=[];
    for(let w=pow2(Math.max(...trial.map(t=>t.w)));w<=limit;w*=2){const attempt=place(trial,w);if(attempt)attempts.push(attempt);}
    const attempt=attempts.sort((a,b)=>a.width*a.height-b.width*b.height||Math.max(a.width,a.height)-Math.max(b.width,b.height)||a.width-b.width)[0];
    if(attempt){best=attempt;pool.push(ordered.splice(i,1)[0]);}else i++;
   }
   if(!best||pool.length<2){
    for(const t of pool)skips[scene.materials[t.id].name]='No second compatible mapped material fit in the bounded atlas.';
    if(!pool.length)throw Error('No tile fits its atlas bounds.');
    continue;
   }
   const {width,height,placed}=best;
   const groupIndex=report.atlases.length,material=materials.length;
   let name='MeshMint mapped atlas '+groupIndex;while(materials.some(m=>m.name===name))name+='-';
   const first=scene.materials[pool[0].id];
   const consolidated:Mat={name,color:'#ffffff',roughness:1,metallic:1,...(first.normal!==undefined?{normalScale:first.normalScale??1}:{}),...(first.doubleSided?{doubleSided:true}:{})};
   const channels:MapKey[]=['texture','orm',...(first.normal!==undefined?['normal' as const]:[]),...(pool.some(t=>{const m=scene.materials[t.id];return m.emissive!==undefined||m.emissiveMap!==undefined;})?['emissiveMap' as const]:[])];
   for(const k of channels){
    const rgba=new Uint8Array(width*height*4);
    for(const {tile,x,y} of placed){
     const m=scene.materials[tile.id],bmp=tile.bitmaps[k],base=rgb(m.color),emissive=rgb(m.emissive??(m.emissiveMap===undefined?'#000000':'#ffffff'));
     // Copy integer repeats and periodic 8-pixel gutters without scaling/flipping tiles.
     for(let ty=0;ty<tile.h;ty++)for(let tx=0;tx<tile.w;tx++){
      const src=4*(mod(ty-edge,tile.tn)*tile.sn+mod(tx-edge,tile.sn)),q=4*((y+ty)*width+x+tx),p=bmp?.rgba;
      if(k==='texture'||k==='emissiveMap'){
       const factor=k==='texture'?base:emissive;
       for(let c=0;c<3;c++)rgba[q+c]=byte(srgb(factor[c]*(p?linear(p[src+c]/255):1)));
      }else if(k==='orm'){
       rgba[q]=p?byte(1+(m.occlusionStrength??1)*(p[src]/255-1)):255;
       rgba[q+1]=byte(m.roughness*(p?p[src+1]/255:1));
       rgba[q+2]=byte(m.metallic*(p?p[src+2]/255:1));
      }else if(p){rgba.set(p.subarray(src,src+3),q);}
      rgba[q+3]=255;
     }
    }
    const bytes=codec.encode({width,height,rgba});
    if(!(bytes instanceof Uint8Array)||bytes.length<45||![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((v,i)=>v===bytes[i]))throw Error('Atlas codec did not encode PNG.');
    const dv=new DataView(bytes.buffer,bytes.byteOffset);if(dv.getUint32(16)!==width||dv.getUint32(20)!==height)throw Error('Atlas codec returned the wrong PNG dimensions.');
    consolidated[k]=images.push({name:name+' '+k,bytes})-1;
   }
   for(const {tile,x,y} of placed)mapping.set(tile.id,{material,
    u:s=>(x+edge+(s-tile.originU)*tile.sn)/width,
    v:t=>(y+edge+(t-tile.originV)*tile.tn)/height});
   materials.push(consolidated);
   report.atlases.push({size:[width,height],materials:pool.map(t=>scene.materials[t.id].name),channels});
  }
 }
 if(!mapping.size)return {scene,report};
 const variants=[...scene.meshes],variant=new Map<number,number>();
 const nodes=scene.nodes.map((n,i)=>{
  if(n.mesh===undefined||!eligible(i)||!candidate.has(n.mesh)||!slots(scene.meshes[n.mesh]).some(id=>mapping.has(id)))return n;
  let mesh=variant.get(n.mesh);
  if(mesh===undefined){mesh=variants.push(UVvariant(scene.meshes[n.mesh],mapping))-1;variant.set(n.mesh,mesh);report.atlasMeshes++;}
  return {...n,mesh};
 });
 const usedMeshes=[...new Set(nodes.flatMap(n=>n.mesh===undefined?[]:[n.mesh]))].sort((a,b)=>a-b);
 const usedMat=[...new Set(usedMeshes.flatMap(i=>slots(variants[i])))].sort((a,b)=>a-b);
 const usedImages=[...new Set(usedMat.flatMap(i=>maps.flatMap(k=>materials[i][k]===undefined?[]:[materials[i][k]!])) )].sort((a,b)=>a-b);
 const index=(values:number[])=>new Map(values.map((x,i)=>[x,i]));
 const mi=index(usedMeshes),ma=index(usedMat),im=index(usedImages);
 return {report,scene:{...scene,nodes:nodes.map(n=>n.mesh===undefined?n:{...n,mesh:mi.get(n.mesh)!}),
  meshes:usedMeshes.map(i=>{const m=variants[i];return {...m,material:ma.get(m.triangleMaterials?.[0]??m.material)!,triangleMaterials:m.triangleMaterials?.map(v=>ma.get(v)!)};}),
  materials:usedMat.map(i=>{const m={...materials[i]};for(const k of maps)if(m[k]!==undefined)m[k]=im.get(m[k]!);return m;}),
  images:usedImages.map(i=>images[i])}};
}
