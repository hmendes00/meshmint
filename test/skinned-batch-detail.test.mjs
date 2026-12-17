import {test} from 'node:test';
import assert from 'node:assert/strict';
import validator from 'gltf-validator';
import {adorn,batchMeshes,build} from '../dist/index.js';
const blend={rig:'tailor',axis:'y',blend:[[-.4,'sleeve'],[.4,'hand']]};
const box=(id,material,skin,at=[0,0,0])=>({id,shape:'box',size:[1,1,1],at,material,skin});
const source={name:'Tailor',palette:{cloth:'#356c58',trim:'#e4b46b',glass:{color:'#a6d3cf',alphaMode:'BLEND',opacity:.7}},
 rigs:{tailor:{joints:[{id:'sleeve'},{id:'hand',parent:'sleeve',at:[0,-.27,0]}]},other:{joints:[{id:'torso'}]}},
 parts:[box('sleeve','cloth',blend),box('cuff','cloth',{rig:'tailor',joint:'hand'},[0,-.7,0]),
 box('glass','glass',{rig:'tailor',joint:'hand'},[.1,0,1]),box('other','cloth',{rig:'other',joint:'torso'},[2,0,0])],
 clips:[{name:'bend',duration:1,tracks:[{node:'tailor/hand',turn:[[0,0,0,0],[1,0,70,0]]}]}],
};
function parse(bytes){
 const b=Buffer.from(bytes),n=b.readUInt32LE(12),j=JSON.parse(b.subarray(20,20+n)),bin=b.subarray(28+n);
 const buf=i=>{const a=j.accessors[i],v=j.bufferViews[a.bufferView];return bin.subarray((v.byteOffset??0)+(a.byteOffset??0),(v.byteOffset??0)+v.byteLength);};
 const sample=(id,k)=>{const a=j.accessors[id],size=(a.componentType===5126||a.componentType===5125?4:a.componentType===5123?2:1)*
  ({SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type]??1);return buf(id).subarray(k*size,(k+1)*size).toString('hex');};
 function corners(){
  const out=[];
  for(const n of j.nodes)if(n.skin!==undefined&&n.mesh!==undefined)for(const p of j.meshes[n.mesh].primitives){
   const idx=buf(p.indices),stride=j.accessors[p.indices].componentType===5125?4:2;
   for(let t=0;t<idx.length;t+=stride*3){
    const f=[0,1,2].map(d=>idx.readUIntLE(t+stride*d,stride));
    out.push([n.skin,j.materials[p.material].name,...f.map(k=>Object.entries(p.attributes).sort().map(([attr,i])=>attr+sample(i,k)).join(';'))].join('|'));
   }
  }
  return out.sort();
 }
 return {j,buf,corners};
}
test('skinned draws merge within the exact skin, preserve each joint/weight corner, and leave blends separate',async()=>{
 const before=build(source),after=await batchMeshes(source,{skinned:true,maxPrimitives:3});
 assert.equal(after.report.skinnedBatches,1);
 assert.equal(after.report.after.primitives,3);
 assert.equal(after.report.preserved.transparent,1);
 const a=parse(before.glb),b=parse(after.glb);
 assert.deepEqual(a.corners(),b.corners());
 assert.deepEqual(a.j.skins.map(s=>s.joints),b.j.skins.map(s=>s.joints));
 for(let i=0;i<a.j.skins.length;i++)assert.deepEqual(a.buf(a.j.skins[i].inverseBindMatrices),b.buf(b.j.skins[i].inverseBindMatrices));
 assert.deepEqual(a.j.animations[0].channels,b.j.animations[0].channels);
 assert.ok(b.j.nodes.filter(n=>n.skin!==undefined).every(n=>n.mesh!==undefined));
 assert.equal((await batchMeshes(source,{skinned:true,exclude:['cuff']})).report.after.primitives,4);
 assert.equal((await batchMeshes(source,{skinned:true,scope:'root'})).report.after.primitives,4);
 await assert.rejects(batchMeshes(source,{skinned:true,maxPrimitives:2}),e=>e.diagnostics[0].path==='$batch.maxPrimitives');
 const valid=await validator.validateBytes(after.glb);assert.equal(valid.issues.numErrors+valid.issues.numWarnings,0,JSON.stringify(valid.issues));
});
test('compact trim and open band inherit the local transform, bind and material without mutating source',async()=>{
 const s=structuredClone(source),before=structuredClone(s);s.parts[0].at=[0,.1,-.2];before.parts[0].at=[0,.1,-.2];
 const a=adorn(s,[
  {on:'sleeve',id:'hem',kind:'trim',path:[[-.4,.3,.5],[0,.35,.5],[.4,.3,.5]],radius:.04},
  {on:'sleeve',id:'open-band',kind:'band',center:[0,-.3,0],radius:[.54,.54],height:.12,wall:.07,bevel:.02,axis:'y'},
 ]);
 assert.deepEqual(s,before);
 for(const id of ['hem','open-band']){
  const p=a.parts.find(x=>x.id===id);
  assert.deepEqual(p.at,s.parts[0].at);assert.deepEqual(p.skin,blend);assert.equal(p.material,'cloth');
 }
 const art=await batchMeshes(a,{skinned:true,maxPrimitives:3});
 assert.equal(art.report.before.primitives,6);assert.equal(art.report.after.primitives,3);
 assert.ok(art.report.after.triangles>48);
 const valid=await validator.validateBytes(art.glb);assert.equal(valid.issues.numErrors+valid.issues.numWarnings,0,JSON.stringify(valid.issues));
 const weighted=structuredClone(s);weighted.parts[0].skin={rig:'tailor',weights:[[['sleeve',1]]]};
 assert.throws(()=>adorn(weighted,[{on:'sleeve',id:'hem',kind:'trim',path:[[0,0,0],[1,1,1]],radius:.01}]),/cannot be inherited/);
});

