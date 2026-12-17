import {test} from 'node:test';
import assert from 'node:assert/strict';
import validator from 'gltf-validator';
import {batchMeshes,preflightShip,shipBuild} from '../dist/index.js';
import {decodePng,encodePng} from '../atlas/png.mjs';
const codec={decode:b=>decodePng(Buffer.from(b)),encode:encodePng};
const png=(n,fn)=>{
 const rgba=new Uint8Array(n*n*4);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)rgba.set(fn(x,y),4*(y*n+x));
 return 'data:image/png;base64,'+encodePng({width:n,height:n,rgba}).toString('base64');
};
const tint=png(16,(x,y)=>[180+(x*5)%66,160+(y*5)%80,240,255]);
const detail=png(16,(x,y)=>[120+x%16,126+y%8,252,255]);
const orm=png(16,(x,y)=>[150+x%14,180+y%14,240,255]);
const mat=color=>({color,texture:'tint',normal:'detail',orm:'orm',normalScale:.5,occlusionStrength:.4,roughness:.7,metallic:.2,uvTile:.4});
const source={name:'Mapped hands',images:{tint,detail,orm},palette:{a:mat('#adb2cf'),b:mat('#716348')},
 rigs:{rig:{joints:[{id:'root'},{id:'hand',parent:'root',at:[0,.3,0]}]}},
 parts:[
  {id:'body',shape:'box',size:[1,1,1],material:'a',skin:{rig:'rig',axis:'y',blend:[[-.2,'root'],[.2,'hand']]}},
  {id:'cuff',shape:'box',size:[.5,.5,.5],at:[.5,.7,0],material:'b',skin:{rig:'rig',joint:'hand'}},
  {id:'tool',socket:'grip',at:[0,0,0]},
 ],clips:[{name:'tilt',duration:1,tracks:[{node:'rig/hand',turn:[[0,0,0,0],[1,0,40,0]]}]}]};
function parse(bytes){
 const b=Buffer.from(bytes),length=b.readUInt32LE(12),g=JSON.parse(b.subarray(20,20+length)),bin=b.subarray(28+length);
 const view=i=>{const v=g.bufferViews[i],off=v.byteOffset??0;return bin.subarray(off,off+v.byteLength);};
 const geometry=g.nodes.flatMap(node=>node.mesh===undefined?[]:g.meshes[node.mesh].primitives.map(p=>({skin:node.skin,p})));
 const samples=[];
 for(const {p,skin} of geometry){
  const a=g.accessors[p.indices],idx=view(a.bufferView),size=a.componentType===5125?4:2;
  for(let i=0;i<idx.length;i+=size*3){
   samples.push([skin,...[0,1,2].map(j=>idx.readUIntLE(i+j*size,size)).map(k=>Object.entries(p.attributes).sort()
    .filter(([key])=>key!=='TEXCOORD_0').map(([key,id])=>{
     const a=g.accessors[id],n=({VEC2:2,VEC3:3,VEC4:4})[a.type]*(a.componentType===5121?1:4);
     return key+view(a.bufferView).subarray(k*n,(k+1)*n).toString('hex');
    }).join('|'))].join(';'));
  }
 }
 const clips=g.animations?.map(a=>[a.name,a.channels,a.samplers.map(s=>[s.interpolation,view(g.accessors[s.input].bufferView),view(g.accessors[s.output].bufferView)])]);
 return {g,view,samples:samples.sort(),clips};
}
test('mapped atlas merges textured skinned draws, keeping corner order, normal/tangent frames, skin weights, and clip samples',async()=>{
 const before=await batchMeshes(source,{skinned:true});
 const after=await batchMeshes(source,{skinned:true,textureAtlas:true,maxPrimitives:1},codec);
 const {report,glb}=after;
 assert.equal(report.after.primitives,1);
 assert.equal(report.after.triangles,report.before.triangles);
 assert.equal(report.skinnedBatches,1);
 assert.deepEqual(report.textureAtlas.atlases[0].channels,['texture','orm','normal']);
 const a=parse(before.glb),z=parse(glb);
 assert.deepEqual(a.samples,z.samples);
 assert.deepEqual(a.clips,z.clips);
 assert.deepEqual(a.g.nodes.find(n=>n.name==='tool'),z.g.nodes.find(n=>n.name==='tool'));
 assert.equal(z.g.images.length,3);
 assert.equal(z.g.materials[0].normalTexture.scale,.5);
 const norm=decodePng(z.view(z.g.images[z.g.textures[z.g.materials[0].normalTexture.index].source].bufferView));
 const pixel=(x,y)=>norm.rgba.subarray((y*norm.width+x)*4,(y*norm.width+x)*4+4);
 assert.deepEqual(pixel(8,8),Uint8Array.from([120,126,252,255])); // original first texel
 assert.deepEqual(pixel(7,8),Uint8Array.from([135,126,252,255])); // periodic gutter left
 assert.deepEqual(pixel(24,8),pixel(8,8)); // complete repeated tile
 const valid=await validator.validateBytes(glb);
 assert.equal(valid.issues.numErrors+valid.issues.numWarnings,0,JSON.stringify(valid.issues));
 assert.deepEqual((await shipBuild(source,{batch:{skinned:true,textureAtlas:true,maxPrimitives:1}},codec)).glb,glb);
});
test('mapped atlas keeps unsupported cases unmodified and explains why',async()=>{
 for(const [modify,reason] of [
  [s=>{s.palette.a.uvTile=.001;},/exceed/],
  [s=>{s.palette.a.alphaMode='MASK';},/Alpha/],
  [s=>{s.images.orm2=png(8,()=>[255,255,0,255]);s.palette.a.orm='orm2';},/same pixel dimensions/],
  [s=>{s.palette.a.normalScale=.75;},/No second compatible/],
 ]){
  const s=structuredClone(source);modify(s);
  const a=await batchMeshes(s,{skinned:true}),b=await batchMeshes(s,{skinned:true,textureAtlas:true},codec);
  assert.deepEqual(a.glb,b.glb);
  assert.match(b.report.textureAtlas.skipped.a,reason);
 }
 const cut=await batchMeshes(source,{skinned:true,textureAtlas:true,exclude:['body']},codec);
 assert.equal(cut.report.after.primitives,2);
 assert.equal(cut.report.textureAtlas.atlasMeshes,0);
 await assert.rejects(batchMeshes(source,{skinned:true,textureAtlas:true}),e=>e.diagnostics[0].path==='$batch.textureAtlas');
 assert.equal(preflightShip(source,{batch:{textureAtlas:'on'}}).diagnostics[0].path,'$plan.batch.textureAtlas');
});
