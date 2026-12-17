import {test} from 'node:test';
import assert from 'node:assert/strict';
import {archCourse,shipBuild} from '../dist/index.js';
import {validateBytes} from 'gltf-validator';
const p={id:'vault',center:[4,2],radius:[1.35,1.7],thickness:.2,material:'stone',z:-3,depth:.13,count:9,gap:.05};
test('arch course holds the opening elliptical when changing the width and color of a named block',()=>{
 const a=archCourse(p),b=archCourse({...p,blocks:{4:{thickness:.33,material:'moss'}}});
 assert.equal(b.length,9);
 assert.equal(b[4].id,'vault-4');
 assert.equal(b[4].material,'moss');
 assert.deepEqual(b[4].outline.slice(4),a[4].outline.slice(4));
 for(let i=0;i<9;i++)if(i!==4)assert.deepEqual(a[i],b[i]);
});
test('arch course exports editable stone sections and safe paths for invalid dimensions',async()=>{
 const parts=archCourse(p);
 const s=await shipBuild({name:'vault',palette:{stone:'#70998b'},parts},{batch:{palette:true,maxPrimitives:1}});
 const {issues}=await validateBytes(s.glb);assert.equal(issues.numWarnings+issues.numErrors,0);
 assert.throws(()=>archCourse({...p,blocks:{9:{thickness:.3}}}),e=>e.diagnostics[0].path==='$arch.blocks.9');
 assert.throws(()=>archCourse({...p,gap:.5}),e=>e.diagnostics[0].path==='$arch.gap');
});
