import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,access,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const starter=JSON.parse(await readFile(new URL('../examples/starter-coral-form.json',import.meta.url),'utf8'));
const wing=s=>s.forms[0].options.roots[0].forks[0].forks[0];
const options=s=>s.forms[0].options;
async function fixture(run){
 const tmp=await mkdtemp(join(tmpdir(),'form-lock-'));
 const write=(filename,x)=>writeFile(join(tmp,filename),JSON.stringify(x));
 async function revise(before,next,edit=['reef-lead-outer-wing']){
  await Promise.all([write('before.json',before),write('next.json',next),write('lock.json',{edit})]);
  return spawnSync(process.execPath,[cli,'form-revise','before.json','next.json','lock.json','revised'],{cwd:tmp,encoding:'utf8'});
 }
 const refused=async(result,code)=>{
  assert.equal(result.status,1,result.stdout||result.stderr);
  assert.match(result.stderr,code);
  await assert.rejects(access(join(tmp,'revised')),{code:'ENOENT'});
 };
 try{await run({tmp,revise,refused});}
 finally{await rm(tmp,{recursive:true,force:true});}
}

test('a named JSON form edit exports one changed mesh and retains exact protected streams',async()=>fixture(async({tmp,revise})=>{
 const before=structuredClone(starter);
 options(before).profile='stout';
 const next=structuredClone(before);
 wing(next).length=.41;
 const result=await revise(before,next);
 assert.equal(result.status,0,result.stderr);
 const {changed,exact,exactMeshes}=JSON.parse(result.stdout).revision;
 assert.deepEqual(changed,['reef-lead-outer-wing']);
 assert.ok(exact.includes('rock-primary')&&exact.includes('reef-sweep'));
 assert.equal(exactMeshes,8);
 assert.deepEqual(JSON.parse(await readFile(join(tmp,'revised','plan.json'))),next);
 const direct=spawnSync(process.execPath,[cli,'form-build','next.json','direct'],{cwd:tmp,encoding:'utf8'});
 assert.equal(direct.status,0,direct.stderr);
 assert.deepEqual(await readFile(join(tmp,'revised','model.glb')),await readFile(join(tmp,'direct','model.glb')));
}));

test('the form lock refuses a moved base and reports a changed sibling',async()=>fixture(async({revise,refused})=>{
 const next=structuredClone(starter);
 wing(next).length=.42;
 options(next).roots[1].tip=.30;
 next.parts[0].at[0]=.11;
 const r=await revise(starter,next);
 await refused(r,/rock-primary.*Node parent/s);
 assert.match(r.stderr,/reef-sweep.*outside the edit list/s);
}));

test('an approved branch can still fail when grounding moves the entire footprint',async()=>fixture(async({revise,refused})=>{
 const original={...structuredClone(starter),ground:true},next=structuredClone(original);
 const b=options(next).roots[1];
 b.aim=[-1,.2,0];b.length=1.8;
 const r=await revise(original,next,['reef-sweep','reef-sweep-finger','reef-sweep-spur']);
 await refused(r,/rock-primary.*Node parent/s);
}));

test('the form lock rejects typos, budget changes, no-op and deleted nodes before publishing',async()=>fixture(async({revise,refused})=>{
 const next=structuredClone(starter);
 wing(next).tip=.31;
 await refused(await revise(starter,next,['wrong']),/Not a mesh in both exports: wrong/);
 next.budget.triangles++;
 await refused(await revise(starter,next),/cannot change the approved recipe budget/);
 await refused(await revise(starter,starter),/No declared mesh actually changed/);
 const deleted=structuredClone(starter);
 delete options(deleted).roots[0].forks[0].forks;
 await refused(await revise(starter,deleted),/cannot add, remove or reorder nodes/);
}));
