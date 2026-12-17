import test from 'node:test';
import assert from 'node:assert/strict';
import {materialFields} from '../dist/material-fields.js';
const p=(id,at,material='stone')=>({id,shape:'box',at,material,size:[1,1,1]});
const f={at:[0,0,0],radii:[3,1,1],tint:'#ffffff',strength:.5,materials:['stone']};
const s={stone:{color:'#000000',roughness:.9,metallic:.2},lip:'#00ffff'};
test('local material fields share PBR swatches and preserve topology/masked parts',()=>{
 const a=[p('a',[0,0,0]),p('b',[.15,0,0]),p('c',[1.5,0,0]),p('d',[0,1,0]),p('e',[0,0,0],'lip')];
 const r=materialFields(a,s,[f],{steps:2});
 assert.equal(r.generatedSwatches,2);
 assert.deepEqual(r.parts.slice(0,2).map(v=>v.material),['field-0','field-0']);
 assert.deepEqual(r.palette['field-0'],{color:'#bcbcbc',roughness:.9,metallic:.2});
 assert.deepEqual(r.parts[2],{...a[2],material:'field-1'});
 assert.strictEqual(r.parts[3],a[3]);assert.strictEqual(r.parts[4],a[4]);
 assert.equal(a[0].material,'stone');
 assert.deepEqual(materialFields(a,s,[f],{steps:2}),r);
});
test('strongest field wins and swatch collisions get a distinct name',()=>{
 const r=materialFields([p('a',[0,0,0])],{...s,'field-0':'#abcdef'},[f,{...f,tint:'#ff0000',strength:1}]);
 assert.equal(r.parts[0].material,'field-0-');
 assert.equal(r.palette['field-0-'].color,'#ff0000');
});
test('invalid fields and palette limits fail before export',()=>{
 const a=[p('a',[0,0,0])];
 assert.throws(()=>materialFields(a,s,[f],{maxSwatches:2}),/exceed swatch budget/);
 assert.throws(()=>materialFields(a,s,[{...f,radii:[0,0,1]}]),/positive radii/);
 assert.throws(()=>materialFields(a,s,[{...f,materials:['bad']}]),/Unknown material/);
 assert.throws(()=>materialFields(a,s,[{...f,tint:'white'}]),/#RRGGBB/);
});
