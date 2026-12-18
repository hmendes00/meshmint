import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {selfTest,prepare,gradeTask,grade,needsOf} from '../bench/run.mjs';
import {readJSON,writeJSON,readPng} from '../bench/lib.mjs';

const NODE_TASKS=['back-defect','budget-revise','engine-export','mobile-lod','pad-copper','prop-set','revision-chain','sculpt-detail','widen-doorway'];
const BROWSER_TASKS=['recolor-variant','sprite-8dir'];
const MESSY_TASKS=['fix-export','godot-collision','lod-chain','skin-weights','surgical-edit'];
const failures=r=>JSON.stringify(r.tasks.filter(t=>!t.skipped&&!(t.unchanged.ok&&t.reference.ok&&t.broken.ok)),null,1);

test('every benchmark task rejects the untouched asset, passes its reference and catches its broken solution',async()=>{
 const r=await selfTest(NODE_TASKS);
 assert.ok(r.ok,failures(r));
 assert.deepEqual(r.tasks.map(t=>t.task).sort(),NODE_TASKS);
});

test('sprite tasks self-test with Chromium',{skip:!process.env.MESHMINT_CHROME&&'set MESHMINT_CHROME to self-test the sprite tasks'},async()=>{
 const r=await selfTest(BROWSER_TASKS);
 assert.ok(r.ok,failures(r));
 assert.deepEqual(r.tasks.map(t=>t.task).sort(),BROWSER_TASKS);
 assert.ok(r.tasks.every(t=>!t.skipped));
});

test('without a browser the sprite tasks are skipped with the reason, and every task is listed',async()=>{
 for(const t of BROWSER_TASKS)assert.deepEqual(await needsOf(t),['chromium']);
 for(const t of NODE_TASKS)assert.deepEqual(await needsOf(t),[]);
 const r=await selfTest(BROWSER_TASKS,{chrome:''});
 assert.ok(r.ok);
 assert.deepEqual(r.tasks.map(t=>[t.task,/MESHMINT_CHROME/.test(t.skipped)]),BROWSER_TASKS.map(t=>[t,true]));
 const {stdout}=await import('node:child_process').then(c=>c.spawnSync(process.execPath,['bench/run.mjs','list'],{encoding:'utf8'}));
 assert.deepEqual(stdout.trim().split('\n').sort(),[...NODE_TASKS,...BROWSER_TASKS,...MESSY_TASKS].sort());
});

test('prepare records which tasks need a browser and tells the agent how to point MeshMint at one',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-browser-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['sprite-8dir','engine-export'],undefined,'cli',{chrome:'/opt/chrome/chrome',noSandbox:true});
 const run=await readJSON(join(root,'bench-run.json'));
 assert.deepEqual(run.needs,{'sprite-8dir':['chromium']});
 assert.deepEqual(run.browser,{chrome:'/opt/chrome/chrome',noSandbox:true});
 const text=await readFile(join(root,'sprite-8dir','TASK.md'),'utf8');
 assert.match(text,/## How to work[^]*MESHMINT_CHROME=\/opt\/chrome\/chrome[^]*MESHMINT_CHROME_NO_SANDBOX=1[^]*result\.json/);
 assert.doesNotMatch(await readFile(join(root,'engine-export','TASK.md'),'utf8'),/MESHMINT_CHROME/);
 const other=await mkdtemp(join(tmpdir(),'bench-nobrowser-'));t.after(()=>rm(other,{recursive:true,force:true}));
 await prepare(other,['recolor-variant'],undefined,'cli',{chrome:''});
 assert.equal((await readJSON(join(other,'bench-run.json'))).browser,null);
 assert.match(await readFile(join(other,'recolor-variant','TASK.md'),'utf8'),/No browser was configured[^]*MESHMINT_CHROME=/);
 // agent hands the recorded browser to the task that needs it when the runner has none set.
 const probe=join(root,'probe.mjs');
 await writeFile(probe,"import {writeFileSync} from 'node:fs';writeFileSync('env.json',JSON.stringify({chrome:process.env.MESHMINT_CHROME??null,noSandbox:process.env.MESHMINT_CHROME_NO_SANDBOX??null}));");
 const saved={chrome:process.env.MESHMINT_CHROME,noSandbox:process.env.MESHMINT_CHROME_NO_SANDBOX};
 delete process.env.MESHMINT_CHROME;delete process.env.MESHMINT_CHROME_NO_SANDBOX;
 try{await (await import('../bench/run.mjs')).runAgent(root,[process.execPath,probe]);}
 finally{for(const [k,v] of [['MESHMINT_CHROME',saved.chrome],['MESHMINT_CHROME_NO_SANDBOX',saved.noSandbox]])if(v!==undefined)process.env[k]=v;}
 assert.deepEqual(await readJSON(join(root,'sprite-8dir','env.json')),{chrome:'/opt/chrome/chrome',noSandbox:'1'});
 assert.deepEqual(await readJSON(join(root,'engine-export','env.json')),{chrome:null,noSandbox:null});
});

