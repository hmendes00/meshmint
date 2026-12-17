import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build,buildLODs,batchMeshes,auditMeshClearance,checkRevision} from '../dist/index.js';
import {auditRouteClearance} from '../dist/route-clearance.js';
import {premiumGate} from '../dist/premium-gate.js';

const envelope=r=>{
 assert.equal(typeof r.ok,'boolean');
 assert.ok(Array.isArray(r.checked)&&Array.isArray(r.unchecked)&&Array.isArray(r.warnings));
 for(const w of r.warnings)assert.ok(typeof w.code==='string'&&typeof w.path==='string'&&typeof w.message==='string');
};
const boxes=n=>({name:'Crates',palette:{s:'#8a6a4a'},parts:Array.from({length:n},(_,i)=>({id:'b'+i,shape:'box',size:[.2,.2,.2],material:'s',at:[(i%8)*.3,.1,Math.floor(i/8)*.3]}))});

test('checks share the envelope',async()=>{
 const glb=build(boxes(2)).glb;
 envelope(auditMeshClearance(glb,{zones:[{id:'z',min:[5,5,5],max:[6,6,6]}]}));
 envelope(checkRevision(glb,glb));
 envelope(premiumGate([],{}));
 // An asset without colliders is refused rather than passed vacuously.
 assert.throws(()=>auditRouteClearance(glb,{body:{size:[.5,1,.5]},points:[[0,0,-1],[0,0,1]]}),/box colliders/);
 const walled=build({...boxes(1),parts:[...boxes(1).parts,{id:'wall',at:[3,1,0],collider:{box:[.2,2,2]}}]}).glb;
 const route=auditRouteClearance(walled,{body:{size:[.5,1,.5]},points:[[0,0,-1],[0,0,1]]});
 envelope(route);
 assert.equal(route.ok,true);
 assert.ok(route.unchecked.some(u=>u.enable==='mesh-clearance'));
});

test('a missed LOD target is a warning, not a silent success',async()=>{
 const r=await buildLODs(boxes(1),{levels:[{ratio:.5,maxError:.001}]});
 envelope(r);
 assert.equal(r.ok,true);
 assert.deepEqual(r.warnings.map(w=>[w.code,w.path]),[['LOD_TARGET_MISSED','$lod.levels.0'],['LOD_NO_REDUCTION','$lod.levels.0']]);
 assert.ok(r.unchecked.some(u=>u.enable==='lod-review'));
});

test('batching that inflates shared meshes says so',async()=>{
 const r=(await batchMeshes(boxes(64))).report;
 envelope(r);
 assert.ok(r.after.bytes>r.before.bytes*1.5);
 assert.ok(r.warnings.some(w=>w.code==='BATCH_BYTES_GROWTH'));
 const single=(await batchMeshes(boxes(1))).report;
 assert.ok(single.warnings.some(w=>w.code==='BATCH_NO_MERGE'));
});

test('premium gate states that evidence is recorded, not verified',()=>{
 assert.ok(premiumGate([],{}).unchecked.some(u=>u.area==='evidence'));
});

test('CLI prints warnings as JSON lines on stderr and the report on stdout',()=>{
 const dir=mkdtempSync(join(tmpdir(),'mm-outcome-'));
 try{
  writeFileSync(join(dir,'r.json'),JSON.stringify(boxes(1)));
  writeFileSync(join(dir,'lod.json'),JSON.stringify({levels:[{ratio:.5,maxError:.001}]}));
  const run=spawnSync(process.execPath,['cli.mjs','lod',join(dir,'r.json'),join(dir,'lod.json'),join(dir,'out')],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const report=JSON.parse(run.stdout);
  envelope(report);
  const lines=run.stderr.trim().split('\n').map(l=>JSON.parse(l));
  assert.deepEqual(lines.map(l=>[l.code,l.severity]),[['LOD_TARGET_MISSED','warning'],['LOD_NO_REDUCTION','warning']]);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
