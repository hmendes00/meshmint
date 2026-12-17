import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {decodePng,encodePng} from '../atlas/png.mjs';
const pixel=(png,x,y)=>[...png.rgba.slice((y*png.width+x)*4,(y*png.width+x)*4+4)];
async function fixture(fn){
 const d=await mkdtemp(join(tmpdir(),'mm-room-')),w=30,h=18;
 const make=(x,y)=>y*w+x;
 async function png(id,callback,width=w,height=h){
  const rgba=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)rgba.set(callback(x,y),(y*width+x)*4);
  await writeFile(join(d,id+'.png'),encodePng({width,height,rgba}));
 }
 const layer=(id,role)=>({id,role,image:id+'.png'});
 await png('mist',(x)=>[60+x*2,59,54,255]);await png('deck',(x,y)=>y>=12?[80,70,60,255]:[0,0,0,0]);
 await png('actor',(x,y)=>x>=7&&x<11&&y>=6&&y<12?[231,191,144,255]:[0,0,0,0]);
 await png('reeds',(x,y)=>x>=17&&x<20&&y>=2&&y<11?[126,100,73,255]:[0,0,0,0]);
 await png('slice',(x,y)=>[0,0,0,(x===18&&y>=5)?128:0]);
 const plan={width:22,height:h,cameras:[{id:'entry',at:[0,0]},{id:'exit',at:[4,0]}],masks:{slice:'slice.png'},
  layers:[{...layer('mist','background'),requireCoverage:true},
   {...layer('deck','play'),protect:{maxOcclusion:0}},
   {...layer('actor','actor'),protect:{maxOcclusion:.2}},layer('reeds','foreground')]};
 let ix=0;
 async function run(q,strict=true){
  let cfg=join(d,'room.json'),out=join(d,'out'+ix++);
  await writeFile(cfg,JSON.stringify(q));
  const r=spawnSync(process.execPath,['cli.mjs','room',cfg,out,...(strict?['--strict']:[])],{encoding:'utf8'});
  return {...r,report:r.stdout.trim()?JSON.parse(r.stdout):undefined,diagnostics:r.stderr.trim()?JSON.parse(r.stderr).diagnostics:undefined,
   read:async(id='entry')=>decodePng(await readFile(join(out,id+'.png')))};
 }
 try{await fn({d,png,plan,run,make});}finally{await rm(d,{recursive:true,force:true});}
}
test('one room plan keeps actor/deck pixels exact while masked foreground grades stay registered across cameras',()=>fixture(async({plan,run})=>{
 const a=await run(plan);assert.equal(a.status,0,a.stderr);
 const q=structuredClone(plan);q.layers.at(-1).finish=[{gain:.35,tint:'#2c3f36',tintStrength:.4,mask:'slice'}];
 const b=await run(q);assert.equal(b.status,0,b.stderr);
 for(const [camera,shift] of [['entry',0],['exit',4]]){
  const first=await a.read(camera),last=await b.read(camera);
  let count=0;
  for(let y=0;y<first.height;y++)for(let x=0;x<first.width;x++){
   const p=pixel(first,x,y),q=pixel(last,x,y);
   if(x+shift===18&&y>=5&&y<11){assert.notDeepEqual(p,q);count++;}
   else assert.deepEqual(q,p);
  }
  assert.equal(count,6);
 }
 assert.deepEqual(b.report.views[1].layers.map(l=>l.source),[[1,0],[4,0],[4,0],[4,0]]);
 for(const v of b.report.views)assert.deepEqual(v.protection.map(l=>l.occlusionFraction),[0,0]);
}));
test('room warnings and strict mode catch a foreground cover and opaque-layer camera gaps',()=>fixture(async({plan,run})=>{
 const q=structuredClone(plan);q.layers.at(-1).origin=[-10,0];q.layers.at(-1).opacity=.5;
 q.cameras[1].at[0]=-10;
 const strict=await run(q);assert.equal(strict.status,1,strict.stderr);
 assert.deepEqual(strict.report.issues.map(d=>d.code),['ROOM_OCCLUSION','ROOM_COVERAGE','ROOM_OCCLUSION']);
 const proof=await strict.read();
 assert.deepEqual(pixel(proof,9,6),[188,154,115,255]);
 assert.equal(strict.report.views[0].protection[1].occlusionFraction,.313726);
 const loose=await run(q,false);assert.equal(loose.status,0);assert.equal(loose.report.ok,true);assert.equal(loose.report.pass,false);
}));
test('room supports a clipped, procedural layer and rejects gameplay drift or escaping layer paths',()=>fixture(async({d,png,plan,run})=>{
 const q=structuredClone(plan);
 q.layers.splice(1,0,{id:'tide',role:'scenery',paint:{width:30,height:18,background:'transparent',
  ops:[{waterline:12,band:0,color:'#243022'}]}});
 q.layers.at(-1).mask='slice';
 const a=await run(q);
 assert.equal(a.status,0,a.stderr);const p=await a.read();
 assert.deepEqual(pixel(p,20,14),[80,70,60,255]);
 assert.notDeepEqual(pixel(p,18,8),[126,100,73,255]);
 q.layers[2].factor=.5;
 const drift=await run(q);assert.match(drift.diagnostics[0].message,/stay locked/);
 q.layers[2].factor=1;
 q.layers.at(-1).image='outside.png';
 await symlink('/etc/hosts',join(d,'outside.png'));
 const escape=await run(q);assert.match(escape.diagnostics[0].message,/inside the recipe/);
 await png('small',()=>[0,0,0,255],8,8);q.layers.at(-1).image='reeds.png';q.masks.slice='small.png';
 const sizes=await run(q);assert.match(sizes.diagnostics[0].message,/registered to this 30×18 layer/);
}));
test('foreground-only deck protection distinguishes intentional actor contact from a foreground blockage',()=>fixture(async({png,plan,run})=>{
 await png('contact',(x,y)=>x>=7&&x<11&&y>=11&&y<=14?[220,190,120,255]:[0,0,0,0]);
 plan.layers[2].image='contact.png';
 const all=await run(plan);
 assert.equal(all.status,1);
 assert.match(all.report.issues[0].message,/front layers hide/);
 plan.layers[1].protect.by='foreground';
 const contact=await run(plan);
 assert.equal(contact.status,0);
 assert.equal(contact.report.views[0].protection[0].occlusionFraction,0);
 plan.layers[3].image='contact.png';
 const intrusion=await run(plan);
 assert.equal(intrusion.status,1);
 assert.match(intrusion.report.issues[0].message,/foreground layers hide/);
}));