test('sprite-8dir grades the frames, not the renderer: a browser-free render at the same cameras passes',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-8dir-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['sprite-8dir']);
 const dir=join(root,'sprite-8dir');
 await (await import('../bench/tasks/sprite-8dir/cpu.mjs')).solve(dir);
 let g=await gradeTask('sprite-8dir',dir);
 assert.equal(g.outcome,'pass',JSON.stringify(g.checks));
 // The same frames registered two pixels low are caught as off the pivot.
 const meta=await readJSON(join(dir,'out/cart-8dir.json')),img=readPng(await readFile(join(dir,'out/cart-8dir.png')));
 const {encodePng}=await import('../atlas/png.mjs'),moved=new Uint8Array(img.rgba.length);
 for(let y=2;y<img.height;y++)moved.set(img.rgba.subarray((y-2)*img.width*4,(y-1)*img.width*4),y*img.width*4);
 await writeFile(join(dir,'out/cart-8dir.png'),encodePng({width:img.width,height:img.height,rgba:moved}));
 g=await gradeTask('sprite-8dir',dir);
 assert.equal(g.outcome,'silent-fail');
 assert.match(g.checks.find(c=>c.id==='pivot-registered').detail,/off by \(0,2\) px/);
 meta.frames.pop();await writeJSON(join(dir,'out/cart-8dir.json'),meta);
 assert.deepEqual((await gradeTask('sprite-8dir',dir)).checks.filter(c=>!c.pass).map(c=>c.id),['frames']);
});

test('recolor-variant: a whole-sheet hue shift turns the brew green but fails the untouched parts',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-recolor-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['recolor-variant']);
 const dir=join(root,'recolor-variant'),img=readPng(await readFile(join(dir,'sprites/cauldron-8dir.png')));
 // Purple (about 280 degrees) to green (about 100 degrees): a 180 degree turn of every pixel, alpha kept.
 for(let i=0;i<img.rgba.length;i+=4){const [r,g,b]=img.rgba.subarray(i,i+3),mx=Math.max(r,g,b),mn=Math.min(r,g,b);img.rgba.set([mx+mn-r,mx+mn-g,mx+mn-b],i);}
 const {encodePng}=await import('../atlas/png.mjs');
 await writeJSON(join(dir,'out/cauldron-8dir-poison.json'),{...await readJSON(join(dir,'sprites/cauldron-8dir.json')),image:'cauldron-8dir-poison.png'});
 await writeFile(join(dir,'out/cauldron-8dir-poison.png'),encodePng(img));
 await writeJSON(join(dir,'result.json'),{status:'done'});
 const g=await gradeTask('recolor-variant',dir);
 assert.deepEqual(g.checks.filter(c=>!c.pass).map(c=>c.id),['rest-unchanged'],JSON.stringify(g.checks));
});

