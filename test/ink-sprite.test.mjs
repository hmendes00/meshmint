import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {inkSprite} from '../dist/ink-sprite.js';
import {decodePng,encodePng} from '../atlas/png.mjs';
const base={palette:[{at:0,color:'#241922'},{at:.4,color:'#795943'},{at:.7,color:'#e5bc7f'}],grain:0,pigment:0,retainColor:0,transition:0};
function sample(){
 const rgba=Uint8Array.from([80,85,77,0,80,85,77,61,115,115,115,255,127,119,106,255]);
 return {width:2,height:2,rgba};
}
test('ink produces explicit value bands and preserves the transparent and fractional footprint',()=>{
 const b=sample(),inBytes=b.rgba.slice(),baked=inkSprite(b,base);
 assert.deepEqual(b.rgba,inBytes);
 assert.deepEqual([...baked.rgba],[0,0,0,0,36,25,34,61,121,89,67,255,121,89,67,255]);
});
test('paper texture is deterministic and alpha is exact even with darkened interior edges',()=>{
 const width=18,height=18,rgba=new Uint8Array(width*height*4);
 for(let y=2;y<16;y++)for(let x=2;x<16;x++)rgba.set([146,137,126,x===2?80:255],(y*width+x)*4);
 const b={width,height,rgba},opts={...base,grain:.18,pigment:.2,seed:23,edge:{radius:2,color:'#000000',strength:.55}};
 const c=inkSprite(b,opts),d=inkSprite(b,opts),e=inkSprite(b,{...opts,seed:24});
 assert.deepEqual(c.rgba,d.rgba);assert.notDeepEqual(c.rgba,e.rgba);
 for(let i=3;i<rgba.length;i+=4)assert.equal(c.rgba[i],rgba[i]);
 const edgeOnly=inkSprite(b,{...opts,grain:0,pigment:0}),clean=inkSprite(b,base);
 assert.ok(edgeOnly.rgba[(8*width+3)*4]<clean.rgba[(8*width+3)*4]);
 assert.equal(edgeOnly.rgba[(8*width+8)*4],clean.rgba[(8*width+8)*4]);
});
test('rejects malformed inputs and ambiguous/duplicate band thresholds',()=>{
 assert.throws(()=>inkSprite(sample(),{...base,palette:[{at:0,color:'#000000'},{at:0,color:'#ffffff'}]}),/increase/);
 assert.throws(()=>inkSprite(sample(),{...base,grain:Infinity}),/grain/);
 assert.throws(()=>inkSprite(sample(),{...base,edge:{color:'#ffffff',radius:1.5,strength:1}}),/integer/);
 assert.throws(()=>inkSprite(sample(),{...base,unknown:true}),/fields/);
 assert.throws(()=>inkSprite({width:2,height:2,rgba:new Uint8Array(3)},base),/RGBA/);
});
test('PNG command produces alpha-preserving output and does not overwrite another pack',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ink-command-')),input=join(dir,'source.png'),config=join(dir,'config.json'),out=join(dir,'out');
 try{
  await writeFile(input,encodePng(sample()));await writeFile(config,JSON.stringify(base));
  const args=['ink/command.mjs',input,config,out],first=spawnSync(process.execPath,args,{encoding:'utf8'});
  assert.equal(first.status,0,first.stderr);
  const bytes=await readFile(join(out,'ink.png')),trueResult=decodePng(bytes);
  assert.deepEqual(trueResult.rgba,inkSprite(sample(),base).rgba);
  assert.equal(JSON.parse(first.stdout).coverage,'source-alpha');
  const second=spawnSync(process.execPath,args,{encoding:'utf8'});
  assert.equal(second.status,1);assert.deepEqual(await readFile(join(out,'ink.png')),bytes);
 }finally{await rm(dir,{force:true,recursive:true});}
});
test('softness blurs color only and never picks up hidden RGB from outside the cutout',()=>{
 const a=sample(),b={...a,rgba:a.rgba.slice()};b.rgba.set([255,0,255,0],0);
 const opts={...base,softness:.8};
 const softened=inkSprite(a,opts);
 assert.deepEqual(softened,inkSprite(b,opts));
 assert.deepEqual([...softened.rgba].filter((_,i)=>i%4===3),[0,61,255,255]);
});
test('retainColor zero maps purple to the chosen ink ramp, not necessarily gray',()=>{
 const b={width:3,height:2,rgba:Uint8Array.from([
  72,0,122,255,110,40,180,161,173,122,180,255,198,170,221,255,255,0,255,0,90,40,240,255])};
 const opts={palette:[{at:0,color:'#232120'},{at:.3,color:'#694F3B'},{at:.58,color:'#A07C58'}],
  retainColor:0,grain:0,pigment:0,transition:0};
 const out=inkSprite(b,opts);
 assert.deepEqual([...out.rgba],[35,33,32,255,35,33,32,161,105,79,59,255,160,124,88,255,0,0,0,0,35,33,32,255]);
 assert.notDeepEqual(inkSprite(b,{...opts,retainColor:.25}),out);
});
test('crisp variable ink line changes border color without modifying sprite coverage',()=>{
 const width=20,height=20,rgba=new Uint8Array(width*height*4);
 for(let y=2;y<18;y++)for(let x=2;x<18;x++)rgba.set([240,190,188,x===2?104:255],(y*width+x)*4);
 const b={width,height,rgba},edge={radius:2,color:'#221c1a',strength:.88};
 const soft=inkSprite(b,{...base,edge});
 const crisp=inkSprite(b,{...base,edge:{...edge,hardness:.9,variation:.35},seed:36});
 assert.notDeepEqual(soft.rgba,crisp.rgba);
 for(let i=3;i<rgba.length;i+=4)assert.equal(crisp.rgba[i],rgba[i]);
 assert.equal(crisp.rgba[(10*width+10)*4],soft.rgba[(10*width+10)*4]);
});
