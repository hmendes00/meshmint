import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stoneCourse,build,shipBuild} from '../dist/index.js';
import validator from 'gltf-validator';
const p={id:'wall',from:[0,0],to:[6,0],count:8,gap:.07,height:.33,seed:114,variation:.9};
const epsilon=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test('seeded courses keep exact span, joint widths, and stable IDs after art edits',()=>{
 const c=stoneCourse(p);
 assert.deepEqual(c,stoneCourse(p));
 const v=stoneCourse({...p,seed:433,height:.66});
 assert.deepEqual(c.map(x=>x.id),v.map(x=>x.id));
 assert.notDeepEqual(c.map(x=>x.body),v.map(x=>x.body));
 assert.equal(c[0].span[0],0);assert.equal(c.at(-1).span[1],6);
 for(let i=1;i<c.length;i++)epsilon(c[i].span[0]-c[i-1].span[1],p.gap);
 assert.ok(new Set(c.map(x=>(x.span[1]-x.span[0]).toFixed(3))).size>3);
 for(const s of c)assert.ok([...s.body,...s.face,...s.rim].every(([x])=>x>=s.span[0]&&x<=s.span[1]));
});
test('explicit width weights and rotated courses keep author-controlled positions',()=>{
 const q=stoneCourse({...p,from:[0,7],to:[4,10],count:3,widths:[1,2,1],variation:0});
 epsilon(q[1].span[1]-q[1].span[0],2*(q[0].span[1]-q[0].span[0]));
 epsilon(q.at(-1).span[1],5);
 for(const s of q)assert.ok(s.body.every(([x,y])=>{
  const u=x*.8+(y-7)*.6;return u>=s.span[0]-1e-8&&u<=s.span[1]+1e-8;
 }));
});
test('layer contours build into single-batch, independently valid material geometry',async()=>{
 const c=stoneCourse(p),code=['body','face','rim'];
 const recipe={name:'Stone strip',palette:{body:'#080818',face:'#343961',rim:'#777fa2'},
  parts:c.flatMap((x)=>code.map((layer,i)=>({id:x.id+'-'+layer,shape:'extrude',outline:x[layer],depth:.009,at:[0,0,.012*i],material:layer})))};
 const local=build(recipe,{strict:true});
 assert.equal(local.report.meshInstances,24);
 const shipped=await shipBuild(recipe,{batch:{palette:true,maxPrimitives:1}});
 const check=await validator.validateBytes(shipped.glb);
 assert.equal(check.issues.numErrors+check.issues.numWarnings,0,JSON.stringify(check.issues));
});
test('invalid weights and impractical gaps give short repair fields',()=>{
 assert.throws(()=>stoneCourse({...p,gap:1}),e=>e.diagnostics[0].path==='$course.gap');
 assert.throws(()=>stoneCourse({...p,widths:[1,2]}),e=>e.diagnostics[0].path==='$course.widths');
 assert.throws(()=>stoneCourse({...p,count:8.2}),e=>e.diagnostics[0].path==='$course.count');
 assert.throws(()=>stoneCourse({...p,id:'this has spaces'}),e=>e.diagnostics[0].path==='$course.id');
});
