import test from 'node:test';
import assert from 'node:assert/strict';
import {weatherStrokes} from '../dist/weather-strokes.js';
import {buildAsync} from '../dist/index.js';
const input={id:'stratum',material:'rock',points:[[0,0],[1,.4],[2,.1]],widths:[.03,.2,.015]};
test('connected segments share endpoints and compile',async()=>{
 const parts=weatherStrokes(input);
 assert.deepEqual(parts[0].outline.slice(1,3),[parts[1].outline[0],parts[1].outline[3]]);
 assert.equal((await buildAsync({name:'Geology',parts,palette:{rock:'#456752'}})).report.triangles,24);
});
test('reject flipped X and malformed widths',()=>{
 assert.throws(()=>weatherStrokes({...input,points:[[0,0],[1,1],[0,.3]]}),/increase/);
 assert.throws(()=>weatherStrokes({...input,widths:[.1,0,.1]}),/width/);
});
