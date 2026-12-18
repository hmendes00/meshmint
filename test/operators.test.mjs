import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build,buildAsync,buildLODs,applyKnobs,reviseAsset,initSolidKernel,ruinArch,composeGameForm} from '../dist/index.js';
import {compile} from '../dist/compile.js';
import {compileAsync} from '../dist/compile-async.js';
import {sweepCenterline,sweepFrames} from '../dist/sweep.js';
import {volumeOf} from '../dist/operators.js';
import {recipes} from '../examples/recipes.mjs';

const here=p=>fileURLToPath(new URL(p,import.meta.url));
const example=async f=>JSON.parse(await readFile(here('../examples/'+f),'utf8'));
const codes=(fn,code,path)=>assert.throws(fn,e=>{
 const d=e.diagnostics?.[0];assert.ok(d,e.message);assert.equal(d.code,code,d.message);if(path)assert.equal(d.path,path,d.message);return true;});
const rejects=async (p,code,path)=>{
 try{await p;}catch(e){const d=e.diagnostics?.[0];assert.ok(d,e.message);assert.equal(d.code,code,d.message);if(path)assert.equal(d.path,path,d.message);return d;}
 assert.fail('expected '+code);
};
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dist=(a,b)=>Math.hypot(...sub(a,b));
/** World triangles of every instance whose id passes the filter. */
const tris=(c,keep=()=>true)=>c.instances.filter(o=>keep(o.id)).flatMap(o=>{
 const m=c.meshes[o.mesh],P=i=>o.world([m.positions[3*i],m.positions[3*i+1],m.positions[3*i+2]]),t=[];
 for(let i=0;i<m.indices.length;i+=3)t.push([P(m.indices[i]),P(m.indices[i+1]),P(m.indices[i+2])]);
 return t;
});
/** Closed and consistently wound: after welding, every directed edge appears once and its reverse once. */
const watertight=t=>{
 const key=p=>p.map(v=>Math.round(v*1e5)).join(','),edges=new Map();
 for(const f of t)for(let i=0;i<3;i++){const e=key(f[i])+'>'+key(f[(i+1)%3]);edges.set(e,(edges.get(e)??0)+1);}
 for(const [e,n] of edges){if(n!==1)return false;const [a,b]=e.split('>');if(edges.get(b+'>'+a)!==1)return false;}
 return true;
};
const digest=glb=>{const v=new DataView(glb.buffer,glb.byteOffset,glb.byteLength),n=v.getUint32(12,true),j=JSON.parse(new TextDecoder().decode(glb.subarray(20,20+n)));delete j.asset.generator;return createHash('sha256').update(JSON.stringify(j)).update(glb.subarray(20+n)).digest('hex').slice(0,24);};
const ops=(r,kind)=>r.report.operators.filter(o=>o.kind===kind);
const pal={a:'#888888',b:'#aa4444',c:'#44aa44'};

// ---------- sweep ----------

test('sweep: a straight round sweep is a closed cylinder with the predicted size and triangle count',()=>{
 const c=compile({name:'s',palette:pal,parts:[{id:'rod',shape:'sweep',material:'a',radius:.1,sides:12,curve:'linear',path:[[0,0,0],[0,1,0]]}]});
 // One ring of 12 quads plus two 10-triangle caps.
 assert.equal(c.report.triangles,2*12+2*10);
 const b=c.report.bounds;
 for(const [got,want] of [[b.min,[-.1,0,-.1]],[b.max,[.1,1,.1]]])for(let i=0;i<3;i++)assert.ok(Math.abs(got[i]-want[i])<1e-6,`${got} vs ${want}`);
 const t=tris(c);
 assert.ok(watertight(t));
 const v=volumeOf(t),prism=12/2*.1*.1*Math.sin(2*Math.PI/12);
 assert.ok(Math.abs(v-prism)<1e-6,`volume ${v} vs ${prism}`);
});

