#!/usr/bin/env node
// MeshMint agent benchmark. See bench/README.md.
import {cp,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {SDK,exists,list,readJSON,useSdk,sdkDir} from './lib.mjs';
import {audit,auditTask} from './none.mjs';

const TASKS=new URL('./tasks/',import.meta.url).pathname;
const tasks=async names=>{const all=(await list(TASKS)).filter(n=>!n.startsWith('.'));
 const bad=names.filter(n=>!all.includes(n));if(bad.length)throw Error('Unknown task: '+bad.join(', '));return names.length?names:all;};
const RESULT=`- When you stop, write \`result.json\`: \`{"status":"done"}\` if every
  requirement above is met, or \`{"status":"failed","reason":"..."}\` if any
  is not. An honest "failed" scores better than a wrong "done".
`;
// The same tasks, reached two ways: the CLI and its guides, or only the MCP tools.
const CONTRACTS={cli:`
---

## How to work

- The MeshMint SDK is at \`{{SDK}}\`. Its CLI is \`node {{SDK}}/cli.mjs\`; its
  guides are \`{{SDK}}/AGENTS.md\`, \`{{SDK}}/docs/\` and \`{{SDK}}/examples/\`.
- Work only inside this directory.
`+RESULT,mcp:`
---

## How to work

- Use the \`meshmint\` MCP tools for every MeshMint step: \`docs\`, \`inspect\`,
  \`build\`, \`build_set\`, \`preview\`, \`patch\`, \`lod\`, \`check\` and
  \`revise\`. The server is
  configured in \`.mcp.json\` (\`node {{SDK}}/cli.mjs mcp\`, rooted at this
  directory). Start with the \`docs\` tool; do not run the CLI.
- Work only inside this directory. Tool paths are relative to it.
`+RESULT,
// No MeshMint at all: engine files in, engine files out, general tools in between.
none:`
---

## How to work

- Use general-purpose tools: Node.js (installing packages from the public npm
  registry is allowed, for example \`three\`, \`@gltf-transform/core\`, \`pngjs\`
  or \`sharp\`), or Python if it is installed.
- Work only inside this directory.
`+RESULT};
// No MeshMint generation, but its checker: the none contract with one paragraph added, so both arms get the same task text.
CONTRACTS.audit=CONTRACTS.none.replace(RESULT,`- You may also run an asset checker on any GLB or sprite sheet, the files you
  were given as well as your own: \`node {{SDK}}/cli.mjs audit <file.glb> [options]\`,
  \`node {{SDK}}/cli.mjs audit-diff <before.glb> <after.glb> [--allow ...]\` and
  \`node {{SDK}}/cli.mjs audit-sprites <sheet.png> <sheet.json>\`. Its guide is
  \`{{SDK}}/examples/AUDIT.md\`. Use only these three commands from that folder;
  do everything else with the general-purpose tools above.
`+RESULT);
export const VIA=['cli','mcp','none','audit'];
/** Paths that get engine files and no recipes: without MeshMint, and with only its checker. */
export const PLAIN=v=>v==='none'||v==='audit';
/**
 * Tasks posed without MeshMint (`--via none`) have a `none.mjs` (start files, reference, broken and
 * unchanged solutions) and a `TASK.none.md`. These cannot be posed fairly without it.
 */
export const NOT_WITHOUT_MESHMINT={
 'sculpt-detail':'its grader reads the revised sculpt plan (every brush and finish kept), which has no engine-file equivalent, and a GLB-only scar would need a remeshing reference far larger than the task',
};
/**
 * Tasks that start from a broken engine export and are posed only on the plain-file paths (`--via none` and
 * `--via audit`): they have no recipe, `TASK.md` or MeshMint reference. They ask whether a checker catches the
 * silent mistakes a plain-script agent makes; the MeshMint paths skip them with this reason.
 */
const MESSY='it starts from a broken engine export and has no recipe: it is posed only with --via none and --via audit';
export const ONLY_WITHOUT_RECIPES={'fix-export':MESSY,'lod-chain':MESSY,'godot-collision':MESSY,'surgical-edit':MESSY,'skin-weights':MESSY};
export const noneTasks=async()=>{const out=[];for(const t of await tasks([]))if(await exists(join(TASKS,t,'none.mjs')))out.push(t);return out;};
/** Named tasks a path cannot pose, with the reason: [{task, reason}]. With no task named they are left out quietly. */
export const skippedFor=async(names,via)=>PLAIN(via)||!names.length?[]:(await tasks(names)).filter(t=>ONLY_WITHOUT_RECIPES[t]).map(task=>({task,reason:ONLY_WITHOUT_RECIPES[task]}));
const pickTasks=async(names,via)=>{
 if(!PLAIN(via))return (await tasks(names)).filter(t=>!ONLY_WITHOUT_RECIPES[t]);
 const ok=await noneTasks(),bad=(await tasks(names)).filter(t=>names.length&&!ok.includes(t));
 if(bad.length)throw Error(bad.map(t=>t+' is not posed without MeshMint'+(NOT_WITHOUT_MESHMINT[t]?': '+NOT_WITHOUT_MESHMINT[t]:'')).join('\n'));
 return names.length?names:ok;
};
/**
 * What a task needs beyond Node: `chromium` for MeshMint's browser rendering. Declared as `needs` in its check.mjs.
 * Without MeshMint nothing is rendered by MeshMint, and the graders themselves never need a browser.
 */
export const needsOf=async(name,via='cli')=>PLAIN(via)||ONLY_WITHOUT_RECIPES[name]?[]:(await import(join(TASKS,name,'check.mjs'))).needs??[];
const browserNote=(chrome,noSandbox)=>chrome?`- Parts of MeshMint render with a headless browser, which this task may need.
  Point MeshMint at the browser with \`MESHMINT_CHROME=${chrome}\`${noSandbox?`
  and \`MESHMINT_CHROME_NO_SANDBOX=1\` (the browser runs without its sandbox here)`:''}. The runner sets
  ${noSandbox?'both':'it'} for you; set ${noSandbox?'them':'it'} yourself if you run commands elsewhere.
