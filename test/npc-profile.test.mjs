import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,symlink,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {encodePng} from '../atlas/png.mjs';

const read=async name=>JSON.parse(await readFile(new URL('../examples/'+name,import.meta.url)));
const example=await read('starter-npc-profile.json'), recipe=await read('ink-npc.json');
const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
function run(cwd,...args){
 const r=spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
 return {code:r.status,result:JSON.parse(r.stdout||r.stderr)};
}
async function scope(t){
 const dir=await mkdtemp(join(tmpdir(),'mm-npc-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return {dir,save:(n,x)=>writeFile(join(dir,n),JSON.stringify(x))};
}

test('versioned NPC profile prepares strict GLB/sprite inputs, no Chromium, deterministic outputs',async t=>{
 const {dir,save}=await scope(t);
 await save('profile.json',example);
 const {result:p}=run(dir,'npc-profile','profile.json');
 assert.equal(p.profile,'warm-paper-npc@1.0.0');
 await save('reordered.json',Object.fromEntries(Object.entries(example).reverse()));
 assert.equal(run(dir,'npc-profile','reordered.json').result.digest,p.digest);
 await save('actor.json',{profile:p.profile,digest:p.digest,recipe:{...recipe,budget:{triangles:3000}}});
 const args=['npc-prepare','profile.json','actor.json'];
 const r=run(dir,...args,'out');
 assert.equal(r.code,0,JSON.stringify(r.result));
 assert.equal(r.result.rendered,false);
 assert.deepEqual(r.result.clips,['idle','notice']);
 assert.equal(run(dir,...args,'other').code,0);
 for(const f of r.result.files)assert.deepEqual(await readFile(join(dir,'out',f)),await readFile(join(dir,'other',f)));
 assert.equal(JSON.parse(await readFile(join(dir,'out/recipe.json'))).budget.triangles,3000);
 assert.equal(JSON.parse(await readFile(join(dir,'out/sprites.json'))).orthoHeight,example.sprite.orthoHeight);
 assert.deepEqual(JSON.parse(await readFile(join(dir,'out/budget.json'))),example.rules.spriteBudget);
 assert.deepEqual(JSON.parse(await readFile(join(dir,'out/review.json'))),example.review);
 assert.equal(run(dir,...args,'out').code,1);
});

test('NPC profile rejects violations before creating output',async t=>{
 const {dir,save}=await scope(t);
 await save('profile.json',example);
 const {result:p}=run(dir,'npc-profile','profile.json');
 for(const [override,path] of [
  [{profile:'other@1.0.0'},'$actor.profile'],
  [{digest:'stale'},'$actor.digest'],
  [{spriteOverrides:{direction:[0,0,1]}},'$actor.spriteOverrides.direction'],
  [{spriteOverrides:{position:[2,2,2]}},'$actor.spriteOverrides.position'],
  [{clips:[{clip:'idle'}]},'$actor.clips'],
  [{recipe:{...recipe,palette:{...recipe.palette,foreign:'#0102ff'}}},'$actor.recipe.palette.foreign'],
 ]){
  await save('actor.json',{profile:p.profile,recipe,...override});
  const r=run(dir,'npc-prepare','profile.json','actor.json','out');
  assert.equal(r.code,1);
  assert.equal(r.result.diagnostics[0].path,path);
  await assert.rejects(stat(join(dir,'out')), {code:'ENOENT'});
 }
});

test('NPC references remain portable and pinned, reject traversal and escaping symlinks',async t=>{
 const {dir,save}=await scope(t), outer=await scope(t);
 const png=color=>encodePng({width:2,height:2,rgba:Buffer.from(Array(4).fill([color,0,0,255]).flat())});
 const profile={...example,references:[{id:'approved',file:'approved.png',note:'Look at the silhouette at 72 px.'}]};
 await save('profile.json',profile);
 await writeFile(join(dir,'approved.png'),png(0));
 const {result:p}=run(dir,'npc-profile','profile.json');
 assert.equal(p.references[0].file,'approved.png');
 assert.deepEqual(p.references[0].size,[2,2]);
 await save('actor.json',{profile:p.profile,digest:p.digest,recipe});
 await writeFile(join(dir,'approved.png'),png(255));
 const changed=run(dir,'npc-profile','profile.json');
 assert.notEqual(changed.result.digest,p.digest);
 assert.notEqual(changed.result.references[0].sha256,p.references[0].sha256);
 assert.equal(run(dir,'npc-prepare','profile.json','actor.json','out').result.diagnostics[0].path,'$actor.digest');
 await save('profile.json',{...profile,references:[{...profile.references[0],file:'../approved.png'}]});
 assert.equal(run(dir,'npc-profile','profile.json').code,1);
 await writeFile(join(outer.dir,'approved.png'),png(0));
 await rm(join(dir,'approved.png'));
 await symlink(join(outer.dir,'approved.png'),join(dir,'approved.png'));
 assert.equal(run(dir,'npc-profile','profile.json').code,1);
});

test('NPC audit checks finished neutral sprites without a modeling camera and derives true alpha',async t=>{
 const {dir,save}=await scope(t);
 await save('profile.json',{schemaVersion:1,id:'audit',version:'1.0.0',rules:{requiredClips:['idle'],ground:{y:48,tolerance:0}}});
 const {result:p}=run(dir,'npc-profile','profile.json');
 assert.equal(p.ok,true);
 assert.deepEqual(p.sprite,{});
 await save('partial.json',{schemaVersion:1,id:'partial',version:'1.0.0',sprite:{target:[0,10,0],width:192,maxSheet:128}});
 assert.equal(run(dir,'npc-profile','partial.json').code,0);
 const atlas={format:'meshmint.npc-atlas.v1',frameSize:[64,64],pivot:[32,48],padding:2,pixelsPerMeter:32,
  clips:{idle:{sheetSize:[68,68],duration:1,loop:true,frames:[{time:0,rect:[2,2,64,64]}]}}};
 const rgba=new Uint8Array(68*68*4);
 for(let y=30;y<50;y++)for(let x=30;x<38;x++)rgba[(y*68+x)*4+3]=255;
 await writeFile(join(dir,'idle.png'),encodePng({width:68,height:68,rgba}));
 await save('npc-atlas.json',atlas);
 let r=run(dir,'npc-check','profile.json','.');
 assert.equal(r.code,0,JSON.stringify(r.result));
 assert.equal(r.result.source,'npc-atlas');
 assert.equal(r.result.atlas.ground.clips.idle[0].bottom,48);
 assert.equal(r.result.atlas.pngBytes,(await stat(join(dir,'idle.png'))).size);
 const original=await readFile(join(dir,'npc-atlas.json'));
 r=run(dir,'npc-check','profile.json','.');
 assert.equal(r.code,0);
 assert.deepEqual(await readFile(join(dir,'npc-atlas.json')),original);
 // The same real pixels on a compact trimmed sheet still report logical Y 48.
 const trim=new Uint8Array(14*26*4);
 for(let y=3;y<23;y++)for(let x=3;x<11;x++)trim[(y*14+x)*4+3]=255;
 await writeFile(join(dir,'idle.png'),encodePng({width:14,height:26,rgba:trim}));
 const reduced={...atlas,packing:'alpha-trim-v1',clips:{idle:{...atlas.clips.idle,sheetSize:[14,26],frames:[{time:0,rect:[2,2,10,22],offset:[27,27]}]}}};
 await save('npc-atlas.json',reduced);
 r=run(dir,'npc-check','profile.json','.');
 assert.equal(r.code,0,JSON.stringify(r.result));
 assert.equal(r.result.atlas.ground.clips.idle[0].bottom,48);
 trim[(2*14+3)*4+3]=255;
 await writeFile(join(dir,'idle.png'),encodePng({width:14,height:26,rgba:trim}));
 r=run(dir,'npc-check','profile.json','.');
 assert.equal(r.code,1);
 assert.equal(r.result.diagnostics[0].code,'SPRITE_GUARD');
});

test('NPC audit applies policy to native manifests without weakening their alpha verification',async t=>{
 const {dir,save}=await scope(t);
 const p={schemaVersion:1,id:'audit',version:'1.0.0',rules:{requiredClips:['walk']}};
 await save('profile.json',p);
 const m={format:'meshmint.sprite.v1',frameSize:[64,64],pivot:[32,48],padding:2,
  clips:{idle:{image:'idle.png',sheetSize:[68,68],duration:1,loop:true,frames:[{time:0,rect:[2,2,64,64],alphaBounds:[28,28,8,20]}]}}};
 const rgba=new Uint8Array(68*68*4);
 for(let y=30;y<50;y++)for(let x=30;x<38;x++)rgba[(y*68+x)*4+3]=255;
 await writeFile(join(dir,'idle.png'),encodePng({width:68,height:68,rgba}));
 await save('sprite-sheet.json',m);
 let r=run(dir,'npc-check','profile.json','.');
 assert.equal(r.result.diagnostics[0].path,'$atlas.clips');
 p.rules.requiredClips=['idle'];
 p.rules.ground={y:44,tolerance:0};await save('profile.json',p);
 r=run(dir,'npc-check','profile.json','.');
 assert.equal(r.result.diagnostics[0].code,'SPRITE_GROUND');
 assert.equal(r.result.diagnostics[0].frame.gapPx,-4);
 delete m.clips.idle.frames[0].alphaBounds;
 await save('sprite-sheet.json',m);delete p.rules.ground;await save('profile.json',p);
 r=run(dir,'npc-check','profile.json','.');
 assert.equal(r.result.diagnostics[0].code,'SPRITE_ALPHA');
});

test('NPC check measures source and shipped atlas budgets separately',async t=>{
 const {dir,save}=await scope(t);
 const spec={schemaVersion:1,id:'audit',version:'1.0.0',review:{height:32,matte:'#ded2b8'},
  rules:{spriteBudget:{maxPngBytes:1000},shipBudget:{maxBytes:1000,maxDecodedRGBABytes:18496}}};
 const m={frameSize:[64,64],pivot:[32,48],padding:2,clips:{
  idle:{sheetSize:[68,68],duration:1,loop:true,frames:[{time:0,rect:[2,2,64,64]}]}}};
 await save('npc-atlas.json',m);
 await save('ship.json',{textures:['idle.png']});
 const rgba=new Uint8Array(68*68*4);
 for(let y=30;y<50;y++)for(let x=30;x<38;x++)rgba[(y*68+x)*4+3]=255;
 await writeFile(join(dir,'idle.png'),encodePng({width:68,height:68,rgba}));
 await save('profile.json',spec);
 let r=run(dir,'npc-check','profile.json','.');
 assert.equal(r.result.diagnostics[0].path,'$ship');
 r=run(dir,'npc-check','profile.json','.','--ship','ship.json','--compare','review');
 assert.equal(r.code,0,JSON.stringify(r.result));
 assert.equal(r.result.ship.decodedRGBABytes,18496);
 assert.equal(r.result.comparison.matte,'#ded2b8');
 spec.rules.shipBudget.maxBytes=20;
 await save('profile.json',spec);
 r=run(dir,'npc-check','profile.json','.','--ship','ship.json');
 assert.equal(r.code,1);
 assert.equal(r.result.diagnostics[0].code,'NPC_SHIP_BUDGET');
 assert.match(r.result.diagnostics[0].path,/maxBytes/);
});
