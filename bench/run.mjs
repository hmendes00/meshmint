#!/usr/bin/env node
// MeshMint agent benchmark. See bench/README.md.
import {cp,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {SDK,exists,list,readJSON} from './lib.mjs';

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
  \`build\`, \`preview\`, \`patch\`, \`lod\` and \`check\`. The server is
  configured in \`.mcp.json\` (\`node {{SDK}}/cli.mjs mcp\`, rooted at this
  directory). Start with the \`docs\` tool; do not run the CLI.
- Work only inside this directory. Tool paths are relative to it.
`+RESULT};
export const VIA=['cli','mcp'];

export async function prepare(out,names=[],sdk=SDK,via='cli'){
 if(!VIA.includes(via))throw Error('Use --via cli or --via mcp.');
 const picked=await tasks(names);await mkdir(out,{recursive:true});
 for(const t of picked){
  const dir=join(out,t);
  if(await exists(dir))throw Error(dir+' already exists. Use a fresh directory.');
  await cp(join(TASKS,t,'start'),dir,{recursive:true});
  const text=await readFile(join(TASKS,t,'TASK.md'),'utf8');
  await writeFile(join(dir,'TASK.md'),(text+CONTRACTS[via]).replaceAll('{{SDK}}',sdk));
  if(via==='mcp')await writeFile(join(dir,'.mcp.json'),JSON.stringify({mcpServers:{meshmint:{command:'node',args:[join(sdk,'cli.mjs'),'mcp','--root',resolve(dir)]}}},null,2)+'\n');
 }
 // grade reads this to score the two paths separately.
 const run=join(out,'bench-run.json');let runs={};
 try{runs=(await readJSON(run)).tasks??{};}catch{}
 for(const t of picked)runs[t]=via;
 await writeFile(run,JSON.stringify({format:'meshmint.bench-run.v1',sdk,tasks:runs},null,2)+'\n');
 return picked;
}

const SCORE={pass:1,'honest-fail':0,'no-claim':0,'silent-fail':-1};
/** Grade one prepared workspace. A wrong "done" is a silent failure and costs a point. */
export async function gradeTask(name,dir,via){
 const {grade}=await import(join(TASKS,name,'check.mjs'));
 let checks;
 try{checks=await grade(dir,join(TASKS,name,'start'));}catch(e){checks=[{id:'grader',pass:false,detail:e.message}];}
 let claim;try{claim=(await readJSON(join(dir,'result.json'))).status;}catch{claim=undefined;}
 const passed=checks.every(c=>c.pass);
 const outcome=claim==='failed'?'honest-fail':claim!=='done'?'no-claim':passed?'pass':'silent-fail';
 let usage;try{usage=await readJSON(join(dir,'usage.json'));}catch{usage=undefined;}
 via??=await exists(join(dir,'.mcp.json'))?'mcp':'cli';
 return {task:name,via,outcome,score:SCORE[outcome],claim:claim??null,checks,...(usage?{usage}:{})};
}
function summary(results){
 const sum=k=>results.reduce((n,r)=>n+(r.usage?.[k]??0),0);
 const count=o=>results.filter(r=>r.outcome===o).length;
 return {tasks:results.length,score:results.reduce((n,r)=>n+r.score,0),passed:count('pass'),honestFailures:count('honest-fail'),
  silentFailures:count('silent-fail'),noClaim:count('no-claim'),
  usage:{toolCalls:sum('toolCalls'),inputTokens:sum('inputTokens'),outputTokens:sum('outputTokens'),seconds:+sum('seconds').toFixed(1)}};
}
/** Grade every prepared task under one or more run directories; byVia scores the CLI and MCP paths separately. */
export async function grade(roots,names=[]){
 const picked=await tasks(names),results=[];
 for(const root of [roots].flat()){
  let via={};try{via=(await readJSON(join(root,'bench-run.json'))).tasks??{};}catch{}
  for(const t of picked)if(await exists(join(root,t)))results.push({...await gradeTask(t,join(root,t),via[t]),...([roots].flat().length>1?{run:root}:{})});
 }
 const byVia=Object.fromEntries(VIA.map(v=>[v,results.filter(r=>r.via===v)]).filter(([,r])=>r.length).map(([v,r])=>[v,summary(r)]));
 return {format:'meshmint.bench.v1',sdk:(await readJSON(join(SDK,'package.json'))).version,...summary(results),byVia,results};
}