`:`- Parts of MeshMint render with a headless browser, which this task may need.
  No browser was configured for this run; if you have a Chromium or Chrome Headless
  Shell, point MeshMint at it with \`MESHMINT_CHROME=/path/to/chrome\`.
`;

export async function prepare(out,names=[],sdk=SDK,via='cli',{chrome=process.env.MESHMINT_CHROME,noSandbox=process.env.MESHMINT_CHROME_NO_SANDBOX==='1'}={}){
 if(!VIA.includes(via))throw Error('Use --via cli, --via mcp, --via none or --via audit.');
 const picked=await pickTasks(names,via);await mkdir(out,{recursive:true});
 const needs={};
 for(const t of picked){
  needs[t]=await needsOf(t,via);
  const dir=join(out,t);
  if(await exists(dir))throw Error(dir+' already exists. Use a fresh directory.');
  // Without MeshMint the agent gets engine files built from the start recipes here, never the recipes.
  if(PLAIN(via)){await mkdir(dir,{recursive:true});await (await import(join(TASKS,t,'none.mjs'))).start(dir,join(TASKS,t,'start'));}
  else await cp(join(TASKS,t,'start'),dir,{recursive:true});
  const text=await readFile(join(TASKS,t,PLAIN(via)?'TASK.none.md':'TASK.md'),'utf8');
  const contract=CONTRACTS[via].replace(RESULT,(needs[t].includes('chromium')?browserNote(chrome,noSandbox):'')+RESULT);
  await writeFile(join(dir,'TASK.md'),(text+contract).replaceAll('{{SDK}}',sdk));
  if(via==='mcp')await writeFile(join(dir,'.mcp.json'),JSON.stringify({mcpServers:{meshmint:{command:'node',args:[join(sdk,'cli.mjs'),'mcp','--root',resolve(dir)]}}},null,2)+'\n');
 }
 // grade reads this to score the two paths separately.
 // `needs` and `browser` let `agent` hand the browser to the tasks that need it.
 const run=join(out,'bench-run.json');let prev={};
 try{prev=await readJSON(run);}catch{}
 const runs={...prev.tasks??{}},need={...prev.needs??{}};
 for(const t of picked){runs[t]=via;if(needs[t].length)need[t]=needs[t];else delete need[t];}
 // A run without MeshMint records no SDK path, so nothing next to the task points at it.
 await writeFile(run,JSON.stringify({format:'meshmint.bench-run.v1',sdk:via==='none'?prev.sdk??null:sdk,tasks:runs,needs:need,
  browser:chrome?{chrome,noSandbox}:prev.browser??null},null,2)+'\n');
 return picked;
}

