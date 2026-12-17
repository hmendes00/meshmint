import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeroSculpt} from '../dist/hero-sculpt.js';

const stroke={id:'gill',shape:'stroke',points:[[-.4,0,0,.32],[.4,0,0,.20]]};
const plan={name:'Localized gill shaping',bounds:{min:[-1,-1,-.5],max:[1,1,.5]},palette:{clay:'#adc4ba'},material:'clay',levels:[52]};
const build=b=>buildHeroSculpt({...plan,brushes:[b]});

test('directed flattening makes a thin surfaced gill without narrowing it across the plane',()=>{
 const round=build(stroke), flat=build({...stroke,flatten:{normal:[0,0,1],ratio:.25}});
 assert.ok(flat.report.bounds.size[2]<round.report.bounds.size[2]*.48);
 assert.ok(Math.abs(flat.report.bounds.size[1]-round.report.bounds.size[1])<.013);
 assert.equal(flat.report.topology.components,1);
 assert.equal(flat.report.topology.boundaryEdges,0);
 assert.equal(flat.report.topology.nonManifoldEdges,0);
 const identity=build({...stroke,flatten:{normal:[0,0,-.2],ratio:1}});
 assert.deepEqual(identity.glb,round.glb);
 console.log('round/thin depth',round.report.bounds.size[2],flat.report.bounds.size[2]);
});
test('an angled gill uses the requested world direction through the thin side',()=>{
 const s={...stroke,points:[[-.4,0,0,.26],[.4,0,0,.26]]};
 const y=build({...s,flatten:{normal:[0,1,0],ratio:.33}});
 const z=build({...s,flatten:{normal:[0,0,1],ratio:.33}});
 assert.ok(y.report.bounds.size[1]<z.report.bounds.size[1]*.37);
 assert.ok(z.report.bounds.size[2]<y.report.bounds.size[2]*.37);
 assert.throws(()=>build({...s,flatten:{normal:[0,0,0],ratio:.4}}),/nonzero direction/);
 assert.throws(()=>build({...s,flatten:{normal:[0,0,1],ratio:0}}),/number from/);
});

test('high-density sculpt decimates to a fixed triangle budget without changing an open-through bore',async()=>{
 const {buildHeroSculptAsync}=await import('../dist/hero-sculpt.js');
 const {validateBytes}=await import('gltf-validator');
 const r={name:'Bored clay study',bounds:{min:[-1,-1,-1],max:[1,1,1]},palette:{clay:'#bdaba0'},material:'clay',
  brushes:[
   {id:'round',shape:'ellipsoid',at:[0,0,0],radii:[.66,.66,.66]},
   {id:'through',shape:'stroke',op:'carve',points:[[0,0,-.94,.12],[0,0,.94,.12]]}
  ]};
 const raw=buildHeroSculpt({...r,levels:[64]});
 const p={...r,levels:[64,32],maxTriangles:7000,decimate:{maxError:.006}};
 assert.throws(()=>buildHeroSculpt(p),/buildHeroSculptAsync/);
 const b=await buildHeroSculptAsync(p);
 assert.ok(raw.report.triangles>25000);
 assert.equal(b.report.level,64);
 assert.equal(b.report.tries[0].retainedTopology,true);
 assert.equal(b.report.tries[0].extractedTriangles,raw.report.triangles);
 assert.ok(b.report.triangles<=7000);
 assert.equal(b.report.topology.boundaryEdges,0);
 assert.equal(b.report.topology.nonManifoldEdges,0);
 function check(bytes){
  const buf=Buffer.from(bytes),len=buf.readUInt32LE(12),g=JSON.parse(buf.subarray(20,20+len)),bin=buf.subarray(28+len);
  const prim=g.meshes[0].primitives[0],v=g.accessors[prim.attributes.POSITION],t=g.accessors[prim.indices];
  const pos=g.bufferViews[v.bufferView].byteOffset,i0=g.bufferViews[t.bufferView].byteOffset;
  const coord=(i,a)=>bin.readFloatLE(pos+12*i+4*a);
  const verts=Array.from({length:v.count},(_,i)=>[0,1,2].map(a=>coord(i,a)));
  const inds=Array.from({length:t.count},(_,i)=>t.componentType===5123?bin.readUInt16LE(i0+2*i):bin.readUInt32LE(i0+4*i));
  const edges=new Set(); let rayCross=0;
  for(let j=0;j<inds.length;j+=3){
   for(let k=0;k<3;k++){const x=inds[j+k],y=inds[j+(k+1)%3];edges.add(Math.min(x,y)+','+Math.max(x,y));}
   const [a,b,c]=inds.slice(j,j+3).map(i=>verts[i]);
   const cx=(.002-a[0]),cy=(.005-a[1]),ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1];
   const det=ux*vy-vx*uy;if(Math.abs(det)<1e-10)continue;
   const u=(cx*vy-cy*vx)/det,w=(ux*cy-uy*cx)/det;
   if(u>=0&&w>=0&&u+w<=1)rayCross++;
  }
  return {euler:v.count-edges.size+inds.length/3,rayCross};
 }
 assert.deepEqual(check(raw.glb),{euler:0,rayCross:0});
 assert.deepEqual(check(b.glb),{euler:0,rayCross:0});
 const {issues}=await validateBytes(b.glb);
 assert.equal(issues.numErrors+issues.numWarnings,0);
 assert.deepEqual((await buildHeroSculptAsync(p)).glb,b.glb);
 console.log('raw-to-reduced triangles and kernel estimate',raw.report.triangles,b.report.triangles,b.report.tries[0].estimatedError);
});