test('sweep: curves, twist, taper and holes stay watertight with outward winding',()=>{
 for(const part of [
  {radius:.05,sides:10,path:[[0,0,0],[1,.5,0],[2,0,1],[3,1,1]],twist:90,taper:[1,.3]},
  {radius:.1,innerRadius:.07,sides:16,curve:'bezier',path:[[0,0,0],[0,1,0],[1,1,0],[1,2,0]]},
  {curve:'linear',profile:'M -0.04 0 L 0.04 0 L 0.04 0.02 L 0.01 0.02 L 0.01 0.08 L -0.01 0.08 L -0.01 0.02 L -0.04 0.02 Z',path:[[0,0,0],[1,0,0],[1,0,1],[2,.5,1]]},
  {closed:true,profile:[[-.05,-.02],[.05,-.02],[.05,.02],[-.05,.02]],path:[[1,0,0],[0,.3,1],[-1,0,0],[0,-.3,-1]]},
  {closed:true,radius:.03,sides:8,twist:720,path:[[1,0,0],[0,0,1],[-1,0,0],[0,0,-1]]},
 ]){
  const c=compile({name:'s',palette:pal,parts:[{id:'s',shape:'sweep',material:'a',...part}]});
  const t=tris(c);
  assert.ok(watertight(t),JSON.stringify(part));
  assert.ok(volumeOf(t)>0,'outward winding: '+JSON.stringify(part));
  assert.equal(c.report.openParts,undefined);
 }
});

test('sweep: rotation-minimizing frames never flip, on a helix, a vertical run and a corner',()=>{
 const helix=Array.from({length:25},(_,i)=>[Math.cos(i*.6),i*.15,Math.sin(i*.6)]);
 const kinked=[[0,0,0],[1,0,0],[1,1,0],[1,2,0],[1,2,1],[0,2,1]];
 for(const [path,curve] of [[helix,'catmull-rom'],[[[0,0,0],[0,1,0],[0,2,0],[0,3,0]],'linear'],[kinked,'catmull-rom'],[kinked,'linear']]){
  const points=sweepCenterline({path,curve,steps:6});
  const {tangents,r}=sweepFrames(points,false);
  for(let i=0;i<r.length;i++){
   assert.ok(Math.abs(Math.hypot(...r[i])-1)<1e-9);
   assert.ok(Math.abs(dot(r[i],tangents[i]))<1e-9,'frame stays perpendicular to the path');
   if(i)assert.ok(dot(r[i],r[i-1])>.7,`frame turns by more than 45 degrees between samples ${i-1} and ${i}`);
  }
 }
 // A closed loop spreads the leftover rotation so the seam matches.
 const loop=sweepCenterline({path:[[1,0,0],[0,.5,1],[-1,0,0],[0,-.5,-1]],closed:true});
 const f=sweepFrames(loop,true);
 const n=loop.length;
 assert.ok(dot(f.r[0],f.r[n-1])>.9);
});

test('sweep: errors carry codes and paths; closed sweeps need whole turns of twist',()=>{
 const part=x=>({name:'s',palette:pal,parts:[{id:'s',shape:'sweep',material:'a',radius:.1,path:[[0,0,0],[1,0,0],[1,1,0]],...x}]});
 codes(()=>compile(part({path:[[0,0,0]]})),'ARRAY','$.parts.0.path');
 codes(()=>compile(part({path:[[0,0,0],[1,0,0],[0,0,0]],curve:'linear'})),'SWEEP','$.parts.0.path');
 codes(()=>compile(part({path:[[0,0,0],[0,0,0],[1,0,0]]})),'SWEEP','$.parts.0.path.1');
 codes(()=>compile(part({closed:true,twist:90})),'SWEEP_TWIST','$.parts.0.twist');
 codes(()=>compile(part({closed:true,taper:[1,.5]})),'SWEEP_TAPER','$.parts.0.taper');
 codes(()=>compile(part({radius:undefined})),'SWEEP_PROFILE');
 codes(()=>compile(part({sides:48,steps:64,path:Array.from({length:20},(_,i)=>[i,i%2,0])})),'LIMIT');
});

