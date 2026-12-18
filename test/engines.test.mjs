import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {buildAsync,buildLODs,ENGINES} from '../dist/index.js';
import {GODOT_IMPORT_SCRIPT} from '../dist/engine.js';
import {applyMeshMint} from '../engines/three/meshmint-three.mjs';

const file=p=>fileURLToPath(new URL('../'+p,import.meta.url));
const json=async p=>JSON.parse(await readFile(file(p),'utf8'));
const starter=await json('examples/starter-lantern.json');
const lantern=await json('examples/engine-lantern.json');
const plan=await json('examples/engine-lantern-lod.json');
const gltf=glb=>{const b=Buffer.from(glb);return JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12)));};
const named=(g,name)=>g.nodes.find(n=>n.name===name);
// A GLB hash without asset.generator, so these pins outlive version bumps.
const pin=glb=>{const b=Buffer.from(glb),n=b.readUInt32LE(12),j=JSON.parse(b.toString('utf8',20,20+n));delete j.asset.generator;
 return createHash('sha256').update(JSON.stringify(j)).update(b.subarray(20+n)).digest('hex');};

test('without an engine, exports are byte-identical to 0.87.0',async()=>{
 // Pins taken from the 0.87.0 build of the starter lantern and its LOD-REVIEW level.
 const base='894e51435c4e50b6880c9868c1e5896c474e2c3348451e8965584bb889b4825f';
 const plain=await buildAsync(structuredClone(starter));
 assert.equal(pin(plain.glb),base);
 assert.equal(plain.engine,undefined);
 assert.deepEqual((await buildAsync(structuredClone(starter),{engine:undefined})).glb,plain.glb);
 const lods=await buildLODs(structuredClone(starter),{levels:[{ratio:.5,maxError:.01,sides:4,drop:['rib-1','rib-3','rib-5','rib-7']}]});
 assert.deepEqual([lods.base,...lods.levels].map(l=>pin(l.glb)),[base,'2bc9958d7e63d1330bd7160ca506168ba267196a8d8e47cd3861ca43a50de0c8']);
 assert.equal(lods.combined,undefined);assert.equal(lods.engine,undefined);
});

test('godot: colliders become -convcolonly boxes, sockets stay, names are checked',async()=>{
 const a=await buildAsync(structuredClone(lantern),{engine:'godot'}),g=gltf(a.glb);
 const box=named(g,'body-collider-convcolonly'),mesh=g.meshes[box.mesh];
 assert.equal(mesh.primitives.length,1);assert.equal(mesh.primitives[0].material,undefined);
 assert.equal(g.accessors[mesh.primitives[0].attributes.POSITION].count,8);
 assert.equal(g.accessors[mesh.primitives[0].indices].count,36);
 assert.deepEqual(g.accessors[mesh.primitives[0].attributes.POSITION].max.map(x=>+x.toFixed(4)),[.35,.67,.35]);
 assert.deepEqual(box.translation.map(x=>+x.toFixed(4)),[0,.67,0]);
 assert.equal(box.extras.meshmint.kind,'collider');
 assert.ok(named(g,'hang-point'));
 const r=a.engine.report;
 assert.equal(r.engine,'godot');
 assert.deepEqual(r.colliders.map(c=>[c.id,c.node,c.result]),[['body-collider','body-collider-convcolonly','StaticBody3D "body-collider" with an 8-point ConvexPolygonShape3D']]);
 assert.equal(r.conventions.pivot,'base center');assert.deepEqual(r.warnings,[]);
 assert.deepEqual(a.engine.files('model.glb'),[],'a single build needs no Godot import settings');
 assert.equal(r.unchecked[0].area,'godot-import');
 // Godot reads "-col" and friends (with digits) as import instructions, and replaces / in names.
 const odd={name:'Odd',ground:true,palette:{a:'#888888'},parts:[{id:'pillar-col2',material:'a',shape:'box',size:[1,1,1]},{id:'base',use:'leg'}],
  components:{leg:[{id:'post',material:'a',shape:'box',size:[.2,1,.2],at:[1,.5,0]}]}};
 const o=(await buildAsync(odd,{engine:'godot'})).engine.report;
 assert.deepEqual(o.warnings.map(w=>w.code),['ENGINE_GODOT_SUFFIX']);
 assert.deepEqual(o.renamed,[{from:'base/post',to:'base_post'}]);
 const hidden=await buildAsync({...odd,parts:[{id:'keep',material:'a',shape:'box',size:[1,1,1]},{id:'trim-noimp',parts:[{id:'t',material:'a',shape:'box',size:[1,1,1]}]}]},{engine:'godot'});
 assert.deepEqual(hidden.engine.report.warnings.map(w=>w.code),['ENGINE_GODOT_SUFFIX']);
 assert.deepEqual((await buildAsync({...odd,ground:false,parts:[{id:'x',material:'a',shape:'box',size:[1,1,1],at:[0,2,0]}]},{engine:'godot'})).engine.report.warnings.map(w=>w.code),['ENGINE_PIVOT']);
});

