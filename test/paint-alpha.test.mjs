import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {decodePng,encodePng} from '../atlas/png.mjs';
import {paintFrame} from '../dist/index.js';

const w=6,h=6;
const bmp=(points)=>{
 const rgba=new Uint8Array(w*h*4);
 for(const [x,y,c] of points)rgba.set(c,(y*w+x)*4);
 return {width:w,height:h,rgba};
};
const px=(image,x,y)=>[...image.rgba.slice((y*w+x)*4,(y*w+x)*4+4)];
const plan=ops=>({width:w,height:h,background:'transparent',ops});
const base=bmp([[2,2,[255,0,0,128]],[1,2,[0,255,0,0]]]);
const layers=new Map([['base',base],['top',bmp([[2,2,[0,0,255,128]]])]]);
const wash={center:[2.5,2.5],radius:[2.2,2.2],color:'#ffffff',opacity:.5};

test('transparent paint writes straight RGBA8 from alpha-correct linear source-over',()=>{
 const single=paintFrame(plan([{layer:'base'}]),layers);
 assert.deepEqual(px(single,2,2),[255,0,0,128]);
 assert.deepEqual(px(single,1,2),[0,0,0,0]);
 const tinted=paintFrame(plan([{layer:'base'},{layer:'top'}]),layers);
 assert.deepEqual(px(tinted,2,2),[156,0,213,192]);
 assert.deepEqual(px(paintFrame(plan([{layer:'base',opacity:.5}]),layers),2,2),[255,0,0,64]);
 assert.deepEqual(px(base,1,2),[0,255,0,0]);
});

test('softness, grade, grain, and preserve-alpha pigment passes do not grow the silhouette',()=>{
 const raw=plan([{layer:'base',softness:1,grade:{saturation:.3,haze:.06}},{
  ...wash,mode:'screen',alphaMode:'preserve'
 }]);
 const result=paintFrame({...raw,grain:{seed:9,strength:.11}},layers);
 assert.deepEqual(px(result,1,2),[0,0,0,0]);
 assert.deepEqual(px(result,5,5),[0,0,0,0]);
 assert.equal(px(result,2,2)[3],128);
 assert.ok(px(result,2,2)[1]>0);
 assert.deepEqual(px(paintFrame(plan([{layer:'base',softness:1}]),layers),2,2),[255,0,0,128]);
 assert.deepEqual(px(paintFrame(plan([{layer:'base',opacity:.001}]),layers),2,2),[0,0,0,0]);
});

test('screen and multiply blend only against actual coverage; unmasked glow can add alpha',()=>{
 const call=ops=>px(paintFrame(plan(ops),layers),2,2);
 for(const mode of ['screen','multiply'])assert.deepEqual(call([{...wash,color:'#0000ff',mode}]),[0,0,255,128]);
 assert.deepEqual(call([{layer:'base'},{...wash,color:'#0000ff',mode:'multiply'}]),[156,0,156,192]);
 assert.deepEqual(call([{layer:'base'},{...wash,color:'#0000ff',mode:'screen'}]),[213,0,213,192]);
 assert.deepEqual(call([{layer:'base'},{...wash,color:'#0000ff',mode:'multiply',alphaMode:'preserve'}]),[188,0,0,128]);
 assert.throws(()=>paintFrame(plan([{...wash,alphaMode:'clip'}]),layers),e=>e.diagnostics[0].path==='$paint.ops.0.alphaMode');
});

test('public paint CLI saves deterministic transparent PNG and keeps legacy opaque input working',()=>{
 const dir=mkdtempSync(join(tmpdir(),'mesh-paint-alpha-'));
 try{
  writeFileSync(join(dir,'base.png'),encodePng(base));
  const spec=join(dir,'sprite.json'),data={...plan([{layer:'base'},{
   ...wash,mode:'multiply',alphaMode:'preserve',clip:'base'
  }]),rasters:{base:'base.png'}};
  const run=(name,background)=>{
   writeFileSync(spec,JSON.stringify({...data,background}));
   execFileSync(process.execPath,['cli.mjs','paint',spec,join(dir,name)],{stdio:'pipe'});
   return readFileSync(join(dir,name,'paint.png'));
  };
  const first=run('a','transparent');
  assert.equal(JSON.parse(readFileSync(join(dir,'a','paint-report.json'),'utf8')).background,'transparent');
  assert.deepEqual(first,run('b','transparent'));
  assert.deepEqual(px(decodePng(first),1,2),[0,0,0,0]);
  assert.equal(px(decodePng(first),2,2)[3],128);
  assert.deepEqual(px(decodePng(run('opaque','#000000')),1,2),[0,0,0,255]);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('fractional paint softness blends adjacent integer radii in linear light and keeps alpha',()=>{
 const source=bmp([[2,2,[255,255,255,127]],[3,2,[0,0,0,127]],[1,2,[255,0,255,0]]]);
 const map=new Map([['test',source]]);
 const draw=softness=>paintFrame(plan([{layer:'test',softness}]),map);
 const middle=draw(.35);
 // Adjacent opaque colors contribute equally to the radius-1 average.
 // Linear mixture at radius .35: white .825 and black .175 before sRGB conversion.
 assert.deepEqual(px(middle,2,2),[234,234,234,127]);
 assert.deepEqual(px(middle,3,2),[116,116,116,127]);
 assert.deepEqual(px(middle,1,2),[0,0,0,0]);
 const values=[0,1,1.5,2].map(radius=>px(draw(radius),2,2)[0]);
 const data=bmp([[2,2,[255,255,255,255]],[3,2,[0,0,0,255]],[4,2,[0,0,0,255]]]);
 const at=r=>px(paintFrame(plan([{layer:'test',softness:r}]),new Map([['test',data]])),2,2)[0];
 assert.ok(at(1)>at(1.5)&&at(1.5)>at(2));
 assert.equal(values[0],255);
 assert.throws(()=>draw(12.01),e=>e.diagnostics[0].path==='$paint.ops.0.softness');
});
