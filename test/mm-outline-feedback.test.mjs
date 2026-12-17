import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {build,outlinePath} from '../dist/index.js';
import {polygon} from '../dist/geometry.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const corners=[[0,0],[1,0],[1,1],[0,1]];
const recipe=(outline,holes)=>({name:'coat',palette:{ink:'#302c2b'},parts:[
 {id:'hood',parts:[{id:'hood-trim',material:'ink',shape:'extrude',outline,depth:.1,...(holes?{holes}:{})}]}
]});
const flat='M 0 0 Q .25 1e-11 .5 1e-11 Q .75 1e-11 1 0 L 1 1 L 0 1 Z';
const seam='M .5 1e-11 Q .75 1e-11 1 0 L 1 1 L 0 1 L 0 0 Q .25 1e-11 .5 1e-11 Z';

test('nearly straight authored curve endpoints and the closing seam flatten to valid corners',()=>{
 for(const [path,expected] of [[flat,corners],[seam,[...corners.slice(1),corners[0]]]]){
  assert.deepEqual(outlinePath(path),expected);
  assert.ok(build(recipe(path),{strict:true}).glb.length>0);
 }
 const kink='M 0 0 Q .25 .0001 .5 .0001 Q .75 .0001 1 0 L 1 1 L 0 1 Z';
 assert.equal(outlinePath(kink).length,5);
 const reverse='M 0 0 L 1 0 L .5 0 L 1 1 L 0 1 Z';
 assert.throws(()=>build(recipe(reverse),{strict:true}),/collinear consecutive outline points at vertex|Outline edges cross or touch/);
});

test('outline diagnostics locate original array edges after cleanup, and give a named part on stderr',()=>{
 const work=mkdtempSync(join(tmpdir(),'mm-outline-feedback-'));
 try{
  const input=join(work,'asset.json'),out=join(work,'out');
  const run=(directory=out)=>spawnSync(process.execPath,['cli.mjs',input,directory,'--strict'],{cwd:root,encoding:'utf8'});
  writeFileSync(input,JSON.stringify(recipe(flat)));
  const pass=run();
  assert.equal(pass.status,0,pass.stderr);
  assert.equal(readFileSync(join(out,'model.glb')).toString('ascii',0,4),'glTF');
  writeFileSync(input,JSON.stringify(recipe([[0,0],[1,1],[2,2],[0,2],[2,0]])));
  const fail=run(join(work,'fail'));
  assert.notEqual(fail.status,0);
  const [diagnostic]=JSON.parse(fail.stderr).diagnostics;
  assert.equal(diagnostic.path,'$.parts.0.parts.0.outline');
  assert.match(diagnostic.message,/Part "hood-trim".*edge \[0→2\].*edge \[3→4\]/);
 }finally{rmSync(work,{recursive:true,force:true});}
});

test('hole-wall and hole-hole failures name both edges, and outside holes name the vertex',()=>{
 for(const [holes,path,pattern] of [
  [[[[.8,.2],[1.1,.2],[1.1,.5],[.8,.5]]],'holes.0',/Hole edge \[\d→\d\] meets outline edge \[1→2\]/],
  [[[[.2,.2],[.6,.2],[.6,.6],[.2,.6]],[[.4,.4],[.8,.4],[.8,.8],[.4,.8]]],'holes.1',/Hole edge \[\d→\d\] meets holes\.0 edge \[\d→\d\]/],
  [[[[1.2,.2],[1.4,.2],[1.4,.5],[1.2,.5]]],'holes.0',/Hole vertex \[\d\] is outside/]
 ])assert.throws(()=>build(recipe(corners,holes),{strict:true}),e=>{
  assert.equal(e.diagnostics[0].path,'$.parts.0.parts.0.'+path);
  assert.match(e.diagnostics[0].message,pattern);return true;
 });
});

test('polygon winding survives a small profile translated far from origin',()=>{
 const a=9999,b=a+.000017;
 const small=[[a,a],[a,b],[b,b],[b,a]];
 const result=polygon(small);
 assert.deepEqual(result.p,[...small].reverse());
 assert.equal(result.ears.length,2);
});

test('room contours can use over 128 vertices in arrays and closed path strings without splitting',()=>{
 const contour=Array.from({length:300},(_,i)=>{
  const a=i*2*Math.PI/300;
  return [Number((Math.cos(a)*12).toFixed(5))+0,Number((Math.sin(a)*8).toFixed(5))+0];
 });
 const path=contour.map((p,i)=>(i?'L ':'M ')+p.join(' ')).join(' ')+' Z';
 assert.deepEqual(outlinePath(path),contour);
 const array=build(recipe(contour),{strict:true}),curve=build(recipe(path),{strict:true});
 assert.deepEqual(array.glb,curve.glb);
 assert.ok(curve.report.triangles>1100);
 assert.throws(()=>build(recipe(Array.from({length:513},()=>[0,0])),{strict:true}),/3–512 items/);
 const schema=JSON.parse(readFileSync(join(root,'schema.json'),'utf8'));
 function count(o){
  if(!o||typeof o!=='object')return 0;
  const p=o.properties,s=p?.outline?.anyOf;
  return (p?.shape?.const==='extrude'&&s?.some(t=>t.type==='string')&&s?.some(t=>t.maxItems===512)?1:0)+
    Object.values(o).reduce((n,x)=>n+count(x),0);
 }
 assert.equal(count(schema),2);
});