test('unreal: colliders are UBX_<render mesh>_NN boxes; unity and three keep the GLB unchanged',async()=>{
 const u=await buildAsync(structuredClone(lantern),{engine:'unreal'}),g=gltf(u.glb);
 const box=named(g,'UBX_pedestal_00');
 assert.equal(g.meshes[box.mesh].name,'UBX_pedestal_00');
 assert.equal(g.accessors[g.meshes[box.mesh].primitives[0].attributes.POSITION].count,8);
 assert.equal(g.meshes[named(g,'pedestal').mesh].name,'pedestal');
 assert.equal(u.engine.report.conventions.converted.includes('centimeters'),true);
 const plain=await buildAsync(structuredClone(lantern));
 for(const engine of ['unity','three']){
  const a=await buildAsync(structuredClone(lantern),{engine});
  assert.deepEqual(a.glb,plain.glb,engine+' reads the collider extras as they are');
  assert.equal(a.engine.report.colliders[0].node,'body-collider');
  assert.ok(a.engine.report.helpers[0].path.startsWith('engines/'+engine+'/'));
 }
 await assert.rejects(buildAsync(structuredClone(lantern),{engine:'cryengine'}),e=>e.diagnostics[0].code==='ENGINE');
 assert.deepEqual([...ENGINES],['godot','unity','unreal','three']);
});

