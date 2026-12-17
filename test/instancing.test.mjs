import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBytes} from 'gltf-validator';
import {build,buildAsync,auditMeshClearance,inspectStaticGeometry,checkRevision,snapshotRevision} from '../dist/index.js';

const json=glb=>{const n=new DataView(glb.buffer,glb.byteOffset,glb.byteLength).getUint32(12,true);return JSON.parse(new TextDecoder().decode(glb.subarray(20,20+n)));};
const crates=(n,extra=[])=>({name:'Crates',palette:{s:'#8a6a4a',m:'#555555'},parts:[
 ...Array.from({length:n},(_,i)=>({id:'b'+i,shape:'box',size:[.2,.2,.2],material:'s',at:[(i%8)*.3,.1,Math.floor(i/8)*.3],rotate:[0,i*7,0]})),...extra]});

test('auto instancing shares one mesh node and shrinks the file',async()=>{
 const off=build(crates(64)),on=build(crates(64),{instancing:'auto'});
 assert.equal(on.report.instancing.groups,1);
 assert.equal(on.report.instancing.instancedNodes,64);
 assert.equal(on.report.instancing.drawCallsSaved,63);
 assert.ok(on.glb.length<off.glb.length);
 const g=json(on.glb);
 assert.deepEqual(g.extensionsRequired,['EXT_mesh_gpu_instancing']);
 const node=g.nodes.find(n=>n.extensions?.EXT_mesh_gpu_instancing);
 assert.equal(node.extras.meshmint.instances.length,64);
 assert.equal((await validateBytes(on.glb)).issues.numErrors,0);
 // Off is the default and leaves bytes untouched.
 assert.deepEqual(build(crates(64),{instancing:'off'}).glb,off.glb);
});

test('only plain leaves are instanced; sockets, colliders and animated nodes stay separate',()=>{
 const r=crates(3,[{id:'hook',at:[0,1,0],socket:'lantern'},{id:'wall',at:[3,1,0],collider:{box:[.2,2,2]}}]);
 r.clips=[{name:'Bob',duration:1,loop:true,tracks:[{node:'b0',move:[[0,0,0,0],[.5,0,.1,0],[1,0,0,0]]}]}];
 const on=build(r,{instancing:'auto'});
 assert.equal(on.report.instancing.instancedNodes,2);
 const g=json(on.glb);
 assert.ok(g.nodes.some(n=>n.name==='b0'&&!n.extensions));
 assert.deepEqual(snapshotRevision(on.glb).markers.map(m=>m.id),snapshotRevision(build(r).glb).markers.map(m=>m.id));
});

test('audits read instanced exports exactly like separate nodes',()=>{
 const off=build(crates(16)).glb,on=build(crates(16),{instancing:'auto'}).glb;
 const a=inspectStaticGeometry(off),b=inspectStaticGeometry(on);
 assert.equal(b.triangles,a.triangles);
 for(const k of ['min','max'])a.bounds[k].forEach((x,i)=>assert.ok(Math.abs(x-b.bounds[k][i])<1e-6));
 const zones={zones:[{id:'last crate',min:[2.05,.05,.25],max:[2.15,.15,.35]},{id:'gap',min:[.12,.05,.05],max:[.18,.15,.1]}]};
 assert.deepEqual(auditMeshClearance(on,zones).zones.map(z=>[z.hitTriangles>0,z.enclosed]),auditMeshClearance(off,zones).zones.map(z=>[z.hitTriangles>0,z.enclosed]));
 assert.equal(snapshotRevision(on).metrics.triangles,snapshotRevision(off).metrics.triangles);
 // Geometry comparison matches instances to the nodes they replaced.
 assert.equal(checkRevision(off,on,{geometry:true}).pass,true);
 const moved=build({...crates(16),parts:crates(16).parts.map((p,i)=>i===5?{...p,at:[p.at[0],.3,p.at[2]]}:p)},{instancing:'auto'}).glb;
 const c=checkRevision(off,moved,{geometry:true});
 assert.deepEqual(c.issues.map(i=>[i.code,i.id]),[['GEOMETRY_CHANGED','/b5']]);
});

test('planExport compares shared, instanced and batched exports',async()=>{
 const {planExport}=await import('../dist/index.js');
 const many=await planExport(crates(64));
 const cost=Object.fromEntries(many.strategies.map(s=>[s.strategy,s]));
 assert.equal(cost.instanced.draws,1);assert.equal(cost.batched.draws,1);assert.equal(cost.shared.draws,64);
 assert.ok(cost.batched.bytes>cost.shared.bytes*1.5);
 // Batching is over the byte limit, so instancing wins where supported; without it, shared.
 assert.equal(many.recommended,'instanced');
 assert.equal(many.recommendedWithoutInstancing,'shared');
 assert.ok(many.unchecked.some(u=>u.area==='engine-support'));
});

test('CLI --instancing writes an instanced GLB',async()=>{
 const {spawnSync}=await import('node:child_process'),{mkdtempSync,writeFileSync,readFileSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const dir=mkdtempSync(join(tmpdir(),'mm-inst-'));
 try{
  writeFileSync(join(dir,'r.json'),JSON.stringify(crates(8)));
  const run=spawnSync(process.execPath,['cli.mjs',join(dir,'r.json'),join(dir,'out'),'--instancing'],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.equal(JSON.parse(run.stdout).instancing.instancedNodes,8);
  assert.deepEqual(json(readFileSync(join(dir,'out','model.glb'))).extensionsRequired,['EXT_mesh_gpu_instancing']);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
