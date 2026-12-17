import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditGroupedCoverage} from '../stage/room-coverage.mjs';
function layer(id,w,h,factor,opaque,other={}){
 const rgba=new Uint8Array(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)rgba[(y*w+x)*4+3]=opaque(x,y)?255:0;
 return {id,path:'$room.layers.'+id,role:id==='back'?'background':'play',opacity:1,
  factor,origin:[0,0],bitmap:{rgba,width:w,height:h},...other};
}
const audit=(w,h,layers,min,max)=>auditGroupedCoverage(w,h,[],layers,{mode:'continuous',min,max});
test('room-size grouped two-axis coverage does not charge repeated opaque rows for every camera state',()=>{
 const layers=[layer('back',1104,668,[.45,.09],(_,y)=>y<430,{requireCoverage:{with:['deck']}}),
  layer('deck',1104,668,1,(_,y)=>y>=400)];
 const {records:[report],issues}=audit(960,540,layers,[0,0],[144,128]);
 assert.deepEqual(issues,[]);
 assert.ok(report.checks[0].states>29000);
 assert.equal(report.checks[0].missingPixels,0);
});
test('exact repeated-row aggregation and witnesses match a seeded pixel oracle',()=>{
 let seed=8769321;
 const rng=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/2**32;
 for(let run=0;run<35;run++){
  const shapes=Array.from({length:2},()=>Array.from({length:3},()=>Array.from({length:8},()=>rng()>.4)));
  const planes=[layer('back',8,9,[.5,.25],(x,y)=>shapes[0][y%3][x],{requireCoverage:{with:['deck']},origin:[-1,0]}),
   layer('deck',8,9,1,(x,y)=>shapes[1][y%3][x],{origin:[1,-1]})];
  const measure=at=>{
   let count=0,first;
   for(let y=0;y<4;y++)for(let x=0;x<4;x++){
    if(planes.some(({origin,factor,bitmap})=>{
     const [u,v]=at.map((q,i)=>[x,y][i]+Math.round(q*(Array.isArray(factor)?factor[i]:factor))-origin[i]);
     return u>=0&&v>=0&&u<bitmap.width&&v<bitmap.height&&bitmap.rgba[(v*bitmap.width+u)*4+3]===255;
    }))continue;
    count++;first??=[x,y];
   }
   return {count,first};
  };
  let max=0;
  // These binary-exact rates have all switch points on this lattice; include
  // negative travel and midpoints as independent reference.
  for(let y=-2;y<=3;y+=.125)for(let x=-2;x<=3;x+=.125)max=Math.max(max,measure([x,y]).count);
  const {records:[r]}=audit(4,4,planes,[-2,-2],[3,3]);
  assert.equal(r.checks[0].missingPixels,max);
  if(max){
   const {count,first}=measure(r.checks[0].at);
   assert.equal(count,max);assert.deepEqual(r.checks[0].first,first);
  }
 }
});
