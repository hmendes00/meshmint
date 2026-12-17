import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBytes} from 'gltf-validator';
import {ruinArch} from '../dist/ruin-arch.js';
import {build} from '../dist/index.js';
import {auditMeshClearance} from '../dist/mesh-clearance.js';
const plan={id:'sunGate',opening:[.92,1.46],rise:.34,depth:.51,thickness:.27,material:'rock',accent:'crust',seed:19,weather:.85,asymmetry:-.7};
const bake=(plan)=>build({name:'low-poly ruin',palette:{rock:'#807069',crust:'#9e8175'},parts:ruinArch(plan)},{strict:true});
test('ruined whole arch keeps the actual exported gameplay corridor and size budget',async()=>{
 const broken={...plan,breaks:[{stone:2,amount:.52},{stone:7,amount:.28}]};
 const result=bake(broken), again=bake(broken);
 assert.deepEqual(result.glb,again.glb);
 assert.ok(result.report.triangles<1200);
 const hit=auditMeshClearance(result.glb,{zones:[{id:'walk',min:[-.46,.025,-.7],max:[.46,1.459,.7]}]});
 assert.equal(hit.ok,true);
 assert.equal(hit.zones[0].hitTriangles,0);
 const {issues}=await validateBytes(result.glb);
 assert.equal(issues.numErrors,0);
});
test('explicit outer chip changes just the named radial stone, not its neighbors or pier geometry',()=>{
 const intact=ruinArch({...plan,breaks:[{stone:4,amount:0}]});
 const broken=ruinArch({...plan,breaks:[{stone:4,amount:.57}]});
 assert.deepEqual(intact.map(n=>n.id),broken.map(n=>n.id));
 assert.deepEqual(intact.filter((_,i)=>i!==4),broken.filter((_,i)=>i!==4));
 assert.notDeepEqual(intact[4],broken[4]);
});
test('seed and weather change forms without breaking the exported opening',()=>{
 for(const seed of [0,1,17,999,4294967295]){
  const result=bake({...plan,seed,weather:1,breaks:[{stone:3,amount:.55}]});
  const hit=auditMeshClearance(result.glb,{zones:[{id:'walk',min:[-.46,.05,-.9],max:[.46,1.459,.9]}]});
  assert.equal(hit.ok,true,JSON.stringify(hit));
 }
 assert.notDeepEqual(bake({...plan,seed:2}).glb,bake({...plan,seed:40}).glb);
});
test('invalid chip IDs and limits produce actionable diagnostics',()=>{
 for(const bad of [{stones:3},{weather:3},{opening:[1,0]},{breaks:[{stone:0,amount:.8}]},{breaks:[{stone:0,amount:.3},{stone:0,amount:.4}]}])
  assert.throws(()=>ruinArch({...plan,...bad}),e=>e.diagnostics?.[0].code==='RUIN_ARCH');
});