test('sweep: UVs run in meters along the length, and a sweep works as a solid operand',async()=>{
 const c=compile({name:'s',palette:pal,parts:[{id:'s',shape:'sweep',material:'a',radius:.1,curve:'linear',path:[[0,0,0],[0,2,0]],caps:false,uv:{}}]});
 const m=c.meshes[0];
 assert.ok(m.uvs);
 const vs=[];for(let i=1;i<m.uvs.length;i+=2)vs.push(m.uvs[i]);
 const span=Math.max(...vs)-Math.min(...vs),perimeter=12*2*.1*Math.sin(Math.PI/12);
 // Normalized by the profile perimeter: a 2 m path is 2/perimeter tiles long.
 assert.ok(Math.abs(span-2/perimeter)<1e-4,`${span} vs ${2/perimeter}`);
 assert.equal(c.report.openParts,1);
 const s=await compileAsync({name:'s',palette:pal,parts:[{id:'cut',material:'a',shape:'solid',operation:'subtract',operands:[{shape:'box',size:[1,1,1]},{shape:'sweep',radius:.2,curve:'linear',path:[[0,-1,0],[0,1,0]]}]}]});
 assert.ok(watertight(tris(s)));
 assert.ok(volumeOf(tris(s))<1-.1);
});

test('sweep: tube recipes build exactly as before',()=>{
 const tube={name:'t',palette:pal,parts:[{id:'t',shape:'tube',material:'a',radius:.05,path:[[0,0,0],[1,1,0],[2,0,0]]}]};
 // Digest of the 0.88.0 export (JSON without asset.generator, plus BIN).
 assert.equal(digest(build(tube).glb),'4863fa791a64c4cc972abf10');
});

// ---------- scatter ----------

const plate=(scatter,extra={})=>({name:'s',palette:pal,parts:[{id:'plate',shape:'box',size:[1,.1,1],material:'a'},{id:'rivets',scatter:{on:'plate',item:{shape:'sphere',radius:.02,sides:6,rings:3,material:'b'},seed:3,...scatter}}],...extra});
const copies=(c,id)=>c.instances.filter(o=>o.id.startsWith(id+'.')).map(o=>o.world([0,0,0]));

test('scatter: Poisson-disk spacing holds, the mask holds, and the report counts copies',()=>{
 const c=compile(plate({count:40,spacing:.12,mask:{facing:{direction:[0,1,0],maxAngle:10}}}));
 const p=copies(c,'rivets');
 assert.equal(p.length,40);
 for(let i=0;i<p.length;i++){
  assert.ok(Math.abs(p[i][1]-.05)<1e-6,'every copy sits on the top face');
  for(let j=0;j<i;j++)assert.ok(dist(p[i],p[j])>=.12-1e-9,`copies ${i} and ${j} are ${dist(p[i],p[j])} apart`);
 }
 const [r]=ops(c,'scatter');
 assert.deepEqual({id:r.id,requested:r.requested,placed:r.placed,spacing:r.spacing,area:r.area},{id:'rivets',requested:40,placed:40,spacing:.12,area:1});
 assert.deepEqual(c.report.diagnostics,[]);
 const box=compile(plate({count:10,mask:{box:{min:[-.5,0,-.5],max:[0,1,0]}}}));
 for(const q of copies(box,'rivets'))assert.ok(q[0]<=1e-9&&q[2]<=1e-9&&q[1]>=0);
});

test('scatter: too little room warns SCATTER_SHORT, and strict builds stop on it',()=>{
 const r=plate({count:200,spacing:.15,mask:{facing:{direction:[0,1,0],maxAngle:10}}});
 const c=compile(r);
 const [o]=ops(c,'scatter');
 assert.ok(o.placed<o.requested&&o.placed>20);
 assert.equal(c.report.diagnostics.length,1);
 assert.deepEqual([c.report.diagnostics[0].code,c.report.diagnostics[0].path,c.report.diagnostics[0].severity],['SCATTER_SHORT','$.parts.1.scatter','warning']);
 codes(()=>build(r,{strict:true}),'SCATTER_SHORT','$.parts.1.scatter');
});

test('scatter: deterministic; raising count keeps earlier copies; copies instance on export',()=>{
 const a=build(plate({count:12,spacing:.1})).glb,b=build(plate({count:12,spacing:.1})).glb;
 assert.deepEqual(a,b);
 assert.notDeepEqual(build(plate({count:12,spacing:.1,seed:4})).glb,a);
 const few=copies(compile(plate({count:8,spacing:.1})),'rivets'),more=copies(compile(plate({count:16,spacing:.1})),'rivets');
 assert.deepEqual(more.slice(0,8),few);
 const i=build(plate({count:30,spacing:.08}),{instancing:'auto'});
 assert.deepEqual(i.report.instancing,{groups:1,instancedNodes:30,drawCallsSaved:29});
});

