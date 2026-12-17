import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build,routeStage,routeContrast} from '../dist/index.js';
const ledges=[{id:'one',x0:0,x1:4,y:0,front:1,depth:2},{id:'two',x0:6,x1:10,y:1,front:1,depth:2}];
const stage={landings:ledges,edge:{drop:.15,bevel:.04,material:'stone',rim:'bronze'},
 lights:[{id:'feature',at:[2,3,0],range:10,color:'#ffddaa',intensity:16,protectRoute:true},
 {id:'route',at:[5,1,0],range:4,color:'#aaaaee',intensity:4}]};
test('lighting range respects the entire landing, while the rims stay on the collision plane',()=>{
 const s=routeStage(stage);
 assert.equal(s.lights[0].range,2.95);assert.equal(s.lights[1].range,4);
 for(const [i,p] of s.parts.entries()){
  assert.equal(Math.max(...p.vertices.map(v=>v[1])),ledges[i].y);
  assert.equal(Math.min(...p.vertices.map(v=>v[0])),ledges[i].x0);
  assert.equal(Math.max(...p.vertices.map(v=>v[0])),ledges[i].x1);
 }
 assert.doesNotThrow(()=>build({name:'fixture',palette:{stone:'#554433',bronze:'#aa8866'},parts:s.parts,lights:s.lights},{strict:true}));
});
test('rejects a protected light placed on the route and duplicate ledges',()=>{
 assert.throws(()=>routeStage({...stage,lights:[{...stage.lights[0],at:[2,0,0]}]}),e=>e.diagnostics[0].path==='$stage.lights.0.range');
 assert.throws(()=>routeStage({...stage,landings:[ledges[0],ledges[0]]}),e=>e.diagnostics[0].path==='$stage.landings.1');
});
const spec={camera:{target:[2,0],orthoHeight:6},ledges:[ledges[0]],minContrast:.18,minCoverage:.7,edgeBand:.12};
function frame(width,height,edge=190,blocked=false){
 const a=new Uint8Array(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const v=y>=height/2&&!(blocked&&x<width/2)?edge:30,i=(y*width+x)*4;
  a.set([v,v,v,255],i);
 }
 return {width,height,rgba:a};
}
test('stable mobile edge passes, low contrast, moving occlusion and cropping are flagged',()=>{
 const a=frame(412,232);
 const ok=routeContrast(spec,[a,a]);assert.equal(ok.pass,true);assert.equal(ok.ledges[0].maxEdgeDrift,0);
 const low=routeContrast(spec,[frame(412,232,52)]);assert.equal(low.pass,false);
 const drift=routeContrast(spec,[a,frame(412,232,190,true)]);assert.equal(drift.ledges[0].weakestFrame,1);assert.ok(drift.ledges[0].maxEdgeDrift>.2);
 const crop=routeContrast({...spec,camera:{target:[9,0],orthoHeight:6}},[a]);
 assert.equal(crop.ledges[0].reason,'cropped-or-too-small');
 assert.throws(()=>routeContrast(spec,[a,frame(100,64)]),/equal-sized/);
});
test('route-check CLI scores a real PNG and its strict mode fails a weak ledge',async()=>{
 const [{mkdtemp,writeFile,rm},{tmpdir},{join},{spawnSync},{encodePng}]=await Promise.all([
  import('node:fs/promises'),import('node:os'),import('node:path'),import('node:child_process'),import('../atlas/png.mjs')
 ]);
 const d=await mkdtemp(join(tmpdir(),'mm-route-test-'));
 try{
  await writeFile(join(d,'strong.png'),encodePng(frame(96,54)));
  await writeFile(join(d,'weak.png'),encodePng(frame(96,54,39)));
  const at=join(d,'config.json');
  for(const [name,exit] of [['strong.png',0],['weak.png',1]]){
   await writeFile(at,JSON.stringify({...spec,frames:[name]}));
   const p=spawnSync(process.execPath,['cli.mjs','route-check',at,'--strict'],{encoding:'utf8'});
   assert.equal(p.status,exit,p.stderr);
   assert.equal(JSON.parse(p.stdout).pass,!exit);
  }
 }finally{await rm(d,{recursive:true,force:true});}
});
