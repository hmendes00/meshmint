import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeroSculpt} from '../dist/index.js';
const plan={name:'Weathered pebble',bounds:{min:[-.9,-.9,-.9],max:[.9,.9,.9]},material:'stone',palette:{stone:'#998572'},levels:[36],
 brushes:[{id:'rock',shape:'ellipsoid',at:[0,0,0],radii:[.60,.50,.45]}]};
const relief={amplitude:.033,wavelength:.24,seed:7};
test('sculpt relief is real deterministic closed geometry; zero is exact',()=>{
 const base=buildHeroSculpt(plan),withRelief=buildHeroSculpt({...plan,relief});
 assert.notDeepEqual(base.glb,withRelief.glb);
 assert.deepEqual(withRelief.glb,buildHeroSculpt({...plan,relief}).glb);
 assert.notDeepEqual(withRelief.glb,buildHeroSculpt({...plan,relief:{...relief,seed:8}}).glb);
 assert.deepEqual(base.glb,buildHeroSculpt({...plan,relief:{...relief,amplitude:0}}).glb);
 assert.deepEqual(withRelief.report.topology,{components:1,boundaryEdges:0,nonManifoldEdges:0,degenerateTriangles:0});
});
test('sculpt relief bounds its amplitude and charges work',()=>{
 assert.throws(()=>buildHeroSculpt({...plan,relief:{...relief,amplitude:.08}}),/0.06/);
 buildHeroSculpt({...plan,maxFieldEvaluations:80000});
 assert.throws(()=>buildHeroSculpt({...plan,relief,maxFieldEvaluations:80000}),/field evaluations/);
});
