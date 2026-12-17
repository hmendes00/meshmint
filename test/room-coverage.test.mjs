import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {encodePng,decodePng} from '../atlas/png.mjs';
const png=(w,h,alpha)=>encodePng({width:w,height:h,rgba:Uint8Array.from(Array.from({length:w*h},(_,i)=>[72,48,30,alpha(i%w,Math.floor(i/w))]).flat())},{maxSide:8192,maxPixels:8_400_000});
async function fixture(fn){
 const dir=await mkdtemp(join(tmpdir(),'mm-group-cover-'));
 const put=(name,content)=>writeFile(join(dir,name),content);
 const cli=async(id,plan,cmd='room')=>{
  await put('room.json',JSON.stringify(plan));
  const out=join(dir,id),run=spawnSync(process.execPath,['cli.mjs',cmd,join(dir,'room.json'),out,'--strict'],{encoding:'utf8'});
  return {out,run,report:JSON.parse(run.stdout||run.stderr)};
 };
 try{await fn({dir,put,cli});}finally{await rm(dir,{recursive:true,force:true})}
}
const plan={width:3,height:2,cameras:[{id:'start',at:[0,0]},{id:'end',at:[4,0]}],
 layers:[{id:'back',role:'background',factor:[.5,.09],image:'back.png',requireCoverage:{with:['deck']}},
 {id:'deck',role:'play',image:'deck.png'}]};
test('grouped coverage accepts deliberate cutout at named views but catches between-view parallax gap',()=>fixture(async({put,cli})=>{
 await put('back.png',png(9,2,x=>x===2?0:255));
 await put('deck.png',png(9,2,x=>x===3?0:255));
 const named=await cli('named',plan);
 assert.equal(named.run.status,0,named.run.stderr);
 assert.equal(named.report.groupedCoverage[0].checks.length,2);
 const continuous=await cli('travel',{...plan,cameraLimits:{min:[0,0],max:[4,0]}});
 const f=continuous.report.issues[0];
 assert.equal(continuous.run.status,1,continuous.run.stderr);
 assert.equal(f.code,'ROOM_GROUP_COVERAGE');
 assert.equal(f.missingPixels,2);
 assert.deepEqual(f.first,[2,0]);
 assert.deepEqual(f.missingBounds,[2,0,1,2]);
 assert.ok(f.at[0]>=.5&&f.at[0]<1);
 const old=structuredClone(plan);old.layers[0].requireCoverage=true;
 assert.equal((await cli('per-layer',old)).report.issues[0].code,'ROOM_COVERAGE');
}));
test('combined coverage does not count partially opaque art, clear color, or empty references',()=>fixture(async({put,cli})=>{
 await put('back.png',png(9,2,x=>x===2?254:255));
 await put('deck.png',png(9,2,()=>254));
 const cfg={...plan,background:'#ffffff',cameras:[plan.cameras[0]]};
 assert.equal((await cli('partial',cfg)).report.issues[0].missingPixels,2);
 cfg.layers=structuredClone(plan.layers);
 cfg.layers[0].screen={cover:[0,0,2,2]};
 const covered=await cli('inside',cfg);
 assert.equal(covered.run.status,0,covered.run.stderr);
 assert.deepEqual(covered.report.groupedCoverage[0].cover,[0,0,2,2]);
 cfg.layers[0].requireCoverage.with=['nonexistent'];
 assert.match((await cli('missing',cfg)).run.stderr,/Unknown coverage layer/);
 cfg.layers[0].requireCoverage.with=['deck'];
 cfg.layers[1].role='actor';
 assert.match((await cli('actor',cfg)).run.stderr,/actor and foreground/);
}));
test('an 8192 px plate and 32 checkpoints build and bake a wider layer without changing old PNG defaults',()=>fixture(async({put,cli})=>{
 const long=png(8192,2,()=>255);await put('long.png',long);
 assert.throws(()=>decodePng(long),/4096/);
 const cfg={width:2,height:2,cameras:Array.from({length:32},(_,i)=>({id:'c'+i,at:[i*264,0]})),
  layers:[{id:'panorama',role:'background',image:'long.png',factor:1,requireCoverage:true}]};
 const {out,run,report}=await cli('long',cfg,'room-runtime');
 assert.equal(run.status,0,run.stderr);assert.equal(report.views.length,32);
 const m=JSON.parse(await readFile(join(out,'runtime/room-runtime.json'),'utf8'));
 assert.equal(m.layers[0].width,8192);
 const flattened=decodePng(await readFile(join(out,'runtime/panorama.png')),{maxSide:8192,maxPixels:8_400_000});
 assert.equal(flattened.width,8192);
 assert.equal(flattened.rgba.at(-1),255);
}));
test('CLI reports source-registered occlusion regions and contributing blockers',()=>fixture(async({put,cli})=>{
 await put('npc.png',png(4,2,()=>255));
 await put('veil.png',png(4,2,x=>x===2?128:0));
 await put('reed.png',png(4,2,x=>x===2?128:0));
 const cfg={width:4,height:2,cameras:[{id:'pan',at:[1,0]}],
  layers:[{id:'npc',role:'actor',image:'npc.png',protect:{maxOcclusion:1,by:'foreground',byLayer:true,
   regions:[{id:'eye',rect:[2,0,1,2],maxOcclusion:.1}]}},{id:'veil',role:'foreground',image:'veil.png',factor:1},
   {id:'reed',role:'foreground',image:'reed.png',factor:1}]};
 const result=await cli('occluded',cfg);
 assert.equal(result.run.status,1,result.run.stderr);assert.equal(result.report.issues[0].code,'ROOM_OCCLUSION_REGION');
 const row=result.report.views[0].protection[0];
 assert.equal(row.status,'pass');assert.equal(row.regions[0].status,'over-budget');
 assert.deepEqual(row.regions[0].hiddenBounds,[1,0,1,2]);
 assert.deepEqual(row.blockers.map(b=>b.layer),['reed','veil']);
 const delta=Math.abs(row.blockers.reduce((sum,n)=>sum+n.hiddenEquivalentPixels,0)-row.hiddenEquivalentPixels);
 assert.ok(delta<=.000002);
}));
