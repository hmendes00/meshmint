import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewCharacterSilhouette as review} from '../dist/character-silhouette.js';
const frame=(points=[],rgb=0,alpha=255)=>{const width=8,height=8,rgba=new Uint8Array(width*height*4);for(const [x,y] of points)rgba.set([rgb,80,80,alpha],(y*width+x)*4);return {width,height,rgba}};
test('a color-only change cannot pass a silhouette change, while an asymmetric edit can',()=>{
 const base=frame([[3,2],[3,3],[3,4],[3,5]]);
 assert.equal(review(base,frame([[3,2],[3,3],[3,4],[3,5]],230),{minChange:.1}).issues[0].code,'TOO_SIMILAR');
 const report=review(base,frame([[2,2],[3,2],[3,3],[3,4],[3,5]]),{minChange:.19,protect:[{id:'soles',rect:[1,5,6,1],maxChanged:0}]});
 assert.equal(report.pass,true);assert.equal(report.changedFraction,.2);
});
test('vacuous protected rectangle, edge crop, and wrong feet are explicit',()=>{
 const base=frame([[3,2],[3,3],[3,4],[3,5]]);
 const result=review(base,frame([[3,0],[3,3],[3,4],[4,5]]),{minPadding:2,protect:[{id:'soles',rect:[1,5,6,1],maxChanged:0},{id:'empty',rect:[0,0,1,1],maxChanged:0}]});
 assert.deepEqual(result.issues.map(i=>i.code),['PADDING','PROTECTED_CHANGED','NO_REGION_COVERAGE']);
 assert.match(result.issues[0].detail,/after top needs 2/);
});
test('missing foreground and mismatched camera dimensions fail instead of giving false confidence',()=>{
 const blank=frame();
 assert.equal(review(blank,frame([[3,3]],2,127)).issues[0].code,'EMPTY');
 assert.throws(()=>review(blank,{...blank,width:7}),/registered/);
 const full=frame();full.rgba.fill(255);
 assert.equal(review(full,blank).issues[1].code,'OPAQUE_FRAME');
});
