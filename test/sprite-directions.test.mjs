import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {build,fixedCamera,renderPreview} from '../dist/index.js';
import {decodePng,encodePng} from '../atlas/png.mjs';
import {spritePlan,spriteAssetMetadata,spriteSheet,packDirections,DIRECTIONS_FORMAT} from '../sprites/command.mjs';
import {projectSpritePivot} from '../sprites/camera.mjs';
import {recolorPixels,partIdPixels,PART_COLORS} from '../sprites/recolor.mjs';
import {validateShot} from '../capture/command.mjs';
import {builtinBakeCodec} from '../bake/command.mjs';

// A prop with no clips: a long body and a red nose on its +Z (front) side, so a mirrored turn is visible.
const prop={name:'prop',palette:{wood:'#8a5a32',red:'#d02020'},parts:[
 {id:'body',shape:'box',material:'wood',size:[1,.5,.5],at:[0,.25,0]},
 {id:'nose',shape:'box',material:'red',size:[.3,.3,.3],at:[0,.25,.4]}]};
const propGlb=Buffer.from(build(prop,{strict:true}).glb),propMeta=spriteAssetMetadata(propGlb);
const animated=Buffer.from(build({...prop,clips:[{name:'Bob',loop:true,duration:.5,tracks:[{node:'body',move:[[0,0,0,0],[.25,0,.05,0],[.5,0,0,0]]}]}]},{strict:true}).glb);
const camera={width:64,height:64,pixelsPerMeter:40,elevation:30,pivot:[32,48]};

test('a GLB without clips plans one still pose, per clip sheet or per direction',()=>{
 assert.equal(propMeta.size,0);
 const legacy=spritePlan({width:64,height:64,orthoHeight:2,target:[0,.4,0]},propMeta);
 assert.deepEqual(legacy.clips.map(c=>[c.id,c.still,c.frames]),[['still',true,[0]]]);
 assert.throws(()=>spritePlan({width:64,height:64,orthoHeight:2,target:[0,.4,0],clips:[{clip:'Walk'}]},propMeta),
  e=>e.diagnostics[0].path==='$sprites.clips.0.clip'&&/no animation clips. Omit clips/.test(e.diagnostics[0].message));
 const d=spritePlan({...camera,directions:8},propMeta);
 assert.deepEqual(d.layout.sheetSize,[512,64]);assert.equal(d.layout.rows,1);
 assert.deepEqual(d.layout.cells.map(c=>[c.direction,c.col,c.row]),[...Array(8)].map((_,k)=>[k,k,0]));
});

test('directions are evenly spaced from the front toward +X, and every camera draws origin at the pivot',()=>{
 const d=spritePlan({...camera,directions:8},propMeta).directions;
 assert.deepEqual(d.map(x=>x.yaw),[0,45,90,135,180,225,270,315]);
 assert.deepEqual(d.map(x=>x.sees),['+Z','+Z+X','+X','+X-Z','-Z','-Z-X','-X','-X+Z']);
 // Yaw 90 sits on +X, yaw 270 on -X: a mirrored orbit would swap them.
 assert.ok(d[2].from[0]>.8&&Math.abs(d[2].from[2])<1e-9);assert.ok(d[6].from[0]<-.8);
 for(const {camera:c} of d){
  const back=c.position.map((v,i)=>v-c.target[i]);
  assert.deepEqual(projectSpritePivot(64,64,40,[0,0,0],c.target,back).map(v=>+v.toFixed(6)),[32,48]);
 }
 const odd=spritePlan({...camera,origin:[.5,0,-.2],directions:{count:3,startYaw:-90}},propMeta).directions;
 assert.deepEqual(odd.map(x=>[x.yaw,x.sees]),[[-90,'-X'],[30,undefined],[150,undefined]]);
 for(const {camera:c} of odd)assert.deepEqual(projectSpritePivot(64,64,40,[.5,0,-.2],c.target,c.position.map((v,i)=>v-c.target[i])).map(v=>+v.toFixed(6)),[32,48]);
 assert.deepEqual(spritePlan({...camera,directions:{yaws:[180,0]}},propMeta).directions.map(x=>x.sees),['-Z','+Z']);
 const bad=[
  [{...camera,directions:{yaws:[0,360]}},'$sprites.directions.yaws.1'],
  [{...camera,directions:{count:4,yaws:[0]}},'$sprites.directions'],
  [{...camera,directions:17},'$sprites.directions'],
  [{...camera,orthoHeight:2,directions:4},'$sprites.pixelsPerMeter'],
  [{...camera,pivot:[70,10],directions:4},'$sprites.pivot.0'],
  [{...camera,elevation:90,directions:4},'$sprites.elevation'],
  [{...camera,directions:4,renderer:'cpu',masks:[{id:'nose',nodes:['nose']}]},'$sprites.renderer'],
  [{...camera,directions:4,masks:[{id:'nose',nodes:['missing']}]},'$sprites.masks.0.nodes'],
  [{...camera,directions:4,direction:[0,0,1]},'$sprites.direction'],
 ];
 for(const [raw,path] of bad)assert.throws(()=>spritePlan(raw,propMeta),e=>e.diagnostics[0].path===path,path);
});

