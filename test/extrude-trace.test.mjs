import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from '../dist/index.js';
const shape=(outline,extra={})=>({name:'trace',palette:{a:'#555555'},parts:[{id:'trace',material:'a',shape:'extrude',depth:.18,outline,...extra}]});
const corners=[[0,0],[2,0],[2,2],[0,2]];
test('straight trace subdivisions produce byte-identical extrusion to clean corners',()=>{
 const trace=[[0,0],[.5,0],[1,0],[2,0],[2,1],[2,2],[1.5,2],[0,2],[0,.7]];
 const glb=x=>build(x,{strict:true}).glb;
 assert.deepEqual(glb(shape(trace)),glb(shape(corners)));
 assert.deepEqual(glb(shape(trace,{bevel:.025})),glb(shape(corners,{bevel:.025})));
 const hole=[[.3,.3],[.8,.3],[.8,.9],[.3,.9]];
 const tracedHole=[[.3,.3],[.5,.3],[.8,.3],[.8,.9],[.3,.9],[.3,.8]];
 assert.deepEqual(glb(shape(trace,{holes:[tracedHole]})),glb(shape(corners,{holes:[hole]})));
 const diagonal=[[0,0],[2,1],[1,3],[-1,2]],part=[[0,0],[.46,.23],[2,1],[1,3],[-1,2]];
 assert.deepEqual(glb(shape(part)),glb(shape(diagonal)));
 assert.deepEqual(glb(shape('M0 0 L0.45 0 L2 0 L2 2 L0 2 Z')),glb(shape(corners)));
});
test('trace intake does not erase acute angles, backtracking, repeats, or crossing edges',()=>{
 const cornersWithKink=[[0,0],[.9,.00001],[2,0],[2,2],[0,2]];
 assert.notDeepEqual(build(shape(cornersWithKink),{strict:true}).glb,build(shape(corners),{strict:true}).glb);
 for(const outline of [
  [[0,0],[2,0],[1,0],[2,2],[0,2]],
  [[0,0],[2,0],[2,0],[2,2],[0,2]],
  [[0,0],[1,1],[2,2],[2,0],[0,2]]
 ])assert.throws(()=>build(shape(outline),{strict:true}),e=>e.diagnostics[0].code==='GEOMETRY');
});
