import test from 'node:test';
import assert from 'node:assert/strict';
import {coralGrowth} from '../dist/coral-growth.js';
import {build} from '../dist/index.js';
import {buildHeroSculptAsync} from '../dist/hero-sculpt.js';
import {inspectStaticGeometry} from '../dist/mesh-clearance.js';

const base={
 id:'reef',material:'stone',seed:148,segments:6,sides:7,
 roots:[{id:'stem',at:[-.47,.05,.15],aim:[-.15,1,.10],length:1.24,radius:.16,tip:.23,
    forks:[{id:'arm',at:.46,length:.72,radius:.68,spread:53,azimuth:180,tip:.16,
     forks:[{id:'fin',at:.53,length:.61,radius:.56,azimuth:24}]}],sprigs:{count:3,from:.52,to:.88,azimuth:12}},
   {id:'finger',at:[.32,.04,-.06],aim:[.22,1,.04],length:.56,radius:.089,tip:.27, bend:-.13}],
};
const recipe=x=>({name:'Reef',palette:{stone:'#af7772'},parts:x.parts,budget:{triangles:1000}});
const exportIt=x=>build(recipe(x),{strict:true});
test('seeded coral trees produce identical exported GLBs and predictable triangle costs',()=>{
 const a=coralGrowth(base),b=coralGrowth(base);
 const first=exportIt(a),second=exportIt(b);
 assert.deepEqual(first.glb,second.glb);
 assert.equal(first.report.triangles,a.report.triangles);
 assert.equal(a.report.branches.length,7);
 assert.equal(a.report.triangles,7*(2*7*6+2*(7-2)));
 assert.equal(inspectStaticGeometry(first.glb).degenerateTriangles,0);
 assert.equal(first.report.parts.length,7);
});
test('moving parent drags every nested centerline and preserves an unrelated root',()=>{
 const a=coralGrowth(base), moved=structuredClone(base);
 moved.roots[0].at[0]+=.7; const b=coralGrowth(moved);
 for(const child of b.report.branches){
  const orig=a.report.branches.find(x=>x.id===child.id);
  if(child.id==='reef-finger'){assert.deepEqual(child,orig);continue;}
  for(let i=0;i<child.points.length;i++){
   assert.ok(Math.abs(child.points[i][0]-orig.points[i][0]-.7)<1e-10);
   assert.deepEqual(child.points[i].slice(1),orig.points[i].slice(1));
  }
 }
});
test('all fork stems sit on the sampled parent sweep and taper independently',()=>{
 const a=coralGrowth(base), branches=new Map(a.report.branches.map(b=>[b.id,b]));
 for(const b of a.report.branches){
  if(!b.parent)continue;
  const p=branches.get(b.parent),i=b.at*(p.points.length-1),j=Math.floor(i);
  const v=p.points[j].map((x,k)=>x+(p.points[j+1][k]-x)*(i-j));
  assert.deepEqual(v.slice(0,3),b.points[0].slice(0,3));
  assert.ok(b.points[0][3]<v[3]&&b.points.at(-1)[3]<b.points[0][3]);
 }
 const [a90,b270]=[90,270].map(azimuth=>coralGrowth({id:'turn',material:'stone',
  roots:[{id:'stem',at:[0,0,0],aim:[0,1,0],length:1,radius:.2,bend:0,
   forks:[{id:'fork',at:.4,length:.6,radius:.6,spread:45,azimuth}]}]}));
 assert.ok(a90.report.branches[1].points.at(-1)[2]>.3);
 assert.ok(b270.report.branches[1].points.at(-1)[2]<-.3);
});
test('seed only changes generated sprigs; no whole-asset reshuffle',()=>{
 const a=coralGrowth(base),b=coralGrowth({...base,seed:77});
 for(let i=0;i<a.parts.length;i++)
  if(a.parts[i].id.includes('-sprig'))assert.notDeepEqual(a.parts[i],b.parts[i]);
  else assert.deepEqual(a.parts[i],b.parts[i]);
});
test('bad branch fields and over-budget requests fail early',()=>{
 assert.throws(()=>coralGrowth({...base,maxTriangles:100}),/maxTriangles/);
 assert.throws(()=>coralGrowth({...base,roots:[{...base.roots[0],aim:[0,0,0]}]}),/direction cannot be zero/);
 assert.throws(()=>coralGrowth({...base,roots:[{...base.roots[0],forks:[{id:'a',at:1,length:.5,radius:.6}]}]}),/\.at:/);
});
test('the same branch plan can be fused as one optional HeroSculpt connected surface',async()=>{
 const c=coralGrowth({id:'fused',material:'stone',segments:4,
  roots:[{id:'stem',at:[0,0,0],aim:[0,1,0],length:1,radius:.19,bend:.03,tip:.3,
   forks:[{id:'fork',at:.53,length:.56,radius:.70,spread:53,azimuth:180,tip:.34}]}]});
 const detail=await buildHeroSculptAsync({name:'Fused reef',material:'stone',palette:{stone:'#af7772'},
  bounds:{min:[-.8,-.3,-.4],max:[.5,1.3,.4]},brushes:c.brushes,levels:[40],
  maxTriangles:2400,decimate:{maxError:.008}});
 assert.equal(detail.report.topology.components,1);
 assert.ok(detail.report.triangles<=2400);
});
test('staghorn adds seeded rounded fans, remains within the exact export budget, and preserves explicit geometry centerlines',()=>{
 const a=coralGrowth({...base,profile:'staghorn'}),b=coralGrowth({...base,profile:'staghorn'});
 const old=coralGrowth(base),leg=coralGrowth({...base,profile:'staghorn',seed:771});
 const result=build({...recipe(a),budget:{triangles:3000}},{strict:true});
 assert.deepEqual(result.glb,build({...recipe(b),budget:{triangles:3000}},{strict:true}).glb);
 assert.equal(result.report.triangles,a.report.triangles);
 assert.equal(inspectStaticGeometry(result.glb).degenerateTriangles,0);
 const fans=a.report.branches.filter(x=>/-fan\d$/.test(x.id));
 assert.ok(fans.length>=9&&fans.some(x=>x.id==='reef-finger-fan3'));
 assert.ok(a.report.branches.filter(x=>x.parent==='reef-stem'&&!/-fan\d$/.test(x.id)).length===old.report.branches.filter(x=>x.parent==='reef-stem').length);
 assert.deepEqual(a.report.branches.find(x=>x.id==='reef-finger').points,
  old.report.branches.find(x=>x.id==='reef-finger').points);
 assert.notDeepEqual(a.report.branches.find(x=>x.id==='reef-finger-fan1').points,
  leg.report.branches.find(x=>x.id==='reef-finger-fan1').points);
 assert.ok(!a.parts[0].faces.some(x=>x.id==='tip-cap'));
 assert.ok(a.parts[0].faces.some(x=>x.id==='round-tip-0-c'));
});
test('staghorn spends only spare triangle capacity on optional fans',()=>{
 const authored=coralGrowth(base),unit=2*7*6+7-2+3*7;
 const compact=coralGrowth({...base,profile:'staghorn',maxTriangles:8*unit});
 assert.deepEqual(compact.report.branches.slice(0,7).map(b=>b.id),authored.report.branches.map(b=>b.id));
 assert.equal(compact.report.triangles,8*unit);
 assert.equal(compact.report.branches.filter(x=>/-fan\d$/.test(x.id)).length,1);
 assert.throws(()=>coralGrowth({...base,profile:'staghorn',maxTriangles:7*unit-1}),/maxTriangles/);
 assert.throws(()=>coralGrowth({...base,profile:'unicorn'}),/staghorn/);
});
