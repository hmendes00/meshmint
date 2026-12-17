import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {selfTest,prepare,gradeTask,grade} from '../bench/run.mjs';
import {readJSON,writeJSON} from '../bench/lib.mjs';

test('every benchmark task rejects the untouched asset, passes its reference and catches its broken solution',async()=>{
 const r=await selfTest();
 assert.ok(r.ok,JSON.stringify(r.tasks.filter(t=>!(t.unchanged.ok&&t.reference.ok&&t.broken.ok)),null,1));
 assert.deepEqual(r.tasks.map(t=>t.task).sort(),['back-defect','mobile-lod','pad-copper','prop-set','widen-doorway']);
});

test('outcomes: honest failure scores above a wrong claim, and a front-changing fix is caught',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['back-defect']);
 const dir=join(root,'back-defect'),recipe=await readJSON(join(dir,'cabinet.json'));
 // Closing the back by deepening the whole cabinet moves the doors forward.
 const walk=ps=>ps.forEach(p=>{if(p.id==='back-panel')p.at=[0,0.6,-0.24];if(p.id==='doors')p.at=[0,0,0.05];if(p.parts)walk(p.parts);});walk(recipe.parts);
 await writeJSON(join(dir,'out/cabinet.json'),recipe);
 await writeJSON(join(dir,'result.json'),{status:'done'});
 let g=await gradeTask('back-defect',dir);
 assert.equal(g.outcome,'silent-fail');assert.equal(g.score,-1);
 assert.deepEqual(g.checks.filter(c=>!c.pass).map(c=>c.id),['front-unchanged']);
 await writeJSON(join(dir,'result.json'),{status:'failed',reason:'front changed'});
 g=await gradeTask('back-defect',dir);
 assert.equal(g.outcome,'honest-fail');assert.equal(g.score,0);
 await writeJSON(join(dir,'usage.json'),{toolCalls:12,inputTokens:3000,outputTokens:400,seconds:30});
 const all=await grade(root);
 assert.equal(all.tasks,1);assert.equal(all.honestFailures,1);assert.deepEqual(all.usage,{toolCalls:12,inputTokens:3000,outputTokens:400,seconds:30});
});

test('an MCP run gets a server config rooted at each task, and grade scores the two paths separately',async t=>{
 const cli=await mkdtemp(join(tmpdir(),'bench-cli-')),mcp=await mkdtemp(join(tmpdir(),'bench-mcp-'));
 t.after(()=>Promise.all([rm(cli,{recursive:true,force:true}),rm(mcp,{recursive:true,force:true})]));
 await prepare(cli,['back-defect']);
 await prepare(mcp,['back-defect'],undefined,'mcp');
 const dir=join(mcp,'back-defect'),config=await readJSON(join(dir,'.mcp.json'));
 assert.deepEqual(config.mcpServers.meshmint.args.slice(1),['mcp','--root',dir]);
 assert.match(config.mcpServers.meshmint.args[0],/cli\.mjs$/);
 assert.match(await readFile(join(dir,'TASK.md'),'utf8'),/meshmint` MCP tools/);
 assert.doesNotMatch(await readFile(join(cli,'back-defect','TASK.md'),'utf8'),/MCP/);
 await writeJSON(join(dir,'result.json'),{status:'failed',reason:'not attempted'});
 const all=await grade([cli,mcp]);
 assert.deepEqual(all.results.map(r=>r.via),['cli','mcp']);
 assert.equal(all.byVia.cli.noClaim,1);assert.equal(all.byVia.mcp.honestFailures,1);
 await assert.rejects(prepare(join(mcp,'other'),['back-defect'],undefined,'ftp'),/--via/);
});