test('layouts: columns wrap directions; animated clips get one row per direction; oversized sheets fail early',()=>{
 const grid=spritePlan({...camera,directions:8,columns:4},propMeta).layout;
 assert.deepEqual([grid.columns,grid.rows,grid.sheetSize],[4,2,[256,128]]);
 assert.deepEqual(grid.cells.map(c=>[c.col,c.row]),[...Array(8)].map((_,k)=>[k%4,Math.floor(k/4)]));
 const meta=spriteAssetMetadata(animated),walk=spritePlan({...camera,directions:4,fps:8,clips:[{clip:'Bob'}],masks:[{id:'nose',nodes:['nose']}]},meta);
 assert.deepEqual([walk.layout.columns,walk.layout.rows],[4,4]);
 assert.deepEqual(walk.layout.cells.filter(c=>c.direction===2).map(c=>[c.frame,c.col,c.row]),[[0,0,2],[1,1,2],[2,2,2],[3,3,2]]);
 assert.throws(()=>spritePlan({...camera,width:512,height:512,directions:16,maxSheet:4096},propMeta),e=>e.diagnostics[0].code==='SHEET_SIZE');
 assert.throws(()=>spritePlan({...camera,directions:16,fps:60,clips:['a','b','c'].map(id=>({clip:'Bob',id}))},meta),e=>e.diagnostics[0].path==='$sprites.clips.2.fps');
});

const dot=(x,y,color,w=64,h=64)=>{const rgba=new Uint8Array(w*h*4);for(let v=y;v<y+3;v++)for(let u=x;u<x+3;u++)rgba.set(color,(v*w+u)*4);return encodePng({width:w,height:h,rgba});};
test('packing places each direction in its cell, and loop seams and margins are checked per direction',()=>{
 const plan=spritePlan({...camera,directions:2,fps:4,clips:[{clip:'Bob'}]},spriteAssetMetadata(animated)),clip=plan.clips[0];
 const n=clip.frames.length,a=dot(20,20,[200,0,0,255]),b=dot(22,20,[200,0,0,255]);
 const strip=first=>({shots:[first,...Array(n-1).fill(b),first],region:[],parts:[]});
 const packed=packDirections(plan,[[strip(a),strip(b)]]);
 assert.equal(packed.frames.length,2*n);
 assert.deepEqual(packed.frames.slice(0,2).map(f=>[f.direction,f.frame,f.rect]),[[0,0,[0,0,64,64]],[0,1,[64,0,64,64]]]);
 assert.deepEqual(packed.frames[n].rect,[0,64,64,64]);assert.equal(packed.frames[n].direction,1);
 assert.deepEqual(packed.seams.map(s=>s.changedPixels),[0,0]);
 const sheet=decodePng(packed.png),px=(x,y)=>[...sheet.rgba.subarray((y*sheet.width+x)*4,(y*sheet.width+x)*4+4)];
 assert.deepEqual(px(64+22,20),[200,0,0,255]);assert.deepEqual(px(20,64+20),[0,0,0,0]);
 assert.throws(()=>packDirections(plan,[[strip(a),{shots:[a,...Array(n-1).fill(b),b],region:[],parts:[]}]]),
  e=>e.diagnostics[0].code==='OPEN_LOOP'&&/direction 1 \(yaw 180\)/.test(e.diagnostics[0].message));
 assert.throws(()=>packDirections(plan,[[strip(a),strip(dot(62,20,[9,9,9,255]))]]),
  e=>e.diagnostics[0].code==='FRAME_MARGIN'&&e.diagnostics[0].path==='$sprites.clips.Bob.directions.1.frames.0'&&/pivot/.test(e.diagnostics[0].message));
});

