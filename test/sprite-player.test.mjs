import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateSpriteManifest,sampleSpriteFrame,drawSpriteFrame,loadSpriteSheet} from '../sprites/player.mjs';

const frame=(time,x)=>({time,rect:[x,2,80,64]});
const clip=(id,loop)=>({image:id+'.png',sheetSize:[252,68],duration:.5,loop,
 frames:[frame(0,2),frame(.25,86),...(loop?[]:[frame(.5,170)])]});
const manifest={format:'meshmint.sprite.v1',frameSize:[80,64],pivot:[40,51.2],clips:{Walk:clip('Walk',true),Jump:clip('Jump',false)}};

test('playback samples exported frame times, wraps loops, and holds one-shot endpoints',()=>{
 assert.equal(validateSpriteManifest(manifest),manifest);
 assert.equal(sampleSpriteFrame(manifest,'Walk',.24),manifest.clips.Walk.frames[0]);
 assert.equal(sampleSpriteFrame(manifest,'Walk',.25),manifest.clips.Walk.frames[1]);
 assert.equal(sampleSpriteFrame(manifest,'Walk',.5),manifest.clips.Walk.frames[0]);
 assert.equal(sampleSpriteFrame(manifest,'Walk',.8),manifest.clips.Walk.frames[1]);
 assert.equal(sampleSpriteFrame(manifest,'Jump',2),manifest.clips.Jump.frames[2]);
 assert.equal(sampleSpriteFrame(manifest,'Jump',-1),manifest.clips.Jump.frames[0]);
 assert.throws(()=>sampleSpriteFrame(manifest,'Walk',NaN),/finite/);
 assert.throws(()=>sampleSpriteFrame(manifest,'toString',1),/unknown clip/);
 const bad=structuredClone(manifest);
 bad.clips.Walk.frames[1].rect[0]=200;
 assert.throws(()=>validateSpriteManifest(bad),/rectangle/);
 bad.clips.Walk.image='../Walk.png';
 assert.throws(()=>validateSpriteManifest(bad),/atlas name/);
});

test('Canvas draw keeps the exported world pivot fixed under scale and mirror',()=>{
 const image={},sheet={manifest,images:{Walk:image}},calls=[];
 const ctx=Object.fromEntries(['save','translate','scale','drawImage','restore'].map(k=>[k,(...args)=>calls.push([k,...args])]));
 drawSpriteFrame(ctx,sheet,'Walk',.25,100,150,{scale:2});
 assert.deepEqual(calls.shift(),['drawImage',image,86,2,80,64,20,150-51.2*2,160,128]);
 drawSpriteFrame(ctx,sheet,'Walk',.25,100,150,{scale:2,flipX:true});
 assert.deepEqual(calls,[['save'],['translate',100,150],['scale',-1,1],
  ['drawImage',image,86,2,80,64,-80,-102.4,160,128],['restore']]);
});

test('browser adapter resolves PNGs relative to manifest and accepts dimension-matched finished atlases',async t=>{
 const urls=[];
 t.mock.method(globalThis,'fetch',async url=>{
  assert.equal(url.href,'https://example.test/assets/sprite-sheet.json');
  return {ok:true,url:'https://example.test/relocated/sprite-sheet.json',json:()=>manifest};
 });
 globalThis.document={baseURI:'https://example.test/game/'};
 globalThis.Image=class {
  constructor(){this.naturalWidth=252;this.naturalHeight=68;}
  async decode(){urls.push(this.src);}
 };
 t.after(()=>{delete globalThis.document;delete globalThis.Image;});
 const finished={width:252,height:68};
 const sheet=await loadSpriteSheet('../assets/sprite-sheet.json',{imageOverrides:{Jump:finished}});
 assert.deepEqual(urls,['https://example.test/relocated/Walk.png']);
 assert.equal(sheet.images.Jump,finished);
 await assert.rejects(loadSpriteSheet('../assets/sprite-sheet.json',{imageOverrides:{Jump:{width:8,height:8}}}),/dimensions/);
});

