import test from 'node:test';
import assert from 'node:assert/strict';
import validator from 'gltf-validator';
import {build} from '../dist/index.js';
import {fitStaticAsset} from '../dist/asset-fit.js';
import {auditMeshClearance} from '../dist/mesh-clearance.js';
import {snapshotRevision} from '../dist/revision-contract.js';

const plan={axis:'x',map:[[-.88,-.88],[-.36,-.52],[.36,.52],[.88,.88]]};
const wall=(id,at,rotate)=>({id,shape:'box',size:[.64,1.91,.4],material:'clay',at,...(rotate?{rotate}:{})});
const asset=parts=>build({name:'Door fit',palette:{clay:'#d6cab8'},parts}).glb;
const decode=b=>{
 const v=new DataView(b.buffer,b.byteOffset,b.byteLength),n=v.getUint32(12,true);
 const g=JSON.parse(new TextDecoder().decode(b.subarray(20,20+n)));
 return {v,g,start:28+n};
};
function replaceJSON(glb,edit){
 const {g,v,start}=decode(glb),bin=glb.subarray(start);
 edit(g);
 const json=new TextEncoder().encode(JSON.stringify(g)),j=Math.ceil(json.length/4)*4;
 const out=new Uint8Array(28+j+bin.length),d=new DataView(out.buffer);
 for(const [off,val] of [[0,0x46546c67],[4,2],[8,out.length],[12,j],[16,0x4e4f534a],[20+j,v.getUint32(start-8,true)],[24+j,0x004e4942]])
  d.setUint32(off,val,true);
 out.fill(32,20,20+j);out.set(json,20);out.set(bin,28+j);return out;
}
const clearance={zones:[{id:'wider',min:[-.50,.08,-.71],max:[.50,1.53,.71]}]};

test('widening opening passes actual GLB triangles and preserves skinless kit anchors and UVs',async()=>{
 const original=asset([wall('west',[-.68,.955,0]),wall('east',[.68,.955,0]),
  {id:'mate-west',socket:'wall-mate',at:[-1,.08,0]},
  {id:'mate-east',socket:'wall-mate',at:[1,.08,0]}]);
 const snapshot=original.slice(),{glb,report}=fitStaticAsset(original,plan);
 assert.deepEqual(original,snapshot);
 assert.equal(auditMeshClearance(original,clearance).ok,false);
 assert.equal(auditMeshClearance(glb,clearance).ok,true);
 const old=snapshotRevision(original),next=snapshotRevision(glb);
 assert.deepEqual(next.markers,old.markers);
 assert.equal(next.metrics.triangles,old.metrics.triangles);
 assert.deepEqual(report.boundsBefore,report.boundsAfter);
 assert.ok(report.movedVertices>0);
 const {g:g0}=decode(original),{g:g1}=decode(glb);
 assert.deepEqual(g1.materials,g0.materials);
 assert.deepEqual(g1.nodes.map(({mesh,...n})=>n),g0.nodes.map(({mesh,...n})=>n));
 function raw(b,i){
  if(i===undefined)return null;
  const {g,start}=decode(b),a=g.accessors[i],v=g.bufferViews[a.bufferView];
  return b.subarray(start+(v.byteOffset??0),start+(v.byteOffset??0)+v.byteLength);
 }
 for(const [i,n] of g0.nodes.entries())if(n.mesh!==undefined){
  for(const [j,p] of g0.meshes[n.mesh].primitives.entries()){
   const after=g1.meshes[g1.nodes[i].mesh].primitives[j];
   assert.deepEqual(raw(original,p.indices),raw(glb,after.indices));
   assert.deepEqual(raw(original,p.attributes.TEXCOORD_0),raw(glb,after.attributes.TEXCOORD_0));
  }
 }
 assert.equal(report.compacted,true);
 const checked=await validator.validateBytes(glb);
 assert.equal(checked.issues.numErrors+checked.issues.numWarnings,0,JSON.stringify(checked.issues.messages));
});

test('shared mesh with multiple world poses is fitted independently; affine rotation transforms correctly',()=>{
 const rotated=asset([{id:'group',at:[.1,0,0],rotate:[0,0,90],parts:[wall('panel',[0,0,0])]}]);
 const old=decode(rotated).g;
 const root=old.scenes[0].nodes[0],panel=old.nodes[root].children[0];
 const twin=replaceJSON(rotated,g=>{
  const n=g.nodes.length;
  g.nodes.push({...g.nodes[panel],name:'twin',translation:[.82,0,0]});
  g.scenes[0].nodes.push(n);
 });
 const fitted=fitStaticAsset(twin,plan),{g}=decode(fitted.glb);
 assert.notEqual(g.nodes.at(-1).mesh,g.nodes[panel].mesh);
 assert.deepEqual(g.nodes.at(-1).translation,[.82,0,0]);
 assert.equal(fitted.report.triangles,24);
 assert.ok(fitted.report.movedVertices>0);
 assert.ok(Math.abs(fitted.report.boundsBefore.min[0] - fitted.report.boundsAfter.min[0]) > .005);
});

