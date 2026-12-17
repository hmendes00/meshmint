import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildHeroSculpt} from '../dist/hero-sculpt.js';
import {validateBytes} from 'gltf-validator';

const sphere=(id,at,r=.55,opts={})=>({id,shape:'ellipsoid',at,radii:[r,r,r],...opts});
const path=(id,points,opts={})=>({id,shape:'stroke',points,...opts});
const plan=(brushes,opts={})=>({name:'Sculpt fixture',bounds:{min:[-1.4,-1.4,-1.4],max:[1.4,1.4,1.4]},material:'stone',
 palette:{stone:'#62848a',patina:'#a79251'},brushes,levels:[40],...opts});
function unpack(b){
 const view=new DataView(b.buffer,b.byteOffset,b.byteLength),jsonSize=view.getUint32(12,true);
 const json=JSON.parse(new TextDecoder().decode(b.subarray(20,20+jsonSize)));
 const read=i=>{
   const a=json.accessors[i],v=json.bufferViews[a.bufferView],offset=28+jsonSize+(v.byteOffset??0)+(a.byteOffset??0);
   const nc=a.type==='VEC3'?3:1,width=a.componentType===5123?2:4;
   return Array.from({length:a.count*nc},(_,k)=>{
    const p=offset+k*width;
    return a.componentType===5126?view.getFloat32(p,true):a.componentType===5123?view.getUint16(p,true):view.getUint32(p,true);
   });
 };
 const primitives=json.meshes[0].primitives;
 const vec=i=>{const flat=read(i);return Array.from({length:flat.length/3},(_,j)=>flat.slice(3*j,3*j+3));};
 return {json,positions:vec(primitives[0].attributes.POSITION),normals:vec(primitives[0].attributes.NORMAL),
  triangles:primitives.flatMap(p=>read(p.indices))};
}
// An independent ray/triangle crossing oracle over the exported GLB, not the builder's field.
function fronts(m,x,y){
 const hits=[];
 for(let i=0;i<m.triangles.length;i+=3){
   const [a,b,c]=m.triangles.slice(i,i+3).map(j=>m.positions[j]);
   const [ux,uy,uz]=b.map((v,k)=>v-a[k]),[vx,vy,vz]=c.map((v,k)=>v-a[k]);
   const det=ux*vy-uy*vx;
   if(Math.abs(det)<1e-14)continue;
   const u=((x-a[0])*vy-(y-a[1])*vx)/det,v=(ux*(y-a[1])-uy*(x-a[0]))/det;
   if(u>=-1e-9&&v>=-1e-9&&u+v<=1+1e-9)hits.push(a[2]+u*uz+v*vz);
 }
 return hits.sort((a,b)=>b-a);
}
const show=(t,obj)=>t.diagnostic(JSON.stringify(obj));
test('iteration 1: smooth welding closes a deliberately separated clay seam',t=>{
 const inputs=[sphere('a',[-.41,0,0],.35),sphere('b',[.41,0,0],.35)];
 const sharp=buildHeroSculpt(plan(inputs)),smooth=buildHeroSculpt(plan([inputs[0],{...inputs[1],blend:.38}]));
 assert.equal(sharp.report.topology.components,2);
 assert.equal(smooth.report.topology.components,1);
 assert.equal(fronts(unpack(sharp.glb),.01,.01).length,0);
 const bridge=fronts(unpack(smooth.glb),.01,.01)[0];
 assert.ok(bridge>.09);
 show(t,{sharpComponents:2,smoothComponents:1,bridgeDepth:bridge});
});

test('iteration 2: a pressure stroke tapers continuously instead of keeping a uniform tube radius',t=>{
 const points=[[-.66,0,0,.27],[0,0,0,.19],[.69,.05,-.03,.083]];
 const fixed=unpack(buildHeroSculpt(plan([path('stroke',points.map(p=>[...p.slice(0,3),.19]))])).glb);
 const variable=unpack(buildHeroSculpt(plan([path('stroke',points)])).glb);
 const width=m=>[fronts(m,-.5,.01)[0],fronts(m,.5,.04)[0]];
 const [F,G]=[width(fixed),width(variable)];
 assert.ok(Math.abs(F[0]-F[1])<.04);
 assert.ok(G[0]-G[1]>.12&&G[1]>.06);
 show(t,{fixedZ:F,pressureZ:G});
});

