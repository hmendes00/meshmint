import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {stageReadCommand} from '../stage/read.mjs';
import {encodePng} from '../atlas/png.mjs';
const png=(fn)=>encodePng({width:6,height:6,rgba:Uint8Array.from(Array.from({length:36},(_,i)=>fn(i%6,Math.floor(i/6))).flat())});
const gray=(g,a)=>[g,g,g,a];
const actor=png((x,y)=>gray(200,x>=1&&x<=4&&y>=1&&y<=4?128:0));
test('readability uses actual alpha, excludes ROI cut edges, and provides strict evidence',async()=>{
 const d=await mkdtemp(join(tmpdir(),'stage-read-')),config=join(d,'plan.json');
 try{
  await writeFile(join(d,'actor.png'),actor);
  await writeFile(join(d,'room.png'),png(()=>gray(100,255)));
  const plan={actor:'actor.png',background:'room.png',minDelta:.2};
  const run=async(id,over={},strict=true)=>{
   await writeFile(config,JSON.stringify({...plan,...over}));
   return stageReadCommand(config,join(d,id),strict);
  };
  const bad=await run('bad');
  assert.equal(bad.ok,false);assert.equal(bad.edgePixels,12);assert.equal(bad.passingFraction,0);
  assert.equal((await run('warn',{},false)).ok,true);
  const good=await run('good',{minDelta:.19});
  assert.equal(good.ok,true);assert.equal(good.passingFraction,1);
  assert.equal((await run('interior',{roi:[2,2,2,2]})).edgePixels,0);
  await writeFile(join(d,'boxed.png'),png(()=>gray(200,255)));
  assert.equal((await run('boxed',{actor:'boxed.png'})).edgePixels,0);
  await writeFile(join(d,'room.png'),png(()=>gray(100,128)));
  const transparent=await run('transparent');
  assert.equal(transparent.ok,false);assert.equal(transparent.edgePixels,12);assert.equal(transparent.passingFraction,0);
  assert.equal(transparent.unresolvedEdgePixels,12);assert.deepEqual(transparent.firstUnresolved,[1,1]);
  const resolved=await run('matte',{matte:'#000000',minDelta:.2});
  assert.equal(resolved.ok,true);assert.equal(resolved.edgePixels,12);assert.equal(resolved.passingFraction,1);
  assert.ok(resolved.meanDelta>.24&&resolved.meanDelta<.26);
  const white=await run('white',{matte:'#ffffff',minDelta:.1});
  assert.equal(white.ok,false);assert.equal(white.edgePixels,12);
  await writeFile(join(d,'room.png'),png((x)=>gray(100,x<=2?255:128)));
  const mixed=await run('mixed',{minDelta:.19,minFraction:.85},false);
  assert.equal(mixed.edgePixels,12);assert.equal(mixed.evaluatedEdgePixels,6);
  assert.equal(mixed.unresolvedEdgePixels,6);assert.equal(mixed.passingFraction,.5);
  await symlink('/etc/passwd',join(d,'escape.png'));
  await assert.rejects(run('escaped',{background:'escape.png'}),/inside the settings folder/);
 }finally{await rm(d,{recursive:true,force:true});}
});
