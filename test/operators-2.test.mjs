// Phase 3 stage 2 operators: branch (graphs of radii into one welded mesh) and loft (blended sections along a path).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build,buildAsync,buildLODs,applyKnobs,reviseAsset,initSolidKernel,coralBranch,coralGrowth} from '../dist/index.js';
import {compile} from '../dist/compile.js';
import {compileAsync} from '../dist/compile-async.js';
import {branchMesh,branchGraph,grownCount} from '../dist/branch.js';
import {loftMesh} from '../dist/loft.js';
import {volumeOf} from '../dist/operators.js';

const here=p=>fileURLToPath(new URL(p,import.meta.url));
const example=async f=>JSON.parse(await readFile(here('../examples/'+f),'utf8'));
const codes=(fn,code,path)=>assert.throws(fn,e=>{
 const d=e.diagnostics?.[0];assert.ok(d,e.message);assert.equal(d.code,code,d.message);if(path)assert.equal(d.path,path,d.message);return true;});
const tris=(c,keep=()=>true)=>c.instances.filter(o=>keep(o.id)).flatMap(o=>{
 const m=c.meshes[o.mesh],P=i=>o.world([m.positions[3*i],m.positions[3*i+1],m.positions[3*i+2]]),t=[];
 for(let i=0;i<m.indices.length;i+=3)t.push([P(m.indices[i]),P(m.indices[i+1]),P(m.indices[i+2])]);
 return t;
});
/** Closed, 2-manifold and consistently wound: every directed edge appears once and its reverse once. */
const watertight=(t,key=p=>p.map(v=>Math.round(v*1e5)).join(','))=>{
 const edges=new Map();
 for(const f of t)for(let i=0;i<3;i++){const e=key(f[i])+'>'+key(f[(i+1)%3]);edges.set(e,(edges.get(e)??0)+1);}
 for(const [e,n] of edges){if(n!==1)return false;const [a,b]=e.split('>');if(edges.get(b+'>'+a)!==1)return false;}
 return true;
};
/** Exact welding: generated vertices are shared values, so no rounding may hide a crack. */
const exact=p=>p.join(',');
const digest=glb=>{const v=new DataView(glb.buffer,glb.byteOffset,glb.byteLength),n=v.getUint32(12,true),j=JSON.parse(new TextDecoder().decode(glb.subarray(20,20+n)));delete j.asset.generator;return createHash('sha256').update(JSON.stringify(j)).update(glb.subarray(20+n)).digest('hex').slice(0,24);};
const pal={bark:'#6e4b33',leaf:'#5b9e3c',wood:'#a7774a'};
const bounds=t=>{const lo=[1/0,1/0,1/0],hi=[-1/0,-1/0,-1/0];for(const f of t)for(const p of f)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[k]);hi[k]=Math.max(hi[k],p[k]);}return {lo,hi};};
const one=(part,extra={})=>({name:'t',palette:pal,parts:[{id:'p',material:'bark',...part}],...extra});
const fork={shape:'branch',nodes:[{id:'root',at:[0,0,0],radius:.1},{id:'fork',parent:'root',at:[0,1,0],radius:.08},
 {id:'left',parent:'fork',at:[-.5,1.7,0],radius:.03},{id:'right',parent:'fork',at:[.45,1.8,.1],radius:.03}]};
const grown=(grow,extra={})=>({shape:'branch',grow:{depth:3,splits:2,seed:1,...grow},...extra});

// ---------- branch ----------

test('a branch fork is one closed, manifold mesh with a welded joint and correct report',()=>{
 const m=branchMesh(fork);
 assert.ok(watertight(m.faces,exact),'joint and tubes share exact vertices with no open or doubled edge');
 assert.ok(volumeOf(m.faces)>0);
 assert.deepEqual(m.stats,{nodes:4,segments:3,joints:1,tips:2,maxDepth:1,triangles:m.faces.length});
 const c=compile(one(fork)),t=tris(c);
 assert.equal(c.report.triangles,m.faces.length);
 assert.deepEqual(c.report.operators,[{id:'p',kind:'branch',...m.stats}]);
 const {lo,hi}=bounds(t);
 // Tips are round domes: the highest point passes the right tip but stays within its radius.
 assert.ok(hi[1]>1.8&&hi[1]<1.8+.031,String(hi[1]));
 assert.ok(lo[1]>=-1e-9&&lo[0]<-.5&&hi[0]>.45);
});

