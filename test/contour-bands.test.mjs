import {test} from 'node:test';
import assert from 'node:assert/strict';
import validator from 'gltf-validator';
import {contourBands,shipBuild} from '../dist/index.js';
const input={id:'plate',stations:[[0,0,0,0],[1,.4,.15,.3],[2,.55,.24,.3],[3,.36,0,0]],
 bands:[{id:'chamfer',across:[-.81,-.47],range:[.13,.88],taper:.24},{id:'rust',across:[.08,.61],range:[.25,.74],taper:.38}]};
test('asymmetric contour bands have stable IDs and deterministic outlines',()=>{
 const a=contourBands(input);assert.deepEqual(contourBands(input),a);
 assert.deepEqual(a.map(x=>x.id),['plate-body','plate-chamfer','plate-rust']);
 const b=contourBands({...input,stations:[[0,0,0,0],[1,.7,.15,.3],[2,.77,.24,.3],[3,.36,0,0]]});
 assert.deepEqual(a.map(x=>x.id),b.map(x=>x.id));
 assert.ok(a.every((x,i)=>JSON.stringify(x.outline)!==JSON.stringify(b[i].outline)));
 const strip=contourBands({id:'cap',stations:[[0,0,1,2],[2,0,1,2]],bands:[{id:'edge',across:[-1,-.5]}]});
 assert.equal(strip[0].outline.length,4);assert.equal(Math.min(...strip[0].outline.map(p=>p[1])),-1);
 assert.equal(Math.max(...strip[0].outline.map(p=>p[1])),2);
 assert.equal(Math.max(...strip[1].outline.map(p=>p[1])),-.5);
});
test('real solid bands export to one palette batch with no Khronos issues',async()=>{
 const layers=contourBands(input),colors=['#121327','#5a618d','#824861'];
 const model={name:'Worn stone leaf',palette:Object.fromEntries(layers.map((x,i)=>[x.id,colors[i]])),
  parts:layers.map(({id,outline},i)=>({id,outline,shape:'extrude',material:id,at:[0,0,i*.05],depth:.02}))};
 const r=await shipBuild(model,{batch:{palette:true,maxPrimitives:1}});
 assert.equal(r.report.final.primitives,1);
 const report=await validator.validateBytes(r.glb);
 assert.equal(report.issues.numWarnings+report.issues.numErrors,0,JSON.stringify(report.issues));
});
test('invalid and crossing bands expose a repair path',()=>{
 const check=(options,path)=>assert.throws(()=>contourBands({...input,...options}),e=>e.diagnostics[0].path===path);
 check({bands:[{id:'body',across:[0,.2]}]},'$bands.bands.0.id');
 check({bands:[{id:'mark',across:[0,.2],range:[.9,.7]}]},'$bands.bands.0.range');
 check({stations:[[0,0,1,1],[1,0,10,10],[1,1,1,1]]},'$bands.stations');
 check({stations:[[0,0,1,1],[0,0,1,1]]},'$bands.stations.1');
 check({samples:1.2},'$bands.samples');
});