test('the CPU renderer bakes a still prop in eight directions on one sheet, turning the right way',async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-dirs-'));
 try{
  const file=join(d,'prop.glb');await writeFile(file,propGlb);
  const report=await spriteSheet(file,{...camera,directions:8,renderer:'cpu'},join(d,'out'));
  assert.equal(report.renderer,'meshmint-cpu');assert.deepEqual(report.sheetSize,[512,64]);
  const m=JSON.parse(await readFile(join(d,'out/sprite-sheet.json'),'utf8')),sheet=decodePng(await readFile(join(d,'out/sheet.png')));
  assert.equal(m.format,DIRECTIONS_FORMAT);assert.equal(m.renderer.name,'meshmint-cpu');
  assert.deepEqual(m.clips,{still:{still:true,pose:'rest',frames:1,uniqueFrames:8}});
  assert.match(m.directions.convention,/counterclockwise seen from above/);
  assert.deepEqual(m.frames.map(f=>[f.clip,f.direction,f.yaw,f.rect[0]]),[...Array(8)].map((_,k)=>['still',k,k*45,k*64]));
  // Red nose (+Z): centered at yaw 0, on the left at yaw 90 (camera on +X), on the right at yaw 270.
  const red=k=>{let sx=0,n=0;for(let y=0;y<64;y++)for(let x=0;x<64;x++){const i=(y*512+k*64+x)*4;if(sheet.rgba[i+3]===255&&sheet.rgba[i]>150&&sheet.rgba[i+1]<80){sx+=x;n++;}}return n?sx/n:NaN;};
  assert.ok(Math.abs(red(0)-32)<2);assert.ok(red(2)<28,'yaw 90: nose left of center');assert.ok(red(6)>36,'yaw 270: nose right of center');
  await assert.rejects(spriteSheet(file,{...camera,directions:8,renderer:'cpu'},join(d,'out')),e=>e.diagnostics[0].path==='$sprites.output');
 }finally{await rm(d,{recursive:true,force:true});}
});

test('part IDs keep the dominant part per pixel, and recoloring keeps alpha and every other pixel',()=>{
 const cov=(w,h,f)=>({width:w,height:h,rgba:Uint8Array.from({length:w*h*4},(_,i)=>i%4===3?f(i>>2):0)});
 const ids=partIdPixels(3,1,[cov(3,1,p=>[255,100,0][p]),cov(3,1,p=>[0,155,0][p])]);
 assert.deepEqual([...ids],[255,0,0,255, 0,255,0,155, 0,0,0,0]);
 const parts=[{id:'brew',color:PART_COLORS[0]},{id:'emblem',color:PART_COLORS[1]}];
 const sheet={width:4,height:1,rgba:Uint8Array.from([90,40,200,255, 90,40,200,255, 90,40,200,128, 10,20,30,255])};
 const mask={width:4,height:1,rgba:Uint8Array.from([255,0,0,255, 0,255,0,255, 255,0,0,64, 0,0,0,0])};
 const {image,report}=recolorPixels(sheet,mask,parts,{brew:'#6fd23c'});
 assert.deepEqual([...image.rgba.subarray(0,4)],[0x6f,0xd2,0x3c,255]);
 assert.deepEqual([...image.rgba.subarray(4,8)],[90,40,200,255],'same color, other part: untouched');
 assert.deepEqual([...image.rgba.subarray(12,16)],[10,20,30,255]);
 assert.equal(image.rgba[11],128);assert.notDeepEqual([...image.rgba.subarray(8,11)],[90,40,200]);
 assert.deepEqual(report.parts.brew,{color:'#6fd23c',pixels:2,edgePixels:1});
 const shaded={width:2,height:1,rgba:Uint8Array.from([100,100,100,255, 50,50,50,255])},both={width:2,height:1,rgba:Uint8Array.from([255,0,0,255, 255,0,0,255])};
 const s=recolorPixels(shaded,both,parts,{brew:'#40c040'},{mode:'shade'}).image.rgba;
 assert.ok(s[1]>s[5]&&s[5]>0,'shade keeps relative lightness');
 assert.throws(()=>recolorPixels(sheet,{...mask,width:2,height:2},parts,{brew:'#6fd23c'}),e=>e.diagnostics[0].code==='MASK_SIZE');
 assert.throws(()=>recolorPixels(sheet,mask,parts,{rim:'#6fd23c'}),e=>e.diagnostics[0].path==='$recolor.parts.rim');
 const off=recolorPixels({...sheet,rgba:Uint8Array.from([0,0,0,0, ...sheet.rgba.subarray(4)])},mask,parts,{brew:'#6fd23c'}).report;
 assert.equal(off.maskMisalignedPixels,1);assert.equal(off.warnings[0].code,'MASK_MISALIGNED');
});