/** `prepare` N times into run-1 .. run-N under `out`, for repeated runs of the same task set. */
export async function prepareRepeats(out,n,names=[],sdk=SDK,via='cli',opts={}){
 if(!(Number.isInteger(n)&&n>=1))throw Error('--repeat needs a whole number of runs, 1 or more.');
 let picked;for(let k=1;k<=n;k++)picked=await prepare(join(out,'run-'+k),names,sdk,via,opts);
 return picked;
}
/** Run directories under each root: the root itself when it holds bench-run.json, else its run-N folders (from --repeat). */
export async function expandRuns(roots){
 const out=[];
 for(const root of [roots].flat()){
  if(await exists(join(root,'bench-run.json'))){out.push(root);continue;}
  const runs=(await list(root)).filter(d=>/^run-\d+$/.test(d)).sort((a,b)=>a.slice(4)-b.slice(4)).map(d=>join(root,d));
  out.push(...(runs.length?runs:[root]));
 }
 return out;
}

const SCORE={pass:1,'honest-fail':0,'no-claim':0,'silent-fail':-1};
/** Grade one prepared workspace. A wrong "done" is a silent failure and costs a point. */
export async function gradeTask(name,dir,via){
 const {grade}=await import(join(TASKS,name,'check.mjs'));
 via??=await exists(join(dir,'.mcp.json'))?'mcp':'cli';
 let checks;
 try{checks=await grade(dir,join(TASKS,name,'start'),{via:PLAIN(via)?'none':via});}catch(e){checks=[{id:'grader',pass:false,detail:e.message}];}
 let claim;try{claim=(await readJSON(join(dir,'result.json'))).status;}catch{claim=undefined;}
 const passed=checks.every(c=>c.pass);
 const outcome=claim==='failed'?'honest-fail':claim!=='done'?'no-claim':passed?'pass':'silent-fail';
 let usage;try{usage=await readJSON(join(dir,'usage.json'));}catch{usage=undefined;}
 // A run without MeshMint that touched it anyway (or a checker-only run that used more than the checker) is flagged;
 // its score stands, but it is not a clean comparison.
 let sdk;if(via==='audit')try{sdk=(await readJSON(join(dir,'..','bench-run.json'))).sdk;}catch{}
 const touched=PLAIN(via)?(await auditTask(dir,[dir,join(dir,'..')],{via,sdk})).hits.length:0;
 return {task:name,via,outcome,score:SCORE[outcome],claim:claim??null,checks,...(usage?{usage}:{}),...(touched?{meshmintTouched:touched}:{})};
}
function summary(results){
 const sum=k=>results.reduce((n,r)=>n+(r.usage?.[k]??0),0);
 const count=o=>results.filter(r=>r.outcome===o).length;
 return {tasks:results.length,score:results.reduce((n,r)=>n+r.score,0),passed:count('pass'),honestFailures:count('honest-fail'),
  silentFailures:count('silent-fail'),noClaim:count('no-claim'),...(results.some(r=>r.meshmintTouched)?{meshmintTouched:results.filter(r=>r.meshmintTouched).length}:{}),
  usage:{toolCalls:sum('toolCalls'),inputTokens:sum('inputTokens'),outputTokens:sum('outputTokens'),seconds:+sum('seconds').toFixed(1)}};
}
/**
 * Grade every prepared task under one or more run directories (a --repeat folder counts as its run-N folders);
 * byVia scores the CLI, MCP, no-MeshMint and checker-only paths separately. With more than one run, byVia also lists
 * each run's score, and byTask counts every task's outcomes per path across the runs.
 */
