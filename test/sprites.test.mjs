import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {build} from '../dist/index.js';
import {decodePng,encodePng} from '../atlas/png.mjs';
import {packClip,spritePlan,spriteAssetMetadata} from '../sprites/command.mjs';

const fixture={name:'Timing fixture',palette:{ink:'#524e49'},parts:[
 {id:'body',shape:'box',material:'ink',size:[.52,1,.35],at:[0,.5,0]},
],clips:[
 {name:'Loop',loop:true,duration:.5,tracks:[{node:'body',move:[[0,0,0,0],[.25,.1,.08,0],[.5,0,0,0]]}]},
 {name:'Action',duration:.4,tracks:[{node:'body',move:[[0,0,0,0],[.4,0,.3,0]]}]},
]};
const glb=Buffer.from(build(fixture,{strict:true}).glb),meta=spriteAssetMetadata(glb);
const options={width:80,height:64,orthoHeight:2,target:[0,.6,0],fps:8,clips:[
 {clip:'Loop',events:[{name:'Cue',time:.19},{name:'Start',time:0}]},
 {clip:'Action',fps:5,events:[{name:'Tail',time:.4}]},
]};
const pixel=(x,y,color)=>{
 const width=80,height=64,rgba=new Uint8Array(width*height*4);
 rgba.set(color,(y*width+x)*4);return encodePng({width,height,rgba});
};

test('sprite plan preserves registration, excludes duplicate loop frames, and retains nonloop endpoints',()=>{
 const {pivot,pixelsPerMeter,clips}=spritePlan(options,meta);
 assert.deepEqual(pivot,[40,51.2]);assert.equal(pixelsPerMeter,32);
 assert.deepEqual(clips[0].frames,[0,.125,.25,.375]);
 assert.deepEqual(clips[0].events,[{name:'Start',time:0,frame:0},{name:'Cue',time:.19,frame:1}]);
 assert.equal(clips[1].frames.length,3);
 assert.ok(Math.abs(clips[1].frames[2]-.4)<1e-6);
 assert.equal(clips[1].events[0].frame,2);
});
test('sprite plan reports wrong clips, reserved IDs, seam events and insufficient pack dimensions',()=>{
 const bad=[
  [{...options,clips:[{clip:'Wrong'}]},'$sprites.clips.0.clip'],
  [{...options,clips:[{clip:'Loop',id:'con'}]},'$sprites.clips.0.id'],
  [{...options,clips:[{clip:'Loop',events:[{name:'Cue',time:.5}]}]},'$sprites.clips.0.events.0.time'],
  [{...options,clips:[{clip:'Loop',id:'loop'},{clip:'Action',id:'Loop'}]},'$sprites.clips.1.id'],
  [{...options,width:512,height:512,maxSheet:512},'$sprites.clips.0.fps'],
  [{...options,origin:[500,0,0]},'$sprites.origin'],
 ];
 for(const [input,path] of bad)assert.throws(()=>spritePlan(input,meta),e=>e.diagnostics[0].path===path);
 assert.throws(()=>spriteAssetMetadata(Buffer.alloc(24)),e=>e.diagnostics[0].path==='$sprites.asset');
});
test('packed sheets preserve untrimmed pixels and gutters and reject clipped poses and open loops',()=>{
 const plan=spritePlan(options,meta),clip=plan.clips[0],a=pixel(37,20,[230,8,4,255]),b=pixel(38,21,[250,9,19,127]);
 const pass=packClip(plan,clip,[a,b,b,a,a]);
 assert.equal(pass.seam.changedPixels,0);assert.equal(pass.uniqueFrames,2);
 assert.deepEqual(pass.frames[1].alphaBounds,[38,21,1,1]);
 const img=decodePng(pass.png);
 const p=(x,y)=>Array.from(img.rgba.subarray((y*img.width+x)*4,(y*img.width+x)*4+4));
 const [x,y]=pass.frames[1].rect;
 assert.deepEqual(p(x+38,y+21),[250,9,19,127]);assert.deepEqual(p(x-1,y),[0,0,0,0]);
 assert.throws(()=>packClip(plan,clip,[a,b,b,a,b]),e=>e.diagnostics[0].code==='OPEN_LOOP');
 assert.throws(()=>packClip(plan,clip,[a,b,pixel(0,20,[255,255,255,255]),a,a]),e=>e.diagnostics[0].code==='FRAME_MARGIN');
 assert.throws(()=>packClip(plan,clip,[a,b,pixel(1,20,[0,0,0,0]),a,a]),e=>e.diagnostics[0].code==='EMPTY_FRAME');
});
test('offline Chrome sprite CLI preserves both clips from an actual GLB and refuses overwrites',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-sprites-test-'));
 try{
  const file=join(d,'source.glb'),plan=join(d,'plan.json'),out=join(d,'sprites');
  await writeFile(file,glb);await writeFile(plan,JSON.stringify(options));
  const run=()=>execFileSync(process.execPath,['cli.mjs','sprites',file,plan,out],{encoding:'utf8',timeout:120000,stdio:['pipe','pipe','pipe']});
  const summary=JSON.parse(run());
  assert.equal(summary.clips.Loop.frames,4);assert.equal(summary.clips.Action.frames,3);
  const m=JSON.parse(await readFile(join(out,'sprite-sheet.json'),'utf8'));
  assert.deepEqual(m.pivot,[40,51.2]);assert.equal(m.clips.Loop.seam.changedPixels,0);
  assert.ok(m.clips.Loop.uniqueFrames>1);assert.ok(m.clips.Action.uniqueFrames>1);
  const b=await readFile(join(out,'Loop.png'));
  assert.throws(run,e=>JSON.parse(e.stderr).diagnostics[0].path==='$sprites.output');
  assert.deepEqual(await readFile(join(out,'Loop.png')),b);
 }finally{await rm(d,{recursive:true,force:true});}
});

