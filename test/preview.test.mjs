import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {decodePng,encodePng} from '../atlas/png.mjs';
import {build,renderPreview,renderPreviewSet,rasterize,readRasterScene} from '../dist/index.js';

const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const codec={encode:encodePng,decode:b=>decodePng(Buffer.from(b.buffer,b.byteOffset,b.byteLength))};
const box=(id,size,at,material='red')=>({id,shape:'box',size,at,material});
const recipe=parts=>({name:'preview test',palette:{red:'#d02020',blue:'#2040d0'},parts});
const front={position:[0,0,5],target:[0,0,0],orthoHeight:2};
const coverage=({width,height,rgba})=>{
 let n=0,l=width,t=height,r=-1,b=-1;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(rgba[4*(y*width+x)+3]>=128){n++;l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);}
 return {n,rect:[l,t,r-l+1,b-t+1]};
};
const run=(args,env=process.env)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',env});
async function scratch(t){const d=await mkdtemp(join(tmpdir(),'preview-'));t.after(()=>rm(d,{recursive:true,force:true}));return d;}

test('preview renders are byte-identical across runs',()=>{
 const glb=build(recipe([box('a',[1,1,1],[0,0,0]),box('b',[.4,.4,.4],[.6,.6,.6],'blue')])).glb;
 const options={views:['iso','front'],orbit:3,size:96,toon:true,outline:true};
 const a=renderPreview(glb,options,codec),b=renderPreview(glb,options,codec);
 assert.deepEqual(a.views.map(v=>v.png),b.views.map(v=>v.png));
 assert.deepEqual(a.sheet.png,b.sheet.png);
 assert.deepEqual(a.report,b.report);
});

test('a unit box seen front-on covers the expected pixel rectangle',()=>{
 const scene=readRasterScene(build(recipe([box('a',[1,1,1],[0,0,0])])).glb);
 // 2 m frame on 100 px: the 1 m box spans pixels 25 through 74.
 const {n,rect}=coverage(rasterize(scene,front,{width:100,height:100}));
 for(const [actual,expected] of rect.map((v,i)=>[v,[25,25,50,50][i]]))assert.ok(Math.abs(actual-expected)<=1,`rect ${rect} vs 25,25,50,50`);
 assert.ok(Math.abs(n-2500)<=100,'covered pixels '+n);
});

test('the z-buffer hides the occluded box regardless of draw order',()=>{
 for(const parts of [[box('near',[.5,.5,.5],[0,0,1]),box('far',[1.5,1.5,.5],[0,0,0],'blue')],[box('far',[1.5,1.5,.5],[0,0,0],'blue'),box('near',[.5,.5,.5],[0,0,1])]]){
  const img=rasterize(readRasterScene(build(recipe(parts)).glb),front,{width:64,height:64,background:'#000000'}),at=(x,y)=>[...img.rgba.subarray(4*(y*64+x),4*(y*64+x)+3)];
  const [r,,b]=at(32,32);assert.ok(r>b*2,'center shows the near red box: '+at(32,32));
  const [r2,,b2]=at(32,12);assert.ok(b2>r2*2,'rim shows the far blue box: '+at(32,12));
 }
 // Seen from behind, the blue box covers the red one completely.
 const back=rasterize(readRasterScene(build(recipe([box('near',[.5,.5,.5],[0,0,1]),box('far',[1.5,1.5,.5],[0,0,0],'blue')])).glb),
  {position:[0,0,-5],target:[0,0,0],orthoHeight:2},{width:64,height:64});
 const [r,,b]=back.rgba.subarray(4*(32*64+32));assert.ok(b>r*2);
});

test('orbit gives evenly spaced turns at one shared scale, and outlines keep the alpha mask',()=>{
 const glb=build(recipe([box('a',[1,.5,.3],[0,0,0])])).glb,{views,report,sheet}=renderPreview(glb,{orbit:5,size:64});
 assert.deepEqual(views.map(v=>v.id),['orbit-0','orbit-1','orbit-2','orbit-3','orbit-4']);
 assert.equal(new Set(report.views.map(v=>v.pixelsPerMeter)).size,1);
 assert.equal(report.sheet.columns*report.sheet.rows>=5,true);
 assert.equal(sheet.pixels.width,report.sheet.width);
 const plain=renderPreview(glb,{views:['iso'],size:64}).views[0].pixels,inked=renderPreview(glb,{views:['iso'],size:64,toon:true,outline:true}).views[0].pixels;
 assert.notDeepEqual(plain.rgba,inked.rgba);
 for(let i=3;i<plain.rgba.length;i+=4)assert.equal(plain.rgba[i],inked.rgba[i]);
 assert.throws(()=>renderPreview(glb,{views:['side']}),/List distinct views/);
});

