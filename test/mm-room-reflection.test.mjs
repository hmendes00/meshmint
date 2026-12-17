import test from 'node:test';
import assert from 'node:assert/strict';
import {bakeRoomReflection as bake} from '../stage/room-reflection.mjs';

function plate(id,origin,pixel,opts={}){
 const [width,height]=opts.size??[32,12],rgba=new Uint8Array(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)rgba.set(pixel(x,y),(width*y+x)*4);
 return {id,origin,role:'scenery',factor:opts.factor??1,opacity:opts.opacity??1,bitmap:{width,height,rgba}};
}
const at=(image,x,y)=>[...image.rgba.slice((y*image.width+x)*4,(y*image.width+x)*4+4)];
const base={width:24,height:12,waterline:6,band:4,sources:['post'],distortion:0,opacity:1,fade:1};
test('world registration mirrors at the pixel boundary and fades only below it',()=>{
 const post=plate('post',[2,2],(x,y)=>x===1&&y<4?[70+y,32,20,255]:[0,0,0,0]);
 const r=bake(base,{layers:[post]});
 assert.deepEqual(at(r,3,5),[0,0,0,0]);assert.deepEqual(at(r,3,6),[73,32,20,255]);
 assert.deepEqual(at(r,3,9),[70,32,20,64]);assert.deepEqual(at(r,3,10),[0,0,0,0]);
 const crop=bake({...base,width:4,height:4},{layers:[post],origin:[2,6]});
 for(let y=0;y<4;y++)for(let x=0;x<4;x++)assert.deepEqual(at(crop,x,y),at(r,x+2,y+6));
});
test('only named sources reflect; sources composite in room order with alpha and opacity',()=>{
 const solid=(r,g,b)=>()=>[r,g,b,255];
 const post=plate('post',[0,0],solid(240,30,10));
 const rail=plate('rail',[0,0],solid(20,30,240),{opacity:.5});
 const actor=plate('npc',[0,0],solid(0,255,0));
 const layers=[post,rail,actor];
 const r=bake({...base,sources:['rail','post']},{layers});
 assert.deepEqual(at(r,4,6),[177,30,177,255]);
 assert.throws(()=>bake({...base,sources:['unknown']},{layers}),/named earlier/);
 assert.throws(()=>bake({...base,sources:['post','post']},{layers}),/unique/);
 assert.throws(()=>bake(base,{layers,factor:.5}),/same camera factor/);
});
test('broken ripples remain identical on overlapping camera patches and animated seams',()=>{
 const post=plate('post',[-6,0],x=>[100+x*2,90,60,255],{size:[50,20]});
 const p={...base,distortion:2,seed:9,phase:.4};
 const a=bake(p,{layers:[post],origin:[-3,0]});
 const b=bake(p,{layers:[post],origin:[8,0]});
 for(let y=0;y<a.height;y++)for(let x=0;x<13;x++)assert.deepEqual(at(a,x+11,y),at(b,x,y));
 assert.deepEqual(bake({...p,phase:0},{layers:[post]}),bake({...p,phase:1},{layers:[post]}));
 assert.notDeepEqual(bake({...p,phase:0},{layers:[post]}),bake({...p,phase:.5},{layers:[post]}));
});
test('first reflected scanline remains horizontally attached even at maximum distortion',()=>{
 const post=plate('post',[0,0],x=>x===5?[203,170,92,255]:[0,0,0,0]);
 for(const phase of [0,.125,.25,.5,.75,1]){
  const image=bake({...base,phase,distortion:12},{layers:[post]});
  for(let x=0;x<image.width;x++)assert.equal(at(image,x,6)[3]>0,x===5);
 }
});
