import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPixiSpriteAtlas} from '../sprites/pixi.mjs';
import {createSpriteTimeline} from '../sprites/timeline.mjs';
class Rectangle {constructor(...v){this.values=v;}}
class Texture {constructor(options){Object.assign(this,options);}destroy(owned){this.destroyed=true;this.source.destroyed||=owned;}}
const P={Rectangle,Texture};
const source=()=>({width:100,height:72,resolution:1,destroyed:false});
const fixture=()=>({format:'meshmint.sprite.v1',frameSize:[60,60],pivot:[27,44],packing:'alpha-trim-v1',clips:{
 idle:{image:'idle.png',sheetSize:[100,72],duration:1,loop:true,frames:[
  {time:0,rect:[3,3,22,35],offset:[9,6],alphaBounds:[10,7,20,33]},
  {time:.5,rect:[28,3,21,35],offset:[8,6],alphaBounds:[9,7,19,33]}
 ]}
}});
test('Pixi bridge prebuilds views, preserves trim and binds the manifest pivot',()=>{
 const m=fixture(),s=source(),a=createPixiSpriteAtlas(P,m,{idle:s}),first=a.textureAt('idle');
 assert.deepEqual(first.frame.values,[3,3,22,35]);assert.deepEqual(first.orig.values,[0,0,60,60]);
 assert.deepEqual(first.trim.values,[9,6,22,35]);assert.equal(first.source,s);
 assert.deepEqual(first.defaultAnchor,{x:.45,y:44/60});
 let writes=0;const sprite={anchor:{set(x,y){this.values=[x,y];}},get texture(){return this.value;},set texture(value){writes++;this.value=value;},x:92,y:75,scale:{x:-.5,y:.5}};
 const tick=createSpriteTimeline(m,'idle'),apply=a.bind(sprite);
 assert.deepEqual(sprite.anchor.values,[.45,44/60]);
 assert.equal(apply(tick.advance(0)),first);assert.equal(apply(tick.advance(.2)),first);assert.equal(writes,1);
 const last=a.textureAt('idle',1);
 assert.equal(apply(tick.advance(.5)),last);assert.equal(writes,2);assert.equal(last.source,s);
 assert.deepEqual([sprite.x,sprite.y,sprite.scale.x,sprite.scale.y],[92,75,-.5,.5]);
 assert.throws(()=>apply({clip:'idle',frame:{...m.clips.idle.frames[0]}}),/same manifest/);
 assert.throws(()=>a.textureAt('idle',2),/unknown frame/);
 a.destroy();a.destroy();
 assert.equal(first.destroyed,true);assert.equal(last.destroyed,true);assert.equal(s.destroyed,false);
 assert.throws(()=>apply(tick.advance(.7)),/destroyed/);
});
test('Pixi bridge accepts an untrimmed manifest and rejects mismatched or scaled atlas sources',()=>{
 const m=fixture();delete m.packing;
 for(const f of m.clips.idle.frames){delete f.offset;delete f.alphaBounds;f.rect=[3,3,60,60];}
 assert.throws(()=>createPixiSpriteAtlas(P,m,{}),/source for idle/);
 for(const bad of [{...source(),width:98},{...source(),resolution:2},{...source(),destroyed:true}]){
  assert.throws(()=>createPixiSpriteAtlas(P,m,{idle:bad}),/resolution 1/);
 }
 const atlas=createPixiSpriteAtlas(P,m,{idle:source()});assert.equal(atlas.textureAt('idle').trim,undefined);
});