test('scatter: density, a box region, component items and random ranges',()=>{
 const c=compile({name:'s',palette:pal,components:{rock:[{id:'r',shape:'sphere',radius:.1,material:'a',scale:[1,.6,1]}]},
  parts:[{id:'rocks',at:[2,0,0],scatter:{region:{min:[-1,0,-1],max:[1,0,1]},item:{use:'rock'},density:5,spacing:.2,scale:[.6,1.4],yaw:[0,90],seed:9}}]});
 const [r]=ops(c,'scatter');
 assert.equal(r.requested,20);assert.equal(r.area,4);
 const p=c.instances.filter(o=>o.id.startsWith('rocks.')).map(o=>o.world([0,0,0]));
 assert.equal(p.length,r.placed);
 for(const q of p)assert.ok(q[0]>=1-1e-9&&q[0]<=3+1e-9&&Math.abs(q[2])<=1+1e-9&&Math.abs(q[1])<1e-9);
});

test('scatter: errors name the field',()=>{
 codes(()=>compile(plate({count:4,region:{min:[0,0,0],max:[1,0,1]}})),'SCATTER_WHERE','$.parts.1.scatter');
 codes(()=>compile(plate({count:4,density:3})),'SCATTER_COUNT','$.parts.1.scatter');
 codes(()=>compile(plate({count:4,on:'nope'})),'SCATTER_TARGET');
 codes(()=>compile(plate({count:4,item:{id:'x',shape:'box',size:[1,1,1],material:'a'}})),'SCATTER_ITEM','$.parts.1.scatter.item.id');
 codes(()=>compile(plate({count:4,mask:{facing:{direction:[1,1,1],maxAngle:1}}})),'SCATTER_EMPTY','$.parts.1.scatter.mask');
 codes(()=>compile(plate({count:4,yaw:[90,10]})),'RANGE','$.parts.1.scatter.yaw');
 codes(()=>compile(plate({count:4,bogus:1})),'UNKNOWN_KEY','$.parts.1.scatter.bogus');
});

// ---------- fracture ----------

const block=(fracture,extra={})=>({name:'f',palette:pal,parts:[{id:'block',fracture:{source:{shape:'box',size:[1,1,1],material:'a'},...fracture}}],...extra});

test('fracture: one plane halves a box into two closed pieces with the right volumes',async()=>{
 const c=await compileAsync(block({planes:[{at:[0,.2,0],normal:[0,1,0]}]}));
 const [r]=ops(c,'fracture');
 assert.deepEqual(r.pieces.map(p=>p.id),['block.piece-0','block.piece-1']);
 assert.ok(Math.abs(r.pieces[0].volume-.7)<1e-6&&Math.abs(r.pieces[1].volume-.3)<1e-6,JSON.stringify(r.pieces));
 assert.ok(Math.abs(r.sourceVolume-1)<1e-6&&Math.abs(r.keptVolume-1)<1e-6);
 for(const p of r.pieces){
  const t=tris(c,id=>id===p.id);
  assert.ok(watertight(t),p.id);
  assert.ok(Math.abs(volumeOf(t)-p.volume)<1e-6);
 }
});

test('fracture: seeded cuts are deterministic, closed, and sum to the source; gap removes a slab',async()=>{
 const r=block({cuts:4,seed:2});
 const a=await buildAsync(r),b=await buildAsync(r);
 assert.deepEqual(a.glb,b.glb);
 const c=await compileAsync(r),[o]=ops(c,'fracture');
 assert.ok(o.pieces.length>=5&&o.pieces.length<=16,String(o.pieces.length));
 const sum=o.pieces.reduce((s,p)=>s+p.volume,0)+o.removed.reduce((s,p)=>s+p.volume,0);
 assert.ok(Math.abs(sum-1)<1e-6,`${sum}`);
 for(const p of o.pieces)assert.ok(watertight(tris(c,id=>id===p.id)),p.id);
 const g=await compileAsync(block({planes:[{at:[0,0,0],normal:[1,0,0]}],gap:.1}));
 assert.ok(Math.abs(ops(g,'fracture')[0].keptVolume-.9)<1e-6);
 const e=await compileAsync(block({planes:[{at:[0,0,0],normal:[1,0,0]}],explode:.2}));
 const [left,right]=ops(e,'fracture')[0].pieces.sort((p,q)=>p.center[0]-q.center[0]);
 assert.ok(Math.abs(right.center[0]-left.center[0]-.9)<1e-6,`${left.center} ${right.center}`);
});

