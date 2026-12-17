import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {paintFrame} from '../dist/paint.js';
import {decodePng,encodePng} from '../atlas/png.mjs';

const width=168,height=60,water={waterline:22.5,color:'#241e1a',rippleColor:'#95816e',band:12,rippleOpacity:.8,seed:11};
const empty=new Map(),spec={width,height,background:'transparent'};
const pixels=(rgba,x,y)=>[...rgba.subarray((y*width+x)*4,(y*width+x+1)*4)];

test('side-on water is confined to its waterline, with broken surface marks and flat deep water',()=>{
 const {rgba}=paintFrame({...spec,ops:[water]},empty);
 for(let y=0;y<22;y++)for(let x=0;x<width;x++)assert.deepEqual(pixels(rgba,x,y),[0,0,0,0]);
 assert.equal(pixels(rgba,50,22)[3],128);
 let changed=0,quiet=0;
 for(let y=23;y<35;y++)for(let x=0;x<width;x++)(pixels(rgba,x,y)[0]===36?quiet++:changed++);
 assert.ok(changed>20&&quiet>changed);
 for(let y=35;y<height;y++)for(let x=0;x<width;x++)assert.deepEqual(pixels(rgba,x,y),[36,30,26,255]);
});
test('water clip follows the alpha mask once and remains invariant across looping phase',()=>{
 const rgba=new Uint8Array(width*height*4);
 for(let i=0;i<width*height;i++){rgba[i*4]=255;rgba[i*4+3]=i%width<37?0:i%width<88?96:255;}
 const clip=new Map([['mask',{width,height,rgba}]]);
 const run=phase=>paintFrame({...spec,ops:[{...water,phase,clip:'mask',opacity:.7}]},clip).rgba;
 const a=run(0),b=run(.32);
 assert.deepEqual(a,run(1));
 assert.notDeepEqual(a,b);
 assert.deepEqual(pixels(a,4,40),[0,0,0,0]);
 assert.equal(pixels(a,48,40)[3],67);
 for(let i=3;i<a.length;i+=4)assert.equal(a[i],b[i]);
});
test('paint rejects invalid water parameters and bounded repeated work',()=>{
 const check=(op,match)=>assert.throws(()=>paintFrame({...spec,ops:[op]},empty),match);
 check({...water,clip:'missing'},/\$paint\.ops\.0\.clip/);
 check({...water,seed:1.3},/\.seed/);
 check({...water,phase:1.001},/\.phase/);
 check({...water,band:65},/\.band/);
 check({...water,waterline:-1},/\.waterline/);
 assert.throws(()=>paintFrame({...spec,ops:Array.from({length:9},()=>water)},empty),/at most eight/);
});
test('real CLI PNG has the same clipped phase endpoint as the TS operation',()=>{
 const root=fileURLToPath(new URL('..',import.meta.url)),work=mkdtempSync(join(tmpdir(),'meshmint-water-cli-'));
 try{
  const rgba=new Uint8Array(width*height*4);for(let i=0;i<rgba.length;i+=4)rgba[i+3]=i%8?200:0;
  writeFileSync(join(work,'mask.png'),encodePng({width,height,rgba}));
  const render=phase=>{
   const path=join(work,'plan.json'),folder=join(work,'out-'+phase);
   writeFileSync(path,JSON.stringify({...spec,rasters:{mask:'mask.png'},ops:[{...water,phase,clip:'mask'}]}));
   const r=spawnSync(process.execPath,[join(root,'cli.mjs'),'paint',path,folder],{encoding:'utf8'});
   assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).width,width);
   return readFileSync(join(folder,'paint.png'));
  };
  const a=render(0);assert.deepEqual(a,render(1));assert.notDeepEqual(a,render(.5));
  assert.equal(pixels(decodePng(a).rgba,1,41)[3],200);
 }finally{rmSync(work,{recursive:true,force:true});}
});

test('screen-space crop origin pins ripple marks to the scrolling plate',()=>{
 const wide=paintFrame({...spec,ops:[{...water,originX:-29,phase:.31,spacing:13.8}]},empty);
 const start=41,cropWidth=87;
 const crop=paintFrame({...spec,width:cropWidth,ops:[{...water,originX:-29+start,phase:.31,spacing:13.8}]},empty);
 for(let y=0;y<height;y++){
  assert.deepEqual(crop.rgba.subarray(y*cropWidth*4,(y+1)*cropWidth*4),
   wide.rgba.subarray((y*width+start)*4,(y*width+start+cropWidth)*4));
 }
});
