import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {auditPalette,inkSprite} from '../dist/index.js';
import {encodePng,decodePng} from '../atlas/png.mjs';
test('palette audit counts actual face finishes across expanded part instances and identifies equivalent keys',async()=>{
 const recipe={name:'Clothed figure',palette:{fold:'#463a28',hem:'#463a28',eye:'#34312f',unused:'#ffffff'},budget:{materials:2},
  parts:[{id:'coat',shape:'box',size:[.5,.6,.2],material:'fold',surfaces:{'front':'hem'}},
   {id:'hood',shape:'box',size:[.2,.2,.2],material:'fold'}, {id:'eye',shape:'box',size:[.05,.05,.05],material:'eye'}]};
 const result=await auditPalette(recipe);
 assert.equal(result.used,3);assert.equal(result.limit,2);assert.equal(result.overBy,1);
 assert.deepEqual(result.unused,['unused']);assert.deepEqual(result.equivalentFinishes,[['fold','hem']]);
 assert.deepEqual(result.usage.find(x=>x.key==='hem'),{key:'hem',instances:1,triangles:2,examples:['coat']});
 assert.deepEqual(result.usage.find(x=>x.key==='fold'),{key:'fold',instances:2,triangles:22,examples:['coat','hood']});
 const dir=await mkdtemp(join(tmpdir(),'mm-audit-'));
 try{
  await writeFile(join(dir,'coat.json'),JSON.stringify(recipe));
  const cli=spawnSync(process.execPath,['cli.mjs','palette-audit',join(dir,'coat.json')],{encoding:'utf8'});
  assert.equal(cli.status,0,cli.stderr);assert.deepEqual(JSON.parse(cli.stdout),{ok:true,...result});
 }finally{await rm(dir,{recursive:true,force:true});}
});
const opts={palette:[{at:0,color:'#251e1c'},{at:.42,color:'#564639'},{at:.64,color:'#a1896d'}],grain:0,pigment:0,retainColor:0};
const dryBrush={strength:.82,angle:22,scalePx:3,elongation:5};
test('dry brush is opt-in, deterministic, directional, and alpha-exact',()=>{
 const width=72,height=48,rgba=new Uint8Array(4*width*height);
 for(let i=0;i<width*height;i++)rgba.set([147,128,117,i%13===0?0:(i%7===0?100:255)],4*i);
 const b={width,height,rgba},plain=inkSprite(b,opts),rough=inkSprite(b,{...opts,dryBrush});
 assert.deepEqual(inkSprite(b,{...opts,dryBrush:{strength:0}}),plain);
 assert.deepEqual(inkSprite(b,{...opts,dryBrush}),rough);
 assert.notDeepEqual(rough,plain);
 assert.notDeepEqual(rough,inkSprite(b,{...opts,dryBrush:{...dryBrush,angle:90}}));
 for(let i=3;i<rgba.length;i+=4){assert.equal(rough.rgba[i],rgba[i]);if(!rgba[i])assert.deepEqual(rough.rgba.slice(i-3,i),new Uint8Array(3))}
 assert.throws(()=>inkSprite(b,{...opts,dryBrush:{strength:1,scalePx:0}}),/scalePx/);
});
test('CLI applies the ink finish to a raster wider than the old room-size cap',async()=>{
 const width=2400,height=24,rgba=new Uint8Array(width*height*4);
 for(let i=0;i<rgba.length;i+=4)rgba.set([133,120,113,i%20?255:128],i);
 const dir=await mkdtemp(join(tmpdir(),'mm-wide-ink-')),raster=join(dir,'art.png'),cfg=join(dir,'ink.json'),out=join(dir,'out');
 try{
  await writeFile(raster,encodePng({width,height,rgba}));await writeFile(cfg,JSON.stringify({...opts,dryBrush}));
  const cli=spawnSync(process.execPath,['cli.mjs','ink',raster,cfg,out],{encoding:'utf8'});
  assert.equal(cli.status,0,cli.stderr);assert.equal(JSON.parse(cli.stdout).width,width);
  const b=decodePng(await readFile(join(out,'ink.png')));
  assert.equal(b.height,height);assert.deepEqual(b.rgba,inkSprite({width,height,rgba},{...opts,dryBrush}).rgba);
 }finally{await rm(dir,{recursive:true,force:true});}
});
