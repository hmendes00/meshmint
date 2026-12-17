import {test} from 'node:test';
import assert from 'node:assert/strict';
import validator from 'gltf-validator';
import {build,RecipeError} from '../dist/index.js';
import {compile} from '../dist/compile.js';
const box={id:'case',shape:'box',size:[2,3,4],material:'stone',bevel:.2};
const extrusion={id:'fin',shape:'extrude',outline:[[0,0],[2,0],[1.8,1],[.1,1.6]],depth:.5,bevel:.1,material:'stone'};
const recipe=parts=>({name:'Test',palette:{stone:'#789abc'},parts});
const nearly=(a,b)=>a.length===b.length&&a.every((x,i)=>Math.abs(x-b[i])<1e-6);
function closed(mesh){
 const edges=new Map(),p=mesh.positions;
 const vert=i=>[p[i*3],p[i*3+1],p[i*3+2]],key=v=>v.map(x=>Math.round(x*1e7)).join(',');
 let volume=0;
 for(let i=0;i<mesh.indices.length;i+=3){
  const a=vert(mesh.indices[i]),b=vert(mesh.indices[i+1]),c=vert(mesh.indices[i+2]);
  const dot=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  volume+=dot/6;
  const names=[a,b,c].map(key);
  for(let j=0;j<3;j++){const p=names[j],q=names[(j+1)%3],k=[p,q].sort().join('/');const [n,orient]=edges.get(k)??[0,0];edges.set(k,[n+1,orient+(p<q?1:-1)])}
 }
 assert.ok(volume>0,'outward winding');
 assert.ok([...edges.values()].every(([n,o])=>n===2&&o===0),'edge pairs seal oriented mesh');
}
const asPoints=(m,world)=>Array.from({length:m.positions.length/3},(_,i)=>world(Array.from(m.positions.slice(3*i,3*i+3))));
test('box bevel is watertight, outward, and keeps outer dimensions',()=>{
 const r=recipe([box]),s=compile(r);
 assert.equal(s.report.triangles,44);assert.ok(nearly(s.report.bounds.size,[2,3,4]));closed(s.meshes[0]);
});
test('convex outline bevel keeps outer size and is watertight in both input windings',()=>{
 for(const outline of [extrusion.outline,[...extrusion.outline].reverse()]){
  const s=compile(recipe([{...extrusion,outline}]));
  assert.ok(nearly(s.report.bounds.size,[2,1.6,.5]));
  assert.equal(s.report.triangles,28);closed(s.meshes[0]);
 }
});
test('invalid bevels return exact repair paths',()=>{
 for(const p of [{...box,bevel:1},{...extrusion,bevel:.25},{...extrusion,outline:[[0,0],[1,0],[1,1],[.5,.5],[0,1]]},{...extrusion,outline:[[0,0],[.04,0],[.04,.04],[0,.04]]},{...box,bevel:.00000001}])
  assert.throws(()=>build(recipe([p])),e=>e instanceof RecipeError&&e.diagnostics[0].path==='$.parts.0.bevel');
 const s=compile(recipe([{...box,id:'first',bevel:0},{...box,id:'second',bevel:undefined}]));
 assert.equal(s.report.uniqueMeshes,1);
});
test('mirror reflects offset planes, rotations, scales and winding on all three axes',async()=>{
 for(const axis of ['x','y','z']){
  const at=.73,s=compile(recipe([{id:'pair',mirror:{axis,at},parts:[{id:'pivot',at:[2,1,-.3],rotate:[17,-28,39],scale:[1.1,1.2,.8],parts:[{...extrusion,at:[.11,.17,.4],rotate:[-10,0,27]}]}]}]));
  const [a,b]=s.instances,axisIndex='xyz'.indexOf(axis);
  const original=asPoints(s.meshes[a.mesh],a.world),clone=asPoints(s.meshes[b.mesh],b.world);
  for(const p of original){const q=[...p];q[axisIndex]=2*at-q[axisIndex];assert.ok(clone.some(v=>nearly(v,q)))}
  assert.ok(s.nodes.every(n=>n.scale.every(v=>v>0)));
  for(const m of s.meshes)closed(m);
  const report=await validator.validateBytes(build(s.recipe).glb);assert.equal(report.issues.numErrors+report.issues.numWarnings,0);
 }
});
test('nested mirrors honor transformed group space and keep unique names',()=>{
 const s=compile(recipe([{id:'outer',at:[8,0,4],rotate:[0,90,0],mirror:{axis:'x',at:1},parts:[{id:'inner',mirror:{axis:'z',at:1},parts:[{...box,at:[2,0,2]}]}]}]));
 assert.equal(s.instances.length,4);
 assert.equal(new Set(s.nodes.map(n=>n.name)).size,s.nodes.length);
 const centers=s.instances.map(o=>o.world([0,0,0]));
 for(const c of [[10,0,2],[8,0,2],[10,0,4],[8,0,4]])assert.ok(centers.some(v=>nearly(c,v)));
});
test('mirror counts both sides against budgets and rejects invalid declarations',()=>{
 const p={id:'pair',mirror:{axis:'x'},parts:[{...box,at:[2,0,0]}]};
 assert.throws(()=>build({...recipe([p]),budget:{triangles:50}},{strict:true}),e=>e.diagnostics[0].code==='BUDGET_TRIANGLES');
 assert.throws(()=>build(recipe([{...p,mirror:{axis:'w'}}])),e=>e.diagnostics[0].path==='$.parts.0.mirror.axis');
 assert.throws(()=>build(recipe([{...box,id:'my~box'}])),e=>e.diagnostics[0].code==='ID');
});