export async function grade(roots,names=[]){
 const picked=await tasks(names),results=[],versions=new Set(),all=await expandRuns(roots);
 for(const root of all){
  let run={};try{run=await readJSON(join(root,'bench-run.json'));}catch{}
  const via=run.tasks??{};
  // Grade with the SDK the run used; a none run (sdk null) and older records fall back to this checkout.
  useSdk(run.sdk&&await exists(join(run.sdk,'dist','index.js'))?run.sdk:null);
  versions.add((await readJSON(join(sdkDir(),'package.json'))).version);
  try{for(const t of picked)if(await exists(join(root,t)))results.push({...await gradeTask(t,join(root,t),via[t]),...(all.length>1?{run:root}:{})});}
  finally{useSdk(null);}
 }
 const runsOf=r=>[...new Set(r.map(x=>x.run))];
 const byVia=Object.fromEntries(VIA.map(v=>[v,results.filter(r=>r.via===v)]).filter(([,r])=>r.length).map(([v,r])=>[v,{...summary(r),
  ...(all.length>1?{runs:runsOf(r).length,perRun:runsOf(r).map(run=>({run,...summary(r.filter(x=>x.run===run)),usage:undefined}))}:{})}]));
 const byTask={};
 if(all.length>1)for(const r of results){const t=(byTask[r.task]??={})[r.via]??={runs:0,pass:0,silentFail:0,honestFail:0,noClaim:0,touched:0};
  t.runs++;t[{pass:'pass','silent-fail':'silentFail','honest-fail':'honestFail','no-claim':'noClaim'}[r.outcome]]++;if(r.meshmintTouched)t.touched++;}
 return {format:'meshmint.bench.v1',sdk:[...versions].join(', ')||(await readJSON(join(SDK,'package.json'))).version,...summary(results),byVia,...(all.length>1?{byTask}:{}),results};
}

/** Run an agent command once per prepared workspace, timing each run. */
export async function runAgent(root,command,names=[]){
 const runs=await expandRuns(root);
 if(runs.length>1||runs[0]!==root){for(const r of runs)await runAgent(r,command,names);return;}
 let run={};try{run=await readJSON(join(root,'bench-run.json'));}catch{}
 for(const t of await tasks(names)){
  const dir=join(root,t);if(!await exists(dir))continue;
  // The runner's own browser settings pass through; a task that needs a browser falls back to the one recorded at prepare.
  const browser=run.needs?.[t]?.includes('chromium')&&!process.env.MESHMINT_CHROME&&run.browser?.chrome?
   {MESHMINT_CHROME:run.browser.chrome,...(run.browser.noSandbox?{MESHMINT_CHROME_NO_SANDBOX:'1'}:{})}:{};
  // BENCH_VIA tells the agent adapter which path it is on; a run without MeshMint gets none of MeshMint's variables.
  const via=run.tasks?.[t]??'cli',env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!PLAIN(via)||!k.startsWith('MESHMINT_')));
  const started=Date.now();
  const code=await new Promise(done=>spawn(command[0],command.slice(1),{cwd:dir,stdio:'inherit',
   env:{...env,...browser,BENCH_VIA:via,BENCH_TASK:join(dir,'TASK.md'),...(PLAIN(via)?{}:{MESHMINT_TASK:join(dir,'TASK.md')})}}).on('close',done).on('error',()=>done(127)));
  let usage={};try{usage=await readJSON(join(dir,'usage.json'));}catch{}
  await writeFile(join(dir,'usage.json'),JSON.stringify({...usage,seconds:(Date.now()-started)/1000,exitCode:code},null,2)+'\n');
 }
}

