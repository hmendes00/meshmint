import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {validateShot} from '../capture/command.mjs';
import {build} from '../dist/index.js';
const view={id:'front',direction:[0,0,1]};
test('room-sized capture validates, while pathological single frames fail before rendering',()=>{
 assert.equal(validateShot({width:3200,height:2000,views:[view]}).width,3200);
 assert.throws(()=>validateShot({width:4096,height:4096,views:[view]}),/8,388,608 pixels/);
});
test('capture retries a missing completion marker and rejects over-budget compare before launch',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mm-room-test-'));
 try{
  const exe=join(dir,'browser'),shot=join(dir,'shot.json'),log=join(dir,'launches'),model=join(dir,'base.glb');
  await writeFile(model,build({name:'Box',palette:{clay:'#887766'},parts:[{id:'box',material:'clay',shape:'box',size:[1,1,1]}]}).glb);
  await writeFile(exe,`#!/usr/bin/env node
const fs=require('node:fs');const flag=process.argv.find(arg=>arg.startsWith('--virtual-time-budget'));
fs.appendFileSync(process.env.TEST_LOG,flag+'\\n');
if(flag.includes('45000'))console.log('<pre id="meshmint-result">{"ok":true,"renderer":"FAKE","views":[]}</pre>');
else console.log('<html><body></body></html>');
`,{mode:0o700});
  await writeFile(shot,JSON.stringify({width:3200,height:2000,views:[view]}));
  const env={...process.env,MESHMINT_CHROME:exe,TEST_LOG:log};
  const run=(...args)=>spawnSync(process.execPath,['cli.mjs',...args],{env,encoding:'utf8'});
  const compare=run('compare',model,model,shot,join(dir,'compare'));
  assert.equal(compare.status,1,compare.stderr);
  assert.match(JSON.parse(compare.stderr).diagnostics[0].message,/three images per view/);
  await assert.rejects(readFile(log),{code:'ENOENT'});
  const result=run('capture',model,shot,join(dir,'output'));
  assert.equal(result.status,0,result.stderr);
  assert.equal(await readFile(log,'utf8'),'--virtual-time-budget=15000\n--virtual-time-budget=45000\n');
 }finally{await rm(dir,{recursive:true,force:true});}
});
