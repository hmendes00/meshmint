import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewCharacterMotion} from '../dist/character-motion-review.js';
import {reviewMotion} from '../dist/motion-review.js';
const actor={name:'Gate guide',palette:{cloth:'#456789'},parts:[
 {id:'sleeve',shape:'box',material:'cloth',size:[.6,.6,.5],skin:{rig:'r',axis:'y',blend:[[-1,'shoulder'],[1,'elbow']]}},
 {id:'lantern',socket:'grip',at:[1,1,0]},
],rigs:{r:{joints:[
 {id:'root'},{id:'shoulder',parent:'root',at:[0,1,0]},
 {id:'elbow',parent:'shoulder',at:[.5,0,0]},{id:'hand',parent:'elbow',at:[.5,0,0]},
 {id:'foot',parent:'root',at:[0,.1,0]},
]}},clips:[{name:'step',duration:1,tracks:[
 {node:'r/foot',move:[[0,0,0,0],[.41,0,0,0],[.503,0,.3,0],[.51,0,0,0],[1,0,0,0]]},
 {node:'r/elbow',turn:[[0,0,0,0],[1,0,0,0]]},
]}]};
const grip={hand:{node:'r/hand'},prop:{node:'lantern'},maxMeters:.003};
test('detects a constant missed grip after a proportion edit that the old drift-only audit misses',async()=>{
 const copy=structuredClone(actor);
 assert.equal((await reviewCharacterMotion(actor,{clip:'step',grips:[grip]})).ok,true);
 assert.deepEqual(actor,copy);
 copy.rigs.r.joints.find(j=>j.id==='hand').at=[.42,0,0];
 assert.equal((await reviewMotion(copy,{clip:'step',grips:[{hand:'r/hand',prop:'lantern',maxMeters:.003}]})).ok,true);
 const {checks,ok}=await reviewCharacterMotion(copy,{clip:'step',grips:[grip]});
 assert.equal(ok,false);assert.ok(Math.abs(checks[0].high-.08)<1e-7);
 assert.equal((await reviewCharacterMotion(copy,{clip:'step',grips:[{...grip,hand:{node:'r/hand',offset:[.08,0,0]}}]})).ok,true);
});
test('checks only the planted intervals and catches a narrow off-grid key spike',async()=>{
 const plant={node:'r/foot',offset:[0,-.1,0],maxMeters:.002};
 assert.equal((await reviewCharacterMotion(actor,{clip:'step',rate:4,plants:[{...plant,window:[.123,.4]}]})).ok,true);
 const {checks,ok}=await reviewCharacterMotion(actor,{clip:'step',rate:4,plants:[{...plant,window:[.41,.51]}]});
 assert.equal(ok,false);assert.ok(checks[0].high>.299);assert.equal(checks[0].highAt,Math.fround(.503));
});
test('reports over-straight limb and supports authored fractional end duration',async()=>{
 const copy=structuredClone(actor);copy.clips[0].duration=1.01;
 const bend={root:'r/shoulder',hinge:'r/elbow',tip:'r/hand',window:[1.01,1.01],minDegrees:10,maxDegrees:175};
 const {ok,checks}=await reviewCharacterMotion(copy,{clip:'step',bends:[bend]});
 assert.equal(ok,false);assert.equal(checks[0].high,180);
 copy.clips[0].tracks[1].turn=[[0,0,0,0],[1,0,0,90]];
 assert.equal((await reviewCharacterMotion(copy,{clip:'step',bends:[bend]})).ok,true);
 await assert.rejects(reviewCharacterMotion(copy,{clip:'step',plants:[{node:'r/foot',maxMeters:.01}]}),/start,end/);
});
test('samples both sides of a step and includes both explicit subframe window endpoints',async()=>{
 const copy=structuredClone(actor);
 copy.clips[0].tracks[0]={node:'r/foot',interpolation:'step',move:[[0,0,0,0],[.375,0,.1,0],[.5,0,0,0]]};
 const check={node:'r/foot',window:[.371,.375],maxMeters:.01};
 const {checks}=await reviewCharacterMotion(copy,{clip:'step',rate:4,plants:[check]});
 assert.ok(checks[0].high>.099);assert.equal(checks[0].highAt,.375);
 copy.clips[0].tracks[0]={node:'r/foot',move:[[0,0,0,0],[1,0,1,0]]};
 const short=await reviewCharacterMotion(copy,{clip:'step',rate:4,plants:[{...check,window:[.314,.327],maxMeters:.01}]});
 assert.equal(short.ok,false);assert.ok(Math.abs(short.checks[0].high-.013)<1e-8);assert.equal(short.checks[0].highAt,.327);
});