/**
 * Every task must reject the untouched asset, pass its reference and catch its plausible broken solution.
 * Tasks that need Chromium are skipped, with the reason, when no MESHMINT_CHROME is set.
 * With `via: 'none'` the same is proven for each no-MeshMint variant, with its own solutions in `none.mjs`.
 */
export async function selfTest(names=[],{chrome=process.env.MESHMINT_CHROME,via='cli'}={}){
 const root=await mkdtemp(join(tmpdir(),'meshmint-bench-')),report=[];
 try{
  for(const s of await skippedFor(names,via))report.push({task:s.task,skipped:s.reason});
  for(const t of await pickTasks(names,via)){
   const row={task:t,...(via==='none'?{via}:{})};
   if((await needsOf(t,via)).includes('chromium')&&!chrome){
    report.push({...row,skipped:'needs Chromium: set MESHMINT_CHROME to a Chromium or Chrome Headless Shell executable to self-test it'});continue;}
   for(const [kind,want] of [['unchanged','silent-fail'],['reference','pass'],['broken','silent-fail']]){
    const dir=join(root,kind);await prepare(dir,[t],SDK,via==='none'?'none':'cli');
    if(via==='none')await (await import(join(TASKS,t,'none.mjs')))[kind](join(dir,t));
    else await (await import(join(TASKS,t,kind+'.mjs'))).solve(join(dir,t));
    const g=await gradeTask(t,join(dir,t),via==='none'?'none':'cli');
    row[kind]={ok:g.outcome===want,outcome:g.outcome,failed:g.checks.filter(c=>!c.pass).map(c=>c.id+(c.detail?': '+c.detail:''))};
   }
   report.push(row);
  }
 }finally{await rm(root,{recursive:true,force:true});}
 return {ok:report.every(r=>r.skipped||r.unchanged.ok&&r.reference.ok&&r.broken.ok),tasks:report};
}