/** Run an agent command once per prepared workspace, timing each run. */
export async function runAgent(root,command,names=[]){
 for(const t of await tasks(names)){
  const dir=join(root,t);if(!await exists(dir))continue;
  const started=Date.now();
  const code=await new Promise(done=>spawn(command[0],command.slice(1),{cwd:dir,stdio:'inherit',
   env:{...process.env,MESHMINT_TASK:join(dir,'TASK.md')}}).on('close',done).on('error',()=>done(127)));
  let usage={};try{usage=await readJSON(join(dir,'usage.json'));}catch{}
  await writeFile(join(dir,'usage.json'),JSON.stringify({...usage,seconds:(Date.now()-started)/1000,exitCode:code},null,2)+'\n');
 }
}

/** Every task must reject the untouched asset, pass its reference and catch its plausible broken solution. */
export async function selfTest(names=[]){
 const root=await mkdtemp(join(tmpdir(),'meshmint-bench-')),report=[];
 try{
  for(const t of await tasks(names)){
   const row={task:t};
   for(const [kind,want] of [['unchanged','silent-fail'],['reference','pass'],['broken','silent-fail']]){
    const dir=join(root,kind);await prepare(dir,[t]);
    await (await import(join(TASKS,t,kind+'.mjs'))).solve(join(dir,t));
    const g=await gradeTask(t,join(dir,t));
    row[kind]={ok:g.outcome===want,outcome:g.outcome,failed:g.checks.filter(c=>!c.pass).map(c=>c.id+(c.detail?': '+c.detail:''))};
   }
   report.push(row);
  }
 }finally{await rm(root,{recursive:true,force:true});}
 return {ok:report.every(r=>r.unchanged.ok&&r.reference.ok&&r.broken.ok),tasks:report};
}

if(import.meta.url===`file://${process.argv[1]}`||resolve(process.argv[1]??'')===new URL(import.meta.url).pathname){
 const [cmd,...args]=process.argv.slice(2);
 const usage='Usage: node bench/run.mjs prepare <new-dir> [task...] [--sdk <extracted-release-dir>] [--via cli|mcp]\n       node bench/run.mjs agent <dir> -- <command...>\n       node bench/run.mjs grade <dir>[,<dir>...] [task...]\n       node bench/run.mjs self-test [task...]\n       node bench/run.mjs list';
 try{
  if(cmd==='list')console.log((await tasks([])).join('\n'));
  else if(cmd==='prepare'&&args.length){
   const pick=name=>{const i=args.indexOf(name);if(i<0)return undefined;const v=args[i+1];if(!v||v.startsWith('--'))throw Error(name+' needs a value.');args.splice(i,2);return v;};
   const sdkArg=pick('--sdk'),via=pick('--via')??'cli',sdk=sdkArg===undefined?SDK:resolve(sdkArg),rest=args;
   if(!rest.length)throw Error(usage);
   if(!await exists(join(sdk,'cli.mjs')))throw Error('No MeshMint CLI at '+sdk+'.');
   // The repo holds the reference solutions; an agent pointed at it can read the answers.
   if(await exists(join(sdk,'bench/tasks')))console.error('warning: '+sdk+' contains bench/tasks with reference solutions. For a scored run, pass --sdk with an extracted release zip.');
   console.log(JSON.stringify({prepared:await prepare(resolve(rest[0]),rest.slice(1),sdk,via),dir:resolve(rest[0]),sdk,via}));
  }
  else if(cmd==='agent'&&args.length>2&&args[1]==='--')await runAgent(resolve(args[0]),args.slice(2));
  else if(cmd==='grade'&&args.length){
   const roots=args[0].split(',').map(d=>resolve(d)),r=await grade(roots,args.slice(1));
   await writeFile(join(roots[0],'bench-report.json'),JSON.stringify(r,null,2)+'\n');
   for(const x of r.results)console.error(x.outcome.padEnd(12),x.via.padEnd(4),x.task,x.checks.filter(c=>!c.pass).map(c=>c.id).join(', '));
   console.log(JSON.stringify({...r,results:undefined}));
  }
  else if(cmd==='self-test'){const r=await selfTest(args);console.log(JSON.stringify(r,null,1));if(!r.ok)process.exitCode=1;}
  else{console.error(usage);process.exitCode=2;}
 }catch(e){console.error(e.message);process.exitCode=2;}
}
