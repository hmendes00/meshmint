import test from 'node:test';
import assert from 'node:assert/strict';
import {adorn,adornWithReport} from '../dist/index.js';

const base=(extra={})=>({name:'Post',palette:{wood:'#7a5a3c',iron:'#3f4245'},
 parts:[{id:'post',shape:'cylinder',radius:.1,height:1,sides:12,at:[0,.5,0],material:'wood',...extra}]});
const band={on:'post',id:'ring',kind:'band',center:[0,.2,0],radius:[.12,.12],height:.05,wall:.03,material:'iron'};

test('a detail on its parent is clean and adorn() still returns only the recipe',async()=>{
 const {recipe,report}=await adornWithReport(base(),[band]);
 assert.equal(report.ok,true);assert.deepEqual(report.warnings,[]);
 assert.ok(report.details[0].gap<=.03,JSON.stringify(report.details));
 assert.deepEqual(adorn(base(),[band]),recipe);
});

test('a detail placed away from its parent is reported as detached',async()=>{
 const {report}=await adornWithReport(base(),[{...band,center:[.6,.2,0]}]);
 assert.deepEqual(report.warnings.map(w=>[w.code,w.path]),[['DETAIL_DETACHED','$detail.0']]);
});

test('a directly animated parent and an unshared uv setting are reported',async()=>{
 const r={...base({uv:{repeat:[2,2]}}),clips:[{name:'sway',duration:1,tracks:[{node:'post',turn:[[0,0,0,0],[1,0,0,5]]}]}]};
 const {report}=await adornWithReport(r,[{...band,material:undefined}]);
 assert.deepEqual(report.warnings.map(w=>w.code).sort(),['DETAIL_NOT_ANIMATED','DETAIL_UV_NOT_INHERITED']);
});