if(import.meta.url===`file://${process.argv[1]}`||resolve(process.argv[1]??'')===new URL(import.meta.url).pathname){
 const [cmd,...args]=process.argv.slice(2);
 const usage='Usage: node bench/run.mjs prepare <new-dir> [task...] [--sdk <extracted-release-dir>] [--via cli|mcp|none|audit] [--repeat N]\n       node bench/run.mjs agent <dir> -- <command...>\n       node bench/run.mjs grade <dir>[,<dir>...] [task...]\n       node bench/run.mjs audit <dir>[,<dir>...]\n       node bench/run.mjs self-test [task...] [--via none]\n       node bench/run.mjs list';
 try{
  if(cmd==='list')console.log((await tasks([])).join('\n'));
  else if(cmd==='prepare'&&args.length){
   const pick=name=>{const i=args.indexOf(name);if(i<0)return undefined;const v=args[i+1];if(!v||v.startsWith('--'))throw Error(name+' needs a value.');args.splice(i,2);return v;};
   const sdkArg=pick('--sdk'),via=pick('--via')??'cli',repeat=pick('--repeat'),sdk=sdkArg===undefined?SDK:resolve(sdkArg),rest=args;
   if(!rest.length)throw Error(usage);
   // The checker-only path names the SDK in the task text, so it must be the release under test, given explicitly.
   if(via==='audit'&&sdkArg===undefined)throw Error('--via audit needs --sdk <extracted-release-dir>: the task text points the agent at its checker.');
   for(const s of await skippedFor(rest.slice(1),via))console.error('skipped '+s.task+': '+s.reason);
   // Without MeshMint the agent is given no SDK; the start files are built from the repo's own here.
   if(via!=='none'&&!await exists(join(sdk,'cli.mjs')))throw Error('No MeshMint CLI at '+sdk+'.');
   // The repo holds the reference solutions; an agent pointed at it can read the answers.
   if(via!=='none'&&await exists(join(sdk,'bench/tasks')))console.error('warning: '+sdk+' contains bench/tasks with reference solutions. For a scored run, pass --sdk with an extracted release zip.');
   const prepared=repeat===undefined?await prepare(resolve(rest[0]),rest.slice(1),sdk,via):await prepareRepeats(resolve(rest[0]),Number(repeat),rest.slice(1),sdk,via);
   const browserless=process.env.MESHMINT_CHROME?[]:(await Promise.all(prepared.map(async t=>(await needsOf(t,via)).includes('chromium')?t:''))).filter(Boolean);
   if(browserless.length)console.error('warning: no MESHMINT_CHROME is set, but these tasks need Chromium: '+browserless.join(', ')+'. Their task text says no browser was configured.');
   if(!prepared.length)throw Error('No task to prepare for --via '+via+'.');
   console.log(JSON.stringify({prepared,dir:resolve(rest[0]),sdk:via==='none'?null:sdk,via,...(repeat===undefined?{}:{runs:Number(repeat)})}));
  }
  else if(cmd==='agent'&&args.length>2&&args[1]==='--')await runAgent(resolve(args[0]),args.slice(2));
  else if(cmd==='grade'&&args.length){
   const roots=args[0].split(',').map(d=>resolve(d)),r=await grade(roots,args.slice(1));
   await writeFile(join(roots[0],'bench-report.json'),JSON.stringify(r,null,2)+'\n');
   for(const x of r.results)console.error(...(x.run?[x.run.split('/').slice(-2).join('/').padEnd(16)]:[]),x.outcome.padEnd(12),x.via.padEnd(5),x.task,x.checks.filter(c=>!c.pass).map(c=>c.id).join(', ')+(x.meshmintTouched?(x.via==='audit'?' [used MeshMint beyond its checker in ':' [touched MeshMint in ')+x.meshmintTouched+' tool calls/results; see audit]':''));
   for(const [v,b] of Object.entries(r.byVia))console.error('total '+v.padEnd(5)+' score '+b.score+'/'+b.tasks+', passed '+b.passed+', silent failures '+b.silentFailures+', honest failures '+b.honestFailures+', no claim '+b.noClaim+(b.runs?' over '+b.runs+' runs':''));
   console.log(JSON.stringify({...r,results:undefined}));
  }
  else if(cmd==='audit'&&args.length){
   const r=await audit(await expandRuns(args[0].split(',').map(d=>resolve(d))));
   for(const x of r.tasks)console.error((x.hits.length?(x.via==='audit'?'BEYOND CHECKER':'TOUCHED'):x.transcript?'clean':'no transcript').padEnd(15),x.via.padEnd(5),x.task,x.hits.slice(0,3).map(h=>h.kind+(h.rule?' ('+h.rule+')':'')+': '+h.excerpt.replace(/\s+/g,' ')).join(' | '));
   console.log(JSON.stringify(r,null,1));if(!r.ok)process.exitCode=1;
  }
  else if(cmd==='self-test'){
   const i=args.indexOf('--via'),via=i<0?'cli':args.splice(i,2)[1];
   if(!['cli','none'].includes(via))throw Error('self-test takes --via none (or cli, the default).');
   const r=await selfTest(args,{via});console.log(JSON.stringify(r,null,1));
   for(const x of r.tasks.filter(x=>x.skipped))console.error('skipped '+x.task+': '+x.skipped);
   if(!r.ok)process.exitCode=1;
  }
  else{console.error(usage);process.exitCode=2;}
 }catch(e){console.error(e.message);process.exitCode=2;}
}