test('branch joints stay manifold across straight runs, side shoots, stars and grown trees',()=>{
 const cases=[
  {shape:'branch',nodes:[{at:[0,0,0],radius:.1},{parent:0,at:[0,1,0],radius:.09},{parent:1,at:[0,2,0],radius:.06},{parent:1,at:[.7,1.4,0],radius:.03}]},
  {shape:'branch',rootCap:'round',nodes:[{at:[0,0,0],radius:.2},...[[1,0,0],[0,0,1],[-1,0,0],[0,0,-1],[0,1,0]].map(d=>({parent:0,at:d,radius:.05}))]},
  {shape:'branch',curve:'linear',nodes:[{at:[0,0,0],radius:.1},{parent:0,at:[0,1,0],radius:.08,via:[[.2,.5,0]]},{parent:1,at:[-.4,1.6,0],radius:.04,sides:5},{parent:1,at:[.4,1.6,0],radius:.04,sides:12}]},
  grown({depth:4,splits:2,angle:35,seed:7}),grown({depth:3,splits:3,angle:40,seed:2,gravity:.3}),grown({depth:2,splits:4,angle:30,seed:5,leader:true}),
 ];
 for(const s of cases){
  const m=branchMesh(s);
  assert.ok(watertight(m.faces,exact),JSON.stringify(s).slice(0,120));
  assert.ok(volumeOf(m.faces)>0);
  assert.ok(m.stats.joints>=1);
 }
});

test('grow is seeded and deterministic, and a deeper tree keeps every existing node',()=>{
 const a=branchGraph(grown({depth:2})),b=branchGraph(grown({depth:3}));
 assert.equal(a.length,grownCount(2,2));assert.equal(b.length,grownCount(3,2));
 for(const n of a)assert.ok(b.some(q=>q.at.every((v,k)=>v===n.at[k])&&q.radius===n.radius),'depth 3 keeps '+n.at);
 assert.deepEqual(branchGraph(grown({seed:4})),branchGraph(grown({seed:4})));
 assert.notDeepEqual(branchGraph(grown({seed:4})),branchGraph(grown({seed:5})));
 const s=branchMesh(grown({depth:4,splits:2})).stats;
 assert.equal(s.maxDepth,4);assert.equal(s.tips,16);assert.equal(s.nodes,grownCount(4,2));
 assert.deepEqual(build(one(grown({depth:3}))).glb,build(one(grown({depth:3}))).glb);
});

test('branch tips place scatter-style items on every tip, deterministically',()=>{
 const r=one({...grown({depth:2}),tips:{item:{shape:'sphere',radius:.1,sides:6,rings:4,material:'leaf'},count:2,spread:.1,seed:3}});
 const c=compile(r),op=c.report.operators[0];
 assert.equal(op.kind,'branch');assert.equal(op.tips,4);assert.equal(op.placed,8);
 assert.deepEqual(c.report.parts.filter(p=>p.id.startsWith('p.tip-')).map(p=>p.id),[...Array(8)].map((_,i)=>'p.tip-'+i));
 const deep=compile(one({...grown({depth:3}),tips:{item:{shape:'box',size:[.1,.1,.1],material:'leaf'},minDepth:3}}));
 assert.equal(deep.report.operators[0].placed,8);
 assert.deepEqual(build(r).glb,build(r).glb);
});