test('a set sheet is one labeled grid at one shared scale, byte-identical across runs',()=>{
 const items=[.4,.8,1.6].map((h,i)=>({id:'box-'+i,glb:build({...recipe([box('a',[.5,h,.5],[0,h/2,0])]),name:'b'+i}).glb}));
 const a=renderPreviewSet(items,{size:48},codec),b=renderPreviewSet(items,{size:48},codec);
 assert.deepEqual(a.sheet.png,b.sheet.png);assert.deepEqual(a.report,b.report);
 assert.deepEqual([a.report.sheet.columns,a.report.sheet.rows,a.report.sheet.width,a.report.sheet.height],[2,2,2*48+3*2,2*48+3*2]);
 assert.equal(decodePng(Buffer.from(a.sheet.png)).width,a.report.sheet.width);
 // Shared: one scale, so the tallest box covers the most pixels; each: every box fills its cell.
 assert.equal(new Set(a.report.items.map(x=>x.pixelsPerMeter)).size,1);
 const px=a.report.items.map(x=>x.foreground.pixels);assert.ok(px[0]<px[1]&&px[1]<px[2],px.join());
 const each=renderPreviewSet(items,{size:48,frame:'each',columns:3});
 assert.equal(new Set(each.report.items.map(x=>x.pixelsPerMeter)).size,3);assert.equal(each.report.sheet.rows,1);
 assert.throws(()=>renderPreviewSet(items,{view:'side'}),/Use one of/);
 assert.throws(()=>renderPreviewSet([],{}),/1–64 items/);
});

test('preview CLI writes the views, the sheet and the report, and a GLB renders like its recipe',async t=>{
 const d=await scratch(t),file=join(d,'asset.json'),asset=recipe([box('a',[1,1,1],[0,.5,0]),box('cap',[.6,.2,.6],[0,1.1,0],'blue')]);
 await writeFile(file,JSON.stringify(asset));await writeFile(join(d,'asset.glb'),build(asset).glb);
 const a=run(['preview',file,join(d,'from-recipe'),'--views','front,iso','--size','80','--outline']);
 assert.equal(a.status,0,a.stderr);
 const report=JSON.parse(a.stdout);
 assert.equal(report.ok,true);
 assert.ok(Array.isArray(report.checked)&&Array.isArray(report.unchecked)&&Array.isArray(report.warnings));
 assert.equal(report.input,'recipe');
 assert.deepEqual((await readdir(join(d,'from-recipe'))).sort(),['front.png','iso.png','report.json','sheet.png']);
 const b=run(['preview',join(d,'asset.glb'),join(d,'from-glb'),'--views','front,iso','--size','80','--outline']);
 assert.equal(b.status,0,b.stderr);
 for(const f of ['front.png','iso.png','sheet.png'])assert.deepEqual(await readFile(join(d,'from-glb',f)),await readFile(join(d,'from-recipe',f)),f);
 const img=decodePng(await readFile(join(d,'from-recipe','front.png')));
 assert.equal(img.width,80);assert.ok(coverage(img).n>500);
 const again=run(['preview',file,join(d,'from-recipe')]);
 assert.notEqual(again.status,0,'refuses an existing output directory');
 const bad=run(['preview',file,join(d,'bad'),'--orbit']);
 assert.equal(bad.status,1);assert.match(bad.stderr,/Use preview/);
});

test('lod-review in cpu mode catches a filled opening without a browser',async t=>{
 const d=await scratch(t);
 // A doorway: two posts and a lintel. The candidate fills the opening.
 const arch=[box('left',[.5,2,.5],[-.75,0,0]),box('right',[.5,2,.5],[.75,0,0]),box('lintel',[2,.5,.5],[0,1.25,0])];
 await writeFile(join(d,'base.glb'),build(recipe(arch)).glb);
 await writeFile(join(d,'filled.glb'),build(recipe([...arch,box('plug',[1,2,.5],[0,0,0])])).glb);
 await writeFile(join(d,'shots.json'),JSON.stringify({width:64,height:64,stage:'transparent',lighting:'flat',views:[{id:'front',position:[0,0,6],target:[0,0,0],orthoHeight:4}]}));
 const plan=candidate=>({source:{base:'base.glb',candidate,shots:'shots.json',renderer:'cpu'},minIoU:.9,
  views:[{id:'front',openings:[{id:'door',rect:[26,18,12,28]}],landmarks:[{id:'lintel',rect:[20,8,24,6]}]}]});
 const env={...process.env};delete env.MESHMINT_CHROME;
 const review=async(candidate,out)=>{
  await writeFile(join(d,'plan.json'),JSON.stringify(plan(candidate)));
  const r=run(['lod-review',join(d,'plan.json'),join(d,out),'--strict'],env);
  return {status:r.status,report:JSON.parse(r.stdout||r.stderr)};
 };
 const good=await review('base.glb','good');
 assert.equal(good.status,0,JSON.stringify(good.report));
 assert.equal(good.report.renderer,'cpu');
 assert.equal(good.report.pass,true);
 assert.equal(good.report.views[0].iou,1);
 const bad=await review('filled.glb','filled');
 assert.equal(bad.status,1);
 assert.equal(bad.report.pass,false);
 assert.ok(bad.report.issues.some(i=>i.code==='LOD_OPENING_FILLED'),JSON.stringify(bad.report.issues));
 assert.ok((await readdir(join(d,'filled'))).includes('front-lod-diff.png'));
 await writeFile(join(d,'plan.json'),JSON.stringify({...plan('base.glb'),source:{...plan('base.glb').source,renderer:'gpu'}}));
 const wrong=run(['lod-review',join(d,'plan.json'),join(d,'wrong')],env);
 assert.equal(wrong.status,1);assert.match(wrong.stderr,/chromium \(default\) or cpu/);
});