test('skinned palettes retain weight data across different per-face swatches and do not merge different skins',async()=>{
 const s=structuredClone(source);
 s.parts[0].surfaces={front:'trim'};
 s.parts[1].material='trim';
 const base=build(s),b=await batchMeshes(s,{skinned:true,skinPalette:true,maxPrimitives:3});
 assert.equal(b.report.palette.skinnedAtlasMeshes,3);
 assert.equal(b.report.after.primitives,3);
 assert.equal(b.report.skinnedBatches,1);
 assert.equal(b.report.after.triangles,b.report.before.triangles);
 const a=parse(base.glb),z=parse(b.glb);
 // Compare every weighted corner after disregarding the intended material and UV substitution.
 function cornerWeights(p){
  const out=[];
  for(const n of p.j.nodes)if(n.skin!==undefined&&n.mesh!==undefined)for(const v of p.j.meshes[n.mesh].primitives){
   const i=p.buf(v.indices),h=p.j.accessors[v.indices].componentType===5125?4:2;
   const js=p.buf(v.attributes.JOINTS_0),w=p.buf(v.attributes.WEIGHTS_0),pos=p.buf(v.attributes.POSITION);
   for(let o=0;o<i.length;o+=h){
    const k=i.readUIntLE(o,h);
    out.push(n.skin+':'+js.subarray(k*4,k*4+4).toString('hex')+':'+w.subarray(k*16,k*16+16).toString('hex')+':'+pos.subarray(k*12,k*12+12).toString('hex'));
   }
  }
  return out.sort();
 }
 assert.deepEqual(cornerWeights(a),cornerWeights(z));
 const valid=await validator.validateBytes(b.glb);assert.equal(valid.issues.numErrors+valid.issues.numWarnings,0,JSON.stringify(valid.issues));
 await assert.rejects(batchMeshes(s,{skinPalette:true}),e=>e.diagnostics[0].path==='$batch.skinPalette');
 const omitted=await batchMeshes(s,{skinned:true,skinPalette:true,exclude:['sleeve']});
 assert.equal(omitted.report.palette.skinnedAtlasMeshes,2);
 const legacy=await batchMeshes(s,{skinned:true,palette:true});
 assert.equal(legacy.report.palette.atlasMeshes,0);
});
