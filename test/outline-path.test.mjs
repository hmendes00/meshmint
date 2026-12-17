import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build,outlinePath} from '../dist/index.js';
import {compile} from '../dist/compile.js';
import validator from 'gltf-validator';
const loop='M -3 -2 L 3 -2 Q 4 0 3 2 C 1 3 -1 4 -3 2 Z';
const hole='M -.8 -.6 Q 0 -1 .8 -.6 Q 1.2 0 .8 .6 Q 0 1 -.8 .6 Q -1.2 0 -.8 -.6 Z';
const fixture={name:'Fracture frame',palette:{stone:'#4d5b8b'},parts:[
 {id:'rim',material:'stone',shape:'extrude',outline:loop,holes:[hole],curveTolerance:.015,depth:.21}
]};
test('closed Bezier outlines flatten deterministically with a bounded resolution',()=>{
 const fine=outlinePath(loop,.01),rough=outlinePath(loop,.09);
 assert.ok(fine.length>rough.length);
 assert.deepEqual(fine[0],[-3,-2]);
 assert.notDeepEqual(fine[0],fine.at(-1));
 assert.ok(outlinePath('M0,0 L1e+0,-2 L+2-3 Z').length===3);
 assert.deepEqual(fine,outlinePath(loop,.01));
});
test('a curved extrusion has a true open center, closed oriented edges, and no GLB issues',async()=>{
 const c=compile(fixture),m=c.meshes[0],pos=i=>Array.from(m.positions.slice(3*i,3*i+3));
 const edges=new Map(),hit=(a,b,c,x,y)=>{
  const side=(p,q)=>(q[0]-p[0])*(y-p[1])-(q[1]-p[1])*(x-p[0]);const t=[side(a,b),side(b,c),side(c,a)];
  return t.every(v=>v>=-1e-7)||t.every(v=>v<=1e-7);
 };
 let through=false,near=false;
 for(let j=0;j<m.indices.length;j+=3){
  const v=Array.from(m.indices.slice(j,j+3),pos);
  if(v.every(p=>p[2]>0)){through||=hit(...v,0,0);near||=hit(...v,2,0);}
  for(let k=0;k<3;k++){
   const p=v[k].join(','),q=v[(k+1)%3].join(','),id=[p,q].sort().join('/'),[n,b]=edges.get(id)??[0,0];
   edges.set(id,[n+1,b+(p<q?1:-1)]);
  }
 }
 assert.equal(through,false);assert.equal(near,true);
 assert.ok([...edges.values()].every(([n,b])=>n===2&&b===0));
 const asset=build(fixture),v=await validator.validateBytes(asset.glb);
 assert.equal(v.issues.numErrors+v.issues.numWarnings,0,JSON.stringify(v.issues));
 const p=fixture.parts[0];
 assert.deepEqual(build({...fixture,parts:[{...p,outline:outlinePath(p.outline,.015),holes:[outlinePath(hole,.015)]}]}).glb,asset.glb);
 assert.equal(c.recipe.parts[0].outline,loop);
});
test('invalid path, excessive resolution, open subpaths and escaping holes fail on their authoring fields',()=>{
 const p=fixture.parts[0],reject=(part,at)=>assert.throws(()=>build({...fixture,parts:[{...p,...part}]}),e=>e.diagnostics[0].path===at);
 reject({outline:'M 0 0 Q 1 2 2 0 L 1 -1'},'$.parts.0.outline');
 reject({holes:['M 0 0 A 0 2 Z']},'$.parts.0.holes.0');
 reject({holes:['M 10 10 L 11 10 L 11 11 L 10 11 Z']},'$.parts.0.holes.0');
 reject({curveTolerance:-1},'$.parts.0.curveTolerance');
 assert.throws(()=>outlinePath('M 0 0 C 0 99 99 99 99 0 Z',.00001),/512 sampled vertices/);
 assert.throws(()=>outlinePath(loop+' '+loop),/one contour/);
});
test('public CLI ships the same path-authored geometry as TypeScript',async()=>{
 const {execFileSync}=await import('node:child_process');
 const {mkdtempSync,writeFileSync,readFileSync,rmSync}=await import('node:fs');
 const {join}=await import('node:path'),{tmpdir}=await import('node:os');
 const root=mkdtempSync(join(tmpdir(),'meshmint-path-test-'));
 try{
  const src=join(root,'asset.json'),out=join(root,'out');
  writeFileSync(src,JSON.stringify(fixture));
  execFileSync(process.execPath,['cli.mjs',src,out],{stdio:'pipe'});
  assert.deepEqual(new Uint8Array(readFileSync(join(out,'model.glb'))),build(fixture).glb);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('flattened paths drop forward straight subdivisions and repeated closure before the vertex budget',()=>{
 const straight='M 0 0 Q .25 0 .5 0 C .75 0 1 0 1.25 0 L 2 0 L 2 0 L 2 1 L 0 1 L 0 0 Z';
 const points=[[0,0],[2,0],[2,1],[0,1]];
 assert.deepEqual(outlinePath(straight),points);
 const many='M 0 0 '+Array.from({length:180},(_,i)=>'L '+(i+1)+' 0').join(' ')+' L 180 1 L 0 1 Z';
 assert.deepEqual(outlinePath(many),[[0,0],[180,0],[180,1],[0,1]]);
 const p={name:'Outline',palette:{ink:'#454042'},parts:[{id:'rim',material:'ink',shape:'extrude',depth:.2,outline:straight}]};
 assert.deepEqual(build(p,{strict:true}).glb,build({...p,parts:[{...p.parts[0],outline:points}]},{strict:true}).glb);
 for(const outline of ['M0 0 L2 0 L1 0 L2 1 L0 1 Z','M0 0 L2 1 L2 0 L0 1 Z']){
  assert.throws(()=>build({...p,parts:[{...p.parts[0],outline}]},{strict:true}),e=>e.diagnostics[0].code==='GEOMETRY');
 }
});

test('small translated S curve does not emit a numerically collinear intermediate vertex',()=>{
 const outline='M3.14159,1.32119 C3.1465899999999998,1.3212400000000002 3.1515899999999997,1.32114 3.15659,1.32119 L3.15659,1.31119 L3.14159,1.31119 Z';
 const recipe={name:'Small drafted wave',palette:{a:'#326f75'},parts:[{id:'profile',material:'a',shape:'extrude',outline,curveTolerance:.00001,depth:.02}]};
 assert.equal(outlinePath(outline,.00001).length,6);
 assert.equal(build(recipe,{strict:true}).report.triangles,20);
});

test('CLI diagnostics on stderr are separate from successful JSON stdout and human usage',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
 const {join}=await import('node:path'),{tmpdir}=await import('node:os');
 const root=mkdtempSync(join(tmpdir(),'meshmint-cli-report-'));
 try{
  const src=join(root,'asset.json'),call=args=>spawnSync(process.execPath,['cli.mjs',...args],{encoding:'utf8'});
  writeFileSync(src,JSON.stringify(fixture));
  const good=call(['inspect',src,'--strict']);
  assert.equal(good.status,0);assert.equal(good.stderr,'');assert.equal(JSON.parse(good.stdout).ok,true);
  writeFileSync(src,'{');
  const bad=call(['inspect',src,'--strict']);
  assert.equal(bad.status,1);assert.equal(bad.stdout,'');
  const err=JSON.parse(bad.stderr);
  assert.equal(err.ok,false);assert.equal(err.diagnostics[0].code,'INPUT');
  const help=call(['--help']);assert.equal(help.status,0);assert.match(help.stdout,/JSON diagnostics on stderr/);
 }finally{rmSync(root,{recursive:true,force:true});}
});
