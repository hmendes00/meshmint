import {test} from 'node:test';
import assert from 'node:assert/strict';
import {facetRelief,shipBuild} from '../dist/index.js';
import {validateBytes} from 'gltf-validator';

const shape={id:'tide-cut',outline:[[0,0],[3,0],[3,2],[1.8,1.3],[0,2]],peak:[1.4,.6,.74],
 root:-.4,rings:[[.24,.08,'mica'],[.58,.48]],material:'slate',sides:'shade',facets:{3:'mica'}};
test('facet relief is a winding-correct closed shell with exact projected silhouette',()=>{
 const part=facetRelief(shape),n=shape.outline.length;
 assert.equal(part.faces.length,n-2+n*(3+2*shape.rings.length));
 const edge=new Map();
 let frontArea=0;
 for(const f of part.faces){
  for(let j=0;j<3;j++){
   const a=f.vertices[j],b=f.vertices[(j+1)%3],id=a<b?a+':'+b:b+':'+a;
   const [sum,inc]=edge.get(id)??[0,0];edge.set(id,[sum+(a<b?1:-1),inc+1]);
  }
  const [a,b,c]=f.vertices.map(i=>part.vertices[i]);
  const area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  if(/^(band|peak)/.test(f.id)){assert.ok(area>0);frontArea+=area/2;}
  if(f.id.startsWith('back'))assert.ok(area<0);
 }
 assert.ok([...edge.values()].every(([sum,count])=>sum===0&&count===2));
 assert.ok(Math.abs(frontArea-4.95)<1e-10);
 assert.deepEqual(part.vertices.slice(n,2*n),shape.outline.map(p=>[...p,0]));
});
test('facet relief keeps stable authored edge IDs with a clockwise outline and emits valid batched glTF',async()=>{
 const outline=shape.outline.slice().reverse();
 const part=facetRelief({...shape,outline,facets:{1:'mica'}});
 const a=part.faces.find(f=>f.id==='peak-1');
 assert.equal(part.surfaces[a.id],'mica');
 const wing=part.faces.find(f=>f.id==='side-1-a');
 assert.deepEqual(wing.vertices.slice(0,2).map(i=>part.vertices[i].slice(0,2)),[outline[2],outline[1]]);
 const config={name:'pressure face',palette:{slate:'#334c59',mica:'#9a9a7b',shade:'#15232a'},parts:[part]};
 const first=await shipBuild(config,{batch:{palette:true,maxPrimitives:3}});
 const repeat=await shipBuild(config,{batch:{palette:true,maxPrimitives:3}});
 assert.deepEqual(first.glb,repeat.glb);
 assert.equal(first.report.final.primitives,1);
 const {issues}=await validateBytes(first.glb);
 assert.equal(issues.numErrors+issues.numWarnings,0);
});
test('facet relief rejects crossings, hidden peaks, and collapsing rings with named diagnostics',()=>{
 for(const [patch,path] of [
  [{outline:[[0,0],[3,3],[0,3],[3,0]]},'$relief.outline'],
  [{peak:[2.5,1.9,.8]},'$relief.peak'],
  [{rings:[[.3,.1],[.3,.15]]},'$relief.rings.1'],
  [{facets:{15:'mica'}},'$relief.facets.15']
 ])assert.throws(()=>facetRelief({...shape,...patch}),e=>e.diagnostics[0].path===path);
});
test('depth-only peaks find a deterministic visible center for off-center concavity',()=>{
 const input={...shape,peak:.75,outline:[[0,0],[4,0],[4,3],[1,1],[0,3]]};
 const out=facetRelief(input);
 assert.deepEqual(facetRelief(input),out);
 const apex=out.vertices.at(-1);
 assert.deepEqual(apex.slice(2),[.75]);
 assert.ok(apex[1]<1);
 assert.throws(()=>facetRelief({...input,outline:[[0,0],[4,0],[4,3],[3,3],[3,1],[1,1],[1,3],[0,3]]}),
  e=>e.diagnostics[0].path==='$relief.peak'&&e.message.includes('no visible center'));
});
