import type {AtlasPixels} from './atlas.js';
import {RecipeError,tangentData,type Mat,type Mesh} from './compile.js';
import {dot,cross,times,unit,minus,plus} from './geometry.js';
import {makeGLB} from './glb.js';
import type {Recipe,V2,V3} from './types.js';
import {prepareUnwrap,type UnwrapOptions} from './unwrap.js';
import {outcome} from './outcome.js';

export type BakeCodec={decode:(bytes:Uint8Array)=>AtlasPixels;encode:(pixels:AtlasPixels)=>Uint8Array};
type Kind='base'|'normal'|'orm'|'emissive';
const keys:Kind[]=['base','normal','orm','emissive'];
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'BAKE',path,message,severity:'error'}]);};
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
const linear=(x:number)=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const srgb=(x:number)=>x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055;
const rgb=(hex:string):V3=>[1,3,5].map(i=>linear(parseInt(hex.slice(i,i+2),16)/255)) as unknown as V3;
export const byte=(x:number)=>Math.round(255*clamp(x));
const tex=(im:AtlasPixels|undefined,u:number,v:number,colors:boolean,fallback:V3):V3=>{
 if(!im)return fallback;
 const x=(u-Math.floor(u))*im.width-.5,y=(v-Math.floor(v))*im.height-.5,x0=Math.floor(x),y0=Math.floor(y),dx=x-x0,dy=y-y0;
 const sample=(i:number,j:number,k:number)=>{
  const f=im.rgba[4*((j+im.height)%im.height*im.width+(i+im.width)%im.width)+k]/255;
  return colors?linear(f):f;
 };
 return [0,1,2].map(k=>(sample(x0,y0,k)*(1-dx)+sample(x0+1,y0,k)*dx)*(1-dy)+
  (sample(x0,y0+1,k)*(1-dx)+sample(x0+1,y0+1,k)*dx)*dy) as unknown as V3;
};
export function normalBasis(n:V3,t:V3,w:number){
 let x=minus(t,times(n,dot(t,n)));
 if(Math.hypot(...x)<1e-10)x=cross(Math.abs(n[1])<.9?[0,1,0]:[1,0,0],n);
 x=unit(x);return [x,times(cross(n,x),w<0?-1:1),n] as const;
}
const rim=(a:V2,b:V2,c:V2)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function raster(m:Mesh,size:number,visit:(p:number,tri:number,idx:readonly number[],weights:V3)=>void){
 const uv=m.uvs2!;
 let n=0;
 for(let j=0;j<m.indices.length;j+=3){
  const ids=Array.from(m.indices.subarray(j,j+3));
  const [a,b,c]=ids.map(i=>[uv[2*i]*size,uv[2*i+1]*size] as V2),det=rim(a,b,c);
  const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0])-.5)),x1=Math.min(size-1,Math.floor(Math.max(a[0],b[0],c[0])-.5));
  const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1])-.5)),y1=Math.min(size-1,Math.floor(Math.max(a[1],b[1],c[1])-.5));
  let wrote=false;
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   const w=rim(b,c,[x+.5,y+.5])/det,u=rim(c,a,[x+.5,y+.5])/det,v=1-w-u;
   if(Math.min(w,u,v)<-1e-8)continue;
   wrote=true;visit(y*size+x,j/3,ids,[w,u,v]);
  }
  if(!wrote)n++;
 }
 return n;
}
export const interp=(data:ArrayLike<number>,ids:readonly number[],w:V3,channel:number,stride:number)=>data[ids[0]*stride+channel]*w[0]+data[ids[1]*stride+channel]*w[1]+data[ids[2]*stride+channel]*w[2];
export function interp3(data:ArrayLike<number>,ids:readonly number[],w:V3,stride:number):V3{
 return [interp(data,ids,w,0,stride),interp(data,ids,w,1,stride),interp(data,ids,w,2,stride)];
}
function dilate(owners:Uint8Array,size:number,distance:number,maps:AtlasPixels[]){
 const queue=new Int32Array(owners.length),seed=new Int32Array(owners.length);let end=0;
 for(let i=0;i<owners.length;i++)if(owners[i]){queue[end++]=i;seed[i]=i;}
 const interior=end;let head=0;
 for(let ring=0;ring<distance&&head<end;ring++){
  const stop=end;
  while(head<stop){
   const i=queue[head++],x=i%size,y=(i/size)|0,from=seed[i];
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    if(x+dx<0||x+dx>=size||y+dy<0||y+dy>=size)continue;
    const j=i+dy*size+dx;if(owners[j])continue;
    owners[j]=2;seed[j]=from;queue[end++]=j;
    for(const im of maps)im.rgba.set(im.rgba.subarray(4*from,4*from+4),4*j);
   }
  }
 }
 return {interiorPixels:interior,gutterPixels:end-interior};
}
function makeImages(size:number):Record<Kind,AtlasPixels>{
 const pixels=()=>({width:size,height:size,rgba:new Uint8Array(size*size*4)});
 const maps={base:pixels(),normal:pixels(),orm:pixels(),emissive:pixels()};
 const neutral:Record<Kind,V3>={base:[0,0,0],normal:[128,128,255],orm:[255,255,0],emissive:[0,0,0]};
 for(const k of keys){
  const a=maps[k].rgba,[r,g,b]=neutral[k];
  for(let i=0;i<a.length;i+=4){a[i]=r;a[i+1]=g;a[i+2]=b;a[i+3]=255;}
 }
 return maps;
}

