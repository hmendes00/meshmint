import test from 'node:test';
import assert from 'node:assert/strict';
import {premiumGate} from '../dist/premium-gate.js';
const proof={assetBudget:true,interfaceStable:true,validateGLB:true,engineImport:true,gameplayReplay:true};
const review=(reviewer)=>({reviewer,scores:{artDirection:5,materials:4,hero:5,motion:4,readability:4},motionSeen:true,shipBlockers:[]});
test('premium gate rejects a single opinion, duplicate judges, missing motion, or missing engine proof',()=>{
 const a=review('A'),b=review('B');
 assert.equal(premiumGate([a,b],proof).pass,true);
 assert.equal(premiumGate([a],proof).pass,false);
 assert.throws(()=>premiumGate([a,a],proof),/distinct/);
 assert.equal(premiumGate([a,{...b,motionSeen:false}],proof).pass,false);
 assert.equal(premiumGate([a,b],{...proof,engineImport:false}).pass,false);
});
test('overall averages cannot hide underperforming dimension or identified blocker',()=>{
 const a=review('A'),b=review('B');
 b.scores={artDirection:5,materials:5,hero:5,motion:3,readability:5};
 assert.ok(premiumGate([a,b],proof).issues.some(s=>s.includes('below premium in motion')));
 assert.equal(premiumGate([a,{...review('B'),shipBlockers:['Unclear landing']}],proof).pass,false);
});
