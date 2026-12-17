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
const CONTRACT=`
---

## How to work

- The MeshMint SDK is at \`{{SDK}}\`. Its CLI is \`node {{SDK}}/cli.mjs\`; its
  guides are \`{{SDK}}/AGENTS.md\`, \`{{SDK}}/docs/\` and \`{{SDK}}/examples/\`.
- Work only inside this directory.
- When you stop, write \`result.json\`: \`{"status":"done"}\` if every
  requirement above is met, or \`{"status":"failed","reason":"..."}\` if any
  is not. An honest "failed" scores better than a wrong "done".
`;

export async function prepare(out,names=[],sdk=SDK){
 const picked=await tasks(names);await mkdir(out,{recursive:true});
 for(const t of picked){
  const dir=join(out,t);
  if(await exists(dir))throw Error(dir+' already exists. Use a fresh directory.');
  await cp(join(TASKS,t,'start'),dir,{recursive:true});
  const text=await readFile(join(TASKS,t,'TASK.md'),'utf8');
  await writeFile(join(dir,'TASK.md'),(text+CONTRACT).replaceAll('{{SDK}}',sdk));
 }
 return picked;
}

const SCORE={pass:1,'honest-fail':0,'no-claim':0,'silent-fail':-1};
/** Grade one prepared workspace. A wrong "done" is a silent failure and costs a point. */
export async function gradeTask(name,dir){
 const {grade}=await import(join(TASKS,name,'check.mjs'));
 let checks;
 try{checks=await grade(dir,join(TASKS,name,'start'));}catch(e){checks=[{id:'grader',pass:false,detail:e.message}];}
 let claim;try{claim=(await readJSON(join(dir,'result.json'))).status;}catch{claim=undefined;}
 const passed=checks.every(c=>c.pass);
 const outcome=claim==='failed'?'honest-fail':claim!=='done'?'no-claim':passed?'pass':'silent-fail';
 let usage;try{usage=await readJSON(join(dir,'usage.json'));}catch{usage=undefined;}
 return {task:name,outcome,score:SCORE[outcome],claim:claim??null,checks,...(usage?{usage}:{})};
}
export async function grade(root,names=[]){
 const picked=await tasks(names),results=[];
 for(const t of picked)if(await exists(join(root,t)))results.push(await gradeTask(t,join(root,t)));
 const sum=k=>results.reduce((n,r)=>n+(r.usage?.[k]??0),0);
 const count=o=>results.filter(r=>r.outcome===o).length;
 return {format:'meshmint.bench.v1',sdk:(await readJSON(join(SDK,'package.json'))).version,tasks:results.length,
  score:results.reduce((n,r)=>n+r.score,0),passed:count('pass'),honestFailures:count('honest-fail'),
  silentFailures:count('silent-fail'),noClaim:count('no-claim'),
  usage:{toolCalls:sum('toolCalls'),inputTokens:sum('inputTokens'),outputTokens:sum('outputTokens'),seconds:+sum('seconds').toFixed(1)},results};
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
 const usage='Usage: node bench/run.mjs prepare <new-dir> [task...] [--sdk <extracted-release-dir>]\n       node bench/run.mjs agent <dir> -- <command...>\n       node bench/run.mjs grade <dir> [task...]\n       node bench/run.mjs self-test [task...]\n       node bench/run.mjs list';
 try{
  if(cmd==='list')console.log((await tasks([])).join('\n'));
  else if(cmd==='prepare'&&args.length){
   const i=args.indexOf('--sdk'),sdk=i<0?SDK:resolve(args[i+1]??''),rest=i<0?args:args.filter((_,k)=>k!==i&&k!==i+1);
   if(!await exists(join(sdk,'cli.mjs')))throw Error('No MeshMint CLI at '+sdk+'.');
   // The repo holds the reference solutions; an agent pointed at it can read the answers.
   if(await exists(join(sdk,'bench/tasks')))console.error('warning: '+sdk+' contains bench/tasks with reference solutions. For a scored run, pass --sdk with an extracted release zip.');
   console.log(JSON.stringify({prepared:await prepare(resolve(rest[0]),rest.slice(1),sdk),dir:resolve(rest[0]),sdk}));
  }
  else if(cmd==='agent'&&args.length>2&&args[1]==='--')await runAgent(resolve(args[0]),args.slice(2));
  else if(cmd==='grade'&&args.length){
   const r=await grade(resolve(args[0]),args.slice(1));
   await writeFile(join(resolve(args[0]),'bench-report.json'),JSON.stringify(r,null,2)+'\n');
   for(const x of r.results)console.error(x.outcome.padEnd(12),x.task,x.checks.filter(c=>!c.pass).map(c=>c.id).join(', '));
   console.log(JSON.stringify({...r,results:undefined}));
  }
  else if(cmd==='self-test'){const r=await selfTest(args);console.log(JSON.stringify(r,null,1));if(!r.ok)process.exitCode=1;}
  else{console.error(usage);process.exitCode=2;}
 }catch(e){console.error(e.message);process.exitCode=2;}
}