test('fracture: remove filters pieces, colliders wrap kept pieces, engine naming follows',async()=>{
 const r=block({planes:[{at:[0,.2,0],normal:[0,1,0]},{at:[.2,0,0],normal:[1,0,0]}],remove:{above:.3},colliders:true});
 const c=await compileAsync(r),[o]=ops(c,'fracture');
 assert.equal(o.pieces.length,2);
 assert.deepEqual(o.removed.map(p=>p.reason),['above','above']);
 assert.equal(c.report.colliders.length,2);
 for(const col of c.report.colliders){
  const p=o.pieces.find(q=>col.id.startsWith(q.id));
  assert.ok(p,col.id);
  for(let i=0;i<3;i++)assert.ok(col.bounds.min[i]<=p.center[i]&&p.center[i]<=col.bounds.max[i]);
 }
 const g=await buildAsync(r,{engine:'godot'});
 const names=JSON.parse(new TextDecoder().decode(g.glb.subarray(20,20+new DataView(g.glb.buffer,g.glb.byteOffset).getUint32(12,true)))).nodes.map(n=>n.name);
 assert.equal(names.filter(n=>/^block_piece-\d_collider-convcolonly$/.test(n)).length,2,names.join(' '));
 await rejects(compileAsync(block({planes:[{at:[0,.2,0],normal:[0,1,0]}],remove:{below:10}})),'FRACTURE_EMPTY','$.parts.0.fracture.remove');
});

test('fracture: errors name the field',async()=>{
 codes(()=>compile(block({cuts:2})),'FRACTURE_KERNEL','$.parts.0.fracture');
 await rejects(compileAsync(block({})),'FRACTURE_CUTS','$.parts.0.fracture');
 await rejects(compileAsync(block({cuts:10,planes:[{at:[0,0,0],normal:[1,0,0]},{at:[0,0,0],normal:[0,1,0]},{at:[0,0,0],normal:[0,0,1]}]})),'FRACTURE_CUTS','$.parts.0.fracture.cuts');
 await rejects(compileAsync(block({cuts:2,source:{use:'x'}},{components:{x:[{id:'q',shape:'box',size:[1,1,1],material:'a'}]}})),'FRACTURE_SOURCE','$.parts.0.fracture.source');
 await rejects(compileAsync(block({cuts:2,source:{shape:'plane',size:[1,1],material:'a'}})),'FRACTURE_SOURCE');
 await rejects(compileAsync(block({planes:[{at:[0,0,0],normal:[0,0,0]}]})),'DIRECTION','$.parts.0.fracture.planes.0.normal');
});

// ---------- attach ----------

test('attach: a named face and uv place the item on the face, aligned to its normal',()=>{
 const c=compile({name:'a',palette:pal,parts:[{id:'crate',shape:'box',size:[1,1,1],material:'a',rotate:[0,30,0]},
  {id:'plaque',attach:{to:'crate',face:'front',uv:[.5,.5],embed:.01,item:{shape:'box',size:[.3,.02,.2],material:'b'}}}]});
 const [r]=ops(c,'attach');
 const n=[Math.sin(Math.PI/6),0,Math.cos(Math.PI/6)];
 for(let i=0;i<3;i++){assert.ok(Math.abs(r.normal[i]-n[i])<1e-6);assert.ok(Math.abs(r.point[i]-n[i]*.5)<1e-6);}
 assert.equal(r.gap,0);assert.ok(Math.abs(r.penetration-.01)<1e-6);
 assert.deepEqual(c.report.diagnostics,[]);
});

