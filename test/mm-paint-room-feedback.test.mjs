import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {paintFrame} from '../dist/paint.js';
import {decodePng,encodePng} from '../atlas/png.mjs';

const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const run=(cwd,name,...args)=>spawnSync(process.execPath,[cli,'paint',name,...args],{cwd,encoding:'utf8',timeout:90_000});
const sha=b=>createHash('sha256').update(b).digest('hex');
const paintOffsets=(b,x,y)=>Array.from(b.rgba.slice((y*b.width+x)*4,(y*b.width+x)*4+4));

test('softness and rough strokes retain the release hash across tile boundaries',()=>{
 const w=259,h=257;
 const rgba=Uint8Array.from({length:w*h*4},(_,i)=>((i*i*19+31*i)^(i>>>2))&255);
 const spec={width:w,height:h,background:'transparent',ops:[
  {layer:'a',opacity:.78,softness:4.75,grade:{preset:'far',haze:[.01,.26]}},
  {strokes:[[[12,125,8],[130,128,12],[249,141,7]],[[114,13,6],[129,110,8],[136,226,3]]],
   color:'#bd9875',opacity:.55,feather:.33,roughness:.71,seed:1082}],
  grain:{seed:379,strength:.05}};
 // Hash of the RGBA output from 0.65.8's monolithic brush buffer and blur.
 assert.equal(sha(paintFrame(spec,new Map([['a',{width:w,height:h,rgba}]])).rgba),'53565652be66cb81e556c5ac8d7881ae5ce653d6699dec67591648c7017560db');
});

test('one full-size room PNG with 96 rough brush paths; no user tiling',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'mm-room-paint-'));t.after(()=>rm(dir,{force:true,recursive:true}));
 const width=3392,height=1899,rgba=new Uint8Array(width*height*4);
 // Photographic-size synthetic RGB with predictable bytes, well over the
 // previous 4 MiB compressed-raster cap rather than a trivial flat placeholder.
 let n=123456789;
 for(let i=0;i<rgba.length;i+=4){
  n^=n<<13;n^=n>>>17;n^=n<<5;
  rgba[i]=n;rgba[i+1]=n>>>8;rgba[i+2]=n>>>16;rgba[i+3]=255;
 }
 const plate=encodePng({width,height,rgba});
 assert.ok(plate.length>4*1024*1024);
 await writeFile(join(dir,'base.png'),plate);
 const marks=Array.from({length:96},(_,i)=>{
  const col=i%12,row=Math.floor(i/12),x=142+col*280,y=169+row*215;
  return [[x,y,4],[x+4,y-1,3],[x+10,y+2,1]];
 });
 marks[0]=[[118,135,5],[128,135,5],[139,135,5]];
 const file={width,height,background:'transparent',rasters:{base:'base.png'},ops:[
  {layer:'base'},{strokes:marks,color:'#150f0d',opacity:1,feather:.2,roughness:.3,seed:94}]};
 await writeFile(join(dir,'job.json'),JSON.stringify(file));
 const r=run(dir,'job.json','result');assert.equal(r.status,0,r.stderr||r.error?.message);
 const report=JSON.parse(r.stdout),png=await readFile(join(dir,'result','paint.png'));
 assert.equal(report.sha256,sha(png));assert.deepEqual([report.width,report.height],[width,height]);
 const result=decodePng(png);
 assert.deepEqual(paintOffsets(result,3391,1898),paintOffsets({width,height,rgba},3391,1898));
 for(const x of [126,127,128,129]){
  const pixel=paintOffsets(result,x,135),orig=paintOffsets({width,height,rgba},x,135);
  assert.notDeepEqual(pixel,orig,'mark absent at '+x);assert.equal(pixel[3],255);
 }
});

test('CLI rejects excessive canvas, decoded layers, and work before loading/rendering',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'mm-room-guard-'));t.after(()=>rm(dir,{force:true,recursive:true}));
 const sample={width:4096,height:2160,background:'transparent',rasters:{bad:'not-present.png'},ops:[{layer:'bad'}]};
 const write=(v)=>writeFile(join(dir,'job.json'),JSON.stringify(v));
 const rejected=(path,match)=>{
  const r=run(dir,'job.json','result');
  assert.equal(r.status,1,r.stderr||r.error?.message);
  const err=JSON.parse(r.stderr).diagnostics[0];
  assert.equal(err.path,path);assert.match(err.message,match);
 };
 await write(sample);rejected('$paint',/8\.4 million pixels/);
 const rasters={};
 for(let i=0;i<11;i++){
  rasters['p'+i]='p'+i+'.png';await writeFile(join(dir,rasters['p'+i]),'not png');
 }
 await write({...sample,width:3392,height:1899,rasters});rejected('$paint.rasters.p10',/256 MiB/);
 await write({...sample,width:3840,height:2160,rasters:{},
  ops:Array.from({length:64},()=>({center:[1800,1000],radius:[4000,4000],color:'#e4d5bd',opacity:1}))});
 const r=run(dir,'job.json','result');assert.equal(r.status,1,r.stderr);assert.match(JSON.parse(r.stderr).diagnostics[0].message,/frame work budget/);
});