test('lod with an engine: one multi-LOD scene, contiguous ranges, and Godot import files',async()=>{
 const s=await buildLODs(structuredClone(lantern),{...structuredClone(plan),engine:'godot'}),g=gltf(s.combined.glb);
 assert.deepEqual(g.scenes[0].nodes.map(i=>g.nodes[i].name),['Waylight-Beacon_LOD0','Waylight-Beacon_LOD1','Waylight-Beacon_LOD2']);
 const lods=s.engine.lods;
 assert.deepEqual(lods.map(l=>[l.begin,l.end]),[[0,lods[1].begin],[lods[1].begin,lods[2].begin],[lods[2].begin,null]]);
 assert.ok(lods[1].begin>0&&lods[2].begin>lods[1].begin);
 assert.deepEqual(lods.map(l=>l.screenRelativeHeight),[.5,.25,0]);
 for(const [i,root] of g.scenes[0].nodes.entries())assert.deepEqual(g.nodes[root].extras.meshmint,{kind:'lod',...lods[i]});
 // Markers live once, in level 0; later levels carry _LOD<n> names and no dropped parts.
 const under=i=>[g.nodes[i].name,...(g.nodes[i].children??[]).flatMap(under)];
 const [l0,l1,l2]=g.scenes[0].nodes.map(under);
 assert.ok(l0.includes('body-collider-convcolonly')&&l0.includes('hang-point')&&l0.includes('rib-1'));
 assert.ok(l1.slice(1).every(n=>n.endsWith('_LOD1'))&&!l1.some(n=>n.startsWith('rib-1')||n.startsWith('body-collider')||n.startsWith('hang-point')));
 assert.ok(l2.includes('pedestal_LOD2')&&!l2.includes('finial_LOD2'));
 assert.deepEqual(new Set(g.materials.map(m=>m.name)),new Set(['iron','jade','ochre','ivory','shadow']));
 // The .import file sets a range on every mesh node of every level, and runs the shipped script.
 const files=s.combined.files('model.glb');
 assert.deepEqual(files.map(f=>f.name),['model.glb.import','meshmint_import.gd']);
 const settings=files[0].data,meshNodes=g.scenes[0].nodes.flatMap((root,level)=>{
  const out=[];const walk=(i,path)=>{const n=g.nodes[i],at=path+'/'+n.name;if(n.mesh!==undefined&&!n.name.endsWith('-convcolonly'))out.push([at.slice(1),level]);for(const c of n.children??[])walk(c,at);};
  walk(root,'');return out;});
 assert.equal(meshNodes.length,15+10+9);
 for(const [path,level] of meshNodes)assert.ok(settings.includes(JSON.stringify('PATH:'+path)+': {\n"mesh_instance/visibility_range_begin": '+(lods[level].begin||'0.0')),path);
 assert.match(settings,/meshes\/generate_lods=false/);assert.match(settings,/import_script\/path="meshmint_import.gd"/);
 assert.equal(files[1].data,await readFile(file('engines/godot/meshmint_import.gd'),'utf8'));
 assert.equal(files[1].data,GODOT_IMPORT_SCRIPT);
 // Per-level files are named for the engine too.
 assert.ok(named(gltf(s.levels[0].glb),'body-collider-convcolonly'));
 assert.ok(s.checked.includes('engine-lod-ranges')&&s.unchecked.some(u=>u.area==='godot-import'));
 // Deterministic: the same request gives the same bytes and files.
 const again=await buildLODs(structuredClone(lantern),{...structuredClone(plan),engine:'godot'});
 assert.deepEqual(again.combined.glb,s.combined.glb);assert.deepEqual(again.combined.files('model.glb'),files);
});

test('lod distances: explicit, validated, and reported when unused',async()=>{
 const levels=plan.levels.map((l,i)=>({...l,distance:[6,15][i]}));
 const s=await buildLODs(structuredClone(lantern),{levels,engine:'unity'});
 assert.deepEqual(s.engine.lods.map(l=>[l.begin,l.end]),[[0,6],[6,15],[15,null]]);
 assert.deepEqual(s.combined.files('model.glb'),[]);
 const u=await buildLODs(structuredClone(lantern),{levels,engine:'unreal'});
 assert.equal(u.combined,undefined);assert.ok(named(gltf(u.base.glb),'UBX_pedestal_00'));
 assert.deepEqual(u.engine.lods.map(l=>l.node),['lod0.glb','lod1.glb','lod2.glb']);
 const plain=await buildLODs(structuredClone(lantern),{levels});
 assert.deepEqual(plain.warnings.map(w=>w.code),['LOD_DISTANCE_UNUSED']);
 for(const bad of [[6,undefined],[6,4],[0,5]])
  await assert.rejects(buildLODs(structuredClone(lantern),{levels:plan.levels.map((l,i)=>({...l,distance:bad[i]})),engine:'godot'}),e=>e.diagnostics[0].path.endsWith('.distance'));
});

