import test from 'node:test';
import assert from 'node:assert/strict';
import {paintSculptTint,sculptLinearColor} from '../dist/sculpt-tint.js';
import {compile} from '../dist/compile.js';
import {makeGLB} from '../dist/glb.js';

test('tint falls off in linear light across a region and respects overlapping edits',()=>{
 const layer={field:x=>x,material:'light',feather:.2};
 const palette={dark:'#000000',light:{color:'#ffffff'},warm:'#c99337'};
 const locations=[[-.4,0,0],[-.1,0,0],[0,0,0],[.1,0,0],[.4,0,0]];
 const first=paintSculptTint(locations,palette,'dark',[layer]);
 assert.deepEqual([...first.colors].filter((_,i)=>i%3===0),[1,.84375,.5,.15625,0]);
 assert.equal(first.blendedVertices,3);
 const second=paintSculptTint(locations,palette,'dark',[layer,{field:(x)=>Math.abs(x)-.05,material:'warm',feather:0}]);
 assert.deepEqual([...second.colors.slice(6,9)],sculptLinearColor('#c99337').map(Math.fround));
 assert.deepEqual([...second.colors.slice(0,6)],[...first.colors.slice(0,6)]);
 assert.equal(sculptLinearColor('#808080')[0].toFixed(5),'0.21586');
});

test('tint exports a linear VEC3 COLOR_0 accessor without changing points or triangles',()=>{
 const model=compile({name:'Tint Smoke',palette:{white:'#ffffff'},parts:[{id:'surface',shape:'box',size:[1,1,1],material:'white'}]});
 const before=makeGLB(model);
 const mesh=model.meshes[0];mesh.colors=Float32Array.from(mesh.positions,()=>.25);
 const after=makeGLB(model);
 const decode=bytes=>{const buf=Buffer.from(bytes);const j=buf.readUInt32LE(12),gltf=JSON.parse(buf.subarray(20,20+j));return {gltf,bin:buf.subarray(28+j)}};
 const a=decode(before),b=decode(after);
 const pa=a.gltf.meshes[0].primitives[0],pb=b.gltf.meshes[0].primitives[0];
 function data({gltf,bin},idx){const view=gltf.bufferViews[gltf.accessors[idx].bufferView];return bin.subarray(view.byteOffset,view.byteOffset+view.byteLength)}
 assert.deepEqual(data(a,pa.indices),data(b,pb.indices));
 assert.deepEqual(data(a,pa.attributes.POSITION),data(b,pb.attributes.POSITION));
 const t=b.gltf.accessors[pb.attributes.COLOR_0];
 assert.equal(t.type,'VEC3');assert.equal(t.count,mesh.positions.length/3);assert.equal(t.componentType,5126);
 assert.equal(data(b,pb.attributes.COLOR_0).readFloatLE(0),.25);
});

test('sculpt tint reduces finish slots to one without changing emitted positions or topology',async()=>{
 const {buildHeroSculpt}=await import('../dist/hero-sculpt.js');
 const p={name:'Mask',bounds:{min:[-.9,-.9,-.9],max:[.9,.9,.9]},levels:[22],material:'slate',
  palette:{slate:'#48605c',accent:'#bc7847'},
  brushes:[{id:'body',shape:'ellipsoid',at:[0,0,0],radii:[.5,.6,.42]}],
  finish:[{id:'gilt',material:'accent',at:[.36,0,0],radii:[.23,.5,.5]}]};
 const slots=buildHeroSculpt(p), tint=buildHeroSculpt({...p,finishMode:'tint',finish:[{...p.finish[0],feather:.07}]});
 assert.equal(slots.report.primitives,2);assert.equal(tint.report.primitives,1);
 assert.equal(slots.report.positions,tint.report.positions);assert.equal(slots.report.triangles,tint.report.triangles);
 assert.deepEqual(slots.report.topology,tint.report.topology);
 assert.ok(tint.report.blendedVertices>0);
 const glb=x=>{const b=Buffer.from(x.glb);const size=b.readUInt32LE(12);const g=JSON.parse(b.subarray(20,20+size));return {b:b.subarray(28+size),g}};
 const base=glb(slots), change=glb(tint);
 const view=({g,b},acc)=>{const v=g.bufferViews[g.accessors[acc].bufferView];return b.subarray(v.byteOffset,v.byteOffset+v.byteLength)};
 const prim=x=>x.g.meshes[0].primitives;
 for(const attr of ['POSITION','NORMAL'])assert.deepEqual(view(base,prim(base)[0].attributes[attr]),view(change,prim(change)[0].attributes[attr]));
 const faces=x=>prim(x).flatMap(p=>{
  const b=view(x,p.indices);
  return Array.from({length:b.length/6},(_,i)=>[b.readUInt16LE(i*6),b.readUInt16LE(i*6+2),b.readUInt16LE(i*6+4)].join(','));
 }).sort();
 assert.deepEqual(faces(base),faces(change));
 assert.match(tint.preview('front',160),/fill="#[a-f0-9]{6}"/);
});
