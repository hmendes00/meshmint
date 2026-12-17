import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from '../dist/index.js';
const base={name:'starter',palette:{wood:'#9b7755'},parts:[{id:'b',shape:'box',size:[1,1,1],material:'wood'}]};

test('invalid group tag points out the canonical compact group syntax',()=>{
 const rect=base.parts[0];
 assert.throws(()=>build({...base,parts:[{id:'assembly',shape:'group',parts:[rect]}]}),e=>e.diagnostics[0].code==='GROUP'&&/Omit shape/.test(e.message));
 assert.equal(build({...base,parts:[{id:'assembly',parts:[rect]}]}).report.triangles,12);
});
test('general wildcard face glob and reversing lathe have specific repair hints',()=>{
 assert.throws(()=>build({...base,parts:[{...base.parts[0],surfaces:{'front-*':'wood'}}]}),e=>e.diagnostics[0].code==='SURFACE_SELECTOR'&&/Other wildcards/.test(e.message));
 assert.throws(()=>build({...base,parts:[{id:'bell',shape:'lathe',material:'wood',profile:[[0,0],[1,1],[.9,.8],[0,2]]}]}),e=>e.diagnostics[0].code==='PROFILE'&&/return to lower heights/.test(e.message));
});
