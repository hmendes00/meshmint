import test from 'node:test';
import assert from 'node:assert/strict';
import {build,buildAsync,buildLODs,auditMeshClearance} from '../dist/index.js';

const json=glb=>{const v=new DataView(glb.buffer,glb.byteOffset);return JSON.parse(new TextDecoder().decode(glb.subarray(20,20+v.getUint32(12,true))));};
const diagnostics=f=>{try{f();}catch(e){return e.diagnostics;}assert.fail('expected a RecipeError');};
const recipe=(parts,palette={leaf:{color:'#5f9a4a',doubleSided:true},bark:'#6b4a33'})=>({name:'Cards',palette,parts});
// A 1 x 1.4 m leaf card in the XY plane, facing +Z.
const card={id:'leaf',material:'leaf',shape:'mesh',surface:'open',vertices:[[-.5,0,0],[.5,0,0],[.5,1.4,0],[-.5,1.4,0]],faces:[{id:'card',vertices:[0,1,2,3]}]};
const strip=(second=[1,2,5,4])=>({id:'banner',material:'leaf',shape:'mesh',surface:'open',
 vertices:[[0,0,0],[1,0,0],[2,0,.3],[0,1,0],[1,1,0],[2,1,.3]],faces:[{id:'left',vertices:[0,1,4,3]},{id:'right',vertices:second}]});
const cube=faces=>({id:'crate',material:'bark',shape:'mesh',vertices:[[-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],[-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]],
 faces:[{id:'back',vertices:[3,2,1,0]},{id:'front',vertices:[4,5,6,7]},{id:'left',vertices:[0,4,7,3]},{id:'right',vertices:[1,2,6,5]},{id:'bottom',vertices:[0,1,5,4]},{id:'top',vertices:[3,7,6,2]}].slice(0,faces)});

test('an open quad card builds, exports and is marked open in the report and GLB',()=>{
 const a=build(recipe([card,{...cube(6),at:[2,0,0]}]));
 assert.equal(a.report.triangles,14);
 const [leaf,crate]=a.report.parts;
 assert.equal(leaf.topology.surface,'open');
 assert.equal(leaf.topology.boundaryEdges,4);
 assert.equal(leaf.topology.edges,4);
 assert.equal(a.report.openParts,1);
 assert.deepEqual(Object.keys(crate.topology),['vertices','edges','faces']);
 const g=json(a.glb);
 assert.equal(g.meshes[0].extras.meshmint.surface,'open');
 assert.deepEqual(g.meshes[0].extras.meshmint.faceIds,['card']);
 assert.equal(g.meshes[1].extras.meshmint.surface,undefined);
 assert.equal('openParts' in build(recipe([cube(6)])).report,false);
});

test('a two-quad open strip builds with shared and boundary edges counted',()=>{
 const t=build(recipe([strip()])).report.parts[0].topology;
 assert.deepEqual([t.surface,t.vertices,t.edges,t.boundaryEdges],['open',6,7,6]);
});

test('open strips with inconsistent winding are rejected at the offending face',()=>{
 const [d]=diagnostics(()=>build(recipe([strip([4,5,2,1])])));
 assert.equal(d.code,'OPEN_WINDING');
 assert.equal(d.path,'$.parts.0.faces.1.vertices');
 assert.match(d.message,/Faces left and right run edge 1:4 in the same direction\. Reverse/);
});

test('an edge shared by three faces is rejected',()=>{
 const fan={id:'fan',material:'leaf',shape:'mesh',surface:'open',
  vertices:[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,-1,-1],[0,-1,-1]],
  faces:[{id:'a',vertices:[0,1,2,3]},{id:'b',vertices:[1,0,4,5]},{id:'c',vertices:[0,1,6,7]}]};
 const [d]=diagnostics(()=>build(recipe([fan])));
 assert.equal(d.code,'OPEN_EDGE');
 assert.equal(d.path,'$.parts.0.faces.2.vertices');
 assert.match(d.message,/Edge 0:1 is shared by 3 faces \(a, b, c\)/);
});

test('an open sheet cannot be a boolean operand',async()=>{
 const {id:_,material:__,...sheet}=card;
 const part={id:'cut',material:'bark',shape:'solid',operation:'subtract',operands:[{shape:'box',size:[1,1,1]},sheet]};
 await assert.rejects(buildAsync(recipe([part])),e=>e.diagnostics[0].code==='OPEN_OPERAND'&&e.diagnostics[0].path==='$.parts.0.operands.1.surface');
});