test('reject non-monotonic, unanchored, wrong-axis maps and unsupported GLBs',()=>{
 const a=asset([wall('panel',[0,0,0])]);
 assert.throws(()=>fitStaticAsset(a,{...plan,axis:'depth'}),/axis/);
 assert.throws(()=>fitStaticAsset(a,{axis:'x',map:[[-1,-1],[0,.5],[.1,.2],[1,1]]}),/increase/);
 assert.throws(()=>fitStaticAsset(a,{axis:'x',map:[[-1,-.99],[0,.1],[1,1]]}),/anchored/);
 assert.throws(()=>fitStaticAsset(a.subarray(1),plan),/self-contained/);
 const unsupported=replaceJSON(a,g=>{g.animations=[{}];});
 assert.throws(()=>fitStaticAsset(unsupported,plan),/without animations/);
});

test('an unaffected GLB is preserved byte-for-byte and painter curves only move geometry within anchors',()=>{
 const g=asset([wall('static trim',[2,0,0])]);
 const r=fitStaticAsset(g,plan);
 assert.equal(r.report.movedVertices,0);
 assert.deepEqual(r.glb,g);
 const altered=replaceJSON(g,a=>{a.nodes[0].extensions={EXT_mesh_gpu_instancing:{attributes:{TRANSLATION:0}}};});
 assert.throws(()=>fitStaticAsset(altered,plan),/GPU instancing/);
});

test('perpendicular taper retains crown vertices and normals exactly while widening the play opening',async()=>{
 const g=asset([{...wall('west',[-.68,.77,0]),size:[.64,1.54,.4]},
  {...wall('east',[.68,.77,0]),size:[.64,1.54,.4]},
  {...wall('crown',[0,1.96,0]),size:[1.4,.18,.4]}]);
 const r=fitStaticAsset(g,{...plan,taper:{axis:'y',full:1.54,stop:1.85}});
 assert.equal(auditMeshClearance(r.glb,clearance).ok,true);
 function crown(bytes){
  const {g,v,start}=decode(bytes),n=g.nodes.find(n=>n.name==='crown'),a=g.meshes[n.mesh].primitives[0].attributes;
  return Object.fromEntries(['POSITION','NORMAL'].map(k=>{
   const x=g.accessors[a[k]],view=g.bufferViews[x.bufferView],base=start+(view.byteOffset??0)+(x.byteOffset??0);
   return [k,Array.from({length:x.count*3},(_,i)=>v.getFloat32(base+Math.floor(i/3)*(view.byteStride??12)+i%3*4,true))];
  }));
 }
 assert.deepEqual(crown(r.glb),crown(g));
 assert.equal((await validator.validateBytes(r.glb)).issues.numErrors,0);
 assert.throws(()=>fitStaticAsset(g,{...plan,taper:{axis:'x',full:1,stop:2}}),/perpendicular/);
 assert.throws(()=>fitStaticAsset(g,{...plan,taper:{axis:'y',full:2,stop:1}}),/increasing/);
});

test('compaction preserves embedded texels and normal-mapped UVs, but skips optional extension data',async()=>{
 const {encodePng}=await import('../atlas/png.mjs');
 const texture='data:image/png;base64,'+Buffer.from(encodePng({width:2,height:2,rgba:new Uint8Array(16).fill(130)})).toString('base64');
 const g=build({name:'Textured door',images:{tex:texture},palette:{clay:{color:'#d6cab8',texture:'tex',normal:'tex'}},
  parts:[{...wall('west',[-.68,.955,0]),uv:{mode:'xy'}}]}).glb;
 const r=fitStaticAsset(g,plan);
 const payload=(b)=>{
  const {g,start}=decode(b);
  const bytes=i=>{const v=g.bufferViews[i],p=start+(v.byteOffset??0);return b.subarray(p,p+v.byteLength);};
  const prim=g.meshes[g.nodes[0].mesh].primitives[0];
  return [bytes(g.images[0].bufferView),bytes(g.accessors[prim.attributes.TEXCOORD_0].bufferView)];
 };
 assert.equal(r.report.compacted,true);
 assert.deepEqual(payload(r.glb),payload(g));
 const v=await validator.validateBytes(r.glb);
 assert.equal(v.issues.numErrors+v.issues.numWarnings,0,JSON.stringify(v.issues.messages));
 assert.equal(fitStaticAsset(replaceJSON(g,x=>{x.extensionsUsed=['EXT_future_asset_data'];}),plan).report.compacted,false);
});
