import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditRoomOcclusion} from '../stage/room-guard.mjs';

const plane=(id,role,alpha,maxOcclusion)=>{
 const rgba=new Uint8Array(alpha.length*4);
 alpha.forEach((a,i)=>{rgba[4*i+3]=a;});
 return {id,role,rgba,...(maxOcclusion===undefined?{}:{protect:{maxOcclusion}})};
};
test('room protection ignores back layers and reports exact camera registration under an opaque front plate',()=>{
 const layers=[
  plane('back','scenery',[255,255,255,255]),
  plane('deck','play',[255,255,0,0],.1),
  plane('npc','actor',[0,0,255,0],0),
  plane('post','foreground',[0,255,0,255])
 ];
 const {reports,issues}=auditRoomOcclusion(2,2,layers,'east');
 assert.deepEqual(reports[0],{layer:'deck',role:'play',status:'over-budget',maxOcclusion:.1,by:'all-front',occlusionFraction:.5,
  coveredEquivalentPixels:2,visibleEquivalentPixels:1,hiddenEquivalentPixels:1,hiddenBounds:[1,0,1,1]});
 assert.equal(reports[1].hiddenEquivalentPixels,0);
 assert.equal(reports[1].status,'pass');
 assert.deepEqual(issues,[{code:'ROOM_OCCLUSION',path:'$room.cameras.east.layers.deck.protect',
  message:'Camera "east": front layers hide 50% of "deck" alpha coverage (maximum 10%).',severity:'error'}]);
});

test('room protection weights target coverage and combines stacked, semitransparent foreground plates',()=>{
 const raw=128/255;
 const joint=1-(1-raw)**2;
 const ratio=joint/(1+raw);
 const base=plane('npc','actor',[255,128],ratio);
 const a=plane('soft1','foreground',[128,0]);
 const b=plane('soft2','foreground',[128,0]);
 const {reports:[r],issues}=auditRoomOcclusion(2,1,[base,a,b],'dock');
 assert.ok(Math.abs(r.occlusionFraction-ratio)<=1e-6);
 assert.ok(Math.abs(r.hiddenEquivalentPixels-joint)<=1e-6);
 assert.equal(r.status,'pass');
 assert.deepEqual(issues,[]);
 assert.equal(base.rgba[3],255,'input plate is not mutated');
});

test('transparent or off-camera protected plates are explicit but do not fail',()=>{
 const {reports:[r],issues}=auditRoomOcclusion(1,1,[
  plane('hidden','actor',[0],0),plane('front','foreground',[255])
 ],'west');
 assert.equal(r.status,'not-visible');
 assert.equal(r.occlusionFraction,null);
 assert.deepEqual(issues,[]);
});

test('strict zero tolerance rejects even a faint single-pixel alpha overlap',()=>{
 const {reports:[r],issues}=auditRoomOcclusion(2,1,[
  plane('npc','actor',[255,1],0),plane('front','foreground',[0,1])
 ],'west');
 assert.ok(r.occlusionFraction>0);
 assert.equal(issues.length,1);
});
