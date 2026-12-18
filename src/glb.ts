import {VERSION} from './version.js';
import {bounds} from './geometry.js';
import type {V3} from './types.js';
import type {Compiled} from './compile.js';
const pad=(n:number)=>(n+3)&~3;
export function makeGLB(s:Compiled):Uint8Array{
 const views:object[]=[],access:object[]=[],chunks:{data:Uint8Array;offset:number}[]=[];let size=0;
 const put=(a:Float32Array|Uint8Array|Uint16Array|Uint32Array,type:'SCALAR'|'VEC2'|'VEC3'|'VEC4'|'MAT4',target?:34962|34963,limits?:{min:readonly number[];max:readonly number[]},normalized=false)=>{
   const componentType=a instanceof Float32Array?5126:a instanceof Uint32Array?5125:a instanceof Uint8Array?5121:5123;
   const data=new Uint8Array(a.byteLength),v=new DataView(data.buffer);
   for(let i=0;i<a.length;i++){const off=i*a.BYTES_PER_ELEMENT;if(componentType===5126)v.setFloat32(off,a[i],true);else if(componentType===5125)v.setUint32(off,a[i],true);else if(componentType===5121)v.setUint8(off,a[i]);else v.setUint16(off,a[i],true)}
   const bufferView=views.push({buffer:0,byteOffset:size,byteLength:data.length,...(target?{target}:{}),...(normalized?{byteStride:4}:{})})-1;
   chunks.push({data,offset:size});size+=pad(data.length);
   return access.push({bufferView,componentType,...(normalized?{normalized:true}:{}),count:a.length/(type==='MAT4'?16:type==='VEC4'?4:type==='VEC3'?3:type==='VEC2'?2:1),type,...limits})-1;
 };
 const meshes=s.meshes.map(m=>{
   const pts:V3[]=[];for(let j=0;j<m.positions.length;j+=3)pts.push([m.positions[j],m.positions[j+1],m.positions[j+2]]);
   const {min,max}=bounds(pts);
   const pos=put(m.positions,'VEC3',34962,{min,max}),normal=put(m.normals,'VEC3',34962);
   const uv=m.uvs?m.compactUV?put(Uint16Array.from(m.uvs,v=>Math.round(v*65535)),'VEC2',34962,undefined,true):put(m.uvs,'VEC2',34962):undefined;
   const attributes={
    POSITION:pos,NORMAL:normal,
    ...(m.colors?{COLOR_0:put(m.colors,'VEC3',34962)}:{}),
    ...(uv!==undefined?{TEXCOORD_0:uv}:{}),
    ...(m.uvs2?{TEXCOORD_1:m.uvs===m.uvs2?uv:put(m.uvs2,'VEC2',34962)}:{}),
    ...(m.jointIndices&&m.jointWeights?{JOINTS_0:put(m.jointIndices,'VEC4',34962),WEIGHTS_0:m.compactWeights?put(Uint8Array.from(m.jointWeights,v=>v===1?255:0),'VEC4',34962,undefined,true):put(m.jointWeights,'VEC4',34962)}:{})
   };
   const tangent=m.tangents?put(m.tangents,'VEC4',34962):undefined;
   const slots=new Map<number,{id:number;values:number[]}>();
   const count=m.indices.length/3,group=new Uint16Array(count),relative=new Uint32Array(count);
   if(m.triangleMaterials)for(let i=0;i<count;i++){
    const mat=m.triangleMaterials[i];let bin=slots.get(mat);
    if(!bin){bin={id:slots.size,values:[]};slots.set(mat,bin)}
    group[i]=bin.id;relative[i]=bin.values.length/3;bin.values.push(m.indices[3*i],m.indices[3*i+1],m.indices[3*i+2]);
   }
   // material -1: an engine collision proxy, written without a material.
   const primitive=(material:number,indices:Uint16Array|Uint32Array)=>({attributes:{...attributes,...(tangent!==undefined&&s.materials[material]?.normal!==undefined?{TANGENT:tangent}:{})},indices:put(indices,'SCALAR',34963),...(material>=0?{material}:{})});
   const primitives=slots.size?[...slots].map(([mat,bin])=>primitive(mat,m.indices instanceof Uint32Array?new Uint32Array(bin.values):new Uint16Array(bin.values))):[primitive(m.material,m.indices)];
   return {name:m.name,...(m.topology||m.surface?{extras:{meshmint:{...(m.topology?{
    faceIds:m.topology.faces.map(f=>f.id),
    faceTriangles:m.topology.faces.map(f=>[f.triangleStart,f.triangles]),
    facePrimitiveTriangles:m.topology.faces.map(f=>[group[f.triangleStart],slots.size?relative[f.triangleStart]:f.triangleStart,f.triangles])
   }:{}),...(m.surface?{surface:m.surface}:{})}}}:{}),primitives};
 });
 const lin=(x:number)=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
 const rgb=(color:string)=>color.slice(1).match(/../g)!.map(x=>lin(parseInt(x,16)/255));
 const materials=s.materials.map(m=>({name:m.name,pbrMetallicRoughness:{
   baseColorFactor:[...rgb(m.color),m.opacity??1],roughnessFactor:m.roughness,metallicFactor:m.metallic,
   ...(m.texture!==undefined?{baseColorTexture:{index:m.texture}}:{}),
   ...(m.orm!==undefined?{metallicRoughnessTexture:{index:m.orm}}:{})
  },
  ...(m.orm!==undefined?{occlusionTexture:{index:m.orm,strength:m.occlusionStrength??1}}:{}),
  ...(m.normal!==undefined?{normalTexture:{index:m.normal,scale:m.normalScale??1}}:{}),
  ...(m.emissive!==undefined||m.emissiveMap!==undefined?{emissiveFactor:rgb(m.emissive??'#ffffff')}:{}),
  ...(m.emissiveMap!==undefined?{emissiveTexture:{index:m.emissiveMap}}:{}),
  ...(m.alphaMode&&m.alphaMode!=='OPAQUE'?{alphaMode:m.alphaMode}:{}),
  ...(m.alphaCutoff!==undefined?{alphaCutoff:m.alphaCutoff}:{}),
  ...(m.doubleSided?{doubleSided:true}:{})
 }));

 const instancingKey='EXT_mesh_gpu_instancing',instanced=s.nodes.some(n=>n.gpuInstances);
 const instancing=(n:typeof s.nodes[number])=>n.gpuInstances?{extensions:{[instancingKey]:{attributes:{
  TRANSLATION:put(Float32Array.from(n.gpuInstances.flatMap(x=>x.translation)),'VEC3'),
  ROTATION:put(Float32Array.from(n.gpuInstances.flatMap(x=>x.rotation)),'VEC4'),
  SCALE:put(Float32Array.from(n.gpuInstances.flatMap(x=>x.scale)),'VEC3')}}}}:{};
 const nodes:object[]=s.nodes.map(n=>({...instancing(n),name:n.exportName??n.name,...(n.skin===undefined?{translation:n.translation,rotation:n.rotation,scale:n.scale}:{}),...(n.children.length?{children:n.children}:{}),...(n.mesh!==undefined?{mesh:n.mesh}:{}),...(n.extras?{extras:n.extras}:{}),...(n.skin!==undefined?{skin:n.skin}:{})}));
 const lightKey='KHR_lights_punctual',activeLights=s.lights??[];
 const allRoots=activeLights.length?[...s.roots]:s.roots;
 activeLights.forEach((l,i)=>{allRoots.push(nodes.length);nodes.push({
  name:'light/'+l.id,translation:l.at,extensions:{[lightKey]:{light:i}}
 });});
 const lightExtensions=activeLights.length?{
  extensionsUsed:[lightKey],
  extensions:{[lightKey]:{lights:activeLights.map(l=>({
   name:l.id,type:'point',intensity:l.intensity,range:l.range,
   color:[1,3,5].map(i=>{
    const v=parseInt(l.color.slice(i,i+2),16)/255;
    return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
   })
  }))}}
 }:{};
 const images=s.images.map(im=>{
  const bufferView=views.push({buffer:0,byteOffset:size,byteLength:im.bytes.length})-1;
  chunks.push({data:im.bytes,offset:size});size+=pad(im.bytes.length);
  return {name:im.name,bufferView,mimeType:'image/png'};
 });
 const timeAccessors=new Map<string,number>();
 const animations=s.clips.map(c=>{
  const samplers:object[]=[],channels:object[]=[];
  for(const t of c.channels){
    const key=t.times.join(','),cached=timeAccessors.get(key);
    const input=cached??put(t.times,'SCALAR',undefined,{min:[t.times[0]],max:[t.times.at(-1)!]});
    timeAccessors.set(key,input);
    const output=put(t.values,t.path==='rotation'?'VEC4':'VEC3');
    channels.push({sampler:samplers.length,target:{node:t.node,path:t.path}});
    samplers.push({input,output,interpolation:t.interpolation});
  }
  return {name:c.name,samplers,channels,extras:{meshmint:{loop:c.loop}}};
 });
 const skins=s.skins.map(x=>({name:x.name,skeleton:x.skeleton,joints:x.joints,inverseBindMatrices:put(x.inverse,'MAT4')}));
 const nearest=s.images.some(x=>x.nearest);
 const json=new TextEncoder().encode(JSON.stringify({asset:{version:'2.0',generator:'MeshMint '+VERSION},scene:0,scenes:[{name:s.report.name,nodes:allRoots}],nodes,meshes,materials,...lightExtensions,...(instanced?{extensionsUsed:[...(lightExtensions.extensionsUsed??[]),instancingKey],extensionsRequired:[instancingKey]}:{}),...(skins.length?{skins}:{}),...(animations.length?{animations}:{}),...(images.length?{images,textures:images.map((_,source)=>({source,...(s.images[source].nearest?{sampler:0}:{})})),...(nearest?{samplers:[{magFilter:9728,minFilter:9728,wrapS:33071,wrapT:33071}]}:{})}:{}),buffers:[{byteLength:size}],bufferViews:views,accessors:access}));
 const j=pad(json.length),output=new Uint8Array(28+j+size),d=new DataView(output.buffer);
 d.setUint32(0,0x46546c67,true);d.setUint32(4,2,true);d.setUint32(8,output.length,true);
 d.setUint32(12,j,true);d.setUint32(16,0x4e4f534a,true);output.fill(0x20,20,20+j);output.set(json,20);
 d.setUint32(20+j,size,true);d.setUint32(24+j,0x004e4942,true);for(const c of chunks)output.set(c.data,28+j+c.offset);return output;
}