test('three: applyMeshMint builds a THREE.LOD that switches at the reported distances',async()=>{
 const s=await buildLODs(structuredClone(lantern),{...structuredClone(plan),engine:'three'});
 const b=Buffer.from(s.combined.glb),scene=(await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'')).scene;
 const {lods,colliders,sockets}=applyMeshMint(THREE,scene);
 assert.equal(lods.length,1);assert.equal(lods[0].name,'Waylight-Beacon');
 assert.deepEqual(colliders.map(c=>[c.object.name,c.size]),[['body-collider',[.7,1.34,.7]]]);
 assert.deepEqual(sockets.map(x=>[x.object.name,x.tag]),[['hang-point','hang']]);
 scene.updateMatrixWorld(true);
 const camera=new THREE.PerspectiveCamera(),center=lods[0].getWorldPosition(new THREE.Vector3()),[,d1,d2]=s.engine.lods.map(l=>l.begin);
 const at=d=>{camera.position.set(center.x,center.y,center.z+d);camera.updateMatrixWorld();lods[0].update(camera);return lods[0].getCurrentLevel();};
 assert.deepEqual([at(d1*.99),at(d1*1.01),at(d2*.99),at(d2*1.01),at(100)],[0,1,1,2,2]);
});

test('CLI --engine writes the engine files and keeps other commands strict',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'meshmint-engine-'));
 try{
  const run=(...a)=>spawnSync(process.execPath,[file('cli.mjs'),...a],{cwd:dir,encoding:'utf8'});
  const lod=run('lod',file('examples/engine-lantern.json'),file('examples/engine-lantern-lod.json'),'out','--engine','godot');
  assert.equal(lod.status,0,lod.stderr);
  const env=JSON.parse(lod.stdout);
  assert.deepEqual(env.engine.files,['model.glb','model.glb.import','meshmint_import.gd']);
  assert.ok(env.checked.includes('engine-lod-ranges'));
  // The engine folder holds only what Godot imports; review files sit in review/, which Godot skips (.gdignore).
  assert.deepEqual((await readdir(join(dir,'out'))).sort(),['meshmint_import.gd','model.glb','model.glb.import','review']);
  assert.deepEqual((await readdir(join(dir,'out','review'))).sort(),['.gdignore','lod-report.json','lod0.glb','lod0.svg','lod1.glb','lod1.svg','lod2.glb','lod2.svg']);
  const report=JSON.parse(await readFile(join(dir,'out','review','lod-report.json'),'utf8'));
  assert.equal(report.engine.engine,'godot');assert.equal(report.levels[1].file,'review/lod1.glb');
  const unreal=run('lod',file('examples/engine-lantern.json'),file('examples/engine-lantern-lod.json'),'out-unreal','--engine','unreal');
  assert.equal(unreal.status,0,unreal.stderr);
  assert.deepEqual(JSON.parse(unreal.stdout).engine.files,['lod0.glb','lod1.glb','lod2.glb']);
  assert.deepEqual((await readdir(join(dir,'out-unreal'))).sort(),['lod0.glb','lod1.glb','lod2.glb','review']);
  const b=run(file('examples/engine-lantern.json'),'build','--engine','unreal');
  assert.equal(b.status,0,b.stderr);
  assert.equal(JSON.parse(b.stdout).engine.colliders[0].node,'UBX_pedestal_00');
  for(const bad of [['inspect',file('examples/engine-lantern.json'),'--engine','godot'],[file('examples/engine-lantern.json'),'x','--engine','blender'],[file('examples/engine-lantern.json'),'y','--engine']]){
   const r=run(...bad);
   assert.equal(r.status,1);assert.match(r.stderr,/--engine/);
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('sRGB to linear uses fixed constants, so colors do not depend on the Node version',async()=>{
 const {srgbByteToLinear,hexToLinear}=await import('../dist/srgb.js');
 // 32 of the 256 bytes, 0x12 among them, come out one bit different from ** on Node 24.
 assert.equal(srgbByteToLinear(0x12),0.006048833022857055);
 assert.deepEqual(hexToLinear('#000000'),[0,0,0]);
 assert.equal(srgbByteToLinear(255),1);
 assert.throws(()=>srgbByteToLinear(256));
});