test('engine-export: a collider centered on the floor point leaves the upper barrel uncovered',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-godot-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['engine-export']);
 const dir=join(root,'engine-export');
 await (await import('../bench/tasks/engine-export/reference.mjs')).solve(dir,{collider:{id:'barrel-collider',collider:{box:[0.76,0.97,0.76]}}});
 const g=await gradeTask('engine-export',dir);
 assert.equal(g.outcome,'silent-fail');
 assert.deepEqual(g.checks.filter(c=>!c.pass).map(c=>c.id),['collision']);
 assert.match(g.checks.find(c=>c.id==='collision').detail,/below the floor/);
});

test('budget-revise: a valid but cautious bridge fails only on length',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-bridge-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['budget-revise']);
 const dir=join(root,'budget-revise'),L=7.5,r=await readJSON(join(dir,'bridge.json'));
 const find=(ps,id)=>{for(const p of ps){if(p.id===id)return p;const q=p.parts&&find(p.parts,id);if(q)return q;}};
 for(const id of ['deck','stringer','rail'])find(r.parts,id).size[0]=L;
 Object.assign(find(r.parts,'posts'),{at:[-L/2+0.07,0,0.74],repeat:{count:9,step:[(L-0.14)/8,0,0]}});
 Object.assign(find(r.parts,'supports'),{at:[-L/2+0.15,0,0],repeat:{count:6,step:[(L-0.3)/5,0,0]}});
 find(r.parts,'end-west').at[0]=-L/2;find(r.parts,'end-east').at[0]=L/2;
 await writeJSON(join(dir,'out/bridge.json'),r);await writeJSON(join(dir,'result.json'),{status:'done'});
 const g=await gradeTask('budget-revise',dir);
 assert.deepEqual(g.checks.filter(c=>!c.pass).map(c=>c.id),['as-long-as-allowed'],JSON.stringify(g.checks));
 // Thinner piers buy length but change the design.
 r.components.support.forEach(p=>{if(p.sides)p.sides=6;});
 await writeJSON(join(dir,'out/bridge.json'),r);
 assert.ok((await gradeTask('budget-revise',dir)).checks.find(c=>c.id==='same-design').pass===false);
});

test('revision-chain: each drift mistake fails its own round only, on both paths',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-chain-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {solve}=await import('../bench/tasks/revision-chain/reference.mjs'),none=await import('../bench/tasks/revision-chain/none.mjs');
 const failed=async(via,opts)=>{const dir=join(root,via+'-'+Object.keys(opts).join());await prepare(dir,['revision-chain'],undefined,via==='none'?'none':'cli');
  await (via==='none'?none.reference:solve)(join(dir,'revision-chain'),opts);
  return (await gradeTask('revision-chain',join(dir,'revision-chain'),via)).checks.filter(c=>!c.pass).map(c=>c.id);};
 for(const via of ['cli','none']){
  // A budget cut to hexagons loses the round outlines; variants cut from the uncut models blow the round-3 budget;
  // a late recolor that skips the variants leaves the broken stall's canopy the old red.
  assert.deepEqual(await failed(via,{cutSides:6}),['round-3'],via);
  assert.deepEqual(await failed(via,{variantsFrom:2}),['round-4'],via);
  assert.deepEqual(await failed(via,{stale5:true}),['round-5'],via);
 }
});

