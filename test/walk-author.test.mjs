import {test} from 'node:test';
import assert from 'node:assert/strict';
import {walkAuthor} from '../dist/walk-author.js';
const model={name:'Paper legs',palette:{ink:'#554433'},parts:[{id:'body',parts:[
 ...['near','far'].map((n,i)=>({id:n+'-upper',at:[0,.44,i*.02],parts:[{id:n+'-lower',at:[0,-.235,0],parts:[{id:n+'-foot',at:[0,-.235,0],parts:[{id:n+'-boot',shape:'box',size:[.09,.06,.01],material:'ink'}]}]}]})),
 {id:'hat',shape:'box',size:[.3,.1,.02],material:'ink',at:[0,.7,0]}]}],
 clips:[{name:'idle',duration:1,loop:true,tracks:[{node:'hat',move:[[0,0,0,0],[1,0,0,0]]}]},
 {name:'walk',duration:1,loop:true,tracks:[{node:'hat',turn:[[0,0,0,0],[.5,0,0,-3],[1,0,0,0]]}]}]};
const config={clip:'walk',duration:1,travel:.45,body:'body',legs:Object.fromEntries(['near','far'].map((n,i)=>[n,{
 upper:n+'-upper',lower:n+'-lower',foot:n+'-foot',sole:[0,-.065],bend:1,
 plants:[i?{start:.5,end:.04,x:.14}:{start:0,end:.54,x:.14}]
}])),poses:[
{phase:0,feet:{near:[.12,0,0],far:[-.1,.02,-10]}},
{phase:.25,body:[0,-.02],feet:{near:[0,0,0],far:[.03,.09,-12]}},
{phase:.5,feet:{near:[-.10,0,0],far:[.14,0,0]}},
{phase:.75,body:[0,-.02],feet:{near:[.04,.09,-12],far:[0,0,0]}}
]};
test('author replaces only locomotion channels, retains other clips and closes sampled plant cycles',async()=>{
 const {recipe,report}=await walkAuthor(model,config);
 assert.equal(report.ok,true);assert.equal(report.speed,.45);
 assert.deepEqual(recipe.clips[0],model.clips[0]);assert.deepEqual(recipe.clips[1].tracks[0],model.clips[1].tracks[0]);
 assert.deepEqual(report.unchangedClips,['idle']);
 for(const t of recipe.clips[1].tracks.slice(1)){
  const keys=t.move??t.turn;
  assert.deepEqual(keys[0].slice(1),keys.at(-1).slice(1));
 }
 for(const s of report.stance){assert.ok(s.sampledPlantError<.002);assert.ok(s.plantSamples>100);}
 assert.equal(model.clips[1].tracks.length,1);
});
test('author rejects flight gaps, unreachable targets and rest-transform ambiguity',async()=>{
 const flight=structuredClone(config);flight.legs.far.plants=[{start:.58,end:.96,x:.14}];
 await assert.rejects(()=>walkAuthor(model,flight),/flight gap/);
 const unreachable=structuredClone(config);unreachable.poses[1].feet.far=[.9,.2,0];
 await assert.rejects(()=>walkAuthor(model,unreachable),/unreachable at phase/);
 const tilt=structuredClone(model);tilt.parts[0].rotate=[0,0,12];
 await assert.rejects(()=>walkAuthor(tilt,config),/unrotated, unit-scale rest/);
});
test('reverse travel still supports a world-space planted marker, and flags a too-strict accuracy threshold',async()=>{
 const backward=structuredClone(config);backward.travel=-.45;backward.legs.near.plants[0].x=-.14;backward.legs.far.plants[0].x=-.14;
 const {report}=await walkAuthor(model,backward);
 assert.equal(report.speed,-.45);
 assert.ok(report.stance[0].sampledPlantError<.002);
 const strict=structuredClone(config);strict.rate=16;strict.maxPlantError=.00001;
 await assert.rejects(()=>walkAuthor(model,strict),/planted sole drifts/);
});
const running=()=>{
 const p=structuredClone(config);
 p.mode='run';p.clip='run';p.bodyPivot=[0,.44];p.duration=.65;p.travel=.45;
 p.legs.near.plants=[{start:0,end:.4,x:.14}];
 p.legs.far.plants=[{start:.5,end:.9,x:.14}];
 p.poses=[
  {phase:0,pitch:-20,feet:{near:[.14,0,0],far:[.09,.1,0]}},
  {phase:.25,pitch:-25,body:[0,-.035],feet:{near:[.05,0,0],far:[-.1,.18,-13]}},
  {phase:.45,pitch:-24,body:[0,.025],feet:{near:[-.06,.07,-10],far:[.11,.055,5]}},
  {phase:.5,pitch:-20,feet:{near:[-.14,.1,0],far:[.14,0,0]}},
  {phase:.75,pitch:-25,body:[0,-.035],feet:{near:[-.1,.18,-13],far:[.07,0,0]}},
  {phase:.95,pitch:-24,body:[0,.025],feet:{near:[.10,.055,5],far:[-.06,.07,-10]}}
 ];
 return p;
};
test('run admits explicit flight with leaning torso and stationary planted markers',async()=>{
 const p=running(),asset=structuredClone(model);
 asset.clips.push({name:'run',duration:.65,loop:true,tracks:[{node:'hat',turn:[[0,0,0,0],[.3,0,0,5],[.65,0,0,0]]}]});
 const {recipe,report}=await walkAuthor(asset,p);
 assert.equal(report.mode,'run');
 assert.equal(report.flight.length,2);
 assert.equal(report.minBodyPitch,-25);
 assert.ok(report.flight.every(f=>Object.values(f.midpointSoles).every(h=>h>.05)));
 assert.ok(report.stance.every(s=>s.sampledPlantError<.002));
 assert.deepEqual(recipe.clips.slice(0,2),asset.clips.slice(0,2));
 assert.deepEqual(recipe.clips[2].tracks[0],asset.clips[2].tracks[0]);
 assert.deepEqual(recipe.clips[2].tracks[1].turn[0],[0,0,0,-20]);
});
test('run requires true flight, while walk still rejects the identical flight plan',async()=>{
 const p=running();p.mode='walk';
 await assert.rejects(()=>walkAuthor(model,p),/flight gap/);
 const noFlight=structuredClone(config);noFlight.mode='run';
 await assert.rejects(()=>walkAuthor(model,noFlight),/at least one flight gap/);
 p.mode='run';p.poses[2].feet.near[1]=0;
 await assert.rejects(()=>walkAuthor(model,p),/explicit pose with both soles above ground/);
});
