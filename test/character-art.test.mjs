import assert from 'node:assert/strict';
import test from 'node:test';
import { styleCharacterMaterials, inkCharacterRegions } from '../dist/character-art.js';
import { compile } from '../dist/compile.js';

const actor=()=>({
 name:'Lantern keeper',
 palette:{cloth:{color:'#c0a080',roughness:.45},trim:'#604020'},
 parts:[{id:'body',parts:[
 {id:'hood',shape:'box',size:[1,1,1], at:[0,1,0],material:'cloth',surfaces:{front:{material:'trim',uv:{mode:'face'}}}},
 {id:'cape',shape:'box',size:[2,1,1],material:'cloth'},
 {id:'hat-pin',socket:'pin',at:[0,1,0]},
 ]}],
 clips:[{name:'turn',duration:1,tracks:[{node:'hood',turn:[[0,0,0,0],[1,0,10,0]]}]}],
});
test('local cape and hood finish leaves shared swatches, named socket, geometry and animation intact',()=>{
 const source=actor(), before=compile(source);
 const changed=styleCharacterMaterials(source,[{part:'hood',value:.5}]);
 const after=compile(changed);
 assert.equal(source.parts[0].parts[0].material,'cloth');
 assert.equal(changed.parts[0].parts[1],source.parts[0].parts[1]);
 assert.equal(changed.clips,source.clips);
 assert.deepEqual(after.report.sockets,before.report.sockets);
 assert.deepEqual(after.report.animations,before.report.animations);
 const hood=changed.parts[0].parts[0];
 assert.deepEqual(changed.palette[hood.material],{color:'#605040',roughness:.45});
 assert.equal(changed.palette[hood.surfaces.front.material],'#302010');
 assert.deepEqual(hood.surfaces.front.uv,{mode:'face'});
 assert.deepEqual(after.meshes.map(m=>m.positions),before.meshes.map(m=>m.positions));
 assert.equal(changed.parts[0].parts[1].material,'cloth');
});
test('reuses finishes across parts and rejects unsafe source selectors',()=>{
 const recipe=actor();
 const changed=styleCharacterMaterials(recipe,[{part:'cape',value:.5},{part:'hood',value:.5}]);
 assert.equal(changed.parts[0].parts[0].material,changed.parts[0].parts[1].material);
 assert.throws(()=>styleCharacterMaterials(recipe,[{part:'cape~body-x',value:1}]),/found 0/);
 assert.throws(()=>styleCharacterMaterials(recipe,[{part:'hat-pin',value:.5}]),/not a mesh/);
 assert.throws(()=>styleCharacterMaterials(recipe,[{part:'cape',value:-1}]),/within/);
 assert.throws(()=>styleCharacterMaterials(recipe,[{part:'cape',value:1},{part:'cape',value:.5}]),/Repeated/);
});
test('targeted component updates all its uses; unrelated host geometry remains unmodified',()=>{
 const r=actor();
 r.components={armor:[{id:'plate',shape:'box',size:[1,1,1],material:'cloth'}]};
 r.parts.push({id:'first',use:'armor'},{id:'second',use:'armor',at:[3,0,0]});
 const changed=styleCharacterMaterials(r,[{part:'plate',component:'armor',color:'#111111'}]);
 assert.equal(changed.parts,r.parts);
 assert.deepEqual(compile(changed).report.parts.map(p=>p.id),compile(r).report.parts.map(p=>p.id));
 assert.equal(changed.palette[changed.components.armor[0].material].color,'#111111');
});
const bitmap=(pixels)=>({width:2,height:2,rgba:Uint8Array.from(pixels.flat())});
const mask=(weights)=>bitmap(weights.map(alpha=>[0,0,0,alpha]));
const ink=(color)=>({palette:[{at:0,color},{at:1,color}],grain:0,pigment:0,retainColor:0});
test('registered ink affects only selected pixels, preserves fractional alpha and blends partial coverage',()=>{
 const base=bitmap([[120,140,160,255],[120,140,160,128],[200,210,220,255],[4,5,6,0]]);
 const out=inkCharacterRegions(base,[{id:'cape',mask:mask([255,128,0,255]),ink:ink('#202020')}]);
 assert.deepEqual([...out.rgba],[32,32,32,255,76,86,96,128,200,210,220,255,4,5,6,0]);
});
test('two ink regions mix deterministically independent of order; conflicts report region and pixel',()=>{
 const base=bitmap([[120,140,160,255],[120,140,160,255],[200,210,220,255],[4,5,6,0]]);
 const a={id:'cape',mask:mask([128,0,0,0]),ink:ink('#202020')};
 const b={id:'trim',mask:mask([127,0,0,0]),ink:ink('#606060')};
 assert.deepEqual(inkCharacterRegions(base,[a,b]),inkCharacterRegions(base,[b,a]));
 assert.throws(()=>inkCharacterRegions(base,[a,{...b,mask:mask([128,0,0,0])}]),/trim.*0,0/);
 assert.throws(()=>inkCharacterRegions(base,[a,{...b,mask:{...b.mask,width:3}}]),/must match source/);
});

test('palette cap fails closed and no-op edits do not consume palette slots',()=>{
 const source=actor();
 for(let i=0;i<62;i++) source.palette['filler'+i]='#aabbcc';
 assert.equal(Object.keys(styleCharacterMaterials(source,[{part:'cape',value:1}]).palette).length,64);
 assert.throws(()=>styleCharacterMaterials(source,[{part:'cape',value:.5}]),/64-color palette limit/);
 assert.equal(Object.keys(source.palette).length,64);
});
test('partial strength ink cannot overwrite a transparent pixel or its hidden RGB',()=>{
 const r=bitmap([[100,100,100,255],[100,100,100,0],[100,100,100,255],[100,100,100,255]]);
 const out=inkCharacterRegions(r,[{id:'ink',mask:mask([255,255,0,0]),ink:ink('#000000'),strength:.5}]);
 assert.deepEqual([...out.rgba.slice(0,8)],[50,50,50,255,100,100,100,0]);
});

test('regional ink corrects global treatment that accidentally darkens a face highlight',async()=>{
 const {inkSprite}=await import('../dist/ink-sprite.js');
 const base=bitmap([[180,160,140,255],[180,160,140,255],[120,100,80,255],[0,0,0,0]]);
 const darkInk=ink('#302820'),global=inkSprite(base,darkInk);
 assert.notDeepEqual([...global.rgba.slice(4,8)],[...base.rgba.slice(4,8)]);
 const local=inkCharacterRegions(base,[{id:'cape',mask:mask([255,0,255,0]),ink:darkInk}]);
 assert.deepEqual([...local.rgba.slice(4,8)],[...base.rgba.slice(4,8)]);
 assert.deepEqual([...local.rgba.slice(0,4)],[...global.rgba.slice(0,4)]);
});
