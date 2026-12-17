import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hoistCycle,shipBuild} from '../dist/index.js';
import {validateBytes} from 'gltf-validator';
const spec={name:'Hoist',duration:5.6,rise:1.2,load:{node:'gate',cable:{node:'lead',restLength:1.7}},counterweight:{node:'weight',cable:{node:'tail',restLength:.5}},drum:{node:'drum',axis:'z',radius:.21}};
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test('one cable stroke drives both ends and their anchored cables without slack',()=>{
 const loop=hoistCycle(spec),[drum,gate,lead,weight,tail]=loop.tracks;
 for(let i=0;i<drum.turn.length;i++){
  const t=drum.turn[i][0],d=gate.move[i][2];
  assert.equal(t,lead.stretch[i][0]);
  assert.ok(d>=0&&d<=spec.rise);
  close(-d,weight.move[i][2]);
  close(1.7*lead.stretch[i][2]+d,1.7);
  close(.5*tail.stretch[i][2]-d,.5);
  close(d,drum.turn[i][3]*Math.PI/180*.21);
  if(i){assert.ok(t>drum.turn[i-1][0]);assert.ok(Math.abs(drum.turn[i][3]-drum.turn[i-1][3])<=75);}
 }
 for(const track of loop.tracks){
  const keys=track.move??track.turn??track.stretch;
  assert.deepEqual(keys[0].slice(1),keys.at(-1).slice(1));assert.equal(keys.at(-1)[0],5.6);
 }
 assert.equal(Math.max(...gate.move.map(x=>x[2])),1.2);
});
test('coupled tracks export as one valid deterministic batched glTF clip',async()=>{
 const c=hoistCycle(spec);
 const r={name:'hoist',palette:{steel:'#bdae91'},parts:c.tracks.map(({node:id})=>({id,shape:'box',size:[.1,.1,.1],material:'steel'})),clips:[c]};
 const x=await shipBuild(r,{batch:{palette:true,maxPrimitives:5}});
 const {issues}=await validateBytes(x.glb);
 assert.equal(issues.numErrors+issues.numWarnings,0);
 const b=Buffer.from(x.glb),g=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)).toString());
 assert.equal(g.animations.length,1);assert.equal(g.animations[0].channels.length,5);
 assert.deepEqual((await shipBuild(r,{batch:{palette:true,maxPrimitives:5}})).glb,x.glb);
});
test('rejects impossible length, duplicate targets and unreasonably short timing',()=>{
 const check=(opts,path)=>assert.throws(()=>hoistCycle({...spec,...opts}),e=>e.diagnostics[0].path===path);
 check({rise:2},'$hoist.load.cable.restLength');check({load:{node:'drum'}},'$hoist.load.node');
 check({timing:[0,.001,.5,1]},'$hoist.timing');
 check({drum:{node:'drum',axis:'z',radius:.002}},'$hoist.drum.radius');
});
test('near-zero holds do not duplicate float32 key times; other axis and sign are honored',()=>{
 const c=hoistCycle({...spec,axis:'x',timing:[1e-48,.4,.6,1-1e-12],drum:{...spec.drum,axis:'y',direction:-1}});
 const [drum,gate]=c.tracks;
 for(let i=1;i<gate.move.length;i++)assert.ok(Math.fround(gate.move[i][0])>Math.fround(gate.move[i-1][0]));
 assert.equal(gate.move.at(-1)[0],5.6);
 assert.ok(gate.move.some(x=>x[1]===1.2));
 assert.ok(drum.turn.some(x=>x[2]<0));assert.ok(drum.turn.every(x=>x[1]===0&&x[3]===0));
});