test('iteration 3: carve a through-hole that changes topology, not just shading',t=>{
 const a=sphere('head',[0,0,0],.66),groove=path('hole',[[0,0,-.8,.16],[0,0,.8,.16]],{op:'carve',blend:.04});
 const solid=unpack(buildHeroSculpt(plan([a])).glb), hollow=buildHeroSculpt(plan([a,groove])), baked=unpack(hollow.glb);
 assert.ok(fronts(solid,.01,.01).length>=2);
 assert.equal(fronts(baked,.01,.01).length,0);
 assert.ok(fronts(baked,.3,.01).length>=2);
 assert.equal(hollow.report.topology.boundaryEdges,0);
 show(t,{blockedBefore:fronts(solid,.01,.01),openAfter:fronts(baked,.01,.01)});
});

test('iteration 4: a mirrored cheek edit reaches both sides without copying brush inputs',t=>{
 const a=sphere('head',[0,0,0],.54),cheek=sphere('cheek',[.32,.02,.28],.28,{blend:.13});
 const unmirrored=unpack(buildHeroSculpt(plan([a,cheek])).glb);
 const mirrored=unpack(buildHeroSculpt(plan([a,{...cheek,mirror:'x'}])).glb);
 const depth=m=>[-.36,.36].map(x=>fronts(m,x,.018)[0]);
 const u=depth(unmirrored),m=depth(mirrored);
 assert.ok(u[1]-u[0]>.1);
 assert.ok(Math.abs(m[1]-m[0])<.01&&Math.abs(m[1]-u[1])<.01);
 show(t,{oneBrush:u,mirrored:m});
});

test('iteration 5: a soft local mask confines the carving while preserving protected rear geometry',t=>{
 const a=sphere('head',[0,0,0],.66);
 const b=path('score',[[0,0,-.8,.19],[0,0,.8,.19]],{op:'carve',blend:.04});
 const mask={at:[0,0,.58],radii:[.31,.33,.47],fade:.085};
 const base=unpack(buildHeroSculpt(plan([a])).glb),global=unpack(buildHeroSculpt(plan([a,b])).glb);
 const local=unpack(buildHeroSculpt(plan([a,{...b,mask}])).glb);
 const protectedPoints=m=>m.positions.filter(p=>p[2]<-.12).map(p=>p.join(',')).sort();
 assert.deepEqual(protectedPoints(base),protectedPoints(local));
 assert.notDeepEqual(protectedPoints(base),protectedPoints(global));
 assert.ok(fronts(base,.01,.01)[0]-fronts(local,.01,.01)[0]>.3);
 show(t,{exactProtectedVertices:protectedPoints(local).length,maskedCutHeadDepth:fronts(local,.01,.01)[0]});
});

test('iteration 6: finish assignments remain independent of exact sculpt positions and normals',t=>{
 const p=plan([sphere('head',[0,0,0],.65)]);
 const base=unpack(buildHeroSculpt(p).glb);
 const finished=buildHeroSculpt({...p,finish:[{id:'rust',material:'patina',at:[.4,0,.46],radii:[.4,.3,.26],mirror:'x'}]});
 const a=unpack(finished.glb);
 assert.deepEqual(a.positions,base.positions);
 assert.deepEqual(a.normals,base.normals);
 assert.equal(finished.report.primitives,2);
 assert.ok(finished.report.materials.patina>25);
 assert.equal(finished.report.materials.patina+finished.report.materials.stone,finished.report.triangles);
 show(t,{unchangedVertices:a.positions.length,trianglesPerMaterial:finished.report.materials});
});

test('iteration 7: welded extraction and field normals survive independent GLB checks',async t=>{
 const p=plan([sphere('head',[0,0,0],.661)],{levels:[28]});
 const a=buildHeroSculpt(p),d=unpack(a.glb);
 assert.deepEqual(buildHeroSculpt(p).glb,a.glb);
 const {issues}=await validateBytes(a.glb,{maxIssues:20});
 assert.equal(issues.numErrors+issues.numWarnings,0);
 let maxAngle=0,signedVolume=0;
 const edges=new Map();
 for(let i=0;i<d.positions.length;i++){
   const pos=d.positions[i],norm=d.normals[i];
   assert.ok(Math.abs(Math.hypot(...norm)-1)<1e-6);
   const dotp=pos.reduce((sum,x,k)=>sum+x*norm[k],0)/Math.hypot(...pos);
   maxAngle=Math.max(maxAngle,Math.acos(Math.min(1,dotp))*180/Math.PI);
 }
 for(let i=0;i<d.triangles.length;i+=3){
   const ix=d.triangles.slice(i,i+3);
   for(let j=0;j<3;j++){
    const from=ix[j],to=ix[(j+1)%3],key=[Math.min(from,to),Math.max(from,to)].join(',');
    const count=edges.get(key)??[0,0];
    count[from<to?0:1]++;edges.set(key,count);
   }
   const [A,B,C]=ix.map(j=>d.positions[j]);
   signedVolume+=(A[0]*(B[1]*C[2]-B[2]*C[1])+A[1]*(B[2]*C[0]-B[0]*C[2])+A[2]*(B[0]*C[1]-B[1]*C[0]))/6;
 }
 for(const count of edges.values())assert.deepEqual(count,[1,1]);
 assert.ok(maxAngle<.35);
 assert.ok(Math.abs(signedVolume-4/3*Math.PI*.661**3)<.025);
 show(t,{maxAngleDeg:maxAngle,signedVolume,analyticSphereVolume:4/3*Math.PI*.661**3,orientedEdges:edges.size});
});