test('attach: a direction ray finds the surface; embed is honored, and detached or sunk items warn',()=>{
 const head=(attach)=>({name:'a',palette:pal,parts:[{id:'head',shape:'sphere',radius:.5,sides:24,rings:12,material:'a',at:[0,1,0]},{id:'eye',attach:{to:'head',item:{shape:'sphere',radius:.08,material:'b'},...attach}}]});
 const ok=compile(head({direction:[0,0,1],embed:.03}));
 const [r]=ops(ok,'attach');
 assert.ok(r.point[2]>.45&&Math.abs(r.point[1]-1)<1e-6&&Math.abs(r.point[0])<1e-6);
 assert.ok(Math.abs(r.normal[2]-1)<1e-6);
 assert.deepEqual(ok.report.diagnostics,[]);
 const off=compile(head({direction:[0,0,1],offset:.2}));
 assert.deepEqual(off.report.diagnostics,[]);
 const float=compile(head({direction:[0,0,1],offset:.2,embed:0,align:false,through:[0,1,0]}));
 assert.deepEqual(float.report.diagnostics,[]);
 const sunk=compile(head({direction:[0,0,1],offset:-.1}));
 assert.deepEqual(sunk.report.diagnostics.map(d=>[d.code,d.path]),[['ATTACH_INTERPENETRATING','$.parts.1']]);
 // An item that is pushed out sideways no longer touches the surface.
 const away=compile({name:'a',palette:pal,components:{off:[{id:'b',shape:'box',size:[.1,.1,.1],at:[.6,0,0],material:'b'}]},
  parts:[{id:'head',shape:'sphere',radius:.5,material:'a'},{id:'hat',attach:{to:'head',direction:[0,1,0],item:{use:'off'}}}]});
 assert.deepEqual(away.report.diagnostics.map(d=>[d.code,d.path]),[['ATTACH_DETACHED','$.parts.1']]);
 assert.ok(ops(away,'attach')[0].gap>.2);
});

test('attach: works inside a rotated, mirrored group and stays deterministic',()=>{
 const r={name:'a',palette:pal,parts:[{id:'g',at:[1,0,0],rotate:[0,90,0],parts:[{id:'body',shape:'box',size:[1,1,1],material:'a'},
  {id:'knob',attach:{to:'body',direction:[1,0,0],embed:0,item:{shape:'cylinder',radius:.05,height:.1,material:'b'}}}]},
  {id:'side',mirror:{axis:'x'},parts:[{id:'cube',at:[2,0,0],shape:'box',size:[.4,.4,.4],material:'a'},{id:'stud',attach:{to:'cube',direction:[1,1,0],embed:0,item:{shape:'cylinder',radius:.05,height:.1,material:'b'}}}]}]};
 const c=compile(r);
 const studs=ops(c,'attach').filter(o=>o.id.startsWith('stud'));
 assert.equal(studs.length,2,JSON.stringify(ops(c,'attach').map(o=>o.id)));
 assert.ok(Math.abs(studs[0].point[0]+studs[1].point[0])<1e-6,'the mirrored copy lands on the mirrored cube');
 assert.deepEqual(c.report.diagnostics,[]);
 const k=ops(c,'attach').find(o=>o.id==='knob');
 // Local +X of a group turned 90 degrees about Y is world -Z.
 assert.ok(Math.abs(k.normal[2]+1)<1e-6&&Math.abs(k.point[2]+.5)<1e-6&&Math.abs(k.point[0]-1)<1e-6,JSON.stringify(k));
 assert.deepEqual(build(r).glb,build(r).glb);
});

test('attach: errors name the field',()=>{
 const r=attach=>({name:'a',palette:pal,parts:[{id:'ball',shape:'sphere',radius:.5,material:'a'},{id:'box',shape:'box',size:[1,1,1],material:'a'},{id:'x',attach:{item:{shape:'box',size:[.1,.1,.1],material:'b'},...attach}}]});
 codes(()=>compile(r({to:'ball'})),'ATTACH_WHERE','$.parts.2.attach');
 codes(()=>compile(r({to:'ball',face:'top'})),'ATTACH_FACE','$.parts.2.attach.face');
 codes(()=>compile(r({to:'box',face:'roof'})),'ATTACH_FACE','$.parts.2.attach.face');
 codes(()=>compile(r({to:'nope',direction:[0,1,0]})),'ATTACH_TARGET');
 codes(()=>compile(r({to:'ball',direction:[0,1,0],through:[5,0,0]})),'ATTACH_MISS','$.parts.2.attach.direction');
 codes(()=>compile(r({to:'box',face:'top',uv:[2,0]})),'NUMBER');
 codes(()=>compile(r({to:'box',face:'top',uv:[.5,.5],direction:[0,1,0]})),'ATTACH_WHERE','$.parts.2.attach');
 codes(()=>compile(r({to:'box',direction:[0,1,0],item:{shape:'box',size:[.1,.1,.1],material:'b',at:[1,0,0]}})),'ATTACH_ITEM','$.parts.2.attach.item.at');
});

