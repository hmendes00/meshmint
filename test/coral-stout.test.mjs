import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {access,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build,coralGrowth,inspectStaticGeometry} from '../dist/index.js';

const base={id:'reef',material:'clay',sides:8,segments:5,profile:'stout',roots:[
 {id:'west',at:[-.19,.15,0],aim:[-.29,1,.02],length:1.22,radius:.16,bend:-.13,
  forks:[
   {id:'brow',at:.53,length:.61,radius:.89,spread:47,azimuth:170,
    forks:[{id:'buttress',at:.63,length:.40,radius:.87,spread:35,azimuth:90}]},
   {id:'fore',at:.70,length:.46,radius:.85,spread:44,azimuth:75}
  ]},
 {id:'east',at:[.15,.13,-.05],aim:[.22,1,-.32],length:.93,radius:.14,
  forks:[{id:'out',at:.57,length:.64,radius:.89,azimuth:10}]}
]};
const budget=660, shape=c=>({name:'Stout reef',palette:{clay:'#af7772'},parts:c.parts,budget:{triangles:budget}});
const toMap=p=>new Map(p.map(x=>[x.id,x]));

test('stout profile spends triangles on blunt authored masses with no automatic fans',()=>{
 const a=coralGrowth({...base,maxTriangles:budget});
 assert.deepEqual(a.parts.map(p=>p.id),['reef-west','reef-west-brow','reef-west-brow-buttress','reef-west-fore','reef-east','reef-east-out']);
 assert.equal(a.report.triangles,budget);
 assert.ok(a.parts.every(p=>p.faces.some(f=>f.id==='round-tip-0-c')));
 const output=build(shape(a),{strict:true});
 assert.equal(inspectStaticGeometry(output.glb).triangles,budget);
 assert.equal(inspectStaticGeometry(output.glb).degenerateTriangles,0);
 assert.deepEqual(output.glb,build(shape(coralGrowth(base)),{strict:true}).glb);
 const trunk=a.report.branches[0], tip=trunk.points.at(-1)[3];
 assert.ok(Math.abs(tip-.16*.64)<1e-10);
 assert.ok(Math.abs(trunk.points[0][3]-.16*1.44)<1e-10);
 assert.throws(()=>coralGrowth({...base,maxTriangles:budget-1}),/exceeded at reef-east-out/);
});

test('ribs displace actual vertices without altering centerlines or triangle counts',()=>{
 const a=coralGrowth(base), b=coralGrowth({...base,ridges:0});
 assert.deepEqual(a.report.branches,b.report.branches);
 assert.deepEqual(a.brushes,b.brushes);
 assert.deepEqual(a.parts.map(p=>p.faces),b.parts.map(p=>p.faces));
 assert.notDeepEqual(a.parts.map(p=>p.vertices),b.parts.map(p=>p.vertices));
 const planar=coralGrowth({...base,roots:[{...base.roots[0],flare:0}]});
 assert.equal(planar.report.branches[0].points[0][3],.16);
 assert.equal(planar.report.branches[0].points.at(-1)[3],a.report.branches[0].points.at(-1)[3]);
});

test('a named edit affects only its branch and descendants, not siblings or other trunks',()=>{
 const revision=structuredClone(base);
 revision.roots[0].forks[0].flare=.7;
 revision.roots[0].forks[0].bend=-.12;
 const before=coralGrowth(base), after=coralGrowth(revision);
 const p=toMap(before.parts), b=toMap(before.report.branches);
 for(const revised of after.parts){
  if(revised.id.startsWith('reef-west-brow'))assert.notDeepEqual(revised,p.get(revised.id));
  else assert.deepEqual(revised,p.get(revised.id));
 }
 for(const revised of after.report.branches){
  if(revised.id.startsWith('reef-west-brow'))assert.notDeepEqual(revised,b.get(revised.id));
  else assert.deepEqual(revised,b.get(revised.id));
 }
 const reordered=coralGrowth({...base,seed:905,roots:[...base.roots].reverse()});
 const reorderedParts=toMap(reordered.parts);
 for(const part of before.parts)assert.deepEqual(part,reorderedParts.get(part.id));
});

test('new ridge and flare controls fail closed on invalid input',()=>{
 for(const ridges of [NaN,null,-.01,.241,'some'])assert.throws(()=>coralGrowth({...base,ridges}),/^Error: ridges:/);
 for(const flare of [NaN,null,-.01,.801,'some']){
  assert.throws(()=>coralGrowth({...base,roots:[{...base.roots[0],flare}]}),/reef-west\.flare:/);
  assert.throws(()=>coralGrowth({...base,roots:[{...base.roots[0],forks:[{...base.roots[0].forks[0],flare}]}]}),/reef-west-brow\.flare:/);
 }
 assert.throws(()=>coralGrowth({...base,profile:undefined}),/reef-west-brow\.radius/);
});

test('stout ships through normal JSON form CLI and budget rejects before creating output',async()=>{
 const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
 const tmp=await mkdtemp(join(tmpdir(),'stout-form-')),input=join(tmp,'plan.json'),out=join(tmp,'asset');
 try{
  const source={name:'Stout reef',palette:{clay:'#af7772'},budget:{triangles:budget},forms:[{kind:'coral-growth',options:base}]};
  await writeFile(input,JSON.stringify({...source,forms:[{...source.forms[0],options:{...base,maxTriangles:budget-1}}]}));
  const invalid=spawnSync(process.execPath,[cli,'form-build',input,out],{encoding:'utf8'});
  assert.equal(invalid.status,1);assert.match(invalid.stderr,/reef-east-out/);await assert.rejects(access(out),{code:'ENOENT'});
  await writeFile(input,JSON.stringify(source));
  const result=spawnSync(process.execPath,[cli,'form-build',input,out],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const glb=await readFile(join(out,'model.glb')),recipe=JSON.parse(await readFile(join(out,'recipe.json'),'utf8'));
  assert.equal(inspectStaticGeometry(glb).triangles,budget);
  assert.deepEqual(new Uint8Array(glb),build(recipe,{strict:true}).glb);
 }finally{await rm(tmp,{recursive:true,force:true});}
});

test('curl bends a selected fork out of plane, keeps its attachment and untouched branches exact',()=>{
 const next=structuredClone(base);
 next.roots[0].forks[0].forks[0].curl=.44;
 const a=coralGrowth(base), b=coralGrowth(next);
 const id='reef-west-brow-buttress';
 const i=a.report.branches.findIndex(x=>x.id===id);
 assert.deepEqual(a.report.branches[i].points[0],b.report.branches[i].points[0]);
 assert.notDeepEqual(a.report.branches[i].points.at(-1),b.report.branches[i].points.at(-1));
 const end=a.report.branches[i].points.at(-1);
 const newEnd=b.report.branches[i].points.at(-1);
 const parent=a.report.branches.find(x=>x.id==='reef-west-brow');
 assert.ok(Math.hypot(...end.slice(0,3).map((x,j)=>x-newEnd[j]))>.05);
 assert.ok(parent);
 assert.deepEqual(a.parts.filter(x=>x.id!==id),b.parts.filter(x=>x.id!==id));
 const zero=structuredClone(next);zero.roots[0].forks[0].forks[0].curl=0;
 assert.deepEqual(coralGrowth(base),coralGrowth(zero));
 next.roots[0].forks[0].forks[0].curl=.7;
 assert.throws(()=>coralGrowth(next),/reef-west-brow-buttress.curl/);
});
