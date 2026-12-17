#!/usr/bin/env node
// Agent adapter: runs Claude Code headless on the task in the current directory and
// records tool calls and tokens in usage.json. Use through `bench/run.mjs agent`.
// Set BENCH_MODEL to pin a model and BENCH_MAX_TURNS to cap each run (default 60).
import {spawn} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';

const task=await readFile(process.env.MESHMINT_TASK??'TASK.md','utf8');
const args=['-p',task,'--output-format','stream-json','--verbose','--permission-mode','acceptEdits',
 '--allowedTools','Bash','Read','Write','Edit','Glob','Grep','--max-turns',process.env.BENCH_MAX_TURNS??'60',
 ...(process.env.BENCH_MODEL?['--model',process.env.BENCH_MODEL]:[])];
const usage={agent:'claude-code',toolCalls:0,inputTokens:0,outputTokens:0};
let buffer='';
const child=spawn('claude',args,{stdio:['ignore','pipe','inherit']});
const line=text=>{
 let e;try{e=JSON.parse(text);}catch{return;}
 if(e.type==='assistant')usage.toolCalls+=(e.message?.content??[]).filter(b=>b.type==='tool_use').length;
 if(e.type==='result'){
  const u=e.usage??{};
  usage.inputTokens=(u.input_tokens??0)+(u.cache_read_input_tokens??0)+(u.cache_creation_input_tokens??0);
  usage.outputTokens=u.output_tokens??0;
  if(e.total_cost_usd!==undefined)usage.costUsd=e.total_cost_usd;
  usage.turns=e.num_turns;usage.stopReason=e.subtype;
 }
};
child.stdout.on('data',d=>{buffer+=d;const lines=buffer.split('\n');buffer=lines.pop();lines.forEach(line);});
const code=await new Promise(done=>child.on('close',done).on('error',()=>done(127)));
if(buffer)line(buffer);
await writeFile('usage.json',JSON.stringify(usage,null,2)+'\n');
process.exitCode=code??1;
