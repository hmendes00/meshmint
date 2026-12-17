import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {encodePng} from '../atlas/png.mjs';
import {auditRoomPhysics} from '../stage/room-physics.mjs';
function layer(fn, origin=[0,0],opacity=1){
 const width=32,height=12,rgba=new Uint8Array(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)rgba[(y*width+x)*4+3]=fn(x,y);
 return {id:'deck',role:'play',factor:1,origin,opacity,bitmap:{width,height,rgba}};
}
test('physical records export separately in top-left room pixels and named event IDs',()=>{
 const p={pixelsPerMeter:80,solids:[{id:'floor',rect:[-8,10,16,2]}],platforms:[{id:'ledge',rect:[0,5,8,1]}],
   triggers:[{id:'marsh',rect:[8,12,10,8],event:'water'}],interactions:[{id:'easel',at:[3,9],event:'rest'}]};
 const r=auditRoomPhysics(p,[]);
 assert.deepEqual(r.manifest.axes,{x:'right',y:'down'});
 assert.equal(r.manifest.pixelsPerMeter,80);
 assert.equal(r.manifest.platforms[0].oneWay,'top');
 assert.equal(r.manifest.triggers[0].event,'water');
 assert.throws(()=>auditRoomPhysics({...p,interactions:[{id:'MARSH',at:[3,9],event:'rest'}]},[]),/Duplicate/);
});
test('surface audit uses world origin, top transition and effective alpha',()=>{
 const p={solids:[{id:'floor',rect:[-5,9,32,3],verify:{layer:'deck',tolerance:1,minCoverage:1}}]};
 const l=layer((x,y)=>y>=3?255:y===2?40:0,[-5,5]);
 const {manifest,issues}=auditRoomPhysics(p,[l]);
 assert.deepEqual(issues,[]);
 assert.deepEqual(manifest.checks[0].offsetRange,[-1,-1]);
 p.solids[0].rect[1]=11;
 assert.equal(auditRoomPhysics(p,[l]).issues[0].firstMissingWorldX,-5);
 p.solids[0].rect[1]=9;
 assert.equal(auditRoomPhysics(p,[{...l,opacity:.2}]).issues[0].matchedColumns,0);
});
test('edge budget catches short ghost overhang that an average coverage budget overlooks',()=>{
 const p={solids:[{id:'floor',rect:[0,3,32,3],verify:{layer:'deck',minCoverage:.85}}]};
 const l=layer((x,y)=>x>=2&&x<30&&y>=3?255:0);
 assert.deepEqual(auditRoomPhysics(p,[l]).issues,[]);
 p.solids[0].verify.maxEdgeGap=1;
 const r=auditRoomPhysics(p,[l]);
 assert.deepEqual(r.manifest.checks[0].edgeGaps,{left:2,right:2});
 assert.match(r.issues[0].message,/left 2 px, right 2 px/);
});
test('short collision cannot silently leave continuous walkable art unsupported',()=>{
 const p={solids:[{id:'floor',rect:[0,3,24,3],verify:{layer:'deck',tolerance:0}}]};
 const l=layer((x,y)=>y>=3?255:0);
 assert.equal(auditRoomPhysics(p,[l]).manifest.checks[0].coverage,1);
 assert.deepEqual(auditRoomPhysics(p,[l]).issues,[]);
 p.solids[0].verify.maxArtOverhang=0;
 const r=auditRoomPhysics(p,[l]);
 assert.equal(r.manifest.checks[0].matchedColumns,24);
 assert.deepEqual(r.issues[0].artOverhang,{left:0,right:8});
 assert.match(r.issues[0].message,/right 8 px past collider/);
});
test('one transparent column cannot hide a continued ledge to either side',()=>{
 const p={solids:[{id:'floor',rect:[8,3,16,3],verify:{layer:'deck',minCoverage:1,maxArtOverhang:0}}]};
 const l=layer((x,y)=>y>=3&&x!==7&&x!==24?255:0);
 const r=auditRoomPhysics(p,[l]);
 assert.deepEqual(r.manifest.checks[0].artOverhang,{left:8,right:8});
 assert.deepEqual(r.issues[0].artOverhang,{left:8,right:8});
 p.solids[0].verify.artGapTolerance=0;
 assert.deepEqual(auditRoomPhysics(p,[l]).issues,[]);
 const detached=layer((x,y)=>y>=3&&![6,7,24,25].includes(x)?255:0);
 delete p.solids[0].verify.artGapTolerance;
 assert.deepEqual(auditRoomPhysics(p,[detached]).issues,[]);
 p.solids[0].verify.artGapTolerance=2;
 assert.deepEqual(auditRoomPhysics(p,[detached]).issues[0].artOverhang,{left:8,right:8});
});
test('registered ledge guide isolates walkable art from wall and prop alpha',()=>{
 const v={layer:'deck',tolerance:0,minCoverage:1};
 const p={solids:[{id:'floor',rect:[-5,8,32,3],verify:v}]};
 const l={...layer(()=>255,[-5,5]),factor:[1,1]};
 assert.equal(auditRoomPhysics(p,[l]).issues[0].matchedColumns,0);
 v.guideMask='lip';
 const guide=layer((x,y)=>y>=3?255:0).bitmap;
 const r=auditRoomPhysics(p,[l],new Map([['lip',guide]]));
 assert.deepEqual(r.issues,[]);
 assert.equal(r.manifest.checks[0].guideMask,'lip');
 assert.throws(()=>auditRoomPhysics(p,[l]),/named room mask registered/);
 assert.throws(()=>auditRoomPhysics(p,[l],new Map([['lip',{...guide,width:12}]])),/32×12/);
});
test('one wall end can skip terminal checks without masking overall coverage',()=>{
 const v={layer:'deck',tolerance:0,minCoverage:.95,maxEdgeGap:0,maxArtOverhang:0,ignoreEdges:['left']};
 const p={platforms:[{id:'floor',rect:[0,3,32,1],verify:v}]};
 const l=layer((x,y)=>x>0&&y>=3?255:0);
 const r=auditRoomPhysics(p,[l]);
 assert.deepEqual(r.issues,[]);
 assert.deepEqual(r.manifest.checks[0].edgeGaps,{left:null,right:0});
 assert.deepEqual(r.manifest.checks[0].artOverhang,{left:null,right:0});
 assert.equal(r.manifest.checks[0].coverage,31/32);
 v.minCoverage=1;
 assert.equal(auditRoomPhysics(p,[l]).issues[0].firstMissingWorldX,0);
 v.minCoverage=.95;
 assert.equal(auditRoomPhysics(p,[layer((x,y)=>x<31&&y>=3?255:0)]).issues.length,1);
 v.ignoreEdges=['left','left'];
 assert.throws(()=>auditRoomPhysics(p,[l]),/once each/);
});
test('room CLI catches a 50 px guide overhang behind a one-column break on opaque art',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mm-room-guide-'));
 try{
  const width=72,height=9;
  const im=(fn)=>{
   const rgba=new Uint8Array(width*height*4);
   for(let y=0;y<height;y++)for(let x=0;x<width;x++)rgba[(y*width+x)*4+3]=fn(x,y);
   return encodePng({width,height,rgba});
  };
  await writeFile(join(dir,'wall.png'),im(()=>255));
  await writeFile(join(dir,'marker.png'),im((x,y)=>y>=3&&x!==21?255:0));
  const v={layer:'deck',guideMask:'lip',tolerance:0,minCoverage:1,maxArtOverhang:0};
  const room={width,height,cameras:[{id:'start',at:[0,0]}],masks:{lip:'marker.png'},
   layers:[{id:'deck',role:'play',image:'wall.png'}],
   physics:{solids:[{id:'floor',rect:[0,3,21,2],verify:v}]}};
  const recipe=join(dir,'room.json');
  async function run(label,exit){
   await writeFile(recipe,JSON.stringify(room));
   const out=join(dir,label),cmd=spawnSync(process.execPath,['cli.mjs','room',recipe,out,'--strict'],{encoding:'utf8'});
   assert.equal(cmd.status,exit,cmd.stderr||cmd.stdout);
   assert.ok(cmd.stdout.trim(),cmd.stderr);
   return {report:JSON.parse(cmd.stdout),physics:JSON.parse(await readFile(join(out,'room-physics.json'),'utf8'))};
  }
  const {report,physics}=await run('reject',1);
  assert.equal(report.issues[0].code,'ROOM_PHYSICS_ALIGNMENT');
  assert.deepEqual(physics.checks[0].artOverhang,{left:0,right:51}); // Includes the transparent column.
  assert.equal(physics.checks[0].coverage,1);
  v.ignoreEdges=['right'];
  const pass=await run('allow',0);
  assert.equal(pass.report.pass,true);
  assert.deepEqual(pass.physics.checks[0].artOverhang,{left:0,right:null});
 }finally{await rm(dir,{force:true,recursive:true});}
});

test('a short ledge on a very wide plate only spends work on columns probed',()=>{
 const bitmap={width:8192,height:64,rgba:new Uint8Array(8192*64*4)};
 for(let x=10;x<50;x++)bitmap.rgba[((32*8192)+x)*4+3]=255;
 const l={id:'deck',role:'play',factor:1,origin:[0,0],opacity:1,bitmap};
 const platforms=Array.from({length:24},(_,i)=>({id:'Span'+i,rect:[10,32,40,2],verify:{layer:'deck',tolerance:32,minCoverage:1,maxArtOverhang:0}}));
 const report=auditRoomPhysics({platforms},[l]);
 assert.equal(report.issues.length,0);
 assert.ok(report.manifest.checks.every(c=>c.matchedColumns===40&&c.artOverhang.right===0));
});