test('high-resolution work is explicit and remains bounded',()=>{
 const recipe={...plan,levels:[18],brushes:[stroke]};
 assert.throws(()=>buildHeroSculpt({...recipe,maxFieldEvaluations:1000}),/needs .* field evaluations/);
 assert.ok(buildHeroSculpt({...recipe,maxFieldEvaluations:30000}).report.triangles>0);
 assert.throws(()=>buildHeroSculpt({...recipe,maxFieldEvaluations:240000001}),/240000000/);
});

test('analytic rim and oriented chisel cuts give a flat stone collar with an open break',()=>{
 const p={...plan,levels:[60],bounds:{min:[-1,-.42,-1],max:[1,.44,1]},brushes:[
  {id:'rim',shape:'ring',at:[0,0,0],innerRadius:.44,outerRadius:.77,height:.24,round:.019}]};
 const ring=buildHeroSculpt(p);
 const broken=buildHeroSculpt({...p,brushes:[...p.brushes,
  {id:'chip',shape:'box',op:'carve',at:[.14,.02,.65],size:[.24,.45,.82],round:.018,rotate:[0,-7,8]}]});
 function geo(asset){
  const b=Buffer.from(asset.glb),l=b.readUInt32LE(12),g=JSON.parse(b.subarray(20,20+l)),d=b.subarray(28+l);
  const a=g.accessors[g.meshes[0].primitives[0].attributes.POSITION],v=g.bufferViews[a.bufferView];
  const t=g.accessors[g.meshes[0].primitives[0].indices],view=g.bufferViews[t.bufferView];
  const pt=Array.from({length:a.count},(_,i)=>[0,4,8].map(k=>d.readFloatLE(v.byteOffset+i*12+k)));
  const indices=Array.from({length:t.count},(_,i)=>t.componentType===5123?d.readUInt16LE(view.byteOffset+i*2):d.readUInt32LE(view.byteOffset+i*4));
  const edges=new Set();for(let i=0;i<indices.length;i+=3)for(let k=0;k<3;k++){
   const j=indices[i+k],h=indices[i+(k+1)%3];edges.add(Math.min(j,h)+','+Math.max(j,h));
  }
  return {pt,euler:pt.length-edges.size+indices.length/3};
 }
 const a=geo(ring),b=geo(broken);
 assert.ok(a.pt.filter(([,,z])=>z>.5).length>150);
 assert.ok(a.pt.filter(([,y])=>Math.abs(y-.12)<.00015).length>500);
 assert.equal(a.euler,0);assert.equal(b.euler,2);
 assert.equal(broken.report.topology.boundaryEdges,0);
 assert.equal(broken.report.topology.nonManifoldEdges,0);
 assert.throws(()=>buildHeroSculpt({...p,brushes:[{...p.brushes[0],round:.2}]}),/Expected a number/);
});
