import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {decodePng} from '../atlas/png.mjs';
import {buildAsync} from '../dist/index.js';

test('capture masks use posed depth, group selection and original framing without modifying beauty pixels', {skip:!process.env.MESHMINT_CHROME},async()=>{
 const d=await mkdtemp(join(tmpdir(),'mask-capture-'));
 try{
  const model=await buildAsync({name:'costume',palette:{coat:'#752941',wall:'#184c7a'},
   parts:[
    {id:'coat',parts:[{id:'hem',shape:'box',size:[1,1,.1],material:'coat'}]},
    {id:'cover',shape:'box',size:[1,1,.1],material:'wall',at:[0,0,1]}
   ],
   clips:[{name:'reveal',duration:1,tracks:[{node:'cover',move:[[0,0,0,0],[1,1,0,0]]}]}]
  },{strict:true});
  await writeFile(join(d,'asset.glb'),model.glb);
  const views=[0,.5,1].map((time,i)=>({id:'p'+i,position:[0,0,7],target:[0,0,0],orthoHeight:3.4,pose:{clip:'reveal',time}}));
  const settings={width:96,height:96,stage:'transparent',lighting:'flat',views};
  const run=async(out,cfg,sub='capture')=>{
   await writeFile(join(d,'shot.json'),JSON.stringify(cfg));
   const model=join(d,'asset.glb'),r=spawnSync(process.execPath,['cli.mjs',sub,...(sub==='capture'?[model]:[model,model]),join(d,'shot.json'),join(d,out),'--strict'],{encoding:'utf8'});
   assert.equal(r.status,0,r.stderr||r.stdout);return JSON.parse(r.stdout);
  };
  const read=(dir,name)=>readFile(join(d,dir,name));
  const plain=await run('plain',settings);
  const masks=[{id:'visible',nodes:['coat']},{id:'isolated',nodes:['hem'],mode:'isolated'}];
  const report=await run('selection',{...settings,masks});
  const [zero,half,full]=report.views.map(v=>v.masks[0].coveredEquivalentPixels);
  assert.equal(zero,0);
  assert.ok(half/full>.45&&half/full<.55,[zero,half,full]);
  for(const [i,v] of report.views.entries()){
   assert.deepEqual(await read('selection',v.id+'.png'),await read('plain',plain.views[i].id+'.png'));
   assert.equal(v.masks[1].coveredEquivalentPixels,full);
   assert.equal(typeof v.masks[0].nodes[0],'number');
  }
  const bitmap=decodePng(await read('selection','p1-mask-visible.png')),a=bitmap.rgba[4*(48*96+40)+3];
  assert.equal(a,255);
  assert.equal(bitmap.rgba[4*(48*96+56)+3],0);
  const compared=await run('compared',{...settings,views:[views[1]],masks},'compare');
  assert.deepEqual(compared.views[0].masks.map(x=>x.image),['p1-base-mask-visible.png','p1-base-mask-isolated.png','p1-revision-mask-visible.png','p1-revision-mask-isolated.png']);
 }finally{await rm(d,{recursive:true,force:true});}
});

test('capture-parts lists exact GLB mask selectors and discoverable groups without Chromium',async()=>{
 const d=await mkdtemp(join(tmpdir(),'mask-parts-'));
 try{
  const model=await buildAsync({name:'coat',palette:{felt:'#752941'},parts:[
   {id:'torso',parts:[{id:'hood',shape:'box',size:[1,1,.1],material:'felt'}]}
  ]},{strict:true});
  const f=join(d,'asset.glb');await writeFile(f,model.glb);
  const r=spawnSync(process.execPath,['cli.mjs','capture-parts',f],{encoding:'utf8',env:{...process.env,MESHMINT_CHROME:'/must-not-launch'}});
  assert.equal(r.status,0,r.stderr);
  const {parts}=JSON.parse(r.stdout);
  assert.deepEqual(parts.map(p=>[p.name,p.selector,p.meshNodes]),[['torso','torso',1],['hood','hood',1]]);
  assert.equal(parts[1].parent,parts[0].index);
 }finally{await rm(d,{recursive:true,force:true});}
});
