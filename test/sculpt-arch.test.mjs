import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeroSculpt,auditMeshClearance} from '../dist/index.js';
const body={id:'shell',shape:'box',at:[0,1,0],size:[1.62,1.92,.65],round:.05};
const opening={id:'walk-through',shape:'arch',at:[0,.79,0],size:[.85,1.92,.85],rise:.35,op:'carve'};
const zone={zones:[{id:'body',min:[-.36,.08,-.90],max:[.36,1.33,.90]}]};
const base={name:'Portal Test',bounds:{min:[-1,-.25,-.7],max:[1,2.13,.7]},palette:{clay:'#b0a9a0'},material:'clay',levels:[52],brushes:[body]};
test('arch carves a practical opening and leaves both jambs and the curved crown',()=>{
 const original=buildHeroSculpt(base);
 assert.equal(auditMeshClearance(original.glb,zone).ok,false);
 const result=buildHeroSculpt({...base,brushes:[body,opening]});
 assert.equal(result.report.topology.components,1);
 assert.equal(auditMeshClearance(result.glb,zone).ok,true);
 const roof={zones:[{id:'roof',min:[-.10,1.74,-.5],max:[.10,1.85,.5]},
                    {id:'cap is hollow',min:[-.08,1.42,-.5],max:[.08,1.60,.5]},
                    {id:'curved shoulder',min:[.32,1.62,-.5],max:[.37,1.66,.5]}]};
 const r=auditMeshClearance(result.glb,roof);
 assert.ok(r.zones[0].hitTriangles>0);assert.equal(r.zones[1].hitTriangles,0);assert.ok(r.zones[2].hitTriangles>0);
 assert.throws(()=>buildHeroSculpt({...base,brushes:[body,{...opening,rise:4}]}),/rise/);
});