test('high-action clips can request 60 FPS without lifting per-clip bounds',()=>{
 const c=spritePlan({...options,clips:[{clip:'Action',fps:60}]},meta).clips[0];
 assert.equal(c.frames.length,25);
 assert.equal(c.requestedFps,60);
 assert.throws(()=>spritePlan({...options,clips:[{clip:'Action',fps:61}]},meta), e=>e.diagnostics[0].path==='$sprites.clips.0.fps');
});

test('explicit orthographic sprite direction and position project a shared world pivot',()=>{
 const origin=[0,.7,-.2],direction=[3,4,0],position=[3,4.6,0];
 const a=spritePlan({...options,origin,direction},meta),b=spritePlan({...options,origin,position},meta);
 assert.deepEqual(a.pivot,[46.4,30.08]);assert.deepEqual(b.pivot,a.pivot);
 assert.deepEqual(a.view,{direction});assert.deepEqual(b.view,{position});
 assert.deepEqual(spritePlan({...options,origin,direction:[0,20,0]},meta).pivot,[40,25.6]);
 for(const [camera,path] of [
  [{direction:[0,0,0]},'direction'],[{position:options.target},'position'],[{direction,position},'position'],
 ]) assert.throws(()=>spritePlan({...options,...camera},meta),e=>e.diagnostics[0].path==='$sprites.'+path);
});

const monochrome={palette:[{at:0,color:'#322c22'},{at:0.7,color:'#b8a588'}],retainColor:0,grain:0,pigment:0,transition:0};
test('sprite ink recipe remaps independent frame RGB without changing coverage, bounds, or loop proof',()=>{
 const original=spritePlan(options,meta),styled=spritePlan({...options,ink:monochrome},meta);
 const a=pixel(37,20,[230,8,250,255]),b=pixel(38,21,[250,9,19,127]),frames=[a,b,b,a,a];
 const before=packClip(original,original.clips[0],frames),after=packClip(styled,styled.clips[0],frames);
 assert.deepEqual(after.frames,before.frames);assert.deepEqual(after.seam,before.seam);
 const img=decodePng(after.png);
 const p=(x,y)=>Array.from(img.rgba.subarray((y*img.width+x)*4,(y*img.width+x)*4+4));
 const [x,y]=after.frames[1].rect;
 assert.deepEqual(p(x+38,y+21),[50,44,34,127]);assert.deepEqual(p(x-1,y),[0,0,0,0]);
 assert.throws(()=>spritePlan({...options,ink:{}},meta),e=>e.diagnostics[0].path==='$sprites.ink');
});

test('offline Chrome sprite CLI renders fixed oblique framing, with optional RGB-only finish',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-sprite-camera-'));
 try{
  const file=join(d,'source.glb'),plan=join(d,'plan.json'),origin=[.1,0,.2],direction=[3,0,4];
  const framing={...options,target:[0,.6,0],clips:[options.clips[0]],origin,direction};
  const imageAt=async (label,cfg)=>{
   const out=join(d,label);
   await writeFile(plan,JSON.stringify(cfg));
   execFileSync(process.execPath,['cli.mjs','sprites',file,plan,out],{encoding:'utf8',timeout:120000,stdio:['pipe','pipe','pipe']});
   return [JSON.parse(await readFile(join(out,'sprite-sheet.json'),'utf8')),decodePng(await readFile(join(out,'Loop.png')))];
  };
  await writeFile(file,glb);
  const [front,before]=await imageAt('front',{...framing,direction:[0,0,1]});
  const [angled,raw]=await imageAt('raw',framing);
  const [styled,ink]=await imageAt('ink',{...framing,ink:monochrome});
  assert.deepEqual(front.pivot,[43.2,51.2]);assert.deepEqual(angled.pivot,[38.72,51.2]);
  assert.deepEqual(styled.pivot,angled.pivot);assert.deepEqual(styled.camera.direction,direction);
  assert.equal(styled.finish.type,'ink');assert.equal(styled.clips.Loop.seam.changedPixels,0);
  assert.notDeepEqual(before.rgba,raw.rgba);assert.notDeepEqual(raw.rgba,ink.rgba);
  for(let i=3;i<ink.rgba.length;i+=4)assert.equal(ink.rgba[i],raw.rgba[i]);
 }finally{await rm(d,{recursive:true,force:true});}
});