test('a closed mesh missing a face fails as before, and closed stays the default',()=>{
 for(const p of [cube(5),{...cube(5),surface:'closed'}]){
  const [d]=diagnostics(()=>build(recipe([p])));
  assert.deepEqual([d.code,d.path],['GEOMETRY','$.parts.0.faces']);
  assert.match(d.message,/^Edge 2:3 needs two faces with opposite winding\. Close the shell or reverse one face\./);
 }
 assert.equal(diagnostics(()=>build(recipe([{...card,surface:undefined}])))[0].code,'ARRAY');
 assert.equal(diagnostics(()=>build(recipe([{...card,surface:'sheet'}])))[0].code,'MESH_SURFACE');
 // The open topology is still checked per face after edits; recesses need an inside.
 const inset=build(recipe([{...card,faceOps:[{id:'vein',face:'card',inset:.1}]}])).report.parts[0].topology;
 assert.deepEqual([inset.faces.length,inset.boundaryEdges],[5,4]);
 assert.equal(diagnostics(()=>build(recipe([{...card,faceOps:[{id:'dent',face:'card',inset:.1,extrude:-.05}]}])))[0].code,'OPEN_RECESS');
});

test('doubleSided materials export on cards without touching closed-part materials',()=>{
 const a=build(recipe([card,{...cube(6),at:[2,0,0]}]));
 const m=Object.fromEntries(json(a.glb).materials.map(x=>[x.name,x]));
 assert.equal(m.leaf.doubleSided,true);
 assert.equal(m.bark.doubleSided,undefined);
 // Seen from behind, only the double-sided card draws in the preview.
 const back={...card,rotate:[0,180,0]};
 const two=build(recipe([back,{...cube(6),at:[2,0,0]}])).preview('front');
 const one=build(recipe([{...back,material:'flat'},{...cube(6),at:[2,0,0]}],{flat:'#5f9a4a',bark:'#6b4a33'})).preview('front');
 assert.notEqual(two,one);
});

test('mesh clearance does not treat open cards as enclosing a zone',()=>{
 // Two hedge cards back to back, each facing outward; the gap between them is open air.
 const hedge={id:'hedge',material:'leaf',shape:'mesh',surface:'open',
  vertices:[[-2,0,.2],[2,0,.2],[2,4,.2],[-2,4,.2],[2,0,-.2],[-2,0,-.2],[-2,4,-.2],[2,4,-.2]],
  faces:[{id:'outer',vertices:[0,1,2,3]},{id:'inner',vertices:[4,5,6,7]}]};
 const glb=build(recipe([hedge])).glb,zones={zones:[{id:'gap',min:[-.1,1.9,-.1],max:[.1,2.1,.1]}]};
 const r=auditMeshClearance(glb,zones);
 assert.equal(r.ok,true);
 assert.deepEqual([r.zones[0].hitTriangles,r.zones[0].windingNumber,r.zones[0].enclosed,r.openTriangles],[0,0,false,4]);
 assert.ok(r.unchecked.some(u=>u.area==='open-surface-containment'));
 // Control: the same triangles without the open flag read as a closed volume.
 const text=new TextDecoder().decode(glb),at=text.indexOf('"surface":"open"'),shut=glb.slice();
 shut.set(new TextEncoder().encode('"surface":"shut"'),at);
 const c=auditMeshClearance(shut,zones);
 assert.equal(c.zones[0].enclosed,true);
 assert.equal('openTriangles' in c,false);
});

test('LODs keep the border of an open card and its surface flag',async()=>{
 const n=6,vertices=[],faces=[];
 for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)vertices.push([i/n,j/n,0]);
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){const k=j*(n+1)+i;faces.push({id:'q'+i+'-'+j,vertices:[k,k+1,k+n+2,k+n+1]});}
 const r=await buildLODs(recipe([{id:'grid',material:'leaf',shape:'mesh',surface:'open',vertices,faces}]),{levels:[{ratio:.3,maxError:.01}]});
 const lod=r.levels[0];
 assert.ok(lod.report.triangles<72);
 assert.equal(lod.report.openParts,1);
 assert.equal(json(lod.glb).meshes[0].extras.meshmint.surface,'open');
 assert.deepEqual(lod.report.bounds,r.base.report.bounds);
});