const box={id:'fixture-body',shape:'box',size:[.01,.01,.01],material:'ink'};
const socket=(id,at=[0,0,0])=>({id,socket:'contact',at});
const safeGrip={hand:{node:'tip'},prop:{node:'anchor'},maxMeters:.002};
const makeSnap=correct=>{
 const start=.25,end=.2578125,b=Math.sqrt(3)/20;
 const keys=(a,z)=>[[0,...a],[start,...a],[end,...z],[1,...z]];
 const pivot={id:'wrist',parts:[socket('tip',[.1,0,0]),box]};
 const lever={id:'handle',at:[.05,-b,0],parts:[socket('anchor')]};
 const tracks=[{node:'wrist',turn:keys([0,0,-60],[0,0,60])}];
 if(correct)pivot.parts.push({...lever,at:[.1005,0,0]});
 else tracks.push({node:'handle',move:keys([0,0,0],[0,2*b,0])});
 return {name:'Sluice grip fixture',palette:{ink:'#554a31'},parts:[{id:'sleeve',at:[.25,.9,0],parts:[pivot,...(correct?[]:[lever])]}],clips:[{name:'snap',duration:1,tracks}]};
};
test('certifies attached markers but exposes a 50 mm gap between authored keys AND 120 Hz samples',async()=>{
 const checks={clip:'snap',rate:120,grips:[{...safeGrip,window:[.25,.2578125]}]};
 const old=await reviewCharacterMotion(makeSnap(false),checks);
 assert.equal(old.ok,true);assert.equal(old.samples,122);
 const failed=await reviewCharacterMotion(makeSnap(false),{...checks,continuous:{}});
 assert.equal(failed.mode,'continuous-marker-distance');
 assert.equal(failed.ok,false);assert.equal(failed.checks[0].status,'failed');
 assert.equal(failed.checks[0].highAt,.25390625);
 // Independent planar circle-versus-chord maximum (r * (1 - cos(60°))).
 assert.ok(Math.abs(failed.checks[0].high-.1*(1-Math.cos(Math.PI/3)))<1e-8);
 const pass=await reviewCharacterMotion(makeSnap(true),{...checks,continuous:{maxIntervals:3}});
 assert.equal(pass.ok,true);assert.equal(pass.samples,3);
 assert.equal(pass.checks[0].status,'certified');
 assert.ok(pass.checks[0].upperMeters>=.0005&&pass.checks[0].upperMeters<.000501);
});

test('adaptive subdivision discovers a quarter-span failure invisible at endpoints and midpoint',async()=>{
 let children=[socket('tip',[.1,0,0])];
 const tracks=[];
 for(let i=0;i<4;i++){
  const id='twist-'+i;children=[{id,parts:children}];
  tracks.push({node:id,turn:[[0,0,0,0],[.25,0,0,180]]});
 }
 const r={name:'Four moving links',palette:{ink:'#223344'},parts:[box,...children,socket('anchor',[.1,0,0])],clips:[{name:'snap',duration:.25,tracks}]};
 const checks={clip:'snap',rate:4,grips:[safeGrip]};
 assert.equal((await reviewCharacterMotion(r,checks)).ok,true);
 const stopped=await reviewCharacterMotion(r,{...checks,continuous:{maxDepth:0}});
 assert.equal(stopped.ok,false);
 assert.equal(stopped.checks[0].status,'inconclusive');
 assert.deepEqual(stopped.checks[0].unresolved,[0,.25]);
 assert.ok(stopped.checks[0].high<1e-8);
 const full=await reviewCharacterMotion(r,{...checks,continuous:{}});
 assert.equal(full.checks[0].status,'failed');
 assert.equal(full.checks[0].highAt,.0625);
 assert.ok(Math.abs(full.checks[0].high-.2)<1e-8);
});