test('iteration 8: explicit budget tiers find a viable bake without silently exceeding cost',t=>{
 const b=[sphere('head',[0,0,0],.66)];
 assert.throws(()=>buildHeroSculpt(plan(b,{levels:[54],maxTriangles:2600})),/No nonempty level meets 2600 triangles/);
 const {report}=buildHeroSculpt(plan(b,{levels:[54,36,20],maxTriangles:2600}));
 assert.ok(report.tries[0].triangles>2600);
 assert.ok(report.triangles<=2600);
 assert.equal(report.level,20);
 show(t,{levels:report.tries,budget:2600});
});

test('reject clipping, ambiguous input and unbounded efforts',()=>{
 const b=sphere('head',[0,0,0],.61);
 assert.throws(()=>buildHeroSculpt(plan([b],{bounds:{min:[-.4,-1,-1],max:[1,1,1]}})),/Surface touches the working box/);
 assert.throws(()=>buildHeroSculpt(plan([b,b])),/Brush names must be unique/);
 assert.throws(()=>buildHeroSculpt(plan([b],{levels:[24,36]})),/strictly decreasing/);
 assert.throws(()=>buildHeroSculpt(plan([b],{finish:[{id:'x',material:'missing',at:[0,0,0],radii:[1,1,1]}]})),/Unknown palette key/);
 assert.throws(()=>buildHeroSculpt(plan(Array.from({length:38},(_,i)=>({...b,id:'copy'+i})),{levels:[96]})),/exceeds 30 million/);
});
test('every brush reports whether it changes the extracted surface',()=>{
 const brushes=[sphere('body',[0,0,0],.6),sphere('cheek',[.45,0,.3],.2,{blend:.05}),
  // speck sits at the center of a level-30 grid cell (spacing 2.8/31 m), so no sample lands inside it.
  sphere('buried',[0,0,0],.2),sphere('speck',[.9935,.9935,.9935],.012),sphere('hollow',[0,0,0],.1,{op:'carve'})];
 const r=buildHeroSculpt(plan(brushes,{levels:[30]}));
 const status=Object.fromEntries(r.report.brushes.map(b=>[b.id,b.status]));
 assert.deepEqual(status,{body:'visible',cheek:'visible',buried:'no-effect',speck:'no-effect',hollow:'visible'});
 assert.deepEqual(r.report.warnings.map(w=>[w.code,w.brush,w.path]),[['SCULPT_NO_EFFECT','buried','$.brushes.2'],['SCULPT_NO_EFFECT','speck','$.brushes.3']]);
 assert.match(r.report.warnings[1].message,/grid spacing/);
 // Ground truth: removing a no-effect brush leaves the GLB byte-identical; removing a visible one does not.
 const without=id=>buildHeroSculpt(plan(brushes.filter(b=>b.id!==id),{levels:[30]})).glb;
 assert.deepEqual(without('buried'),r.glb);
 assert.deepEqual(without('speck'),r.glb);
 assert.notDeepEqual(without('cheek'),r.glb);
 assert.notDeepEqual(without('hollow'),r.glb);
});
test('a level over the work limit falls back to the next level instead of failing',()=>{
 const brushes=[sphere('body',[0,0,0],.6)];
 const r=buildHeroSculpt(plan(brushes,{levels:[90,24],maxFieldEvaluations:100000}));
 assert.equal(r.report.level,24);
 assert.equal(r.report.tries[0].skipped,'work-limit');
 assert.ok(r.report.tries[0].fieldEvaluations>100000);
 assert.deepEqual(r.report.warnings.map(w=>[w.code,w.path]),[['SCULPT_LEVEL_FALLBACK','$.levels']]);
 assert.match(r.report.warnings[0].message,/level 24, not 90: finer levels failed \(90 \(work-limit\)\)/);
 assert.deepEqual(buildHeroSculpt(plan(brushes,{levels:[24],maxFieldEvaluations:100000})).report.warnings,[]);
 assert.deepEqual(r.glb,buildHeroSculpt(plan(brushes,{levels:[24],maxFieldEvaluations:100000})).glb);
 assert.throws(()=>buildHeroSculpt(plan(brushes,{levels:[90,80],maxFieldEvaluations:100000})),/Level 80 needs .* field evaluations/);
});
