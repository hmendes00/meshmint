import assert from 'node:assert/strict';
import {test} from 'node:test';
import {authorComplexRig} from '../dist/complex-rig.js';
import {compileAsync} from '../dist/compile-async.js';
import {posed} from '../dist/animation.js';
import {link} from '../dist/skin.js';

const P=(id,parts,at=[0,0,0],rotate=[0,0,0])=>({id,parts,at,rotate});
const Box=(id,size,at=[0,0,0])=>({id,shape:'box',size,at,material:'iron'});
const base={name:'Rig test',palette:{iron:'#635a59'},parts:[
 P('pelvis',[P('arm',[P('elbow',[P('hand',[Box('hand-mesh',[.08,.09,.07])],[.44,0,0])],[.48,0,0])],[0,0,0],[12,-14,-8])]),
 P('handle',[Box('handle-mesh',[.12,.07,.1])],[.56,.18,.08]),
 ],clips:[{name:'hold',duration:1,tracks:[
 {node:'pelvis',turn:[[0,0,0,0],[.5,22,-16,34],[1,0,0,0]],move:[[0,0,0,0],[.5,.06,-.07,.04],[1,0,0,0]]},
 {node:'elbow',turn:[[0,0,6,-12],[1,0,6,-12]]},
 ]},{name:'idle',duration:1,loop:true,tracks:[{node:'pelvis',move:[[0,0,0,0]]}]}]};
