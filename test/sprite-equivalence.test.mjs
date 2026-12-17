import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {encodePng,decodePng} from '../atlas/png.mjs';
import {checkSpriteEquivalence} from '../sprites/equivalence.mjs';
import {checkShippedAtlas} from '../sprites/shipped.mjs';

async function data(t){
 const root=await mkdtemp(join(tmpdir(),'mm-sprite-equivalence-')),source=join(root,'source');
 t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(source);
 const write=(name,v)=>writeFile(join(root,name),JSON.stringify(v));
 const a0=[[5,8,[219,20,40,255]],[8,11,[210,100,40,93]],[7,9,[55,22,37,244]]];
 const a1=[[9,11,[70,192,40,255]],[8,11,[210,100,40,93]]];
 for(const [id,states] of Object.entries({idle:[a0,a0],act:[a0,a1]})){
  const rgba=new Uint8Array(136*68*4);
  states.forEach((list,i)=>list.forEach(([x,y,p])=>rgba.set(p,(x+2+i*68+(y+2)*136)*4)));
  await writeFile(join(source,id+'.png'),encodePng({width:136,height:68,rgba}));
 }
 const frame=(i,b,time)=>({time,rect:[2+68*i,2,64,64],alphaBounds:b});
 const base={format:'meshmint.sprite.v1',frameSize:[64,64],pivot:[32.125,47],padding:2,clips:{
  idle:{image:'idle.png',sheetSize:[136,68],duration:1,loop:true,frames:[frame(0,[5,8,4,4],0),frame(1,[5,8,4,4],.5)]},
  act:{image:'act.png',sheetSize:[136,68],duration:1,loop:false,events:[{name:'knock',time:1,frame:1}],frames:[frame(0,[5,8,4,4],0),frame(1,[8,11,2,1],1)]}
 }};
 await write('source/sprite-sheet.json',base);
 const rgba=new Uint8Array(20*12*4);
 // Texture region for the second pose comes first; first pose rotates clockwise.
 for(const [x,y,p] of a0)rgba.set(p,(11+(3-(y-8))+(6+x-5)*20)*4);
 for(const [x,,p] of a1)rgba.set(p,(3+x-8+2*20)*4);
 rgba.set([241,180,35,0],(11+6*20)*4);
 await writeFile(join(root,'packed.png'),encodePng({width:20,height:12,rgba}));
 const f=(time)=>({time,texture:'packed.png',rect:[11,6,4,4],offset:[5,8],rotate:90});
 const p={format:'meshmint.sprite-pack.v1',frameSize:[64,64],pivot:[32.125,47],textures:['packed.png'],clips:{
  act:{duration:1,loop:false,events:[{name:'knock',time:1}],frames:[f(0),{time:1,texture:'packed.png',rect:[3,2,2,1],offset:[8,11],pivot:[32.125,47]}]},
  idle:{duration:1,loop:true,frames:[f(0),f(.5)]}
 }};
 await write('budget-textures.json',{textures:['packed.png']});
 return{root,source,write,p,async verify(change){const copy=structuredClone(p);change?.(copy);await write('pack.json',copy);return checkSpriteEquivalence(source,join(root,'pack.json'));}};
}
test('reordered PNG, clockwise crop and repeated region preserve all logical frames and cues',async t=>{
 const d=await data(t);
 const r=await d.verify();
 assert.equal(r.frames,4);assert.equal(r.rotatedFrames,3);assert.equal(r.reusedFrames,2);assert.equal(r.cues,1);
 assert.equal(r.ship.textures[0].width,20);
});
test('pack verification localizes a pixel mutation accepted by the texture budget checker',async t=>{
 const d=await data(t),file=join(d.root,'packed.png');
 const im=decodePng(await readFile(file));im.rgba[(3+2*20)*4]++;
 await writeFile(file,encodePng(im));
 const old=await checkShippedAtlas(join(d.root,'budget-textures.json'),{maxBytes:10000,maxDecodedRGBABytes:10000});
 assert.equal(old.ok,true);
 await assert.rejects(d.verify(),e=>{
  const a=e.diagnostics[0];assert.equal(a.code,'SPRITE_PACK_PIXELS');
  assert.equal(a.clip,'act');assert.equal(a.frame,1);assert.equal(a.changedPixels,1);
  assert.deepEqual(a.changedBounds,[8,11,1,1]);assert.equal(a.first.actual[0],211);
  return true;
 });
});
test('offset, pivot, tick, missing clips and wrong cue associations fail rather than silently pass',async t=>{
 const d=await data(t);
 const edits=[
  ['SPRITE_PACK_PIXELS',p=>p.clips.act.frames[0].offset[0]++],
  ['SPRITE_PACK_PIXELS',p=>p.clips.act.frames[0].rotate=0],
  ['SPRITE_PACK_PIVOT',p=>p.clips.act.frames[1].pivot[0]++],
  ['SPRITE_PACK_TIMELINE',p=>p.clips.idle.frames[1].time+=1e-9],
  ['SPRITE_PACK_CLIPS',p=>delete p.clips.idle],
  ['SPRITE_PACK_CUE',p=>p.clips.act.events[0].frame=0],
  ['SPRITE_PACK_FORMAT',p=>p.clips.act.frames[0].rect[0]+=100],
  ['SPRITE_PACK_FORMAT',p=>p.textures=['../packed.png']]
 ];
 for(const [code,edit] of edits)await assert.rejects(d.verify(edit),e=>e.diagnostics[0].code===code);
});
