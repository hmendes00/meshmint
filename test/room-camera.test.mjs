import {test} from 'node:test';
import assert from 'node:assert/strict';
import {followRoomCamera,roomLayerOrigin} from '../dist/index.js';
const config={viewport:[800,450],bounds:[0,0,1440,540],anchor:[.5,.52],deadZone:[20,10],speed:8};
test('camera respects the dead zone, tracks motion and clamps each axis independently',()=>{
 const start={x:80,y:15};
 assert.deepEqual(followRoomCamera(start,{x:489,y:255},config,1),start);
 let prev=start;
 for(let i=0;i<180;i++){const q=followRoomCamera(prev,{x:1410,y:480,vx:280},config,1/60);
  assert.ok(q.x>=prev.x&&q.x<=640&&q.y>=prev.y&&q.y<=90);prev=q;}
 assert.ok(prev.x>639.99&&prev.y>89.99);
});
test('camera tracking smooths the same fixed target consistently across frame rates within bounds',()=>{
 const start={x:100,y:12},target={x:1050,y:305,vx:130};
 const run=(n)=>Array.from({length:n}).reduce(q=>followRoomCamera(q,target,config,1/n),start);
 const a=run(30),b=run(120);
 assert.ok(Math.abs(a.x-b.x)<1e-8 && Math.abs(a.y-b.y)<1e-8);
});
test('parallax rates never change world coordinates and malformed frames reject',()=>{
 const camera={x:210,y:20};
 assert.deepEqual(roomLayerOrigin(camera,[.25,0],[8,12]),{x:-44.5,y:12});
 assert.deepEqual(roomLayerOrigin(camera,[1.2,.66]),{x:-252,y:-13.200000000000001});
 assert.deepEqual(camera,{x:210,y:20});
 assert.throws(()=>followRoomCamera(camera,{x:-3,y:0},{...config,viewport:[0,12]},.1),/positive camera/);
});
