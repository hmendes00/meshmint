import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {encodePng} from '../atlas/png.mjs';
const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
async function fixture(t,trim){
 const dir=await mkdtemp(join(tmpdir(),'mm-ground-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const size=trim?12:64,sx=size+4,w=sx*2,h=size+4;
 const rgba=new Uint8Array(w*h*4);
 const frames=[0,.5].map((time,i)=>{
  const ox=trim?26:0,oy=trim?25:0,ax=2+i*sx,ay=2;
  const put=(x,y,a=255)=>rgba[((ay+y-oy)*w+ax+x-ox)*4+3]=a;
  const sy=i?27:31;
  // Weak texture fringe, compact opaque support, and a hanging side prop.
  put(30,33,20);put(30,sy);put(31,sy);put(34,34);put(35,34);
  return {time,rect:[ax,ay,size,size],...(trim?{offset:[ox,oy]}:{}),alphaBounds:[30,sy,6,35-sy]};
 });
 await writeFile(join(dir,'idle.png'),encodePng({width:w,height:h,rgba}));
 await writeFile(join(dir,'sprite-sheet.json'),JSON.stringify({
  format:'meshmint.sprite.v1',...(trim?{packing:'alpha-trim-v1'}:{}),frameSize:[64,64],pivot:[32,32],padding:2,
  clips:{idle:{image:'idle.png',sheetSize:[w,h],duration:1,loop:true,frames}}
 }));
 return async ground=>{
  const cfg=join(dir,'budget.json');await writeFile(cfg,JSON.stringify({ground}));
  return spawnSync(process.execPath,[cli,'sprite-preflight',dir,cfg],{encoding:'utf8'});
 };
}
for(const trim of [true,false])test('ground tolerance, threshold, selection and authored span '+(trim?'trimmed':'grid'),async t=>{
 const run=await fixture(t,trim), settings={x:[28,33],clips:{idle:[0]},tolerance:0};
 const pass=await run(settings);
 assert.equal(pass.status,0,pass.stderr);
 assert.deepEqual(JSON.parse(pass.stdout).ground.clips.idle,[{frame:0,time:0,bottom:32,gap:0}]);
 let no=await run({...settings,clips:['idle']});
 assert.equal(no.status,1);
 const {clips,...all}=settings;
 const defaultSelection=await run(all);
 assert.equal(defaultSelection.status,1);
 assert.deepEqual(JSON.parse(defaultSelection.stderr),JSON.parse(no.stderr));
 let report=JSON.parse(no.stderr).diagnostics[0];
 assert.match(report.message,/floats 4 px/);
 assert.deepEqual(report.frame,{clip:'idle',index:1,time:.5,groundY:32,bottomY:28,gapPx:4,tolerancePx:0});
 no=await run({...settings,x:[0,64]});report=JSON.parse(no.stderr).diagnostics[0];
 assert.match(report.message,/sinks 3 px/);
 assert.equal(report.frame.gapPx,-3);
 no=await run({...settings,minAlpha:1,minPixels:1});assert.match(JSON.parse(no.stderr).diagnostics[0].message,/sinks 2 px/);
 no=await run({...settings,clips:{idle:[2]}});assert.equal(JSON.parse(no.stderr).diagnostics[0].code,'SPRITE_GROUND_CONFIG');
 no=await run({...settings,minPixels:3});assert.match(JSON.parse(no.stderr).diagnostics[0].message,/no visible support/);
});
