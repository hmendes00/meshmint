#!/usr/bin/env node
// Agent adapter: runs Claude Code headless on the task in the current directory and
// records tool calls and tokens in usage.json. Use through `bench/run.mjs agent`.
// Set BENCH_MODEL to pin a model and BENCH_MAX_TURNS to cap each run (default 60).
// A task prepared with --via mcp has a .mcp.json: the agent then gets the meshmint MCP tools
// and file tools, but no shell, so it cannot fall back to the CLI. BENCH_ALLOW_BASH=1 keeps the shell.
// A task prepared with --via none (BENCH_VIA=none, set by the runner) gets the shell and file tools
// and no MCP server at all, not even one configured for the user; `run.mjs audit` checks it stayed off MeshMint.
// A task prepared with --via audit (BENCH_VIA=audit) gets the same tools; its task text allows only MeshMint's checker
// commands, and `run.mjs audit` flags any other MeshMint command or API import.
import {spawn} from 'node:child_process';
import {readFile,writeFile,stat} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';

const task=await readFile(process.env.BENCH_TASK??process.env.MESHMINT_TASK??'TASK.md','utf8');
const mcp=await stat('.mcp.json').then(()=>true,()=>false),via=process.env.BENCH_VIA??(mcp?'mcp':'cli');
const tools=mcp?[...(process.env.BENCH_ALLOW_BASH==='1'?['Bash']:[]),'Read','Write','Edit','Glob','Grep','mcp__meshmint']:['Bash','Read','Write','Edit','Glob','Grep'];
const args=['-p',task,'--output-format','stream-json','--verbose','--permission-mode','acceptEdits',
 '--allowedTools',...tools,'--max-turns',process.env.BENCH_MAX_TURNS??'60',
 ...(mcp?['--mcp-config','.mcp.json','--strict-mcp-config',...(process.env.BENCH_ALLOW_BASH==='1'?[]:['--disallowedTools','Bash'])]:[]),
 ...((via==='none'||via==='audit')&&!mcp?['--strict-mcp-config']:[]),
 ...(process.env.BENCH_MODEL?['--model',process.env.BENCH_MODEL]:[])];
const usage={agent:'claude-code',via,toolCalls:0,...(mcp?{mcpToolCalls:0}:{}),inputTokens:0,outputTokens:0};
let buffer='';
const child=spawn('claude',args,{stdio:['ignore','pipe','inherit']});
const line=text=>{
 let e;try{e=JSON.parse(text);}catch{return;}
 if(e.type==='assistant'){
  const calls=(e.message?.content??[]).filter(b=>b.type==='tool_use');
  usage.toolCalls+=calls.length;
  if(mcp)usage.mcpToolCalls+=calls.filter(b=>b.name?.startsWith('mcp__meshmint__')).length;
 }
 if(e.type==='result'){
  const u=e.usage??{};
  usage.inputTokens=(u.input_tokens??0)+(u.cache_read_input_tokens??0)+(u.cache_creation_input_tokens??0);
  usage.outputTokens=u.output_tokens??0;
  if(e.total_cost_usd!==undefined)usage.costUsd=e.total_cost_usd;
  usage.turns=e.num_turns;usage.stopReason=e.subtype;
 }
};
// The full event stream is kept, so a run can be audited (for example, that it never read the reference
// solutions, or that a run without MeshMint never touched it: `node bench/run.mjs audit <dir>`).
const transcript=createWriteStream('agent-stream.jsonl');
child.stdout.on('data',d=>{transcript.write(d);buffer+=d;const lines=buffer.split('\n');buffer=lines.pop();lines.forEach(line);});
const code=await new Promise(done=>child.on('close',done).on('error',()=>done(127)));
if(buffer)line(buffer);
await new Promise(done=>transcript.end(done));
await writeFile('usage.json',JSON.stringify(usage,null,2)+'\n');
process.exitCode=code??1;
