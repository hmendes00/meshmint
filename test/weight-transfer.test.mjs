import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {transferWeights,buildAsync} from '../dist/index.js';

const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const shell=(y0,y1,at=[0,0,0])=>({shape:'mesh',at,material:'a',
 vertices:[[-.1,y0,-.1],[.1,y0,-.1],[.1,y0,.1],[-.1,y0,.1],[-.1,y1,-.1],[.1,y1,-.1],[.1,y1,.1],[-.1,y1,.1]],
 faces:[{id:'b',vertices:[0,1,2,3]},{id:'t',vertices:[4,7,6,5]},{id:'s0',vertices:[0,4,5,1]},{id:'s1',vertices:[1,5,6,2]},{id:'s2',vertices:[2,6,7,3]},{id:'s3',vertices:[3,7,4,0]}]});
const source=(clips)=>({name:'src',palette:{a:'#777777'},rigs:{r:{joints:[{id:'root'},{id:'arm',parent:'root',at:[0,0.5,0]}]}},
 parts:[{id:'body',shape:'box',size:[.2,1,.2],at:[0.5,0.5,0],material:'a',skin:{rig:'r',joint:'arm'}},{id:'post',shape:'box',size:[.1,.1,.1],at:[2,0,0],material:'a'}],
 clips:clips??[{name:'wave',duration:1,tracks:[{node:'r/arm',turn:[[0,0,0,0],[1,0,0,30]]}]}]});
const target=(extra=[])=>({name:'dst',palette:{a:'#777777'},parts:[{id:'shell',...shell(0.05,0.95,[0.5,0,0])},...extra]});
const settings={rig:'r',pairs:[{target:'shell',sources:['body']}],maxDistance:.2};

test('weights follow the source in world space and the result is a clean envelope',async()=>{
 const x=await transferWeights(source(),target(),settings);
 assert.equal(x.report.ok,true);assert.deepEqual(x.report.warnings,[]);
 assert.deepEqual(x.report.clips,['wave']);
 assert.ok(x.report.parts[0].maxDistance<1e-6);
 assert.deepEqual(x.recipe.parts[0].skin.weights[0],[['arm',1]]);
 assert.equal(x.report.parts[0].trimmedVertices,0);
 assert.ok(x.report.unchecked.some(u=>u.area==='deformation'));
 await buildAsync(x.recipe);
});

test('a clip that also moves a non-rig node is reported, not silently dropped',async()=>{
 const clips=[{name:'wave',duration:1,tracks:[{node:'r/arm',turn:[[0,0,0,0],[1,0,0,30]]}]},
  {name:'bob',duration:1,tracks:[{node:'r/arm',turn:[[0,0,0,0],[1,0,0,10]]},{node:'post',move:[[0,0,0,0],[1,0,.1,0]]}]}];
 const x=await transferWeights(source(clips),target(),settings);
 assert.deepEqual(x.report.clips,['wave']);
 assert.deepEqual(x.report.warnings.map(w=>w.code),['WEIGHT_TRANSFER_CLIP_DROPPED']);
 assert.match(x.report.warnings[0].message,/Clip bob also animates post/);
 const quiet=await transferWeights(source(clips),target(),{...settings,carryClips:false});
 assert.deepEqual(quiet.report.warnings,[]);
});

test('a target part with no mapping is reported as unbound',async()=>{
 const x=await transferWeights(source(),target([{id:'belt',shape:'box',size:[.3,.05,.3],at:[0.5,0.5,0],material:'a'}]),settings);
 assert.deepEqual(x.report.warnings.map(w=>[w.code,w.path]),[['WEIGHT_TRANSFER_UNBOUND_PART','$target.parts.1']]);
});

test('the CLI prints warnings on stderr and keeps build diagnostics',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'wt-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 await writeFile(join(dir,'s.json'),JSON.stringify(source()));
 await writeFile(join(dir,'t.json'),JSON.stringify(target([{id:'belt',shape:'box',size:[.3,.05,.3],at:[0.5,0.5,0],material:'a'}])));
 await writeFile(join(dir,'w.json'),JSON.stringify(settings));
 const r=spawnSync(process.execPath,[cli,'weight-transfer','s.json','t.json','w.json','out'],{cwd:dir,encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
 const out=JSON.parse(r.stdout);
 assert.equal(out.ok,true);assert.ok(Array.isArray(out.diagnostics));
 assert.deepEqual(r.stderr.trim().split('\n').map(l=>JSON.parse(l).code),['WEIGHT_TRANSFER_UNBOUND_PART']);
});

test('vertices that lose influences beyond four are counted and reported',async()=>{
 const joints=[{id:'j0'},...Array.from({length:7},(_,i)=>({id:'j'+(i+1),parent:'j'+i,at:[0,.1,0]}))];
 const weights=Array.from({length:8},(_,k)=>[['j'+k,.6],['j'+((k+3)%8),.4]]);
 const src={name:'src',palette:{a:'#777777'},rigs:{r:{joints}},parts:[{id:'skin',...shell(0,1),skin:{rig:'r',weights}}]};
 const inner={name:'dst',palette:{a:'#777777'},parts:[{id:'shell',...shell(0.3,0.7),scale:[.5,1,.5]}]};
 const x=await transferWeights(src,inner,{rig:'r',pairs:[{target:'shell',sources:['skin']}],maxDistance:.2,maxDroppedWeight:1});
 assert.ok(x.report.parts[0].trimmedVertices>0,JSON.stringify(x.report.parts[0]));
 assert.deepEqual(x.report.warnings.map(w=>w.code),['WEIGHT_TRANSFER_INFLUENCES_TRIMMED']);
});