test('recolor-sheet CLI recolors through a manifest, never overwrites, and refuses manifests without masks',async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-recolor-'));
 try{
  const row=(...px)=>Uint8Array.from([...px,...Array(16).fill(0)]);
  const sheet={width:4,height:2,rgba:row(90,40,200,255, 90,40,200,255, 0,0,0,0, 10,20,30,255)};
  const mask={width:4,height:2,rgba:row(255,0,0,255, 0,255,0,255, 0,0,0,0, 0,0,0,0)};
  await writeFile(join(d,'sheet.png'),encodePng(sheet));await writeFile(join(d,'sheet-masks.png'),encodePng(mask));
  await writeFile(join(d,'sprite-sheet.json'),JSON.stringify({format:DIRECTIONS_FORMAT,image:'sheet.png',masks:{image:'sheet-masks.png',encoding:'meshmint.part-id.v1',parts:[{id:'brew',color:'#ff0000'},{id:'emblem',color:'#00ff00'}]}}));
  const run=(...a)=>spawnSync(process.execPath,['cli.mjs','recolor-sheet',join(d,'sheet.png'),join(d,'sprite-sheet.json'),...a],{encoding:'utf8'});
  const ok=run(join(d,'poison.png'),'--part','brew=#6fd23c');
  assert.equal(ok.status,0,ok.stderr);
  const r=JSON.parse(ok.stdout),out=decodePng(await readFile(join(d,'poison.png')));
  assert.equal(r.ok,true);assert.deepEqual(r.parts.brew.pixels,1);
  assert.deepEqual([...out.rgba.subarray(0,16)],[0x6f,0xd2,0x3c,255, 90,40,200,255, 0,0,0,0, 10,20,30,255]);
  assert.equal(JSON.parse(run(join(d,'poison.png'),'--part','brew=#000000').stderr).diagnostics[0].code,'OUTPUT_EXISTS');
  await writeFile(join(d,'plain.json'),JSON.stringify({format:DIRECTIONS_FORMAT,image:'sheet.png'}));
  const plain=spawnSync(process.execPath,['cli.mjs','recolor-sheet',join(d,'sheet.png'),join(d,'plain.json'),join(d,'x.png'),'--part','brew=#6fd23c'],{encoding:'utf8'});
  assert.equal(JSON.parse(plain.stderr).diagnostics[0].code,'NO_MASKS');
 }finally{await rm(d,{recursive:true,force:true});}
});

