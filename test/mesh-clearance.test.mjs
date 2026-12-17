import test from 'node:test';
import assert from 'node:assert/strict';
import {build,auditMeshClearance} from '../dist/index.js';
import {auditRouteClearance} from '../dist/route-clearance.js';

const corridor={zones:[{id:'player passage',min:[-.36,.08,-.9],max:[.36,1.33,.9]}]};
const box=(id,size,at,rotate)=>({id,shape:'box',size,at,material:'stone',...(rotate?{rotate}:{})});
const asset=(parts,clips)=>build({name:'Door clearance',palette:{stone:'#88797b'},parts,...(clips?{clips}:{} )}).glb;
const sides=[box('left',[.22,1.75,.3],[-.54,.875,0]),box('right',[.22,1.75,.3],[.54,.875,0]),box('lintel',[1.03,.2,.31],[0,1.65,0])];

test('a passage can clear box colliders while imported art has a real thin overhang',()=>{
 const added=box('inner-rib',[.19,.05,.018],[.384,1.17,.115],[0,12,8]);
 const g=asset([...sides,{id:'left-physics',collider:{box:[.22,1.75,.3]},at:[-.54,.875,0]},added]);
 assert.equal(auditRouteClearance(g,{body:{size:[.72,1.25,.08],offset:[0,.625,0]},points:[[0,.08,-.9],[0,.08,.9]]}).ok,true);
 const result=auditMeshClearance(g,corridor);
 assert.equal(result.ok,false);
 assert.equal(result.zones[0].firstHit.node,'inner-rib');
 assert.ok(result.zones[0].hitTriangles>0);
 assert.equal(auditMeshClearance(asset(sides),corridor).ok,true);
});
test('reject bounding-box false positives on diagonal planes and handle hierarchical transforms',()=>{
 const nested=[{id:'stack',at:[.7,.7,0],rotate:[0,0,45],parts:[box('thin',[1.3,.04,.06],[0,0,0])]}];
 const g=asset(nested);
 const zones=[{id:'near empty AABB corner',min:[.24,1.04,-.08],max:[.30,1.12,.08]},
              {id:'rod center',min:[.65,.65,-.02],max:[.75,.75,.02]}];
 const a=auditMeshClearance(g,{zones});
 assert.equal(a.zones[0].firstHit,null);
 assert.equal(a.zones[1].firstHit.node,'thin');
 const aabb=[.7-.67/Math.sqrt(2),.7+.67/Math.sqrt(2)];
 assert.ok(aabb[0]<=.24&&aabb[1]>=1.12);
});
test('strict input, inclusive tangency and failure on nonstatic exports',()=>{
 const object=asset([box('edge',[.2,.65,.3],[.461,.5,0])]);
 assert.equal(auditMeshClearance(object,corridor).ok,true);
 const exact=asset([box('edge',[.25,.65,.3],[.5,.5,0])]);
 const z={zones:[{id:'edge',min:[-.375,.08,-.9],max:[.375,1.33,.9]}]};
 assert.equal(auditMeshClearance(exact,z).ok,false);
 assert.throws(()=>auditMeshClearance(exact,{zones:[{id:'zero thickness',min:[0,0,0],max:[0,1,1]}]}),/strictly increasing/);
 const animated=asset([box('mover',[1,1,1],[0,1,0])],[{name:'test',duration:1,tracks:[{node:'mover',move:[[0,0,0,0],[1,1,0,0]]}]}]);
 assert.throws(()=>auditMeshClearance(animated,corridor),/static GLB/);
 const truncated=exact.subarray(0,exact.length-2);
 assert.throws(()=>auditMeshClearance(truncated,corridor),/self-contained/);
});