test('offline Chromium loads real PNGs and Canvas draws consecutive atlas frames around the pivot',
 {skip:!process.env.MESHMINT_CHROME},async()=>{
 const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');
 const {join}=await import('node:path');
 const {tmpdir}=await import('node:os');
 const {createServer}=await import('node:http');
 const {once}=await import('node:events');
 const {encodePng}=await import('../atlas/png.mjs');
 const {waitForRelay}=await import('../engines/pixi/check-browser.mjs');
 const d=await mkdtemp(join(tmpdir(),'meshmint-player-canvas-'));
 let server;
 try {
  const atlas=new Uint8Array(252*68*4);
  // Neighboring atlas frames depict different poses with a marker 9 px left of the anchor.
  atlas.set([255,0,0,255],(22*252+33)*4);
  atlas.set([0,255,0,255],(22*252+117)*4);
  const png=encodePng({width:252,height:68,rgba:atlas}),page=join(d,'index.html');
  const demo={...manifest,pivot:[40,51],clips:{Walk:manifest.clips.Walk}};
  await Promise.all([
   writeFile(join(d,'sprite-sheet.json'),JSON.stringify(demo)),
   writeFile(join(d,'Walk.png'),png),
   writeFile(page,`<canvas id="game" width="100" height="100"></canvas><pre id="relay-result"></pre>
<script type="module">
 import {loadSpriteSheet,drawSpriteFrame} from './player.mjs';
 const output=document.getElementById('relay-result'),ctx=document.getElementById('game').getContext('2d');
 try {
  const sheet=await loadSpriteSheet('./sprite-sheet.json');
  const pixel=(x,y)=>[...ctx.getImageData(x,y,1,1).data];
  drawSpriteFrame(ctx,sheet,'Walk',0,50,75);
  const red=pixel(41,44);ctx.clearRect(0,0,100,100);
  drawSpriteFrame(ctx,sheet,'Walk',.3,50,75,{flipX:true});
  output.textContent=JSON.stringify({red,green:pixel(58,44),originalSide:pixel(41,44)});
 } catch(e){output.textContent=JSON.stringify({error:e.message});}
</script>`),
  ]);
  // Exercise the same origin used by games; some Shell builds let a file
  // module import succeed but deliberately block fetch() on a file URL.
  const files=new Map([
   ['/',['text/html; charset=utf-8',await readFile(page)]],
   ['/player.mjs',['text/javascript',await readFile(new URL('../sprites/player.mjs',import.meta.url))]],
   ['/sprite-sheet.json',['application/json',JSON.stringify(demo)]],
   ['/Walk.png',['image/png',png]]
  ]);
  server=createServer((req,res)=>{
   const asset=files.get(req.url);
   if(!asset){res.writeHead(404).end();return;}
   res.writeHead(200,{'Content-Type':asset[0]}).end(asset[1]);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const r=await waitForRelay(process.env.MESHMINT_CHROME,'http://127.0.0.1:'+server.address().port+'/',d,{timeoutMs:15000});
  assert.deepEqual(r,{red:[255,0,0,255],green:[0,255,0,255],originalSide:[0,0,0,0]});
 }finally{if(server?.listening)await new Promise(resolve=>server.close(resolve));await rm(d,{recursive:true,force:true});}
});

test('trimmed rectangles validate the logical crop and draw with the same mirrored ground pivot',()=>{
 const data=structuredClone(manifest);
 data.packing='alpha-trim-v1';
 for(const clip of Object.values(data.clips))for(const frame of clip.frames){
  frame.rect.splice(2,2,30,22);
  frame.offset=[16,28];
  frame.alphaBounds=[17,29,28,20];
 }
 assert.equal(validateSpriteManifest(data),data);
 const image={},sheet={manifest:data,images:{Walk:image}},calls=[];
 const ctx=Object.fromEntries(['save','translate','scale','drawImage','restore'].map(k=>[k,(...args)=>calls.push([k,...args])]));
 drawSpriteFrame(ctx,sheet,'Walk',.25,100,150,{scale:2});
 assert.deepEqual(calls.shift(),['drawImage',image,86,2,30,22,52,150+(28-51.2)*2,60,44]);
 drawSpriteFrame(ctx,sheet,'Walk',.25,100,150,{scale:2,flipX:true});
 assert.deepEqual(calls,[['save'],['translate',100,150],['scale',-1,1],
  ['drawImage',image,86,2,30,22,-48,(28-51.2)*2,60,44],['restore']]);
 const bad=(fn,msg)=>{const copy=structuredClone(data);fn(copy,copy.clips.Walk.frames[0]);assert.throws(()=>validateSpriteManifest(copy),msg);};
 bad(m=>{delete m.packing},/rectangle/);
 bad(m=>{m.packing='future-version'},/packing/);
 bad((_,f)=>{f.offset=[70,28]},/crop offset/);
 bad((_,f)=>{f.alphaBounds[0]=16},/crop bounds/);
});
