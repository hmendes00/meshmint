import {test} from 'node:test';
import assert from 'node:assert/strict';
import {paintFrame} from '../dist/index.js';
const pix=(b,x,y)=>Array.from(b.rgba.slice((y*b.width+x)*4,(y*b.width+x)*4+4));
const bmp=(r)=>({width:4,height:4,rgba:Uint8Array.from({length:64},(_,i)=>r[i%4])});
test('paintFrame composites captures in linear light without changing source buffers',()=>{
 const image=bmp([255,255,255,128]),layers=new Map([['mesh',image]]),plan={width:4,height:4,background:'#000000',ops:[{layer:'mesh'}]};
 const b=paintFrame(plan,layers);
 assert.deepEqual(pix(b,2,2),[188,188,188,255]);
 assert.deepEqual(pix(image,2,2),[255,255,255,128]);
 assert.deepEqual(b.rgba,paintFrame(plan,layers).rgba);
});
test('wash is localized, can be occluded by an opaque mesh, and deterministic grain does not wash out black',()=>{
 const layers=new Map([['rock',bmp([0,0,0,255])]]);
 const plan={width:4,height:4,background:'#000000',ops:[{center:[1.5,1.5],radius:[1.5,1.5],color:'#ff0000',opacity:.75,mode:'screen'}]};
 assert.deepEqual(pix(paintFrame(plan,layers),3,3),[0,0,0,255]);
 assert.ok(pix(paintFrame(plan,layers),1,1)[0]>220);
 const black={...plan,grain:{seed:17,strength:.05},ops:[...plan.ops,{layer:'rock'}]};
 assert.deepEqual(pix(paintFrame(black,layers),1,1),[0,0,0,255]);
 assert.deepEqual(paintFrame(black,layers),paintFrame(black,layers));
});
test('reject invalid light and layer frame registration before painting',()=>{
 const p={width:4,height:4,background:'#000000',ops:[{layer:'unregistered'}]};
 assert.throws(()=>paintFrame(p,new Map()),e=>e.diagnostics[0].path==='$paint.ops.0.layer');
 const wrong=new Map([['unregistered',{width:3,height:4,rgba:new Uint8Array(48)}]]);
 assert.throws(()=>paintFrame(p,wrong),e=>e.diagnostics[0].path==='$paint.ops.0.layer');
 assert.throws(()=>paintFrame({...p,ops:[{center:[1,1],radius:[0,1],color:'#004080',opacity:.5}]},wrong),e=>e.diagnostics[0].path==='$paint.ops.0.radius.0');
});

test('interior softness changes pigment but never grows the opaque silhouette',()=>{
 const rgba=new Uint8Array(64);
 rgba.set([255,0,0,255],(1*4+1)*4);
 rgba.set([0,0,255,255],(1*4+2)*4);
 const value=new Map([['shape',{width:4,height:4,rgba}]]);
 const p={width:4,height:4,background:'#000000',ops:[{layer:'shape',softness:1}]};
 const b=paintFrame(p,value);
 assert.deepEqual(pix(b,0,1),[0,0,0,255]);
 assert.deepEqual(pix(b,1,1),[188,0,188,255]);
 assert.deepEqual(pix(b,2,1),[188,0,188,255]);
 assert.deepEqual(pix(value.get('shape'),1,1),[255,0,0,255]);
});

const strokePlan=(op)=>({width:40,height:24,background:'#000000',ops:[op]});
const stem=[[4.5,12.5,1],[19.5,12.5,4],[35.5,12.5,1]];
const pen={strokes:[stem],color:'#ff4040',opacity:.8,feather:.15};
test('tapered brush keeps edges that follow the authored radius, without darkening overlaps',()=>{
 const b=paintFrame(strokePlan(pen),new Map());
 assert.ok(pix(b,19,15)[0]>180);
 assert.deepEqual(pix(b,5,15),[0,0,0,255]);
 assert.deepEqual(b,paintFrame(strokePlan({...pen,strokes:[stem,stem]}),new Map()));
 assert.deepEqual(pix(b,19,7),[0,0,0,255]);
});
test('brush clipping is registered to fractional source alpha; dry pigment is seed-stable',()=>{
 const rgba=new Uint8Array(40*24*4);
 for(let y=0;y<24;y++)for(let x=10;x<20;x++)rgba[(y*40+x)*4+3]=128;
 const masks=new Map([['rock',{width:40,height:24,rgba}]]);
 const p=strokePlan({...pen,clip:'rock',roughness:.7,seed:18});
 const b=paintFrame(p,masks);assert.deepEqual(b,paintFrame(p,masks));
 assert.notDeepEqual(b,paintFrame(strokePlan({...p.ops[0],seed:19}),masks));
 const unmasked=paintFrame(strokePlan({...p.ops[0],clip:undefined}),masks);
 assert.equal(pix(b,22,12)[0],0);assert.ok(pix(b,14,12)[0]>0);
 assert.ok(pix(b,14,12)[0]<pix(unmasked,14,12)[0]);
});
test('brush diagnostics identify unknown masks, invalid knots and expensive brush recipes',()=>{
 const check=(plan,path)=>assert.throws(()=>paintFrame(plan,new Map()),e=>e.diagnostics[0].path===path);
 check(strokePlan({...pen,clip:'missing'}),'$paint.ops.0.clip');
 check(strokePlan({...pen,strokes:[[[0,0,0],[4,4,1]]]}),'$paint.ops.0.strokes.0.0.2');
 const big=[[0,521,128],[1750,521,128]];
 check({width:1750,height:1000,background:'#000000',ops:[{...pen,strokes:Array(32).fill(big)}]},'$paint.ops.0.strokes');
});

test('public paint CLI writes reproducible stroke PNGs and rejects overwrite',async()=>{
 const {execFileSync}=await import('node:child_process');
 const {mkdtempSync,writeFileSync,readFileSync,rmSync}=await import('node:fs');
 const {join}=await import('node:path'),{tmpdir}=await import('node:os');
 const root=mkdtempSync(join(tmpdir(),'meshmint-brush-test-'));
 try{
  const src=join(root,'paint.json'),a=join(root,'a'),b=join(root,'b');
  writeFileSync(src,JSON.stringify({...strokePlan({...pen,roughness:.66,seed:789}),rasters:{}}));
  const run=(out)=>execFileSync(process.execPath,['cli.mjs','paint',src,out],{stdio:'pipe'});
  run(a);run(b);
  const image=readFileSync(join(a,'paint.png')),report=JSON.parse(readFileSync(join(a,'paint-report.json')));
  assert.deepEqual(image,readFileSync(join(b,'paint.png')));
  const {createHash}=await import('node:crypto');
  assert.equal(report.sha256,createHash('sha256').update(image).digest('hex'));
  assert.throws(()=>run(a),e=>e.status!==0);
  assert.deepEqual(image,readFileSync(join(a,'paint.png')));
 }finally{rmSync(root,{recursive:true,force:true});}
});