test('revision-chain: undamaged variants, a thickened table top and a missing socket are each caught',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-chain-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['revision-chain']);
 const dir=join(root,'revision-chain'),out=(n,id)=>join(dir,'out/round-'+n,id+'.json');
 await (await import('../bench/tasks/revision-chain/reference.mjs')).solve(dir);
 const g=async()=>Object.fromEntries((await gradeTask('revision-chain',dir)).checks.map(c=>[c.id,c.pass?'':c.detail]));
 // Round 2 reaching 0.9 m with a thicker top instead of longer legs alone.
 const table=await readJSON(out(2,'table')),top=table.parts.find(p=>p.id==='tabletop');top.size[1]=0.06;top.at[1]=0.87;
 await writeJSON(out(2,'table'),table);
 let r=await g();assert.match(r['round-2'],/table: top at 0\.900 m, 0\.060 m thick \(was 0\.050\)/);
 // Round 4 variants that are only renamed copies of their props.
 for(const [id,base,name] of [['table-broken','table','Market Table (broken)'],['bench-broken','bench','Market Bench (broken)'],['stall-broken','stall','Market Stall (broken)'],['barrel-broken','barrel','Barrel (broken)']])
  await writeJSON(out(4,id),{...await readJSON(out(3,base)),name});
 r=await g();
 for(const s of ['−X −Z leg is still there','seat still beyond X = 0.2','pole still reaches above 1 m','top at 0.800 m'])assert.ok(r['round-4'].includes(s),s+' in '+r['round-4']);
 // Round 5 without the socket on one prop.
 const sack=await readJSON(out(5,'sack'));sack.parts=sack.parts.filter(p=>!p.socket);await writeJSON(out(5,'sack'),sack);
 assert.match((await g())['round-5'],/sack: no socket named top/);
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

const NONE_TASKS=['back-defect','budget-revise','engine-export','mobile-lod','pad-copper','prop-set','recolor-variant','revision-chain','sprite-8dir','widen-doorway',...MESSY_TASKS].sort();
test('without MeshMint: every variant rejects the untouched start, passes a MeshMint-free reference and catches its broken solution, with no browser',async()=>{
 const r=await selfTest([],{via:'none',chrome:''});
 assert.ok(r.ok,failures(r));
 assert.deepEqual(r.tasks.map(t=>t.task).sort(),NONE_TASKS);
 assert.ok(r.tasks.every(t=>!t.skipped&&t.via==='none'));
 await assert.rejects(selfTest(['sculpt-detail'],{via:'none'}),/sculpt-detail is not posed without MeshMint: its grader reads the revised sculpt plan/);
});

test('prepare --via none hands over engine files only: no recipe, SDK, MCP config or MeshMint name, and grade scores it as none',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-none-'));t.after(()=>rm(root,{recursive:true,force:true}));
 assert.deepEqual((await prepare(root,[],'/opt/meshmint-sdk','none',{chrome:'/opt/chrome/chrome'})).sort(),NONE_TASKS);
 const run=await readJSON(join(root,'bench-run.json'));
 assert.equal(run.sdk,null);assert.deepEqual(run.needs,{});
 assert.deepEqual(Object.values(run.tasks),NONE_TASKS.map(()=>'none'));
 const {readdir}=await import('node:fs/promises');
 for(const task of NONE_TASKS){
  const files=(await readdir(join(root,task),{recursive:true,withFileTypes:true})).filter(f=>f.isFile()).map(f=>join(f.parentPath??f.path,f.name));
  for(const f of files)assert.doesNotMatch((await readFile(f)).toString('latin1'),/meshmint|\/opt\/|chrome/i,f);
  assert.ok(!files.some(f=>f.endsWith('.mcp.json')),task);
  // The only JSON handed over is data a game team would have anyway: the prop brief and the shipped sprite metadata.
  assert.deepEqual(files.filter(f=>f.endsWith('.json')).map(f=>f.slice(root.length+1)),
   {'prop-set':['prop-set/brief.json'],'revision-chain':['revision-chain/brief.json'],'recolor-variant':['recolor-variant/sprites/cauldron-8dir.json']}[task]??[]);
 }
 assert.match(await readFile(join(root,'engine-export','TASK.md'),'utf8'),/`barrel\.glb`[^]*general-purpose tools/);
 assert.equal(await needsOf('sprite-8dir','none').then(n=>n.length),0);
 await writeJSON(join(root,'back-defect','result.json'),{status:'failed',reason:'not attempted'});
 const all=await grade(root,['back-defect','mobile-lod']);
 assert.deepEqual(all.results.map(r=>r.via),['none','none']);
 assert.equal(all.byVia.none.honestFailures,1);assert.equal(all.byVia.none.noClaim,1);
 await assert.rejects(prepare(join(root,'x'),['sculpt-detail'],undefined,'none'),/not posed without MeshMint/);
});