test('branch errors name the field and the fix',()=>{
 codes(()=>compile(one({shape:'branch'})),'BRANCH','$.parts.0');
 codes(()=>compile(one({...fork,grow:{depth:1}})),'BRANCH','$.parts.0.grow');
 codes(()=>compile(one({shape:'branch',nodes:[{at:[0,0,0],radius:.1},{parent:'nope',at:[0,1,0],radius:.1}]})),'BRANCH_NODES','$.parts.0.nodes.1.parent');
 codes(()=>compile(one({shape:'branch',nodes:[{id:'a',at:[0,0,0],radius:.1},{id:'a',parent:0,at:[0,1,0],radius:.1}]})),'BRANCH_NODES','$.parts.0.nodes.1.id');
 codes(()=>compile(one({shape:'branch',nodes:[{at:[0,0,0],radius:.1},{parent:0,at:[0,0,0],radius:.1}]})),'BRANCH_NODES','$.parts.0.nodes.1.at');
 codes(()=>compile(one({shape:'branch',nodes:[{at:[0,0,0],radius:.5},{parent:0,at:[0,.3,0],radius:.4},{parent:1,at:[.2,.5,0],radius:.4},{parent:1,at:[-.2,.5,0],radius:.4}]})),'BRANCH_JOINT','$.parts.0.nodes.1');
 codes(()=>compile(one(grown({depth:8,splits:4}))),'BRANCH_LIMIT','$.parts.0.grow.depth');
 codes(()=>compile(one(grown({depth:5,splits:2},{maxTriangles:500}))),'BRANCH_LIMIT','$.parts.0.maxTriangles');
 codes(()=>compile(one({...grown({depth:1}),tips:{item:{use:'nope'}}})),'COMPONENT');
 codes(()=>compile(one({...grown({depth:1}),tips:{item:{shape:'box',size:[.1,.1,.1],material:'leaf'},count:40}})),'NUMBER','$.parts.0.tips.count');
 codes(()=>compile(one({...grown({depth:1}),tips:{item:{shape:'box',size:[.1,.1,.1],material:'leaf'},bend:2}})),'UNKNOWN_KEY','$.parts.0.tips.bend');
 codes(()=>compile(one({...grown({depth:2}),tips:{item:{shape:'box',size:[.1,.1,.1],material:'leaf'},minDepth:3}})),'BRANCH_TIPS','$.parts.0.tips.minDepth');
 codes(()=>compile(one({...grown({depth:6}),tips:{item:{shape:'box',size:[.1,.1,.1],material:'leaf'},count:9}})),'BRANCH_TIPS','$.parts.0.tips.count');
 codes(()=>compile(one({...grown({depth:1}),tips:'leaves'})),'BRANCH_TIPS','$.parts.0.tips');
});

// ---------- loft ----------

const square=[[-.4,-.4],[.4,-.4],[.4,.4],[-.4,.4]];
const blend={shape:'loft',path:[[0,0,0],[0,1,0],[.3,2,0]],sides:16,interpolation:'smooth',sections:[{radius:.5},{profile:square,rotate:20},{ellipse:[.5,.25],scale:.8}]};
/** Twist check: each ring's vertex 0 sits on its own +side axis, and vertex k keeps nearly the same angle from ring to ring. */
const angles=m=>m.rings.map(r=>r.loop.map(([x,y])=>Math.atan2(y,x)));
const turn=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));

test('a loft blends circle, square and ellipse into one closed mesh without twisting',()=>{
 const m=loftMesh(blend);
 assert.ok(watertight(m.faces,exact));assert.ok(volumeOf(m.faces)>0);
 assert.equal(m.stats.match,'length');assert.equal(m.stats.sections,3);
 const A=angles(m);
 // Unrotated end sections start exactly on +side; between them the start follows the square's 20 degree turn.
 assert.ok(Math.abs(A[0][0])<1e-9&&Math.abs(A.at(-1)[0])<1e-9);
 for(const a of A)assert.ok(a[0]>-1e-9&&a[0]<20*Math.PI/180+1e-9,String(a[0]));
 // The square's 20 degree rotation is the only turn the blend may make between neighbouring rings.
 for(let i=1;i<A.length;i++)for(let k=0;k<A[i].length;k++)assert.ok(turn(A[i][k],A[i-1][k])<.25,`ring ${i} vertex ${k}`);
 const c=compile(one(blend)),t=tris(c);
 assert.equal(c.report.operators[0].kind,'loft');assert.equal(c.report.operators[0].triangles,m.faces.length);
 const {lo,hi}=bounds(t);assert.ok(lo[1]<0&&hi[1]>2&&hi[0]>.3);
});