test('horizontal margin failure reports direction, time and minimum width without changing sprite scale',()=>{
 const plan=spritePlan(options,meta),clip=plan.clips[0],mid=pixel(37,20,[250,8,4,255]);
 const reject=px=>assert.throws(()=>packClip(plan,clip,[mid,px,mid,mid,mid]),e=>{
  const d=e.diagnostics[0];return d.code==='FRAME_MARGIN'&&d.message.includes('0.125 s')&&
    d.message.includes('right 1 px')&&d.message.includes('width 82')&&d.message.includes('same height and orthoHeight');
 });
 reject(pixel(78,20,[200,50,10,255]));
 assert.throws(()=>packClip(plan,clip,[mid,pixel(40,1,[200,50,10,255]),mid,mid,mid]),e=>
  e.diagnostics[0].message.includes('top 1 px')&&e.diagnostics[0].message.includes('Recenter target'));
});

test('alpha trimming keeps coverage, timing, transparent guard and original frame-local offsets',()=>{
 const a=pixel(37,20,[230,8,4,255]),b=pixel(62,30,[250,9,19,14]);
 const plan=spritePlan({...options,trim:true},meta),clip=plan.clips[0],shots=[a,b,b,a,a];
 const packed=packClip(plan,clip,shots),sheet=decodePng(packed.png);
 const again=packClip(plan,clip,shots);
 assert.deepEqual(packed.png,again.png);assert.deepEqual(packed.frames,again.frames);
 assert.ok(sheet.width*sheet.height<clip.grid.width*clip.grid.height);
 assert.equal(packed.seam.changedPixels,0);
 const used=new Set(),sample=(x,y)=>sheet.rgba.subarray((y*sheet.width+x)*4,(y*sheet.width+x)*4+4);
 for(const [i,frame] of packed.frames.entries()){
  const full=decodePng(shots[i]),[x,y,w,h]=frame.rect,[ox,oy]=frame.offset;
  assert.deepEqual([w,h],[3,3]);assert.equal(frame.time,clip.frames[i]);
  for(let yy=y-2;yy<y+h+2;yy++)for(let xx=x-2;xx<x+w+2;xx++){
   const key=yy*sheet.width+xx;assert.ok(!used.has(key),'padded cells overlap');used.add(key);
   assert.ok(xx>=0&&yy>=0&&xx<sheet.width&&yy<sheet.height);
   if(xx<x||yy<y||xx>=x+w||yy>=y+h)assert.deepEqual([...sample(xx,yy)],[0,0,0,0]);
   else{
    const index=((yy-y+oy)*full.width+xx-x+ox)*4;
    assert.deepEqual(sample(xx,yy),full.rgba.subarray(index,index+4));
   }
  }
 }
});
test('packed-only fit respects maxSheet and still rejects out-of-frame captures',()=>{
 const rules={...options,trim:true,maxSheet:128};
 const plan=spritePlan(rules,meta),clip=plan.clips[0],ok=pixel(32,12,[230,8,4,255]);
 assert.equal(clip.grid,undefined);
 assert.ok(packClip(plan,clip,[ok,ok,ok,ok,ok]).sheetSize.every(v=>v<=128));
 assert.throws(()=>packClip(plan,clip,[ok,pixel(0,5,[255,8,0,255]),ok,ok,ok]),e=>e.diagnostics[0].code==='FRAME_MARGIN');
 const w=80,h=64,rgba=new Uint8Array(w*h*4);
 for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++)rgba[(y*w+x)*4+3]=250;
 const big=encodePng({width:w,height:h,rgba});
 assert.throws(()=>packClip(plan,clip,[big,big,big,big,big]),e=>e.diagnostics[0].code==='SHEET_SIZE');
 assert.throws(()=>spritePlan({...rules,trim:'yes'},meta),e=>e.diagnostics[0].path==='$sprites.trim');
});