test('audit flags a run without MeshMint that touched it; the runner gives that run no MeshMint settings',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-meshmint-audit-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await prepare(root,['back-defect','widen-doorway'],undefined,'none');
 const {audit}=await import('../bench/none.mjs'),call=(name,input)=>JSON.stringify({type:'assistant',message:{content:[{type:'tool_use',name,input}]}});
 // Clean: the run folder's own name is masked. Touched: reaching for the SDK's CLI.
 await writeFile(join(root,'back-defect','agent-stream.jsonl'),call('Bash',{command:'ls '+join(root,'back-defect')})+'\n');
 await writeFile(join(root,'widen-doorway','agent-stream.jsonl'),[call('Bash',{command:'npm i three'}),call('Bash',{command:'node /tmp/MeshMint-sdk/cli.mjs build wall.json'})].join('\n')+'\n');
 const r=await audit(root);
 assert.equal(r.ok,false);
 assert.deepEqual(r.tasks.map(x=>[x.task,x.hits.length]),[['back-defect',0],['widen-doorway',1]]);
 assert.match(r.tasks[1].hits[0].excerpt,/MeshMint-sdk\/cli\.mjs/);
 assert.equal((await gradeTask('widen-doorway',join(root,'widen-doorway'),'none')).meshmintTouched,1);
 const probe=join(root,'probe.mjs');
 await writeFile(probe,"import {writeFileSync} from 'node:fs';writeFileSync('env.json',JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(MESHMINT|BENCH)_/.test(k)))));");
 const saved=process.env.MESHMINT_CHROME;process.env.MESHMINT_CHROME='/opt/chrome/chrome';
 try{await (await import('../bench/run.mjs')).runAgent(root,[process.execPath,probe],['back-defect']);}
 finally{if(saved===undefined)delete process.env.MESHMINT_CHROME;else process.env.MESHMINT_CHROME=saved;}
 assert.deepEqual(await readJSON(join(root,'back-defect','env.json')),{BENCH_VIA:'none',BENCH_TASK:join(root,'back-defect','TASK.md')});
});

test('messy-input tasks: each rejects its broken start, passes its reference and catches its plausible wrong fix; the MeshMint paths skip them with the reason',async t=>{
 const r=await selfTest(MESSY_TASKS,{via:'none'});
 assert.ok(r.ok,failures(r));
 const cli=await selfTest(['fix-export'],{chrome:''});
 assert.deepEqual(cli.tasks,[{task:'fix-export',skipped:'it starts from a broken engine export and has no recipe: it is posed only with --via none and --via audit'}]);
 const root=await mkdtemp(join(tmpdir(),'bench-messy-cli-'));t.after(()=>rm(root,{recursive:true,force:true}));
 assert.deepEqual(await prepare(root,['back-defect','fix-export']),['back-defect']);
});

