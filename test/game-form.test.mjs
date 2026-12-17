import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,access,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildAsync,composeGameForm,auditMeshClearance,inspectStaticGeometry} from '../dist/index.js';

const read=async name=>JSON.parse(await readFile(new URL('../examples/starter-'+name+'-form.json',import.meta.url),'utf8'));
const zone={zones:[{id:'player',min:[-.40,.08,-.85],max:[.40,1.64,.85]}]};

test('a JSON recipe composes multiple named forms with local transforms and editable output',async()=>{
 const s=await read('ruin'),c=await read('coral');
 const plan={...s,palette:{...s.palette,...c.palette},forms:[...s.forms,{...c.forms[0],at:[3,0,0],rotate:[0,20,0]}]};
 const a=composeGameForm(plan);
 assert.equal(a.report.length,2);
 assert.deepEqual(a.recipe.parts.slice(-2).map(p=>p.id),['gate','reef']);
 assert.deepEqual(a.recipe.parts.at(-1).at,[3,0,0]);
 assert.ok(!('forms' in a.recipe));
 const b=await buildAsync(a.recipe,{strict:true});
 assert.ok(b.report.bounds.max[0]>3);
 assert.ok(b.report.triangles<2200);
 assert.equal(auditMeshClearance(b.glb,zone).ok,true);
 assert.deepEqual((await buildAsync(JSON.parse(JSON.stringify(a.recipe)),{strict:true})).glb,b.glb);
});

test('invalid or colliding authored form names are rejected before output',async()=>{
 const c=await read('coral');
 assert.throws(()=>composeGameForm({...c,forms:[c.forms[0],c.forms[0]]}),/unique grouped form ID/);
 const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
 const tmp=await mkdtemp(join(tmpdir(),'form-build-'));
 try{
  const input=join(tmp,'form.json'),out=join(tmp,'asset');
  const s=await read('ruin');
  await writeFile(input,JSON.stringify({...s,budget:{triangles:120}}));
  const rejected=spawnSync(process.execPath,[cli,'form-build',input,out],{encoding:'utf8'});
  assert.equal(rejected.status,1);assert.match(rejected.stderr,/BUDGET/);await assert.rejects(access(out),{code:'ENOENT'});
  await writeFile(input,JSON.stringify(s));
  const valid=spawnSync(process.execPath,[cli,'form-build',input,out],{encoding:'utf8'});
  assert.equal(valid.status,0,valid.stderr);
  assert.equal(JSON.parse(valid.stdout).forms[0].kind,'ruin-arch');
  const glb=await readFile(join(out,'model.glb'));
  assert.equal(inspectStaticGeometry(glb).degenerateTriangles,0);
  assert.equal(auditMeshClearance(glb,zone).ok,true);
  assert.equal((await readFile(join(out,'front.svg'),'utf8')).startsWith('<svg'),true);
 }finally{await rm(tmp,{recursive:true,force:true});}
});