const reach={upper:'arm',lower:'elbow',end:'hand',target:[[0,.56,.18,.08],[1,.56,.18,.08]]};
const fresh=(chain,extras={})=>({clip:'hold',chains:[chain],...extras});
async function scene(r,name,t){
 const s=await compileAsync(r);return posed(s,s.clips.find(c=>c.name===name),t);
}
function marker(s,id,m=[0,0,0]){
 let world;const walk=(i,p)=>{const n=s.nodes[i],w=link(n,p);if(n.name===id)world=w;n.children.forEach(j=>walk(j,w));};
 for(const i of s.roots)walk(i,v=>v);
 assert.ok(world,'marker '+id);
 return world(m);
}
const distance=(a,b)=>Math.hypot(...b.map((x,i)=>x-a[i]));
test('01 bake a spatial reach through the moved, rotated ancestor of a rigid arm',async()=>{
 const before=await scene(base,'hold',.5), goal=[.56,.18,.08],miss=distance(marker(before,'hand'),goal);
 const {recipe,report}=await authorComplexRig(base,fresh(reach));
 const after=distance(marker(await scene(recipe,'hold',.5),'hand'),goal);
 assert.ok(miss>.2);assert.ok(after<2e-6);
 assert.deepEqual(report.controlledTracks,['arm','elbow']);assert.deepEqual(recipe.clips[1],base.clips[1]);
 assert.deepEqual(recipe.clips[0].tracks[0],base.clips[0].tracks[0]);
 console.log('01 before / after world reach error, m',miss,after);
});
test('02 explicit 3D pole repositions elbow without disturbing the hand',async()=>{
 const high={...reach,pole:[[0,.12,.19,.65]]};
 const low={...reach,pole:[[0,.12,.19,-.65]]};
 const t=.5,ambient=await authorComplexRig(base,fresh(reach));
 const a=await scene((await authorComplexRig(base,fresh(high))).recipe,'hold',t);
 const b=await scene((await authorComplexRig(base,fresh(low))).recipe,'hold',t);
 const direct=await scene(ambient.recipe,'hold',t);
 const separation=distance(marker(a,'elbow'),marker(b,'elbow'));
 assert.ok(separation>.60);
 assert.ok(distance(marker(a,'hand'),marker(b,'hand'))<2e-6);
 assert.ok(distance(marker(a,'elbow'),marker(direct,'elbow'))>.15);
 await assert.rejects(authorComplexRig(base,fresh({...reach,pole:reach.target})),/pole lies on the reach axis/);
 console.log('02 opposing poles move elbow by m',separation);
});
test('03 target in a moving mechanism’s coordinate space, not a frozen world point',async()=>{
 const animated=structuredClone(base);
 animated.clips[0].tracks.push({node:'handle',move:[[0,0,0,0],[.4,.17,.17,.1],[1,0,0,0]],turn:[[0,0,0,0],[.4,12,-24,83],[1,0,0,0]]});
 const off=[.06,0,0], s0=await scene(animated,'hold',0), t=.4;
 const fixed={...reach,target:[[0,...marker(s0,'handle',off)]]};
 const follows={...reach,targetNode:'handle',target:[[0,...off]]};
 const before=await scene((await authorComplexRig(animated,fresh(fixed))).recipe,'hold',t);
 const after=await scene((await authorComplexRig(animated,fresh(follows))).recipe,'hold',t);
 const miss=s=>distance(marker(s,'hand'),marker(s,'handle',off));
 assert.ok(miss(before)>.15);assert.ok(miss(after)<2e-6);
 console.log('03 frozen then moving-prop grip error, m',miss(before),miss(after));
});
test('04 lock both grip point and wrist orientation, not just the wrist pivot',async()=>{
 const animated=structuredClone(base);
 animated.clips[0].tracks.push({node:'handle',move:[[0,0,0,0],[.5,.14,.1,.06],[1,0,0,0]],turn:[[0,0,0,0],[.5,10,25,55],[1,0,0,0]]});
 const chain={...reach,targetNode:'handle',target:[[0,.02,0,0]]};
 const twist=[.065,0,0], t=.5;
 const before=await scene((await authorComplexRig(animated,fresh(chain))).recipe,'hold',t);
 const after=await scene((await authorComplexRig(animated,fresh({...chain,orient:[[0,0,0,0,1]],endOffset:twist}))).recipe,'hold',t);
 const miss=s=>distance(marker(s,'hand',twist),marker(s,'handle',[.02,0,0]));
 const wristZ=s=>marker(s,'hand',[.065,0,.1]);
 assert.ok(miss(before)>.06);assert.ok(miss(after)<2e-6);
 assert.ok(distance(wristZ(after),marker(after,'handle',[.02,0,.1]))<2e-6);
 console.log('04 pivot-only then oriented contact offset error, m',miss(before),miss(after));
});
test('05 hold then blend back to FK, retaining the original release gesture',async()=>{
 const always=await authorComplexRig(base,fresh(reach));
 const handoff=await authorComplexRig(base,fresh({...reach,weight:[[0,1],[.5,1],[.85,0]]}));
 const t=.85, orig=marker(await scene(base,'hold',t),'hand');
 const oldMiss=distance(marker(await scene(always.recipe,'hold',t),'hand'),orig);
 const newMiss=distance(marker(await scene(handoff.recipe,'hold',t),'hand'),orig);
 const mid=marker(await scene(handoff.recipe,'hold',.7),'hand');
 const halfFK=marker(await scene(base,'hold',.7),'hand');
 const halfIK=marker(await scene(always.recipe,'hold',.7),'hand');
 assert.ok(oldMiss>.30);assert.ok(newMiss<2e-6);
 assert.ok(distance(halfFK,mid)>.025&&distance(halfIK,mid)>.025);
 assert.ok(distance(marker(await scene(handoff.recipe,'hold',.5),'hand'),[.56,.18,.08])<2e-6);
 console.log('05 handoff gesture drift, always-on vs blended, m',oldMiss,newMiss);
});
test('06 secondary chain follows the primary hand’s driven socket regardless of declaration order',async()=>{
 const linked=structuredClone(base);
 linked.parts.push(P('arm2',[P('elbow2',[P('hand2',[Box('hand2-mesh',[.07,.08,.06])],[.46,0,0])],[.48,0,0])],[0,-.18,.1]));
 linked.parts[0].parts[0].parts[0].parts[0].parts.push({id:'grip-socket',socket:'grip',at:[0,-.13,.08]});
 const c2={upper:'arm2',lower:'elbow2',end:'hand2',targetNode:'grip-socket',target:[[0,0,0,0]],pole:[[0,0,-.4,-.2]]};
 const t=.5, unaided=await scene(linked,'hold',t), freeMiss=distance(marker(unaided,'hand2'),marker(unaided,'grip-socket'));
 const {recipe,report}=await authorComplexRig(linked,{clip:'hold',chains:[c2,{...reach,orient:[[0,0,0,0,1]]}]});
 assert.deepEqual(report.solveOrder,['hand','hand2']);
 const s=await scene(recipe,'hold',t), miss=distance(marker(s,'hand2'),marker(s,'grip-socket'));
 assert.ok(freeMiss>.1);assert.ok(miss<2e-6);
 await assert.rejects(authorComplexRig(linked,{clip:'hold',chains:[c2,{...reach,targetNode:'hand2'}]}),/dependency cycle.*hand/);
 console.log('06 following socket before / after error, m',freeMiss,miss);
});
test('07 adapt samples to exported subframe grip drift instead of checking only keyed poses',async()=>{
 const animated=structuredClone(base);
 animated.clips[0].tracks.push({node:'handle',turn:[[0,0,0,-54],[.4,38,-4,80],[1,0,0,-54]]});
 const chain={...reach,targetNode:'handle',target:[[0,.20,0,0]],pole:[[0,-.10,.5,.6]],orient:[[0,0,0,0,1]],endOffset:[.06,0,0]};
 const fixed=await authorComplexRig(animated,fresh(chain,{rate:4,maxContactError:.2,maxOrientationError:180}));
 const a=await compileAsync(fixed.recipe);
 const adaptive=await authorComplexRig(animated,fresh(chain,{rate:4,maxContactError:.0005,maxOrientationError:.05}));
 const b=await compileAsync(adaptive.recipe);
 const max=(s)=>Math.max(...Array.from({length:1001},(_,i)=>{
  const x=posed(s,s.clips.find(c=>c.name==='hold'),i/1000);
  return distance(marker(x,'hand',[.06,0,0]),marker(x,'handle',[.20,0,0]));
 }));
 assert.ok(max(a)>.005);assert.ok(max(b)<.0006);
 assert.ok(adaptive.report.refinementPasses>0);assert.ok(adaptive.report.samples<256);
 console.log('07 1,001-pose baseline/adaptive maximum, m; key counts',max(a),max(b),fixed.report.samples,adaptive.report.samples);
});
test('08 stabilize an elbow guard’s roll in the authored bend plane',async()=>{
 const target=[.50,.3,.35], pole=[.12,.14,-.72], c={...reach,target:[[0,...target]],pole:[[0,...pole]]};
 const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x],
 minus=(a,b)=>a.map((x,i)=>x-b[i]), unit=v=>v.map(x=>x/Math.hypot(...v));
 const t=.5;
 const a=await scene((await authorComplexRig(base,fresh(c))).recipe,'hold',t);
 const b=await scene((await authorComplexRig(base,fresh({...c,bendPlaneNormal:{upper:[0,0,1],lower:[0,0,1]}}))).recipe,'hold',t);
 const expect=s=>{const p=marker(s,'arm');return unit(cross(minus(target,p),minus(pole,p)));};
 const score=(s,n)=>distance(unit(minus(marker(s,n,[0,0,1]),marker(s,n))),expect(s));
 assert.ok(score(a,'arm')>.1);
 assert.ok(score(b,'arm')<2e-6&&score(b,'elbow')<2e-6);
 assert.ok(distance(marker(a,'hand'),marker(b,'hand'))<2e-6);
 await assert.rejects(authorComplexRig(base,fresh({...c,bendPlaneNormal:{lower:[1,0,0]}})),/parallel to a local bone axis/);
 console.log('08 upper guard normal error, free vs bend-plane',score(a,'arm'),score(b,'arm'));
});
test('a recurring interaction can explicitly release and re-grab with the same arm',async()=>{
 const repeated={...reach,weight:[[0,0],[.2,1],[.36,1],[.48,0],[.62,0],[.72,1],[.86,1],[1,0]]};
 const {recipe}=await authorComplexRig(base,fresh(repeated));
 const compiled=await compileAsync(recipe), orig=await compileAsync(base), goal=[.56,.18,.08];
 const at=(s,t)=>marker(posed(s,s.clips[0],t),'hand');
 for(const t of [.2,.28,.36,.72,.79,.86])assert.ok(distance(at(compiled,t),goal)<.001);
 for(const t of [0,.48,.55,.62,1])assert.ok(distance(at(compiled,t),at(orig,t))<.001);
});
test('no locked samples yields null evidence; it never invents a contact guarantee',async()=>{
 const {report}=await authorComplexRig(base,fresh({...reach,weight:[[0,.4]]}));
 assert.equal(report.reaches[0].checked,0);
 assert.equal(report.reaches[0].maxSampleError,null);
});