test('preview aims a fixed game camera with non-square frames, from the library and the CLI',async()=>{
 const c=fixedCamera({yaw:90,elevation:30,pixelsPerMeter:40,width:96,height:64,pivot:[40,50]});
 assert.deepEqual(c.from,[.866025404,.5,0]);assert.equal(c.orthoHeight,1.6);
 const {views,report}=renderPreview(propGlb,{fixed:{pixelsPerMeter:40,yaws:[0,90],pivot:[40,50]},width:96,height:64,supersample:1});
 assert.deepEqual(views.map(v=>[v.id,v.pixels.width,v.pixels.height]),[['dir-0',96,64],['dir-1',96,64]]);
 assert.deepEqual(report.frame,[96,64]);assert.deepEqual(report.sheet.cellSize,[96,64]);
 assert.deepEqual([report.views[1].yaw,report.views[1].pivot,report.views[1].pixelsPerMeter],[90,[40,50],40]);
 // Registered on the pivot: at yaw 0 the prop is centered on x 40, and its lowest point, the nose's front bottom edge
 // (y 0.1, z 0.55), is drawn where the camera's up vector [0, cos 30, -sin 30] puts it below pivot y 50.
 const px=views[0].pixels;let lo=0,sx=0,n=0;
 for(let y=0;y<64;y++)for(let x=0;x<96;x++)if(px.rgba[(y*96+x)*4+3]>=128){lo=Math.max(lo,y);sx+=x;n++;}
 const bottom=50-(.1*Math.sqrt(3)/2-.55*.5)*40;
 assert.ok(Math.abs(lo+.5-bottom)<1.5,'lowest row '+lo+', expected about '+bottom);assert.ok(Math.abs(sx/n-40)<2,'centered on the pivot');
 const d=await mkdtemp(join(tmpdir(),'meshmint-fixed-preview-'));
 try{
  await writeFile(join(d,'prop.glb'),propGlb);
  const r=JSON.parse(execFileSync(process.execPath,['cli.mjs','preview',join(d,'prop.glb'),join(d,'out'),'--ppm','40','--yaw','0,-90','--elevation','45','--pivot','40,50','--width','96','--height','64'],{encoding:'utf8'}));
  assert.deepEqual(r.views.map(v=>[v.id,v.kind,v.yaw,v.elevation]),[['dir-0','fixed',0,45],['dir-1','fixed',-90,45]]);
  assert.equal(decodePng(await readFile(join(d,'out/dir-1.png'))).width,96);
  assert.match(spawnSync(process.execPath,['cli.mjs','preview',join(d,'prop.glb'),join(d,'o2'),'--yaw','45'],{encoding:'utf8'}).stderr,/add --ppm/);
 }finally{await rm(d,{recursive:true,force:true});}
 assert.ok(builtinBakeCodec);
});

test('capture takes up to 24 views per run',()=>{
 const views=n=>({stage:'transparent',views:[...Array(n)].map((_,i)=>({id:'v'+i,direction:[0,0,1]}))});
 assert.equal(validateShot(views(24)).views.length,24);
 assert.throws(()=>validateShot(views(25)),e=>/1–24 views/.test(e.diagnostics[0].message));
});

test('Chromium bakes an animated clip in four directions with a part-ID sheet aligned to the color sheet',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const d=await mkdtemp(join(tmpdir(),'meshmint-dirs-chrome-'));
 try{
  const file=join(d,'bob.glb'),plan=join(d,'plan.json');
  await writeFile(file,animated);
  await writeFile(plan,JSON.stringify({...camera,directions:4,fps:4,clips:[{clip:'Bob',events:[{name:'top',time:.25}]}],masks:[{id:'nose',nodes:['nose']}]}));
  const r=JSON.parse(execFileSync(process.execPath,['cli.mjs','sprites',file,plan,join(d,'out')],{encoding:'utf8',timeout:120000}));
  assert.equal(r.renderer,'chromium');assert.equal(r.frames,8);assert.equal(r.masks,'sheet-masks.png');
  const m=JSON.parse(await readFile(join(d,'out/sprite-sheet.json'),'utf8'));
  assert.deepEqual(m.seams.map(s=>[s.direction,s.changedPixels]),[[0,0],[1,0],[2,0],[3,0]]);
  assert.deepEqual(m.clips.Bob.events,[{name:'top',time:.25,frame:1}]);
  const sheet=decodePng(await readFile(join(d,'out/sheet.png'))),ids=decodePng(await readFile(join(d,'out/sheet-masks.png')));
  assert.deepEqual([ids.width,ids.height],[sheet.width,sheet.height]);
  let nose=0;
  for(let i=0;i<ids.rgba.length;i+=4)if(ids.rgba[i+3]){
   assert.ok(sheet.rgba[i+3]>0,'mask pixel on a transparent sheet pixel');
   if(ids.rgba[i+3]===255&&sheet.rgba[i+3]===255){nose++;assert.ok(sheet.rgba[i]>150&&sheet.rgba[i+1]<80,'nose pixels are red');}
  }
  assert.ok(nose>100);
 }finally{await rm(d,{recursive:true,force:true});}
});