test('CLI reports actual out-of-frame pixels with a bounded same-scale probe',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-sprites-overflow-'));
 try{
  const m={...fixture,clips:[{name:'RunOut',duration:.4,tracks:[{node:'body',move:[[0,0,0,0],[.4,1.2,0,0]]}]}]};
  const file=join(d,'source.glb'),plan=join(d,'plan.json'),out=join(d,'sprites');
  await writeFile(file,build(m,{strict:true}).glb);await writeFile(plan,JSON.stringify({...options,clips:[{clip:'RunOut',fps:5}]}));
  assert.throws(()=>execFileSync(process.execPath,['cli.mjs','sprites',file,plan,out],{encoding:'utf8',timeout:120000,stdio:['pipe','pipe','pipe']}),e=>{
   const f=JSON.parse(e.stderr).diagnostics[0];
   assert.equal(e.stdout,'');assert.equal(f.code,'FRAME_MARGIN');assert.equal(f.frame.probe.status,'measured');
   assert.deepEqual(f.frame.probe.lowerBoundEdges,[]);
   assert.ok(f.frame.overflowPx.right>=5&&f.frame.overflowPx.right<=9,JSON.stringify(f));
   assert.equal(f.frame.marginShortfallPx.right,f.frame.overflowPx.right+2);
   assert.match(f.message,/right \d+ px outside/);
   return true;
  });
 }finally{await rm(d,{recursive:true,force:true});}
});

test('sprite-only quarter-turn loops require identical rendered endpoints',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-sprite-visual-loop-'));
 try{
  const make=size=>({name:'Rotational symmetry',palette:{ink:'#433942'},parts:[{id:'body',shape:'box',material:'ink',size}],
   clips:[{name:'Quarter',duration:1,loop:false,tracks:[{node:'body',turn:[[0,0,0,0],[1,0,0,-90]]}]}]});
  const plan=join(d,'plan.json');
  await writeFile(plan,JSON.stringify({...options,width:96,height:96,target:[0,0,0],orthoHeight:2.7,clips:[{clip:'Quarter',loop:true,fps:8}]}));
  const run=async (id,size)=>{
   const file=join(d,id+'.glb');await writeFile(file,build(make(size),{strict:true}).glb);
   return execFileSync(process.execPath,['cli.mjs','sprites',file,plan,join(d,id)],{encoding:'utf8',timeout:120000,stdio:['pipe','pipe','pipe']});
  };
  assert.equal(JSON.parse(await run('symmetric',[1,1,.2])).clips.Quarter.frames,8);
  const meta=JSON.parse(await readFile(join(d,'symmetric','sprite-sheet.json'),'utf8'));
  assert.equal(meta.clips.Quarter.seam.changedPixels,0);assert.equal(meta.clips.Quarter.loop,true);
  await assert.rejects(()=>run('asymmetric',[1,.6,.2]),e=>JSON.parse(e.stderr).diagnostics[0].code==='OPEN_LOOP');
 }finally{await rm(d,{recursive:true,force:true});}
});

test('long sprite clips support 30 fps while retaining per-clip, plan and atlas caps',()=>{
 const long=new Map([['knock',{duration:4.6667,loop:false}]]);
 const o={...options,fps:30,clips:[{clip:'knock'}]};
 assert.equal(spritePlan(o,long).clips[0].frames.length,142);
 assert.throws(()=>spritePlan({...o,fps:31},long),/limit is 144/);
 assert.throws(()=>spritePlan({...o,clips:[{clip:'knock'},{clip:'knock',id:'knock2'}]},long),/192 samples/);
 assert.throws(()=>spritePlan({...o,width:512,height:512},long),/do not fit the sheet/);
});

test('long sprite CLI export and preflight retain 141 samples at 30 fps and verify loop seam',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-long-sprites-test-'));
 try{
  const file=join(d,'actor.glb'),plan=join(d,'plan.json'),out=join(d,'sprites');
  const duration=4.6667;
  const asset=build({...fixture,clips:[{name:'knock',loop:true,duration,tracks:[{node:'body',move:[[0,0,0,0],[2,.1,.08,0],[duration,0,0,0]]}]}]},{strict:true});
  await writeFile(file,Buffer.from(asset.glb));
  await writeFile(plan,JSON.stringify({...options,width:64,trim:true,fps:30,clips:[{clip:'knock'}]}));
  const run=(...args)=>JSON.parse(execFileSync(process.execPath,['cli.mjs',...args],{encoding:'utf8',timeout:120000,stdio:['pipe','pipe','pipe']}));
  assert.equal(run('sprites',file,plan,out).clips.knock.frames,141);
  assert.equal(run('sprite-preflight',out).clips.knock.frames,141);
  const m=JSON.parse(await readFile(join(out,'sprite-sheet.json'),'utf8'));
  assert.equal(m.clips.knock.seam.changedPixels,0);
 }finally{await rm(d,{recursive:true,force:true});}
});