test('equal-count profiles and circle-only lofts pair point by point, and caps can stay open',()=>{
 const hull=[[-.4,.3],[-.35,-.1],[0,-.25],[.35,-.1],[.4,.3]];
 const p={shape:'loft',path:[[0,0,-1],[0,0,1]],interpolation:'linear',sections:[{profile:hull,scale:.5},{profile:hull},{profile:hull,scale:[.2,1]}]};
 const m=loftMesh(p);
 assert.equal(m.stats.match,'points');assert.equal(m.stats.ringVertices,5);
 assert.ok(watertight(m.faces,exact));
 const A=angles(m);for(let i=1;i<A.length;i++)for(let k=0;k<5;k++)assert.ok(turn(A[i][k],A[i-1][k])<.6);
 const tube=loftMesh({shape:'loft',path:[[0,0,0],[0,1,0]],sides:10,sections:[{radius:.3},{ellipse:[.4,.2]},{radius:.1}]});
 assert.deepEqual([tube.stats.match,tube.stats.ringVertices],['points',10]);
 const open=loftMesh({...p,caps:false});
 assert.ok(!watertight(open.faces,exact));assert.ok(open.faces.length<m.faces.length);
 assert.deepEqual(build(one(blend)).glb,build(one(blend)).glb);
});

test('loft errors name the section and the fix',()=>{
 codes(()=>compile(one({shape:'loft',path:[[0,0,0],[0,1,0]],sections:[{radius:.2}]})),'ARRAY','$.parts.0.sections');
 codes(()=>compile(one({shape:'loft',path:[[0,0,0],[0,1,0]],sections:[{radius:.2,ellipse:[.1,.2]},{radius:.1}]})),'LOFT_SECTION','$.parts.0.sections.0');
 codes(()=>compile(one({shape:'loft',path:[[0,0,0],[0,1,0]],sections:[{radius:.2,at:0},{radius:.1}]})),'LOFT_SECTION');
 codes(()=>compile(one({shape:'loft',path:[[0,0,0],[0,1,0]],sections:[{radius:.2,at:.6},{radius:.1,at:.4}]})),'LOFT_SECTION');
 const ring=n=>[...Array(n)].map((_,i)=>[Math.round(1e6*Math.cos(i/n*6.283185307179586))/1e6,Math.round(1e6*Math.sin(i/n*6.283185307179586))/1e6]);
 codes(()=>compile(one({shape:'loft',path:[[0,0,0],[0,1,0]],sections:[{profile:ring(300)},{profile:ring(301)}]})),'LOFT_LIMIT');
});

// ---------- knobs, revise, LOD ----------

test('branch growth and loft section scales bind as knobs',async()=>{
 const tree=await example('operator-branch-tree.json');
 const deeper=applyKnobs(tree,{'tree-depth':4}).recipe;
 assert.equal(deeper.parts.find(p=>p.id==='tree').grow.depth,4);
 assert.ok(build(deeper).report.triangles>build(tree).report.triangles);
 const boat=await example('operator-loft-boat.json'),wide=applyKnobs(boat,{beam:1.2});
 assert.deepEqual(wide.fields.map(f=>f.field),['operands.0.sections.1.scale','operands.1.sections.1.scale']);
 const w=b=>b.report.bounds.max[0]-b.report.bounds.min[0];
 const plain=one({shape:'loft',path:[[0,0,0],[0,0,1]],sections:[{radius:.2},{radius:.3,scale:1},{radius:.2}]},
  {knobs:{girth:{range:[.5,2],bind:[{part:'p',field:'sections.1.scale'}]}}});
 assert.ok(w(build(applyKnobs(plain,{girth:1.5}).recipe))>w(build(plain))*1.4);
 assert.ok((await buildAsync(wide.recipe)).report.triangles>0);
});

