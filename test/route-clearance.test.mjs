import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from '../dist/index.js';
import {auditRouteClearance} from '../dist/route-clearance.js';
const body={size:[.625,1.5,.5],offset:[0,.75,0]};
const box=(id,at,size)=>({id,at,collider:{box:size}});
const hull={id:'visible-frame',material:'steel',shape:'box',size:[.125,.125,.125],at:[0,0,5]};
function buildScene(parts, clips){
 return build({name:'Clearance fixture',palette:{steel:'#44666a'},parts:[hull,...parts],...(clips?{clips}:{})},{strict:true}).glb;
}
const plan={body,points:[[0,0,-2],[0,0,2]]};
test('a full body hits an inset bolt between clear endpoints even when the centerline misses',()=>{
 const floor=box('floor',[0,-.0625,0],[1.5,.125,5]);
 const gate=x=>({id:'gate-frame',at:[0,0,.375],parts:[box('nut',[x,.875,0],[.0625,.4375,.03125])]});
 const bad=buildScene([floor,gate(.3125)]),good=buildScene([floor,gate(.46875)]);
 for(const p of plan.points)assert.equal(auditRouteClearance(bad,{...plan,points:[p,p]}).ok,true);
 assert.equal(auditRouteClearance(bad,{...plan,body:{size:[.04,.04,.04],offset:[0,.75,0]}}).ok,true);
 const hit=auditRouteClearance(bad,plan);
 assert.equal(hit.ok,false);assert.equal(hit.firstHit.collider,'nut');assert.equal(hit.firstHit.segment,0);
 assert.deepEqual(hit.firstHit.colliderBounds,{min:[.28125,.65625,.359375],max:[.34375,1.09375,.390625]});
 assert.equal(hit.firstHit.entryT,.52734375);assert.equal(hit.firstHit.exitT,.66015625);
 assert.deepEqual(hit.firstHit.entryPosition,[0,0,.109375]);
 assert.deepEqual(hit.firstHit.witnessBodyCenter,[0,.75,.375]);
 assert.equal(auditRouteClearance(good,plan).ok,true);
 assert.equal(auditRouteClearance(bad,{...plan,contact:'block'}).firstHit.collider,'floor');
 assert.equal(auditRouteClearance(bad,{...plan,contact:'block',ignore:['floor']}).firstHit.collider,'nut');
});
test('signed quarter-turn and scaled nested transforms read world extents rather than source local coordinates',()=>{
 const g=buildScene([{id:'clockwise',at:[2,.875,.375],rotate:[0,90,0],scale:[2,1,1],parts:[
  box('blocking-box',[0,0,-1.6875],[.015625,.4375,.0625]),
 ]}]);
 const hit=auditRouteClearance(g,plan);
 assert.equal(hit.ok,false);
 assert.equal(hit.firstHit.collider,'blocking-box');
 assert.ok(Math.abs(hit.firstHit.entryT-.52734375)<1e-12);
 assert.ok(Math.abs(hit.firstHit.colliderBounds.min[0]-.28125)<1e-12);
});
test('earliest segment and exact tangency policy are deterministic; no sampling between bends',()=>{
 const g=buildScene([box('far',[.3125,.875,1],[.0625,.4375,.03125]),box('near',[.3125,.875,.375],[.0625,.4375,.03125])]);
 const hit=auditRouteClearance(g,{...plan,points:[[0,0,-2],[0,0,0],[0,0,2]]});
 assert.equal(hit.firstHit.segment,1);assert.equal(hit.firstHit.collider,'near');
 assert.equal(auditRouteClearance(g,{...plan,points:[plan.points[0],[0,0,.109375]]}).ok,true);
 const tangent=auditRouteClearance(g,{...plan,contact:'block',points:[plan.points[0],[0,0,.109375]]});
 assert.equal(tangent.ok,false);assert.equal(tangent.firstHit.entryT,1);assert.equal(tangent.firstHit.exitT,1);
 const reverse=auditRouteClearance(g,{...plan,points:[...plan.points].reverse()});
 assert.equal(reverse.firstHit.collider,'far');
});
test('detects a thin obstacle inside a 100m segment and reports a point independently proven interior',()=>{
 const g=buildScene([box('thin',[0,0,.123456],[.02,.02,.0001])]);
 const out=auditRouteClearance(g,{body:{size:[.002,.002,.0002]},points:[[0,0,-50],[0,0,50]]});
 assert.equal(out.ok,false);assert.equal(out.firstHit.collider,'thin');
 // Overlap along Z lasts only .0003m (.000003 of the entire path).
 assert.ok(Math.abs((out.firstHit.exitT-out.firstHit.entryT)-.000003)<1e-12);
 assert.ok(out.firstHit.witnessBodyCenter[2]>out.firstHit.colliderBounds.min[2]);
 assert.ok(out.firstHit.witnessBodyCenter[2]<out.firstHit.colliderBounds.max[2]);
});
test('rejects rotated, animated, missing or wholly ignored collision layouts rather than passing them',()=>{
 const c=box('rail',[1,1,0],[.125,.2,3]),opts=plan;
 assert.throws(()=>auditRouteClearance(buildScene([{...c,rotate:[0,11,0]}]),opts),/not a world-axis-aligned box/);
 const clip=node=>[{name:'move',duration:1,tracks:[{node,move:[[0,0,0,0],[1,.2,0,0]]}]}];
 assert.throws(()=>auditRouteClearance(buildScene([{id:'mount',parts:[c]}],clip('mount')),opts),/ancestor is animated/);
 assert.equal(auditRouteClearance(buildScene([c],clip('visible-frame')),opts).ok,true);
 assert.throws(()=>auditRouteClearance(buildScene([c]),{...opts,ignore:['typo']}),/Ignored collider not found/);
 assert.throws(()=>auditRouteClearance(buildScene([c]),{...opts,ignore:['rail']}),/included named box/);
 assert.throws(()=>auditRouteClearance(buildScene([]),opts),/included named box/);
 assert.throws(()=>auditRouteClearance(new Uint8Array(10),opts),/Expected a GLB 2.0/);
});
