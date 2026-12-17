import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {characterReview} from '../capture/character-review.mjs';
import {decodePng,encodePng} from '../atlas/png.mjs';
const png=(red=30,depth=255)=>encodePng({width:12,height:12,rgba:Uint8Array.from(Array.from({length:144},(_,i)=>[red,30,30,i===78?depth:0]).flat())});
test('registered part review finds earliest failure, weights alpha and writes matching crops',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'character-review-'));
 try{
  const plan=join(dir,'review.json');
  for(const [name,value] of [['base',png()],['red',png(240)],['visible',png()],['hidden',png(30,127)]])await writeFile(join(dir,name+'.png'),value);
  const sample={view:'quarter',clip:'lift',before:'base.png',after:'red.png',parts:[{id:'eye',before:'visible.png',after:'visible.png'}]};
  await writeFile(plan,JSON.stringify({samples:[{...sample,time:.65},{...sample,time:.28,after:'base.png',parts:[{...sample.parts[0],after:'hidden.png'}]}]}));
  const report=await characterReview(plan,join(dir,'out'),true);
  assert.equal(report.ok,false);assert.equal(report.firstFailure.code,'PART_VISIBILITY_LOSS');assert.equal(report.firstFailure.time,.28);
  assert.equal(report.firstFailure.part,'eye');assert.equal(report.issues[1].code,'PART_COLOR_CHANGE');
  assert.deepEqual(report.firstFailure.evidence.rect,[2,2,9,9]);
  for(const k of ['before','after'])assert.equal(decodePng(await readFile(join(dir,'out',report.firstFailure.evidence[k]))).width,9);
 }finally{await rm(dir,{force:true,recursive:true});}
});
test('capture shorthand derives paired paths and pose data from a capture report',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'character-review-'));
 try{
  const c=join(dir,'cmp');await mkdir(c);
  for(const n of ['front-base.png','front-revision.png','front-base-mask-eye.png','front-revision-mask-eye.png'])await writeFile(join(c,n),png());
  await writeFile(join(c,'capture-report.json'),JSON.stringify({views:[{id:'front',pose:{clip:'lift',time:.28}}]}));
  const plan=join(dir,'review.json');await writeFile(plan,JSON.stringify({capture:'cmp',parts:[{id:'eye'}]}));
  const report=await characterReview(plan,join(dir,'out'),true);
  assert.equal(report.ok,true);assert.equal(report.samples[0].clip,'lift');assert.equal(report.samples[0].time,.28);
 }finally{await rm(dir,{force:true,recursive:true});}
});
function pixels(entries){
 const rgba=new Uint8Array(12*12*4);
 for(const [x,y,vals] of entries)rgba.set(vals,4*(12*y+x));
 return encodePng({width:12,height:12,rgba});
}
test('revision scope counts visible changed pixels, rejects one off-target channel, and emits exact bounds',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'revision-scope-'));
 try{
  const plan=join(dir,'plan.json');
  const base=pixels([[1,2,[20,0,0,128]],[3,4,[4,0,0,255]],[5,5,[40,30,20,0]]]);
  const after=pixels([[1,2,[21,0,0,128]],[3,4,[5,0,0,255]],[5,5,[12,11,10,0]]]);
  for(const [name,value] of [['before',base],['after',after],['allowed',pixels([[1,2,[0,0,0,255]]])]])await writeFile(join(dir,name+'.png'),value);
  const sample={view:'front',before:'before.png',after:'after.png',scope:{mask:'allowed.png'}};
  await writeFile(plan,JSON.stringify({samples:[sample]}));
  const bad=await characterReview(plan,join(dir,'bad'),true);
  const row=bad.samples[0].scope;
  assert.equal(bad.pass,false);
  assert.equal(bad.firstFailure.code,'EDIT_OUTSIDE_SCOPE');
  assert.deepEqual(row.outsideBounds,[3,4,1,1]);
  assert.deepEqual([row.allowedPixels,row.insideChangedPixels,row.outsideChangedPixels],[1,1,1]);
  const diff=decodePng(await readFile(join(dir,'bad',row.evidence)));
  assert.deepEqual([...diff.rgba.slice((4*12+3)*4,(4*12+4)*4)],[251,70,86,255]);
  for(const [name,scope] of [['tolerated',{maxOutsidePixels:1}],['missing',{pixelTolerance:1}]]){
   await writeFile(plan,JSON.stringify({samples:[{...sample,scope:{...sample.scope,...scope}}]}));
   const r=await characterReview(plan,join(dir,name),true);
   assert.equal(r.pass,name==='tolerated');
   if(!r.pass)assert.equal(r.firstFailure.code,'EDIT_NOT_VISIBLE');
  }
 }finally{await rm(dir,{force:true,recursive:true});}
});
test('capture scope never uses a larger candidate mask, and protects local support independently',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'revision-mask-'));
 try{
  const c=join(dir,'cmp');await mkdir(c);
  const base=pixels([[1,2,[20,0,0,255]],[1,3,[20,0,0,255]],[3,4,[4,0,0,255]]]);
  const after=pixels([[1,2,[30,0,0,255]],[1,3,[20,0,0,255]],[3,4,[5,0,0,255]]]);
  const m=l=>pixels(l.map(x=>[...x,[0,0,0,255]]));
  for(const [name,value] of Object.entries({
   'front-base':base,'front-revision':after,
   'front-base-mask-approved':m([[1,2]]),'front-revision-mask-approved':m([[1,2],[3,4]]),
   'front-base-mask-eye':m([[1,2],[1,3]]),'front-revision-mask-eye':m([[1,3],[3,4]]),
  }))await writeFile(join(c,name+'.png'),value);
  await writeFile(join(c,'capture-report.json'),JSON.stringify({views:[{id:'front',pose:{clip:'tilt',time:.125}}]}));
  const plan=join(dir,'review.json');
  await writeFile(plan,JSON.stringify({capture:'cmp',scope:{id:'approved'},parts:[{id:'eye',maxSupportLoss:0}]}));
  const r=await characterReview(plan,join(dir,'out'),true);
  assert.deepEqual(r.issues.map(i=>i.code),['EDIT_OUTSIDE_SCOPE','PART_SUPPORT_LOSS']);
  assert.deepEqual(r.samples[0].parts.map(p=>[p.visibilityLoss,p.supportLoss]),[[0,.5]]);
 }finally{await rm(dir,{force:true,recursive:true});}
});
