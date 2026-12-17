import {test} from 'node:test';
import assert from 'node:assert/strict';
import {paintFrame,build} from '../dist/index.js';
import {capture,validateShot} from '../capture/command.mjs';
import {decodePng} from '../atlas/png.mjs';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const op={normals:'n',direction:[0,0,1],spread:.2,color:'#ffffff',opacity:1};
const fixture={width:2,height:2,rgba:new Uint8Array([128,128,255,255,255,128,128,255,128,128,255,0,128,128,255,128])};
const plan={width:2,height:2,background:'#000000',ops:[op]};
test('reflection follows only aligned camera-space normals and their alpha',()=>{
 const images=new Map([['n',fixture]]);
 const b=paintFrame(plan,images);
 assert.deepEqual([...b.rgba],[255,255,255,255,0,0,0,255,0,0,0,255,188,188,188,255]);
 const c=paintFrame({...plan,ops:[{...op,direction:[1,0,0]}]},images);
 assert.equal(c.rgba[4],255);assert.equal(c.rgba[0],0);
 const a={...fixture,rgba:fixture.rgba.map((v,i)=>i%4===3?i===3?0:255:v)};
 const clipped=paintFrame({...plan,ops:[{...op,clip:'clip'}]},new Map([...images,['clip',a]]));
 assert.equal(clipped.rgba[0],0);assert.equal(clipped.rgba[12],188);
});
test('normal blend input and capture errors are specific',()=>{
 assert.throws(()=>paintFrame({...plan,ops:[{...op,direction:[0,0,0]}]},new Map([['n',fixture]])),e=>e.diagnostics[0].path==='$paint.ops.0.direction');
 assert.throws(()=>validateShot({lighting:'normal',views:[{id:'normal',direction:[0,0,1]}]}),e=>e.diagnostics[0].path==='$shot.stage');
});
test('browser captures real curved normals and a painted lobe moves when its direction changes',{skip:!process.env.MESHMINT_CHROME},async()=>{
 const root=await mkdtemp(join(tmpdir(),'meshmint-normal-proof-'));
 try{
  const model=join(root,'sphere.glb'),shot=join(root,'shot.json'),out=join(root,'out');
  await writeFile(model,build({name:'Sphere',palette:{m:'#3865b5'},parts:[{id:'sphere',shape:'sphere',radius:1,shade:'smooth',sides:40,rings:24,material:'m'}]}).glb);
  await writeFile(shot,JSON.stringify({width:160,height:160,lighting:'normal',stage:'transparent',views:[{id:'n',direction:[0,0,1],target:[0,0,0],orthoHeight:3}]}));
  await capture([model],shot,out);
  const b=decodePng(await readFile(join(out,'n.png'))),pixel=(r,x,y)=>[...r.rgba.slice((y*160+x)*4,(y*160+x)*4+4)];
  assert.equal(pixel(b,1,1)[3],0);
  assert.ok(pixel(b,80,80)[2]>247,Object.values(pixel(b,80,80)).join(','));
  assert.ok(pixel(b,110,80)[0]>184);assert.ok(pixel(b,49,80)[0]<73);
  const r=(x)=>paintFrame({width:160,height:160,background:'#000000',ops:[{...op,direction:[x,0,.8]}]},new Map([['n',b]]));
  assert.ok(pixel(r(.6),110,80)[0]>pixel(r(.6),49,80)[0]+180);
  assert.ok(pixel(r(-.6),49,80)[0]>pixel(r(-.6),110,80)[0]+180);
 }finally{await rm(root,{recursive:true,force:true});}
});