/** Transfer existing opaque material detail across a fresh shared UV atlas. The source geometry is not changed. */
export async function bakeMaterials(recipe:Recipe,options:UnwrapOptions,codec:BakeCodec){
 return bakePrepared(await prepareUnwrap(recipe,options),codec);
}
export type ProjectionSample={pixel:number;meshId:number;mesh:Mesh;indices:readonly number[];weights:V3;tangents:Float32Array};
export type PreparedUnwrap=Awaited<ReturnType<typeof prepareUnwrap>>;
export function bakePrepared(prepared:PreparedUnwrap,codec:BakeCodec,override?:(sample:ProjectionSample)=>V3|undefined){
 return packBake(bakeTexels(prepared,codec,override),codec);
}
/** Rasterize every map into the prepared atlas and dilate the gutters (owner: 1 texel, 2 gutter); no PNG encoding yet. */
export function bakeTexels(prepared:PreparedUnwrap,codec:BakeCodec,override?:(sample:ProjectionSample)=>V3|undefined){
 if(!codec||typeof codec.decode!=='function'||typeof codec.encode!=='function')return fail('$bake.codec','Pass PNG decode and encode callbacks.');
 const {scene,meshIDs,report:uvReport}=prepared;
 const maps=makeImages(uvReport.resolution),size=uvReport.resolution;
 // No encoder should allocate unbounded RGBA buffers.
 const owner=new Uint8Array(size*size),decoded=new Map<number,AtlasPixels>();let sourceBytes=0;
 const get=(index:number|undefined)=>{
  if(index===undefined)return;
  const seen=decoded.get(index);if(seen)return seen;
  let bitmap:AtlasPixels;
  try{bitmap=codec.decode(scene.images[index].bytes);}
  catch(e){return fail('$bake.images.'+scene.images[index].name,'Could not decode source PNG: '+(e instanceof Error?e.message:String(e)));}
  if(!bitmap||!Number.isInteger(bitmap.width)||!Number.isInteger(bitmap.height)||bitmap.width<2||bitmap.height<2||bitmap.width>4096||bitmap.height>4096||
   !(bitmap.rgba instanceof Uint8Array)||bitmap.rgba.length!==bitmap.width*bitmap.height*4)
    return fail('$bake.images.'+scene.images[index].name,'Decoder returned invalid RGBA pixels.');
  sourceBytes+=bitmap.rgba.byteLength;
  if(sourceBytes>128*1024*1024)return fail('$bake.images','Decoded source images exceed 128 MiB. Bake smaller part groups.');
  decoded.set(index,bitmap);return bitmap;
 };
 const write=(k:Kind,i:number,v:V3,convert=false)=>{
  const r=maps[k].rgba, f=convert?srgb:(x:number)=>x;
  r[i*4]=byte(f(v[0]));r[i*4+1]=byte(f(v[1]));r[i*4+2]=byte(f(v[2]));
 };
 const palette=new Set(meshIDs.flatMap(id=>{
  const m=scene.meshes[id];return m.triangleMaterials?[...new Set(m.triangleMaterials)]:[m.material];
 }));
 const styles=[...palette].map(i=>scene.materials[i]);
 if(styles.some(m=>(m.alphaMode&&m.alphaMode!=='OPAQUE')||(m.opacity??1)!==1))
  return fail('$bake.parts','Bake supports opaque parts. Exclude masked or transparent materials.');
 if(styles.some(m=>!!m.doubleSided!==!!styles[0].doubleSided))
  return fail('$bake.parts','Split single-sided and double-sided materials into separate bake jobs.');
 const lookup=new Map([...palette].map(i=>{
  const m=scene.materials[i];
  return [i,{m,albedo:rgb(m.color),emission:rgb(m.emissive??(m.emissiveMap===undefined?'#000000':'#ffffff')),
   base:get(m.texture),orm:get(m.orm),normal:get(m.normal),emissive:get(m.emissiveMap)}];
 }));
 const meshset=new Set(meshIDs),bakedMat=scene.materials.length;
 let skippedTriangles=0;
 const meshes=scene.meshes.map((m,id):Mesh=>{
  if(!meshset.has(id))return m;
  const dest=m.uvs2!,tangent=tangentData(Array.from(m.positions),Array.from(dest),Array.from(m.normals),Array.from(m.indices));
  skippedTriangles+=raster(m,size,(p,tri,ids,w)=>{
   if(owner[p])return;
   owner[p]=1;
   const f=lookup.get(m.triangleMaterials?.[tri]??m.material)!;
   const u=interp(m.uvs!,ids,w,0,2),v=interp(m.uvs!,ids,w,1,2);
   const base=tex(f.base,u,v,true,[1,1,1]),orm=tex(f.orm,u,v,false,[1,1,1]),em=tex(f.emissive,u,v,true,[1,1,1]);
   write('base',p,[base[0]*f.albedo[0],base[1]*f.albedo[1],base[2]*f.albedo[2]],true);
   write('orm',p,[1+(orm[0]-1)*(f.m.occlusionStrength??1),orm[1]*f.m.roughness,orm[2]*f.m.metallic]);
   write('emissive',p,[em[0]*f.emission[0],em[1]*f.emission[1],em[2]*f.emission[2]],true);
   if(override){
    const projected=override({pixel:p,meshId:id,mesh:m,indices:ids,weights:w,tangents:tangent});
    if(projected)write('normal',p,[.5+.5*projected[0],.5+.5*projected[1],.5+.5*projected[2]]);
   }else if(f.normal&&m.tangents){
    const n=unit(interp3(m.normals,ids,w,3)),srcBasis=normalBasis(n,interp3(m.tangents,ids,w,4),interp(m.tangents,ids,w,3,4)),
     dstBasis=normalBasis(n,interp3(tangent,ids,w,4),interp(tangent,ids,w,3,4));
    const map=tex(f.normal,u,v,false,[.5,.5,1]),s=f.m.normalScale??1;
    const dir=plus(plus(times(srcBasis[0],(2*map[0]-1)*s),times(srcBasis[1],(2*map[1]-1)*s)),times(n,2*map[2]-1));
    const q=Math.hypot(...dir)>1e-10?unit(dir):n;
    write('normal',p,[.5+.5*dot(q,dstBasis[0]),.5+.5*dot(q,dstBasis[1]),.5+.5*dot(q,n)]);
   }
  });
  const {triangleMaterials:_t,uvs2:_u,topology:_top,...rest}=m; // GLB face primitive spans no longer describe the original material split.
  return {...rest,material:bakedMat,tangents:tangent,uvs:dest};
 });
 const coverage=dilate(owner,size,uvReport.padding,keys.map(k=>maps[k]));
 if(!coverage.interiorPixels)return fail('$bake.resolution','No texels cover the selected mesh. Increase the atlas resolution.');
 return {scene,meshes,maps,owner,coverage,skippedTriangles,styles,uvReport};
}
/** Encode one baked map, holding every codec to the same PNG size and header contract. */
export function encodeMap(codec:BakeCodec,k:Kind,image:AtlasPixels){
 const png=codec.encode(image),size=image.width;if(!(png instanceof Uint8Array)||png.length<45||png.length>2097152||
  ![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((n,i)=>png[i]===n)||
  new DataView(png.buffer,png.byteOffset).getUint32(16)!==size||new DataView(png.buffer,png.byteOffset).getUint32(20)!==size)
  return fail('$bake.images.'+k,'Encoder must return a PNG under 2 MiB. Lower the resolution.');
 return png;
}
export function packBake({scene,meshes,maps,coverage,skippedTriangles,styles,uvReport}:ReturnType<typeof bakeTexels>,codec:BakeCodec){
 const pngs=Object.fromEntries(keys.map(k=>[k,encodeMap(codec,k,maps[k])])) as Record<Kind,Uint8Array>;
 const at=scene.images.length,material:Mat={name:'MeshMint bake',color:'#ffffff',roughness:1,metallic:1,texture:at,normal:at+1,orm:at+2,
  emissive:'#ffffff',emissiveMap:at+3,...(styles[0].doubleSided?{doubleSided:true}:{})};
 const allMaterials=[...scene.materials,material],allImages=[...scene.images,...keys.map(name=>({name:'bake-'+name,bytes:pngs[name]}))];
 const keepMaterials=[...new Set(meshes.flatMap(m=>m.triangleMaterials?[...new Set(m.triangleMaterials)]:[m.material]))].sort((a,b)=>a-b);
 const texKeys=['texture','normal','orm','emissiveMap'] as const;
 const keepImages=[...new Set(keepMaterials.flatMap(i=>texKeys.flatMap(k=>allMaterials[i][k]===undefined?[]:[allMaterials[i][k]!])) )].sort((a,b)=>a-b);
 const kept=keepMaterials.map(i=>{
  const m={...allMaterials[i]};for(const k of texKeys)if(m[k]!==undefined)m[k]=keepImages.indexOf(m[k]!);return m;
 });
 const compact=meshes.map(m=>({...m,material:keepMaterials.indexOf(m.material),...(m.triangleMaterials?{triangleMaterials:m.triangleMaterials.map(i=>keepMaterials.indexOf(i))}:{})}));
 const glb=makeGLB({...scene,meshes:compact,materials:kept,images:keepImages.map(i=>allImages[i])});
 return {glb,pngs,report:{...outcome({ok:true,checked:['texel-coverage'],
  warnings:skippedTriangles?[{code:'BAKE_SKIPPED_TRIANGLES',path:'$bake',message:skippedTriangles+' triangles covered no texel center and were not baked. Raise the atlas size or the padding.'}]:[]}),
  ...uvReport,...coverage,skippedTriangles,sourceMaterialCount:styles.length,
  outputMaterialCount:kept.length,outputTextureCount:keepImages.length,glbBytes:glb.length,
  imageBytes:Object.fromEntries(keys.map(k=>[k,pngs[k].length]))}};
}
