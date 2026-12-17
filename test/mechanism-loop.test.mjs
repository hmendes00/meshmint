import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build,mechanismLoop,shipBuild} from '../dist/index.js';
import {validateBytes} from 'gltf-validator';
const settings={name:'runner',duration:5.6,rotors:[{node:'wheel',axis:'z',turns:-2}],pulses:[
 {node:'flow',travel:[-.18,-1,0],cycles:8,phase:.63,edge:.17,minScale:.014}
]};
test('authored shaft turns use quarter revolution keys and travel pulses shrink before reset',()=>{
 const [wheel,flow]=mechanismLoop(settings).tracks;
 assert.equal(wheel.turn.length,9);
 assert.deepEqual(wheel.turn[1].slice(1),[0,0,-90]);
 assert.deepEqual(wheel.turn.at(-1).slice(1),[0,0,-720]);
 assert.deepEqual(flow.move[0].slice(1),flow.move.at(-1).slice(1));
 assert.deepEqual(flow.stretch[0].slice(1),flow.stretch.at(-1).slice(1));
 let resets=0;
 for(let i=1;i<flow.move.length;i++){
  assert.ok(Math.fround(flow.move[i][0])>Math.fround(flow.move[i-1][0]));
  if(flow.move[i][2]-flow.move[i-1][2]>.5){
   assert.equal(flow.stretch[i][1],.014);assert.equal(flow.stretch[i-1][1],.014);resets++;
  }
 }
 assert.equal(resets,8);
});
test('one scheduled loop survives palette batching, including a phase arbitrarily close to an edge',async()=>{
 const c=mechanismLoop({...settings,pulses:[{...settings.pulses[0],phase:.999999997}]});
 const box=(id)=>({id,material:'iron',shape:'box',size:[.23,.61,.16]});
 const r={name:'timed machine',palette:{iron:'#abc2b1'},parts:[box('wheel'),box('flow')],clips:[c]};
 assert.equal(build(r,{strict:true}).report.animations[0].channels,3);
 const b=await shipBuild(r,{batch:{palette:true,maxPrimitives:2}});
 const {issues}=await validateBytes(b.glb);
 assert.equal(issues.numWarnings+issues.numErrors,0);
});
test('mechanism loop rejects partially completed turns and duplicate nodes at the recipe paths',()=>{
 assert.throws(()=>mechanismLoop({...settings,rotors:[{...settings.rotors[0],turns:.5}]}),e=>e.diagnostics[0].path==='$loop.rotors.0.turns');
 assert.throws(()=>mechanismLoop({...settings,pulses:[{...settings.pulses[0],node:'wheel'}]}),e=>e.diagnostics[0].path==='$loop.pulses.0.node');
});
