import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {buildAsync} from '../dist/index.js';
import {spriteSheet} from '../sprites/command.mjs';
import {spriteBatch} from '../sprites/batch.mjs';

// Opt-in like the other browser tests: a `chromium` that only answers --version (as on CI runners
// whose sandbox cannot start) must not turn these into failures.
const chrome=process.env.MESHMINT_CHROME;
let available=Boolean(chrome);
if(available)try{execFileSync(chrome,['--version'],{timeout:4000,stdio:'ignore'});}catch{available=false;}
test('incremental camera-locked rebuild keeps unchanged bytes and falls back on invalid receipts', {skip:!available},async()=>{
 const d=await mkdtemp(join(tmpdir(),'mm-incr-'));
 try{
  const fixture=JSON.parse(await readFile(new URL('../examples/character-warden.json',import.meta.url)));
  const file=join(d,'actor.glb');await writeFile(file,(await buildAsync(fixture,{strict:true})).glb);
  const plan={width:96,height:96,target:[.14,.58,0],orthoHeight:1.6,trim:true,fps:4,clips:[{clip:'lift',id:'lift'},{clip:'lift',id:'alternate'}]};
  const [a,b,c,x,y]=['a','b','c','x','y'].map(s=>join(d,s));
  assert.deepEqual((await spriteSheet(file,plan,a,{incremental:true})).incremental.rendered,['lift','alternate']);
  const revised=structuredClone(plan);revised.clips[1].fps=6;
  const f=await spriteSheet(file,revised,b,{reuseFrom:a});
  assert.deepEqual(f.incremental,{reused:['lift'],rendered:['alternate']});
  assert.deepEqual(await readFile(join(a,'lift.png')),await readFile(join(b,'lift.png')));
  const A=JSON.parse(await readFile(join(a,'sprite-sheet.json'))), B=JSON.parse(await readFile(join(b,'sprite-sheet.json')));
  assert.deepEqual(A.pivot,B.pivot);assert.deepEqual(A.clips.lift,B.clips.lift);
  await writeFile(join(b,'lift.png'),'Broken cache');
  assert.deepEqual((await spriteSheet(file,revised,c,{reuseFrom:b})).incremental,{reused:['alternate'],rendered:['lift']});
  assert.deepEqual(await readFile(join(a,'lift.png')),await readFile(join(c,'lift.png')));
  const settings=join(d,'batch.json'), one={...plan,clips:[plan.clips[0]]};
  for(const id of ['main','npc'])await writeFile(join(d,id+'.json'),JSON.stringify(one));
  await writeFile(settings,JSON.stringify({actors:['main','npc'].map(id=>({id,asset:'actor.glb',plan:id+'.json'}))}));
  assert.equal((await spriteBatch(settings,x)).renderedClips,2);
  await writeFile(join(d,'main.json'),JSON.stringify({...one,ink:{palette:[{at:0,color:'#ff0000'},{at:1,color:'#ffff00'}]}}));
  const batch=await spriteBatch(settings,y,{reuseFrom:x});
  assert.equal(batch.renderedClips,1);assert.equal(batch.reusedClips,1);
  assert.deepEqual(await readFile(join(x,'npc/lift.png')),await readFile(join(y,'npc/lift.png')));
  assert.notDeepEqual(await readFile(join(x,'main/lift.png')),await readFile(join(y,'main/lift.png')));
 }finally{await rm(d,{recursive:true,force:true});}
});

test('automatically registered regional ink affects only the opted-in clip and preserves every sprite alpha byte', {skip:!available},async()=>{
 const d=await mkdtemp(join(tmpdir(),'mm-region-'));
 try{
  const fixture=JSON.parse(await readFile(new URL('../examples/character-warden.json',import.meta.url)));
  const asset=join(d,'actor.glb');await writeFile(asset,(await buildAsync(fixture,{strict:true})).glb);
  const plan={width:96,height:96,target:[.14,.58,0],orthoHeight:1.6,fps:4,clips:[{clip:'lift',id:'lift'},{clip:'lift',id:'rain'}]};
  const original=join(d,'original'),revised=join(d,'revised');
  await spriteSheet(asset,plan,original,{incremental:true});
  plan.clips[1].regionInk=[{id:'cape',nodes:['cape'],ink:{palette:[{at:0,color:'#111111'},{at:1,color:'#22441f'}]}}];
  assert.deepEqual((await spriteSheet(asset,plan,revised,{reuseFrom:original})).incremental,{reused:['lift'],rendered:['rain']});
  const {decodePng}=await import('../atlas/png.mjs');
  const a=decodePng(await readFile(join(original,'rain.png'))),b=decodePng(await readFile(join(revised,'rain.png')));
  assert.equal(a.width,b.width);assert.equal(a.height,b.height);
  let changed=0;
  for(let i=0;i<a.rgba.length;i+=4){
   assert.equal(a.rgba[i+3],b.rgba[i+3]);
   if(a.rgba[i]!==b.rgba[i]||a.rgba[i+1]!==b.rgba[i+1]||a.rgba[i+2]!==b.rgba[i+2])changed++;
  }
  assert.ok(changed>100);
  assert.deepEqual(await readFile(join(original,'lift.png')),await readFile(join(revised,'lift.png')));
 }finally{await rm(d,{recursive:true,force:true});}
});