test('bounded linear scale and STEP discontinuity are handled without claiming unsupported bend proof',async()=>{
 const r={name:'Crank test',palette:{ink:'#223344'},parts:[box,{id:'drive',parts:[socket('tip',[.001,0,0]),socket('anchor')]}],
  clips:[{name:'snap',duration:.25,tracks:[{node:'drive',stretch:[[0,1,1,1],[.25,3,1,1]]}]}]};
 const opt={clip:'snap',continuous:{},grips:[safeGrip]};
 const pass=await reviewCharacterMotion(r,{...opt,grips:[{...safeGrip,maxMeters:.0031}]});
 assert.equal(pass.checks[0].status,'certified');assert.ok(pass.checks[0].upperMeters<.0031);
 const fail=await reviewCharacterMotion(r,opt);
 assert.equal(fail.checks[0].status,'failed');assert.equal(fail.checks[0].highAt,.25);
 r.clips[0].tracks=[{node:'tip',interpolation:'step',move:[[0,0,0,0],[.1,0,.01,0],[.2,0,0,0]]}];
 const plant={node:'tip',window:[0,.25],maxMeters:.002};
 const step=await reviewCharacterMotion(r,{clip:'snap',continuous:{},plants:[plant]});
 assert.equal(step.checks[0].status,'failed');assert.equal(step.checks[0].highAt,Math.fround(.1));
 await assert.rejects(reviewCharacterMotion(r,{...opt,bends:[{root:'drive',hinge:'tip',tip:'anchor',minDegrees:0,maxDegrees:180}]}),/only plant\/grip/);
});

test('conservative bounds contain independent dense analytic arc/chord witnesses with nonuniform parent scale',async()=>{
 const rad=x=>x*Math.PI/180;
 for(let j=1;j<=12;j++){
  const ax=-30+j*1.31,zx=40+j*.38,dx=.001*j;
  const polar=(angle,x)=>[x*Math.cos(rad(angle)),x*Math.sin(rad(angle)),0];
  const [x,y]=polar(ax,.1),[u,v]=polar(zx,.1);
  const r={name:'Independent marker oracle',palette:{ink:'#333333'},parts:[box,{id:'nest',scale:[1.3,.6,1.1],parts:[
   {id:'wrist',parts:[socket('tip',[.1,0,0])]},socket('anchor',[x,y,0])
  ]}],clips:[{name:'snap',duration:1,tracks:[
   {node:'wrist',turn:[[0,0,0,ax],[1,0,0,zx]]},
   {node:'anchor',move:[[0,0,0,0],[1,u-x+dx,v-y,0]]}
  ]}]};
  let peak=0;
  for(let i=0;i<=4096;i++){
   const t=i/4096,[X,Y]=polar(ax+(zx-ax)*t,.1);
   peak=Math.max(peak,Math.hypot((X-x-(u-x+dx)*t)*1.3,(Y-y-(v-y)*t)*.6));
  }
  const yes=await reviewCharacterMotion(r,{clip:'snap',continuous:{},grips:[{...safeGrip,maxMeters:peak+.0003}]});
  assert.equal(yes.ok,true);assert.ok(yes.checks[0].upperMeters+1e-8>=peak);
  const no=await reviewCharacterMotion(r,{clip:'snap',continuous:{},grips:[{...safeGrip,maxMeters:peak-.0003}]});
  assert.equal(no.ok,false);assert.equal(no.checks[0].status,'failed');
 }
});
