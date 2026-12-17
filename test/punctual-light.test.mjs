import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build,shipBuild} from '../dist/index.js';
import {capture,validateShot} from '../capture/command.mjs';
import validator from 'gltf-validator';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {decodePng} from '../atlas/png.mjs';
const parse=b=>JSON.parse(new TextDecoder().decode(b.subarray(20,20+new DataView(b.buffer,b.byteOffset).getUint32(12,true))));
const light={id:'amber',at:[-1.15,.5,1.8],color:'#ff8840',intensity:22,range:4};
const model={name:'Punctual proof',palette:{tile:'#516681'},parts:[{id:'wall',shape:'box',size:[5,2,.15],material:'tile'}]};
test('point lights export to valid KHR lights and preserve geometry and bounds in batches',async()=>{
 const a=build(model),b=await shipBuild({...model,lights:[light]},{batch:{maxPrimitives:1}}),glb=parse(b.glb);
 const extension=glb.extensions.KHR_lights_punctual.lights[0];
 assert.equal(extension.type,'point');assert.equal(extension.range,4);assert.equal(extension.intensity,22);
 assert.ok(extension.color[0]>extension.color[1]&&extension.color[1]>extension.color[2]);
 const item=glb.nodes.find(x=>x.name==='light/amber');assert.deepEqual(item.translation,light.at);
 assert.equal(item.extensions.KHR_lights_punctual.light,0);assert.ok(glb.scenes[0].nodes.includes(glb.nodes.indexOf(item)));
 assert.deepEqual(build({...model,lights:[light]}).report.bounds,a.report.bounds);
 const v=await validator.validateBytes(b.glb);assert.equal(v.issues.numErrors+v.issues.numWarnings,0,JSON.stringify(v.issues));
});
test('light IDs, radius, and preview flags are checked at the authoring fields',()=>{
 assert.throws(()=>build({...model,lights:[light,light]}),e=>e.diagnostics[0].path==='$.lights.1.id');
 assert.throws(()=>build({...model,lights:[{...light,range:0}]}),e=>e.diagnostics[0].path==='$.lights.0.range');
 assert.throws(()=>validateShot({assetLights:true,lighting:'flat',views:[{id:'front',direction:[0,0,1]}]}),e=>e.diagnostics[0].path==='$shot.assetLights');
 const g=build({...model,ground:true,lights:[light]});
 assert.deepEqual(g.report.lights[0].at,[-1.15,1.5,1.8]);
});
test('WebGL PBR shows authored warm light on the actual surface only when opt-in is set',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-light-'));
 try{
  const file=join(d,'model.glb');await writeFile(file,build({...model,lights:[light]}).glb);
  const p={width:192,height:96,stage:'solid',lighting:'pbr',environment:.10,keyIntensity:.15,views:[{id:'front',direction:[0,0,1],target:[0,0,0],orthoHeight:3}]};
  const load=async (n,assetLights)=>{
   const s=join(d,n+'.json');await writeFile(s,JSON.stringify({...p,assetLights}));
   await capture([file],s,join(d,n));return decodePng(await readFile(join(d,n,'front.png')));
  };
  const off=await load('off',false),on=await load('on',true),i=(x,y)=>(y*192+x)*4;
  assert.ok(on.rgba[i(58,35)]-off.rgba[i(58,35)]>35);
  assert.ok(on.rgba[i(155,35)]-off.rgba[i(155,35)]<15);
  assert.ok(on.rgba[i(58,35)]>on.rgba[i(58,35)+2]+15);
 }finally{await rm(d,{recursive:true,force:true});}
});
