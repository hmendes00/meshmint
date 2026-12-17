import {test} from 'node:test';
import assert from 'node:assert/strict';
import {landingLip,shipBuild,build} from '../dist/index.js';
import {validateBytes} from 'gltf-validator';
const span={id:'wet-quay',x0:.3,x1:4.7,y:.75};
const opts={front:.8,depth:.41,bevel:.06,profile:[[0,.12],[.25,.17],[.70,.21],[1,.124]],material:'cap',rim:'rim',face:'shade'};
test('landing lip fits the exact landing span and has a flat top under a variable-depth profile',()=>{
 const lip=landingLip(span,opts);
 assert.equal(lip.id,'wet-quay-lip');
 assert.equal(Math.min(...lip.vertices.map(p=>p[0])),span.x0);
 assert.equal(Math.max(...lip.vertices.map(p=>p[0])),span.x1);
 assert.equal(Math.max(...lip.vertices.map(p=>p[1])),span.y);
 for(const f of lip.faces.filter(f=>f.id.startsWith('top-')))assert.ok(f.vertices.every(i=>lip.vertices[i][1]===span.y));
 const winding=new Map();
 for(const f of lip.faces)f.vertices.forEach((a,i)=>{
  const b=f.vertices[(i+1)%3],k=a<b?a+':'+b:b+':'+a;
  const [sum,n]=winding.get(k)??[0,0];winding.set(k,[sum+(a<b?1:-1),n+1]);
 });
 assert.ok([...winding.values()].every(([sum,n])=>sum===0&&n===2));
});
test('rim and face can batch; profile revision neither changes the span nor generates collision',async()=>{
 const palette={cap:'#608983',rim:'#769b97',shade:'#355652'};
 const initial=landingLip(span,opts),revised=landingLip(span,{...opts,profile:opts.profile.map(([x,y],i)=>[x,y+(i%2===0?.08:0)])});
 assert.deepEqual(initial.vertices.filter(p=>p[1]===span.y),revised.vertices.filter(p=>p[1]===span.y));
 const result=await shipBuild({name:'quay',palette,parts:[revised]},{batch:{palette:true,maxPrimitives:3}});
 assert.equal(result.report.final.primitives,1);
 const {issues}=await validateBytes(result.glb);
 assert.equal(issues.numErrors+issues.numWarnings,0);
 assert.deepEqual(build({name:'quay',palette,parts:[revised]}).report.colliders,[]);
});
test('degenerate lip parameters fail at the authoring field',()=>{
 for(const [delta,path] of [
  [{bevel:.43},'$lip.bevel'],
  [{profile:[[0,.11],[.4,.27],[.4,.17],[1,.17]]},'$lip.profile.2'],
  [{profile:[[0,.11],[1,.05]]},'$lip.profile.1'],
  [{profile:[[.01,.11],[1,.12]]},'$lip.profile']
 ])assert.throws(()=>landingLip(span,{...opts,...delta}),e=>e.diagnostics[0].path===path);
});
