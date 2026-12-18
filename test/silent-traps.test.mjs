// Regressions for the two silent failures the no-MeshMint benchmark found, and the reports that now flag them.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildAsync,auditColliderCoverage,buildHeroSculpt} from '../dist/index.js';
import {spriteOriginWarnings} from '../sprites/command.mjs';

const read=p=>JSON.parse(readFileSync(new URL('../'+p,import.meta.url),'utf8'));
const codes=r=>r.diagnostics.map(d=>d.code);

test('ground: true says how far it moved the origin; "y" keeps the authored X/Z origin',async()=>{
 const cart=read('bench/tasks/sprite-8dir/start/cart.json');
 const centered=await buildAsync(cart),warning=centered.report.diagnostics.find(d=>d.code==='GROUND_SHIFTED');
 assert.ok(warning,JSON.stringify(centered.report.diagnostics));
 assert.equal(warning.severity,'warning');
 // The shafts on one side and the lamp post on the other set the bounds: both are named, with the shift in meters.
 assert.match(warning.message,/0\.275 m in X\/Z.*\(handle\).*\(lantern\)/);
 assert.deepEqual(centered.report.ground,{mode:'center',shift:[0.27455,0,0]});
 // "center" is the same build without the warning; strict does not turn this judgement call into an error.
 const explicit=await buildAsync({...cart,ground:'center'});
 assert.deepEqual(explicit.glb,centered.glb);assert.ok(!codes(explicit.report).includes('GROUND_SHIFTED'));
 assert.ok(codes((await buildAsync(cart,{strict:true})).report).includes('GROUND_SHIFTED'));
 const floor=await buildAsync({...cart,ground:'y'});
 assert.deepEqual(floor.report.ground,{mode:'y',shift:[0,0,0]});assert.deepEqual(codes(floor.report),[]);
 assert.equal(floor.report.bounds.min[1],0);assert.ok(Math.abs(floor.report.bounds.min[0]+1.449)<1e-3,'X keeps the authored origin');
 // An engine export accepts the authored origin on the floor as the pivot.
 const godot=await buildAsync({...cart,ground:'y'},{engine:'godot'});
 assert.ok(!godot.engine.report.warnings.some(w=>w.code==='ENGINE_PIVOT'));assert.match(godot.engine.report.conventions.pivot,/authored origin/);
 await assert.rejects(buildAsync({...cart,ground:'x'}),/ground/);
});

test('a collider that stops below the lid handle is reported, by part and by how much',async()=>{
 const barrel=read('bench/tasks/engine-export/start/barrel.json');
 const withCollider=c=>({...barrel,parts:[...barrel.parts,{id:'barrel-collider',...c}]});
 // The benchmark agent's collider: from the floor to the lid, 2 cm short of the handle.
 const short=await buildAsync(withCollider({collider:{box:[0.77,0.95,0.77]},at:[0,0.475,0]}));
 const handle=short.report.diagnostics.find(d=>d.code==='COLLIDER_PARTIAL'&&d.path==='$part.lid-handle');
 assert.ok(handle,JSON.stringify(short.report.diagnostics));assert.match(handle.message,/0\.02 m \(\+Y/);
 // The same check reads any GLB, here the Godot export with its -convcolonly box.
 const godot=await buildAsync(withCollider({collider:{box:[0.77,0.95,0.77]},at:[0,0.475,0]}),{engine:'godot'});
 const g=auditColliderCoverage(godot.glb);
 assert.equal(g.ok,false);assert.deepEqual(g.parts.find(p=>p.id==='lid-handle'),{id:'lid-handle',outside:0.02,side:'+Y',vertices:48,of:96});
 // Covering the handle and allowing the tap and rope to stick out leaves nothing to report.
 const good=await buildAsync(withCollider({collider:{box:[0.76,0.97,0.76],allowOutside:['tap*','rope-loop']},at:[0,0.485,0]}));
 assert.deepEqual(codes(good.report),[]);
 const r=auditColliderCoverage(good.glb);
 assert.equal(r.ok,true);assert.deepEqual(r.checked,['collider-coverage','collider-floor','collider-size']);
 assert.deepEqual(r.parts.map(p=>[p.id,p.allowed]),[['tap',true],['tap-handle',true],['rope-loop',true]]);
 // Without allowOutside the accessories are still reported: the tap partly, the handle as outside every collider.
 const plain=auditColliderCoverage((await buildAsync(withCollider({collider:{box:[0.76,0.97,0.76]},at:[0,0.485,0]}))).glb);
 assert.deepEqual(plain.warnings.map(w=>w.code+' '+w.path),['COLLIDER_PARTIAL $part.tap','COLLIDER_PARTIAL $part.rope-loop','COLLIDER_UNCOVERED $part']);
 assert.equal(auditColliderCoverage((await buildAsync(withCollider({collider:{box:[0.76,0.97,0.76]},at:[0,0.485,0]}))).glb,{allow:['tap*','rope-*']}).ok,true);
 // Too low and too big.
 const big=auditColliderCoverage((await buildAsync(withCollider({collider:{box:[1.2,1.2,1.2]},at:[0,0.5,0]}))).glb);
 assert.deepEqual(big.warnings.map(w=>w.code),['COLLIDER_BELOW_FLOOR','COLLIDER_OVERSIZED']);
 assert.match(big.warnings[0].message,/0\.1 m below/);
 // No collider at all is not a pass.
 assert.deepEqual(auditColliderCoverage((await buildAsync(barrel)).glb).warnings.map(w=>w.code),['COLLIDER_NONE']);
});

test('a carve the grid barely registers is reported with its measured depth',async()=>{
 const idol=read('bench/tasks/sculpt-detail/start/idol.json');
 const scar={id:'scar',shape:'stroke',op:'carve',points:[[0.18,-0.02,0.319,0.018],[0.33,-0.25,0.223,0.018]],blend:0.004};
 const r=buildHeroSculpt({...idol,brushes:[...idol.brushes,scar]}).report,b=r.brushes.find(x=>x.id==='scar');
 assert.equal(b.status,'visible');
 assert.equal(b.depth.samples,16);assert.ok(b.depth.achieved.median<b.depth.requested.median/2,JSON.stringify(b.depth));
 const w=r.warnings.find(x=>x.code==='SCULPT_SHALLOW');
 assert.ok(w);assert.equal(w.path,'$.brushes.'+idol.brushes.length);assert.match(w.message,/finer level first/);
 assert.ok(r.checked.includes('carve-depth'));
});

test('a sprite origin far from where the asset stands is flagged',async()=>{
 const box=(at)=>({name:'crate',palette:{a:'#806040'},parts:[{id:'body',shape:'box',size:[1,1,1],material:'a',at}]});
 const centered=Buffer.from((await buildAsync(box([0,.5,0]))).glb),off=Buffer.from((await buildAsync(box([2,.5,0]))).glb);
 assert.deepEqual(await spriteOriginWarnings(centered,[0,0,0]),[]);
 assert.deepEqual((await spriteOriginWarnings(off,[0,0,0])).map(w=>w.path),['$sprites.origin']);
 assert.deepEqual((await spriteOriginWarnings(centered,[0,.6,0])).map(w=>w.path),['$sprites.origin.1']);
});