test('reviseAsset finds the tallest tree that fits a triangle budget',async()=>{
 const recipe=one(grown({depth:1,splits:2,angle:30,seed:3}),{budget:{triangles:1500},
  knobs:{'tree-depth':{range:[1,7],step:1,bind:[{part:'p',field:'grow.depth',round:true}]}}});
 const at=d=>build(applyKnobs(recipe,{'tree-depth':d}).recipe).report;
 const fits=[1,2,3,4,5,6,7].filter(d=>at(d).triangles<=1500),want=Math.max(...fits);
 assert.ok(want>1&&want<7,'the budget binds between the knob ends');
 const r=await reviseAsset({recipe,change:[{knob:'tree-depth',toward:'+'}]});
 assert.equal(r.ok,true,r.explanation?.join('\n'));
 assert.deepEqual(r.best.values,{'tree-depth':want});
 const best=build(r.best.recipe).report,base=build(recipe).report;
 assert.ok(best.triangles<=1500);
 assert.ok(best.bounds.max[1]>base.bounds.max[1],'deeper grows taller');
 assert.equal(r.limits[0].blockedAt,want+1);
});

test('LOD caps branch and loft sides, and the levels still build',async()=>{
 const r={name:'l',palette:pal,parts:[{id:'tree',material:'bark',...grown({depth:3},{sides:16,minSides:8})},
  {id:'hull',material:'wood',at:[2,0,0],shape:'loft',path:[[0,0,0],[0,1,0]],sides:24,sections:[{radius:.3},{radius:.2}]}]};
 const lods=await buildLODs(r,{levels:[{ratio:.9,maxError:.05,sides:6}]});
 const [base,one_]=[lods.base,lods.levels[0]].map(l=>l.report.triangles);
 assert.ok(one_<base*.6,`${one_} of ${base}`);
});

// ---------- examples and the coral-growth port ----------

test('stage-2 operator examples build to pinned digests',async()=>{
 // The same on Node 22 and Node 24: no run-time pow, exp or log, and grown points snap to a billionth.
 const want={
  'operator-branch-tree.json':'e3fb7f018de13af031d92a8b',
  'operator-branch-roots.json':'53e5d9ec1774c3c28972850e',
  'operator-loft-boat.json':'b1f0dd3b5e19f1424541ff61',
  'operator-combined-camp.json':'35b7e52d95c0969c4e11b172',
 };
 for(const [f,d] of Object.entries(want))assert.equal(digest((await buildAsync(await example(f),{strict:true})).glb),d,f);
});

test('coral-growth ported to branch: one welded part close to the original tubes',async()=>{
 // examples/CORAL-GROWTH.md's first recipe. Figures recorded in MIGRATION.md.
 const opts={id:'reef',material:'coral',seed:148,sides:7,segments:5,maxTriangles:1000,
  roots:[{id:'spine',at:[0,.02,0],aim:[-.12,1,.07],length:1.25,radius:.14,tip:.22,bend:.11,
   forks:[{id:'left-fan',at:.52,length:.82,radius:.68,spread:53,azimuth:180,bend:.22,forks:[{id:'split',at:.64,length:.60,radius:.61,azimuth:-12}]}],
   sprigs:{count:3,from:.53,to:.87,azimuth:10,variation:.14}}]};
 const {part,branches}=coralBranch(opts),coral=coralGrowth(opts),palette={coral:'#b7807d'};
 assert.equal(branches,coral.parts.length);
 const b=await compileAsync({name:'b',palette,parts:[part]}),c=await compileAsync({name:'c',palette,parts:coral.parts});
 assert.deepEqual(b.report.operators,[{id:'reef',kind:'branch',nodes:36,segments:35,joints:4,tips:6,maxDepth:4,triangles:556}]);
 assert.equal(c.report.triangles,480);
 const kern=await initSolidKernel(),B=tris(b),U=kern('union',c.instances.map(o=>tris(c,x=>x===o.id)));
 assert.ok(watertight(B));
 const vB=volumeOf(B),vU=volumeOf(U),sym=volumeOf(kern('subtract',[B,U]))+volumeOf(kern('subtract',[U,B]));
 assert.ok(Math.abs(vB-.0280074)<2e-6,String(vB));
 assert.ok(Math.abs(vU-.0271979)<2e-6,String(vU));
 assert.ok(Math.abs((vB-vU)/vU-.0298)<.0005);
 assert.ok(Math.abs(sym/vU-.0636)<.001,String(sym/vU));
 // The generator itself is unchanged.
 assert.equal(coralGrowth(opts).parts.length,coral.parts.length);
});