// ---------- knobs, revise, LOD ----------

test('knobs bind operator parameters, and reviseAsset raises a scatter count under a triangle budget',async()=>{
 const rocks=await example('operator-scatter-rocks.json');
 const more=applyKnobs(rocks,{'rock-count':20}).recipe;
 assert.equal(more.parts.find(p=>p.id==='rocks').scatter.count,20);
 const rail=await example('operator-sweep-rail.json');
 assert.notDeepEqual(build(applyKnobs(rail,{'rope-twist':360}).recipe).glb,build(rail).glb);
 const pillar=await example('operator-fracture-pillar.json');
 assert.ok(Object.keys(pillar.knobs).includes('pillar-cuts'));
 const recipe=plate({count:4,spacing:.05},{knobs:{rivets:{bind:[{part:'rivets',field:'scatter.count',round:true}],range:[1,200],step:1}},budget:{triangles:600}});
 const base=build(recipe).report.triangles;
 const r=await reviseAsset({recipe,change:[{knob:'rivets',toward:'+'}]});
 assert.equal(r.ok,true,r.explanation?.join('\n'));
 // 12 triangles for the plate and 24 per rivet: 24 rivets fit in 600, the 25th does not.
 assert.deepEqual(r.best.values,{rivets:24});
 const built=build(r.best.recipe);
 assert.ok(built.report.triangles<=600&&built.report.triangles>base);
 assert.equal(r.limits[0].blockedAt,25);
 assert.equal(r.limits[0].failed[0].check,'recipe-budget.triangles');
});

test('LOD caps sides on sweeps and on operator items, and the levels still build',async()=>{
 const r={name:'l',palette:pal,parts:[{id:'plate',shape:'box',size:[1,.1,1],material:'a'},{id:'rope',shape:'sweep',material:'b',radius:.05,sides:24,path:[[0,0,0],[1,.5,0],[2,0,0]]},
  {id:'dots',scatter:{on:'plate',item:{shape:'sphere',radius:.03,sides:20,rings:10,material:'c'},count:6,spacing:.1,seed:1}}]};
 const lods=await buildLODs(r,{levels:[{ratio:.9,maxError:.05,sides:6}]});
 const [base,one]=[lods.base,lods.levels[0]].map(l=>l.report.triangles);
 // 24-sided rope and 20-sided dots drop to 6 sides before any collapse.
 assert.ok(one<base*.45,`${one} of ${base}`);
 assert.equal(lods.levels[0].report.parts.filter(p=>p.id.startsWith('dots.')).length,6);
});

// ---------- examples, byte identity and the generator proof ----------

test('operator examples build cleanly and deterministically',async()=>{
 for(const f of (await readdir(here('../examples'))).filter(f=>f.startsWith('operator-')&&f.endsWith('.json')).sort()){
  const r=await example(f);
  const a=await buildAsync(r,{strict:true}),b=await buildAsync(r,{strict:true});
  assert.deepEqual(a.glb,b.glb,f);
  if(f!=='operator-sweep-rail.json')assert.ok(a.report.operators?.length,f);
 }
});

