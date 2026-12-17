import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('CLI accepts more than 18 materials without a cap and explains explicit overages', async () => {
 const dir=await mkdtemp(join(tmpdir(),'meshmint-material-budget-'));
 const file=join(dir,'clothes.json');
 const run=promisify(execFile);
 const inspect=(...args)=>run(process.execPath,['cli.mjs','inspect',file,...args]);
 const parts=Array.from({length:19},(_,i)=>({id:'clothing-'+i,material:'finish-'+i,shape:'box',size:[.1,.1,.1]}));
 const palette=Object.fromEntries(parts.map((p,i)=>[p.material,'#'+(0x445566+i*0x010101).toString(16)]));
 const recipe={name:'Clothing budget fixture',palette:{...palette,unused:'#ABCDEF'},parts};
 try{
  await writeFile(file,JSON.stringify(recipe));
  assert.equal(JSON.parse((await inspect('--strict')).stdout).materials,19);
  await writeFile(file,JSON.stringify({...recipe,budget:{materials:18}}));
  const warns=JSON.parse((await inspect()).stdout).diagnostics;
  assert.equal(warns[0].severity,'warning');
  await assert.rejects(inspect('--strict'),({code,stdout,stderr})=>{
   assert.equal(code,1);assert.equal(stdout,'');
   const [diagnostic]=JSON.parse(stderr).diagnostics;
   assert.equal(diagnostic.code,'BUDGET_MATERIALS');
   assert.equal(diagnostic.path,'$.budget.materials');
   assert.match(diagnostic.message,/Uses 19; limit is 18/);
   assert.match(diagnostic.message,/"finish-18"/);
   assert.doesNotMatch(diagnostic.message,/unused/);
   assert.match(diagnostic.message,/Reuse one key for shared finishes/);
   return true;
  });
  await writeFile(file,JSON.stringify({...recipe,budget:{materials:19}}));
  assert.equal(JSON.parse((await inspect('--strict')).stdout).materials,19);
 }finally{await rm(dir,{recursive:true,force:true});}
});
