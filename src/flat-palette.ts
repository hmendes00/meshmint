import type {Compiled,Mat,Mesh} from './compile.js';
import {palettePng} from './palette-png.js';
import type {V2} from './types.js';

const slots=(m:Mesh)=>new Set(m.triangleMaterials??[m.material]);
const flat=(m:Mat)=>(!m.alphaMode||m.alphaMode==='OPAQUE')&&(m.opacity??1)===1&&
 m.texture===undefined&&m.normal===undefined&&m.orm===undefined&&m.emissiveMap===undefined;
const rgb=(v:string)=>[1,3,5].map(i=>parseInt(v.slice(i,i+2),16));
type Swatch={material:number;uv:V2};
function recolor(m:Mesh,swatches:Map<number,Swatch>){
 const position:number[]=[],normal:number[]=[],uv:number[]=[],uv2:number[]=[],indices:number[]=[],face:number[]=[],joint:number[]=[],weight:number[]=[];
 const present=slots(m);
 if(![...present].some(i=>swatches.has(i)))return m;
 const remap=new Map<number,Map<number,number>>();
 for(let t=0;t<m.indices.length/3;t++){
  const old=m.triangleMaterials?.[t]??m.material,sw=swatches.get(old);
  face.push(sw?.material??old);
  let verts=remap.get(old);
  if(!verts){verts=new Map();remap.set(old,verts);}
  for(let k=0;k<3;k++){
   const i=m.indices[t*3+k];
   let j=verts.get(i);
   if(j===undefined){
    j=position.length/3;verts.set(i,j);
    position.push(...m.positions.subarray(3*i,3*i+3));
    normal.push(...m.normals.subarray(3*i,3*i+3));
    uv.push(...(sw?.uv??(m.uvs?m.uvs.subarray(2*i,2*i+2):[0,0])));
    if(m.jointIndices&&m.jointWeights){joint.push(...m.jointIndices.subarray(i*4,i*4+4));weight.push(...m.jointWeights.subarray(i*4,i*4+4));}
    if(m.uvs2)uv2.push(...m.uvs2.subarray(2*i,2*i+2));
   }
   indices.push(j);
  }
 }
 // These meshes have no normal maps. Old tangents no longer describe the UV0.
 const out:Mesh={...m,positions:Float32Array.from(position),normals:Float32Array.from(normal),
  uvs:Float32Array.from(uv),compactUV:[...present].every(i=>swatches.has(i))?true:undefined,uvs2:m.uvs2?Float32Array.from(uv2):undefined,tangents:undefined,
  ...(m.jointIndices&&m.jointWeights?{jointIndices:Uint8Array.from(joint),jointWeights:Float32Array.from(weight)}:{}),
  indices:position.length/3>65535?Uint32Array.from(indices):Uint16Array.from(indices),
  material:face[0],triangleMaterials:new Set(face).size>1?Uint16Array.from(face):undefined};
 return out;
}

/** Atlas constant PBR factors only; leave textured, alpha and excluded meshes intact. Skin opt-in duplicates bind weights exactly at swatch boundaries. */
export function flatPalette(scene:Compiled,eligible:(i:number)=>boolean,skinPalette=false){
 const meshes=new Set<number>(),groups=[new Set<number>(),new Set<number>()];
 for(const [i,node] of scene.nodes.entries()){
  if(node.mesh===undefined||(!skinPalette&&node.skin!==undefined)||!eligible(i))continue;
  const m=scene.meshes[node.mesh],p=[...slots(m)];
  if((m.jointWeights&&(!skinPalette||!m.jointIndices||node.skin===undefined))||!p.every(i=>flat(scene.materials[i])))continue;
  meshes.add(node.mesh);
  for(const i of p)groups[Number(!!scene.materials[i].doubleSided)].add(i);
 }
 const images=[...scene.images],materials=[...scene.materials],swatches=new Map<number,Swatch>();
 const palettes:{material:string;size:number[];swatches:string[];textures:number}[]= [];
 const names=new Set(materials.map(m=>m.name));
 for(const [side,group] of groups.entries()){
  if(group.size<2)continue;
  const width=Math.max(2,Math.ceil(Math.sqrt(group.size))),height=Math.max(2,Math.ceil(group.size/width));
  let name=side?'MeshMint palette two-sided':'MeshMint palette';
  while(names.has(name))name+='-';
  names.add(name);
  const base=new Uint8Array(width*height*3),orm=new Uint8Array(base.length),emissive=new Uint8Array(base.length);
  const material=materials.length,tex=images.length;
  for(const [k,i] of [...group].entries()){
   const m=scene.materials[i];
   base.set(rgb(m.color),k*3);
   orm.set([255,Math.round(255*m.roughness),Math.round(255*m.metallic)],k*3);
   if(m.emissive)emissive.set(rgb(m.emissive),k*3);
   swatches.set(i,{material,uv:[(k%width+.5)/width,(Math.floor(k/width)+.5)/height]});
  }
  const hasEmission=emissive.some(x=>x!==0);
  for(const [channel,data] of [['color',base],['ORM',orm],...(hasEmission?[['emissive',emissive]]:[])] as [string,Uint8Array][])
   images.push({name:name+' '+channel,bytes:palettePng(width,height,data),nearest:true});
  materials.push({name,color:'#ffffff',roughness:1,metallic:1,texture:tex,orm:tex+1,occlusionStrength:0,
   ...(hasEmission?{emissiveMap:tex+2}:{}),...(side?{doubleSided:true}:{})});
  palettes.push({material:name,size:[width,height],swatches:[...group].map(i=>scene.materials[i].name),textures:hasEmission?3:2});
 }
 const report={palettes,atlasMeshes:0,...(skinPalette?{skinnedAtlasMeshes:0}:{}),maxMetallicRoughnessError:palettes.length?1/510:0};
 if(!palettes.length)return {scene,report};
 const variants=[...scene.meshes],newMeshes=new Map<number,number>();
 const nodes=scene.nodes.map((n,i)=>{
  if(n.mesh===undefined||(!skinPalette&&n.skin!==undefined)||!meshes.has(n.mesh)||!eligible(i))return n;
  let idx=newMeshes.get(n.mesh);
  if(idx===undefined){
   const m=scene.meshes[n.mesh],v=recolor(m,swatches);
   idx=v===m?n.mesh:variants.push(v)-1;newMeshes.set(n.mesh,idx);
   if(v!==m){report.atlasMeshes++;if(v.jointWeights&&report.skinnedAtlasMeshes!==undefined)report.skinnedAtlasMeshes++;}
  }
  return {...n,mesh:idx};
 });
 // Compact unused buffers and material factors. Leave imported images and their indices untouched.
 const usedMeshes=[...new Set(nodes.flatMap(n=>n.mesh===undefined?[]:[n.mesh]))].sort((a,b)=>a-b);
 const usedMat=[...new Set(usedMeshes.flatMap(i=>[...slots(variants[i])]))].sort((a,b)=>a-b);
 const meshIndex=new Map(usedMeshes.map((x,i)=>[x,i])),matIndex=new Map(usedMat.map((x,i)=>[x,i]));
 return {report,scene:{...scene,images,materials:usedMat.map(i=>materials[i]),
  nodes:nodes.map(n=>n.mesh===undefined?n:{...n,mesh:meshIndex.get(n.mesh)!}),
  meshes:usedMeshes.map(i=>{const m=variants[i];return {...m,material:matIndex.get(m.material)??matIndex.get(m.triangleMaterials![0])!,
   triangleMaterials:m.triangleMaterials?.map(v=>matIndex.get(v)!)};})}};
}