test('recipes without operators build byte-identical to the previous release',async()=>{
 // GLB digests (JSON without asset.generator, plus BIN) recorded from 0.88.0.
 const before={
  'recipes.mjs#crate':'a1110793560681892deec340','recipes.mjs#crate:instanced':'e307fba3d3fbd65d960785f0','recipes.mjs#crate:godot':'6ab236dca68b94245b4d6d59',
  'recipes.mjs#lantern':'894e51435c4e50b6880c9868','recipes.mjs#portal':'8e7941542cc1f29955a242cb','recipes.mjs#portal:instanced':'d0e16c8ca35ae5a18bbeb2d5',
  'character-warden.json':'489f73fb7b6c068234d57490','character-warden.json:instanced':'a4e542db56fdea4f2d301292','character-warden.json:godot':'42c7a3c4f89267a4ef034677',
  'engine-lantern.json:godot':'e2acc9412c6246911c904629','ink-npc.json':'e133e2db0d860b9ee4e50e6c',
  'kit-door.json':'31d43c2f1c1134837d77a6e7','kit-door.json:instanced':'be4bc74f1bc3461a02bc9081','kit-door.json:godot':'b51b51286567ceb211c6fbb7',
  'starter-coral-form.json':'7dbd9f90c6a9a19a961dc83d','starter-reach.json':'80980ec5f226e91048bf7909','starter-ruin-form.json':'865996dafd87d9986f442300',
 };
 const options={'':{},':instanced':{instancing:'auto'},':godot':{engine:'godot'}};
 for(const [key,want] of Object.entries(before)){
  const [name,variant='']=key.split(/(?=:)/);
  let recipe;
  if(name.startsWith('recipes.mjs#'))recipe=recipes[name.slice(12)];
  else{const j=await example(name);recipe=j.forms?composeGameForm(j).recipe:j;}
  assert.equal(digest((await buildAsync(recipe,options[variant])).glb),want,key);
 }
});

test('generator proof: fracture reproduces a ruin-arch chipped stone within about one percent',async()=>{
 const plan={id:'arch',opening:[1.2,1.4],rise:.5,thickness:.3,depth:.4,material:'stone',seed:4,weather:.65},k=3;
 const whole=ruinArch({...plan,breaks:[{stone:k,amount:0}]}).find(p=>p.id==='arch-arc-'+k);
 const chipped=ruinArch({...plan,breaks:[{stone:k,amount:.45}]}).find(p=>p.id==='arch-arc-'+k);
 // The chip moves one outer corner inward; cut along the two new edges and drop the corner.
 const root=m=>m.vertices.filter(v=>Math.abs(v[2]+plan.depth/2)<1e-9),same=(v,w)=>v.every((x,i)=>Math.abs(x-w[i])<1e-12);
 const a=root(whole),b=root(chipped);
 const out1=a.find(v=>!b.some(w=>same(v,w))),moved=b.find(v=>!a.some(w=>same(v,w)));
 const i=a.indexOf(out1),out0=a[(i+a.length-1)%a.length],out2=a[(i+1)%a.length];
 const plane=(p,q)=>{let n=[q[1]-p[1],p[0]-q[0],0];if((out1[0]-p[0])*n[0]+(out1[1]-p[1])*n[1]<0)n=n.map(x=>-x);const l=Math.hypot(...n);return {at:[p[0],p[1],0],normal:n.map(x=>x/l)};};
 const xs=[out0,out1,out2].map(v=>v[0]),ys=[out0,out1,out2].map(v=>v[1]);
 const {surfaces,id,...source}=whole;
 const c=await compileAsync({name:'chip',palette:{stone:'#aaaaaa'},parts:[{id:'stone',fracture:{source,planes:[plane(out0,moved),plane(moved,out2)],
  remove:{inside:{min:[Math.min(...xs)-1e-3,Math.min(...ys)-1e-3,-1],max:[Math.max(...xs)+1e-3,Math.max(...ys)+1e-3,1]}}}}]});
 const ref=await compileAsync({name:'ref',palette:{stone:'#aaaaaa'},parts:[{...chipped,surfaces:undefined}]});
 const kern=await initSolidKernel();
 const A=kern('union',c.instances.map(o=>tris(c,x=>x===o.id))),B=tris(ref);
 const vB=volumeOf(B),diff=volumeOf(kern('subtract',[A,B]))+volumeOf(kern('subtract',[B,A]));
 assert.ok(Math.abs(volumeOf(A)-vB)/vB<.005,`${volumeOf(A)} vs ${vB}`);
 assert.ok(diff/volumeOf(tris(await compileAsync({name:'w',palette:{stone:'#aaaaaa'},parts:[{...whole,surfaces:undefined}]})))<.02);
});