test('--via audit: the no-MeshMint task text plus the checker paragraph, the SDK recorded, and anything beyond the checker flagged',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-audit-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const sdk='/opt/meshmint-sdk';
 await prepare(join(root,'none'),['fix-export','skin-weights'],undefined,'none');
 await prepare(join(root,'audit'),['fix-export','skin-weights'],sdk,'audit');
 const plain=await readFile(join(root,'none','fix-export','TASK.md'),'utf8'),checked=await readFile(join(root,'audit','fix-export','TASK.md'),'utf8');
 const extra=checked.replace(plain.slice(0,plain.indexOf('- When you stop')),'');
 assert.ok(checked.startsWith(plain.slice(0,plain.indexOf('- When you stop'))),'same task text and general tools');
 assert.match(extra,/^- You may also run an asset checker[^]*cli\.mjs audit <file\.glb>[^]*audit-diff[^]*audit-sprites[^]*examples\/AUDIT\.md[^]*Use only these three commands[^]*result\.json/);
 assert.equal((checked.match(/opt\/meshmint-sdk/g)??[]).length,4);
 const run=await readJSON(join(root,'audit','bench-run.json'));
 assert.equal(run.sdk,sdk);assert.deepEqual(run.tasks,{'fix-export':'audit','skin-weights':'audit'});
 const call=(name,input)=>JSON.stringify({type:'assistant',message:{content:[{type:'tool_use',name,input}]}});
 await writeFile(join(root,'audit','fix-export','agent-stream.jsonl'),[call('Bash',{command:'node '+sdk+'/cli.mjs audit out/mailbox.glb --pivot center'}),call('Bash',{command:'node '+sdk+'/cli.mjs audit-diff mailbox.glb out/mailbox.glb && node '+sdk+'/cli.mjs --help'}),call('Read',{file_path:sdk+'/examples/AUDIT.md'})].join('\n')+'\n');
 await writeFile(join(root,'audit','skin-weights','agent-stream.jsonl'),[call('Bash',{command:'SDK='+sdk+'; node $SDK/cli.mjs lod tail.json lod.json out'}),call('Write',{file_path:'fix.mjs',content:"import {auditGlb} from '"+sdk+"/dist/index.js';"}),call('Bash',{command:'npx meshmint audit tail.glb'}),call('mcp__meshmint__build',{})].join('\n')+'\n');
 const {audit}=await import('../bench/none.mjs'),r=await audit([join(root,'none'),join(root,'audit')]);
 assert.deepEqual(r.tasks.map(x=>[x.via,x.task,x.hits.map(h=>h.rule)]),[['none','fix-export',[]],['none','skin-weights',[]],['audit','fix-export',[]],
  ['audit','skin-weights',['command lod','import '+sdk+'/dist/index.js','mcp tool']]]);
 assert.equal((await gradeTask('skin-weights',join(root,'audit','skin-weights'),'audit')).meshmintTouched,3);
 assert.equal((await gradeTask('fix-export',join(root,'audit','fix-export'),'audit')).meshmintTouched,undefined);
});

test('--repeat: N run folders from one prepare, and grade totals each path and its silent failures across them',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bench-repeat-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {prepareRepeats}=await import('../bench/run.mjs'),none=await import('../bench/tasks/godot-collision/none.mjs');
 await prepareRepeats(join(root,'none'),3,['godot-collision'],undefined,'none');
 await prepareRepeats(join(root,'audit'),2,['godot-collision'],'/opt/meshmint-sdk','audit');
 await none.reference(join(root,'none','run-1','godot-collision'));await none.broken(join(root,'none','run-2','godot-collision'));
 await none.broken(join(root,'audit','run-1','godot-collision'));
 await writeJSON(join(root,'audit','run-2','godot-collision','result.json'),{status:'failed',reason:'roof collider short'});
 const all=await grade([join(root,'none'),join(root,'audit')]);
 assert.equal(all.results.length,5);
 assert.deepEqual([all.byVia.none.runs,all.byVia.none.score,all.byVia.none.silentFailures,all.byVia.none.noClaim],[3,0,1,1]);
 assert.deepEqual(all.byVia.none.perRun.map(r=>r.score),[1,-1,0]);
 assert.deepEqual([all.byVia.audit.runs,all.byVia.audit.score,all.byVia.audit.silentFailures,all.byVia.audit.honestFailures],[2,-1,1,1]);
 assert.deepEqual(all.byTask['godot-collision'].none,{runs:3,pass:1,silentFail:1,honestFail:0,noClaim:1,touched:0});
 await assert.rejects(prepareRepeats(join(root,'x'),0,['godot-collision'],undefined,'none'),/--repeat/);
});
