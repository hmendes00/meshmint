import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {encodePng,decodePng} from '../atlas/png.mjs';
import {auditAtlasBleed} from '../atlas/bleed.mjs';

async function fixture(t){
 const out=await mkdtemp(join(tmpdir(),'mm-mip-audit-'));t.after(()=>rm(out,{recursive:true,force:true}));
 const data=new Uint8Array(32*16*4);
 for(let y=0;y<16;y++)for(let x=0;x<32;x++)data.set(x<16?[217,35,10,180]:[19,10,200,255],(y*32+x)*4);
 await writeFile(join(out,'atlas.png'),encodePng({width:32,height:16,rgba:data}));
 const config={image:'atlas.png',maxLevel:3,tiles:[
  {id:'warm',owned:[0,0,16,16],content:[1,1,14,14],sample:[1.5,1.5,14.5,14.5]},
  {id:'cool',owned:[16,0,16,16],content:[17,1,14,14],sample:[17.5,1.5,30.5,14.5]}
 ]};
 const run=async changes=>{
  const value=structuredClone(config);changes?.(value);
  const f=join(out,'audit.json');await writeFile(f,JSON.stringify(value));return auditAtlasBleed(f);
 };
 return{run,out};
}
test('clean atlas at 1:1 fails at distance and reports exact foreign sample weight',async t=>{
 const {run}=await fixture(t);
 assert.equal((await run(p=>p.maxLevel=0)).ok,true);
 const report=await run();
 assert.equal(report.ok,false);assert.equal(report.firstUnsafeMip,2);
 const r=report.failures.find(f=>f.tile==='warm'&&f.level===2);
 assert.deepEqual(r.footprint,[0,0,20,16]);assert.equal(r.outside.right,4);
 // At base U=14.5, level 2 taps x=3 and x=4 with weights .875/.125.
 assert.equal(r.witness.at[0],14.5);assert.equal(r.witness.outsideWeight,.125);
 assert.equal(r.witness.taps.filter(tap=>tap.outsideFraction===1).reduce((s,x)=>s+x.weight,0),.125);
});
test('exact mip centers, outer clamping and transparent edges do not invent a foreign footprint',async t=>{
 const {run}=await fixture(t);
 const report=await run(p=>{
  p.tiles[0].sample=[0,0,12,16];p.tiles[0].content=[0,0,13,16];
  p.tiles[1].sample=[20,0,32,16];p.tiles[1].content=[20,0,12,16];
 });
 assert.equal(report.ok,true);
 assert.deepEqual(report.tiles[0].levels[3].footprint,[0,0,16,16]);
 assert.deepEqual(report.tiles[1].levels[3].footprint,[16,0,16,16]);
});
test('a single corrupt copied gutter texel fails even if ownership is geometrically safe',async t=>{
 const {run,out}=await fixture(t),f=join(out,'atlas.png'),image=decodePng(await readFile(f));
 image.rgba[15*4]++;
 await writeFile(f,encodePng(image));
 const r=await run(p=>p.maxLevel=0);
 assert.equal(r.firstUnsafeMip,null);
 assert.deepEqual(r.failures[0].first,{at:[15,0],source:[14,1],expected:[217,35,10,180],actual:[218,35,10,180]});
 assert.equal(r.failures[0].code,'ATLAS_GUTTER_CONTENT');
});
test('MeshMint report adapter accepts actual matching rectangles, rejects dimension and ownership ambiguity',async t=>{
 const {run,out}=await fixture(t);
 const m={width:32,height:16,slots:[{tile:'test',padded:{x:0,y:0,width:16,height:16},pixels:{x:1,y:1,width:14,height:14},uv:[1.5/32,1.5/16,14.5/32,14.5/16]}]};
 await writeFile(join(out,'atlas-report.json'),JSON.stringify(m));
 const r=await run(p=>{delete p.tiles;p.report='atlas-report.json';});
 assert.deepEqual(r.tiles[0].sample,[1.5,1.5,14.5,14.5]);assert.equal(r.firstUnsafeMip,2);
 await assert.rejects(run(p=>p.maxLevel=5),error=>error.diagnostics[0].message.includes("divisible"));
 await assert.rejects(run(p=>{p.tiles[1].owned[0]--;}),error=>error.diagnostics[0].message.includes("Ownership overlaps"));
 await assert.rejects(run(p=>p.image='../atlas.png'),error=>error.diagnostics[0].message.includes("local relative"));
});
