import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,mkdtemp,access,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build,inspectStaticGeometry} from '../dist/index.js';
import {kitContract} from '../kit-contract/command.mjs';

const hash=x=>createHash('sha256').update(x).digest('hex');
const model=(moving=false)=>build({name:'Small doorway kit test',palette:{stone:'#a3a397'},parts:[
 {id:'west-wall',shape:'box',material:'stone',size:[.58,1.84,.43],at:[-.71,.92,0]},
 {id:'east-wall',shape:'box',material:'stone',size:[.58,1.84,.43],at:[.71,.92,0]},
 {id:'roof',shape:'box',material:'stone',size:[2,.19,.43],at:[0,1.915,0]},
 {id:'mate-west',socket:'mate',at:[moving?-.984:-1,.08,0]},
 {id:'mate-east',socket:'mate',at:[1,.08,0]}
]}).glb;
const profile={triangles:[36,36],width:[1.98,2.02],height:[1.9,2.15],depth:[.3,.5],floor:[-.002,.002],centerX:[-.01,.01],
 markers:[{id:'mate-west',at:[-1,.08,0],identityBasis:true},{id:'mate-east',at:[1,.08,0],identityBasis:true}],
 zones:[{id:'opening',min:[-.47,.08,-.72],max:[.53,1.53,.72]}],keepTriangleCount:true,boundsTolerance:.002};
const fit={zone:'opening',axis:'x',from:[-.36,.36],anchors:[-.88,.88],margin:.015};
const manifest=root=>join(root,'kit.json');
const write=async (root,data)=>writeFile(manifest(root),JSON.stringify(data));
async function setup(body){
 const root=await mkdtemp(join(tmpdir(),'mesh-kit-contract-'));
 try {await writeFile(join(root,'base.glb'),model());await writeFile(join(root,'socket-slip.glb'),model(true));await body(root);}
 finally{await rm(root,{force:true,recursive:true});}
}
test('apply one shared asymmetric opening fit to three pinned members, lock grid mates and exact counts',async()=>{
 await setup(async root=>{
  await write(root,{profile:{...profile,openingFit:fit},assets:['stone','coral','timber'].map(id=>({id,file:'base.glb',expectedSha256:hash(model())}))});
  const out=join(root,'ready');
  const r=await kitContract(manifest(root),out);
  assert.ok(r.ok,r.assets.flatMap(r=>r.issues.map(i=>i.detail)).join('\n'));
  assert.deepEqual(r.openingFit.map,[[-.88,-.88],[-.36,-.485],[.36,.545],[.88,.88]]);
  for(const a of r.assets){
   assert.equal(a.triangles,36);assert.equal(a.clearance.zones[0].hitTriangles,0);
   assert.equal(hash(await readFile(join(out,a.id+'.glb'))),a.sha256);
  }
  assert.deepEqual(inspectStaticGeometry(await readFile(join(out,'stone.glb'))).frames,inspectStaticGeometry(model()).frames);
  await assert.rejects(kitContract(manifest(root),out),/new output directory/);
 });
});
test('one stale source or failed clearance rejects the whole release, with names and no partial output',async()=>{
 await setup(async root=>{
  const out=join(root,'no-artifact');
  await write(root,{profile,assets:[{id:'old-aperture',file:'base.glb',baseline:'base.glb'},{id:'slipped-mate',file:'socket-slip.glb',baseline:'base.glb'},{id:'stale',file:'base.glb',baseline:'base.glb',expectedSha256:'0'.repeat(64)}]});
  const r=await kitContract(manifest(root),out);
  assert.equal(r.ok,false);
  assert.equal(r.assets[0].issues[0].code,'CLEARANCE');
  assert.ok(r.assets[1].issues.some(x=>x.code==='MARKER_MOVED'));
  assert.match(r.assets[2].issues[0].detail,/pinned/);
  await assert.rejects(access(out),{code:'ENOENT'});
  const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
  const command=spawnSync(process.execPath,[cli,'kit-release',manifest(root),out],{encoding:'utf8'});
  assert.equal(command.status,1);assert.equal(JSON.parse(command.stdout).ok,false);
  await assert.rejects(access(out),{code:'ENOENT'});
 });
});
test('source traversal and impossible opening contracts fail closed',async()=>{
 await setup(async root=>{
  await write(root,{profile:{...profile,openingFit:fit},assets:[{id:'escape',file:'../base.glb'}]});
  const r=await kitContract(manifest(root));assert.equal(r.ok,false);assert.match(r.assets[0].issues[0].detail,/relative/);
  await write(root,{profile:{...profile,openingFit:{...fit,anchors:[-.46,.52]}},assets:[{id:'broken',file:'base.glb'}]});
  await assert.rejects(kitContract(manifest(root)),/strictly between/);
 });
});
