import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm,writeFile,readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {encodePng,decodePng} from '../atlas/png.mjs';

const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const run=(...args)=>spawnSync(process.execPath,[cli,'sprite-contact',...args],{encoding:'utf8'});
async function fixture(t,duration=1,loop=true){
 const dir=await mkdtemp(join(tmpdir(),'mesh-contact-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const w=24,h=12,a=new Uint8Array(w*h*4);
 a.set([200,31,22,67],(4*w+4)*4);a.set([22,53,192,255],(4*w+16)*4);
 const c={image:'Run.png',sheetSize:[w,h],duration,loop,...(loop?{seam:{changedPixels:0}}:{}),
  events:[{name:'tap',time:.25,frame:0},{name:'tap',time:.6,frame:loop?1:0}],frames:[
   {time:0,rect:[2,2,8,8],offset:[18,20],alphaBounds:[20,22,1,1]},
   {time:loop?.5:duration,rect:[14,2,8,8],offset:[18,20],alphaBounds:[20,22,1,1]}]};
 const m={format:'meshmint.sprite.v1',frameSize:[64,64],pivot:[23,30],packing:'alpha-trim-v1',padding:2,clips:{Run:c}};
 const cfg=join(dir,'review.json');
 await writeFile(join(dir,'Run.png'),encodePng({width:w,height:h,rgba:a}));
 await writeFile(join(dir,'sprite-sheet.json'),JSON.stringify(m));
 return {dir,cfg,out:join(dir,'out'),set:c=>writeFile(cfg,JSON.stringify(c))};
}
test('sprite-contact uses runtime frame selection, exact cue times, and transparent mirrored pivot',async t=>{
 const f=await fixture(t);
 await f.set({height:64,columns:4,mirror:true,clips:[{clip:'Run',samples:[{cue:'tap',occurrence:1},{time:1}]}]});
 const p=run(f.dir,f.cfg,f.out);
 assert.equal(p.status,0,p.stderr);
 assert.equal(JSON.parse(p.stdout).tiles,4);
 const r=JSON.parse(await readFile(join(f.out,'poses.json'),'utf8'));
 const img=decodePng(await readFile(join(f.out,'poses.png')));
 const rgba=(x,y)=>[...img.rgba.subarray((y*img.width+x)*4,(y*img.width+x)*4+4)];
 assert.deepEqual(r.tiles.map(c=>[c.frame,c.at,c.cue??null,c.mirror]),[
  [1,.6,'tap',false],[1,.6,'tap',true],[0,1,null,false],[0,1,null,true],
 ]);
 for(const v of r.tiles){
  const [x,y]=v.pivot;
  assert.deepEqual(rgba(x+(v.mirror?2:-3),y-8),v.frame?[22,53,192,255]:[200,31,22,67]);
  assert.deepEqual(rgba(x,y),[0,0,0,0]);
 }
 assert.match(await readFile(join(f.out,'review.svg'),'utf8'),/data:image\/png;base64,/);
 const reject=run(f.dir,f.cfg,f.out);
 assert.equal(reject.status,1);assert.match(reject.stderr,/fresh output directory/);
});
test('sprite-contact is deterministic with default ordered poses',async t=>{
 const f=await fixture(t);await f.set({});
 const g=join(f.dir,'second');
 for(const args of [[f.dir,f.cfg,f.out],[f.dir,g]]){const p=run(...args);assert.equal(p.status,0,p.stderr);}
 for(const name of ['poses.json','poses.png','review.svg'])assert.deepEqual(await readFile(join(f.out,name)),await readFile(join(g,name)));
});
test('invalid or oversized selections never create a review directory',async t=>{
 const f=await fixture(t);
 for(const [cfg,hint] of [
  [{clips:[{clip:'Run',samples:[{cue:'tap'}]}]},/Cue repeats/],
  [{clips:[{clip:'Run',samples:[{cue:'missing'}]}]},/No such cue/],
  [{clips:[{clip:'Run',samples:[{time:4}]}]},/Expected seconds/],
  [{clips:[{clip:'Wrong'}]},/Unknown clip/],
  [{mirror:true,clips:[{clip:'Run',samples:Array(25).fill({frame:0})}]},/48 tiles/],
  [{height:512,columns:12,clips:[{clip:'Run',samples:Array(20).fill({frame:0})}]},/Sheet is too large/],
 ]){
  await f.set(cfg);const p=run(f.dir,f.cfg,f.out);
  assert.equal(p.status,1,p.stderr);assert.match(JSON.parse(p.stderr).diagnostics[0].message,hint);
  await assert.rejects(stat(f.out),{code:'ENOENT'});
 }
});
test('sprite-contact fails preflight before writing when the real atlas no longer matches',async t=>{
 const f=await fixture(t);await f.set({});
 await writeFile(join(f.dir,'Run.png'),'broken');
 const p=run(f.dir,f.cfg,f.out);
 assert.equal(p.status,1,p.stderr);assert.equal(JSON.parse(p.stderr).diagnostics[0].code,'SPRITE_PNG');
 await assert.rejects(stat(f.out),{code:'ENOENT'});
});

test('rounded clip end selects last pose on a light review matte without changing the atlas',async t=>{
 const f=await fixture(t,4.6667,false),atlas=join(f.dir,'Run.png'),before=await readFile(atlas);
 const settings=time=>({matte:'#e6d8bf',clips:[{clip:'Run',samples:[{time}]}]});
 await f.set(settings(4.68));
 const bad=run(f.dir,f.cfg,f.out);
 assert.equal(bad.status,1,bad.stderr);
 await assert.rejects(stat(f.out),{code:'ENOENT'});
 await f.set(settings(4.67));
 const good=run(f.dir,f.cfg,f.out);
 assert.equal(good.status,0,good.stderr);
 const r=JSON.parse(await readFile(join(f.out,'poses.json'),'utf8'));
 assert.equal(r.matte,'#e6d8bf');
 assert.deepEqual(r.tiles.map(t=>[t.frame,t.at,t.requestedAt]),[[1,4.6667,4.67]]);
 assert.match(await readFile(join(f.out,'review.svg'),'utf8'),/fill="#e6d8bf"/);
 assert.deepEqual([...decodePng(await readFile(join(f.out,'poses.png'))).rgba.slice(0,4)],[230,216,191,255]);
 assert.deepEqual(await readFile(atlas),before);
});

test('gameplay scale and premultiplied smooth downsampling keep a thin pose without atlas bleed',async t=>{
 const f=await fixture(t);
 await f.set({scale:.5,filter:'smooth',mirror:true,clips:[{clip:'Run',samples:[{frame:1}]}]});
 const rc=run(f.dir,f.cfg,f.out);
 assert.equal(rc.status,0,rc.stderr);
 const r=JSON.parse(await readFile(join(f.out,'poses.json'),'utf8'));
 const img=decodePng(await readFile(join(f.out,'poses.png')));
 assert.equal(r.scale,.5);
 assert.equal(r.frameHeight,32);
 assert.equal(r.filter,'smooth');
 for(const tile of r.tiles){
  assert.equal(tile.visiblePixels,1);
  const [x,y,w,h]=tile.rect;
  const pixels=[];
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
   const q=(j*img.width+i)*4;
   if(img.rgba[q+3])pixels.push([...img.rgba.subarray(q,q+4)]);
  }
  assert.deepEqual(pixels,[[22,53,192,64]]);
 }
 await f.set({scale:.5,height:32});
 const conflicting=run(f.dir,f.cfg,join(f.dir,'conflict'));
 assert.match(conflicting.stderr,/just one of height, scale, or pixelsPerMeter/);
});
test('physical contact scale uses the source atlas pixels per meter and allows normalized external metadata',async t=>{
 const f=await fixture(t);
 const p=join(f.dir,'sprite-sheet.json');
 const m=JSON.parse(await readFile(p,'utf8'));
 const settings={pixelsPerMeter:16,clips:[{clip:'Run',samples:[{frame:0}]}]};
 await f.set(settings);
 const missing=run(f.dir,f.cfg,f.out);
 assert.match(missing.stderr,/no source pixelsPerMeter/);
 const {spriteContact}=await import('../sprites/contact.mjs');
 for(const [source,target] of [[64,16],[32,32]]){
  const dir=join(f.dir,'physical'+source);
  const r=await spriteContact(f.dir,undefined,dir,{settings,manifest:{...m,pixelsPerMeter:source}});
  assert.equal(r.frameHeight,target);
  assert.equal(r.pixelsPerMeter,16);
 }
});
test('inline reference panels are native-size, pinned, escaped and do not change pose PNG',async t=>{
 const {spriteContact}=await import('../sprites/contact.mjs');
 const {createHash}=await import('node:crypto');
 const f=await fixture(t),path=join(f.dir,'Run.png');
 const sha256=createHash('sha256').update(await readFile(path)).digest('hex');
 const ref={id:'approved',file:path,size:[24,12],sha256,note:'paper & ink <look>'};
 const other=join(f.dir,'with-reference'),bad=join(f.dir,'bad-reference');
 const base=await spriteContact(f.dir,undefined,f.out);
 const next=await spriteContact(f.dir,undefined,other,{references:[ref]});
 assert.equal(next.reviewSize[1],base.size[1]+278);
 assert.deepEqual(next.references,[{id:'approved',size:[24,12],rect:[8,base.size[1]+39,24,12],note:ref.note}]);
 assert.deepEqual(await readFile(join(f.out,'poses.png')),await readFile(join(other,'poses.png')));
 const svg=await readFile(join(other,'review.svg'),'utf8');
 assert.match(svg,/Reference: approved \(24×12 native px · scale not normalized\)/);
 assert.match(svg,/paper &amp; ink &lt;look&gt;/);
 assert.ok(!svg.includes(path));
 await assert.rejects(spriteContact(f.dir,undefined,bad,{references:[{...ref,sha256:'0'.repeat(64)}]}),/pinned hash/);
 await assert.rejects(stat(bad),{code:'ENOENT'});
});

test('eight full-HD references fit in three thumbnail columns without rescaling the gameplay poses',async t=>{
 const f=await fixture(t),out=join(f.dir,'grid'),path=join(f.dir,'screenshot.png');
 const size=[1920,1080], [width,height]=size,rgba=new Uint8Array(width*height*4);
 rgba.fill(255);
 await writeFile(path,encodePng({width,height,rgba}));
 const references=Array.from({length:8},(_,i)=>({id:'screenshot'+i,file:path,size}));
 const {spriteContact}=await import('../sprites/contact.mjs');
 const r=await spriteContact(f.dir,undefined,out,{references});
 assert.equal(r.references.length,8);
 assert.equal(new Set(r.references.map(v=>v.rect[0])).size,3);
 assert.equal(new Set(r.references.map(v=>v.rect[1])).size,3);
 assert.ok(r.references.every(v=>v.rect[2]<width&&v.rect[3]<height&&Math.abs(v.rect[2]/v.rect[3]-width/height)<.02));
 assert.equal(decodePng(await readFile(join(out,'poses.png'))).height,r.size[1]);
});
