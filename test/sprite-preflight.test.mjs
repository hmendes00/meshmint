import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtemp,rm,writeFile,readFile,readdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {encodePng} from '../atlas/png.mjs';

const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const hash=b=>createHash('sha256').update(b).digest('hex');
async function fixture(t,change=()=>{}){
 const dir=await mkdtemp(join(tmpdir(),'mesh-preflight-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const atlas=join(dir,'idle.png'),manifest=join(dir,'sprite-sheet.json');
 const w=26,h=14,rgba=new Uint8Array(w*h*4);
 const put=(x,y,a=150)=>{rgba[(y*w+x)*4+3]=a;};
 put(4,4);put(16,4);
 const c={image:'idle.png',sheetSize:[w,h],duration:1,loop:true,seam:{changedPixels:0},
  events:[{name:'tap',time:.5,frame:1}],frames:[{time:0,rect:[2,2,8,10],offset:[0,0],alphaBounds:[2,2,1,1]},
   {time:.5,rect:[14,2,8,10],offset:[0,0],alphaBounds:[2,2,1,1]}]};
 const m={format:'meshmint.sprite.v1',frameSize:[64,64],pivot:[32,32],origin:[0,0,0],camera:{target:[0,0,0],orthoHeight:1},
  packing:'alpha-trim-v1',padding:2,clips:{idle:c}};
 change({m,c,put});
 const png=encodePng({width:w,height:h,rgba});
 c.sha256=hash(png);c.bytes=png.length;
 await writeFile(atlas,png);await writeFile(manifest,JSON.stringify(m));
 return {dir,atlas,manifest,png,m};
}
function error(dir,expected,...args){
 const r=spawnSync(process.execPath,[cli,'sprite-preflight',dir,...args],{encoding:'utf8'});
 assert.equal(r.status,1,r.stderr);assert.equal(r.stdout,'');
 const report=JSON.parse(r.stderr);
 assert.equal(report.ok,false);
 assert.equal(report.diagnostics[0].code,expected,r.stderr);
 return report.diagnostics[0];
}

test('offline CLI audits real alpha, all cue counts, byte totals, and a projected pivot without writing',async t=>{
 const f=await fixture(t);
 const r=JSON.parse(execFileSync(process.execPath,[cli,'sprite-preflight',f.dir],{encoding:'utf8'}));
 assert.deepEqual([r.ok,r.checksums,r.cues,r.frames,r.decodedRGBABytes,r.pngBytes,r.pivotCheck],
  [true,1,1,2,26*14*4,f.png.length,'camera']);
 assert.deepEqual((await readdir(f.dir)).sort(),['idle.png','sprite-sheet.json']);
 assert.equal(hash(await readFile(f.atlas)),hash(f.png));
 const c=f.m.clips.idle;
 delete c.sha256;delete c.bytes;
 await writeFile(f.manifest,JSON.stringify(f.m));
 const a=JSON.parse(execFileSync(process.execPath,[cli,'sprite-preflight',f.dir],{encoding:'utf8'}));
 assert.equal(a.checksums,0);
});
for(const [label,code,change] of [
 ['moved in-bounds pivot','SPRITE_PIVOT',({m})=>m.pivot[0]++],
 ['overlapping padded frames','SPRITE_OVERLAP',({c})=>c.frames[1].rect[0]--],
 ['wrong logical trim offset','SPRITE_ALPHA',({c})=>{c.frames[0].offset=[1,0];}],
 ['guard bleed','SPRITE_GUARD',({put})=>put(2,4,1)],
 ['gutter bleed','SPRITE_GUTTER',({put})=>put(1,4,1)],
 ['stray unused atlas pixels','SPRITE_GUTTER',({put})=>put(25,4,1)],
 ['wrong PNG size','SPRITE_PNG',({c})=>c.sheetSize[0]++],
 ['cue at loop endpoint','SPRITE_CUE',({c})=>c.events[0].time=1],
 ['wrong cue frame','SPRITE_CUE',({c})=>c.events[0].frame=0],
 ['open declared seam','SPRITE_LOOP',({c})=>c.seam.changedPixels=1],
])test('offline CLI rejects '+label,async t=>{
 const f=await fixture(t,change); error(f.dir,code);
});
test('offline CLI rejects hash, missing atlas and measured budgets',async t=>{
 const f=await fixture(t);
 const budget=join(f.dir,'budget.json');
 for(const [key,value] of [['maxPngBytes',f.png.length-1],['maxDecodedRGBABytes',26*14*4-1],['maxSheetSide',25]]){
  await writeFile(budget,JSON.stringify({[key]:value}));
  assert.equal(error(f.dir,'SPRITE_BUDGET',budget).path,'$budget.'+key);
 }
 f.m.clips.idle.sha256='0'.repeat(64);
 await writeFile(f.manifest,JSON.stringify(f.m));
 error(f.dir,'SPRITE_HASH');
 await unlink(f.atlas);
 error(f.dir,'SPRITE_PNG');
});
