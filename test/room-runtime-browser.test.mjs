import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRoomRenderer } from '../runtime/room.mjs';

const red = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAGklEQVR4nGP47yDgwPCfoYGxoaHh/xOPd4wAQC4HqgwqfZAAAAAASUVORK5CYII=';
const blue = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAGklEQVR4nGMQcPjf4MDwfz/LhwuODEc5GBIBQyUHAaleReUAAAAASUVORK5CYII=';
const colors = [
  [[255,64,16,64],[0,255,0,128],[128,128,128,255],[100,200,110,0]],
  [[16,64,255,128],[64,0,255,191],[0,16,64,128],[5,8,64,32]],
];
const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = {
  format: 'meshmint.room-runtime.v1', width: 3, height: 2, cameraLimits: { min: [-1, -2], max: [1, 2] },
  layers: [
    { id:'a', image:'r.png', width:2, height:2, origin:[0,0], factor:1 },
    { id:'b', image:'b.png', frames:['b.png','r.png'], fps:2, width:2, height:2, origin:[1,0], factor:[.5,.25] },
  ],
};
const poses = [[0,0,0],[1,0,0],[-1,0,0],[20,20,.5],[-20,20,-.5],[1,2,0],[-1,-2,.5]];
const srgb = n => Math.round(255*(n <= .0031308 ? 12.92*n : 1.055*n**(1/2.4)-.055));
const linear = n => n <= 255*.04045 ? n/(255*12.92) : ((n/255+.055)/1.055)**2.4;
function reference(bg, [cx,cy,t]) {
  cx = Math.max(-1,Math.min(1,cx));
  cy = Math.max(-2,Math.min(2,cy));
  const out = [];
  for (let y=0; y<2; y++) for (let x=0; x<3; x++) {
    let a = bg[3]/255, rgb = bg.slice(0,3).map(v => linear(v)*a);
    for (let i=0; i<2; i++) {
      const tx = x-i+Math.round(cx*(i === 0 ? 1 : .5));
      const ty = y+Math.round(cy*(i === 0 ? 1 : .25));
      if (tx < 0 || tx > 1 || ty < 0 || ty > 1) continue;
      const rgba = colors[i && Math.floor(t*2)%2 === 0 ? 1 : 0][2*ty+tx];
      const sa = rgba[3]/255;
      rgb = rgb.map((v,c) => linear(rgba[c])*sa + v*(1-sa));
      a = sa + a*(1-sa);
    }
    out.push(...rgb.map(c => a ? srgb(c/a) : 0), Math.round(a*255));
  }
  return out;
}

test('room renderer rejects malformed manifests before touching WebGL', async () => {
  await assert.rejects(createRoomRenderer({manifest:{...manifest,cameraLimits:{min:[1,0],max:[0,0]}}}), /cameraLimits/);
  await assert.rejects(createRoomRenderer({manifest:{...manifest,layers:[manifest.layers[0],manifest.layers[0]]}}), /layer: a/);
  await assert.rejects(createRoomRenderer({manifest:{...manifest,layers:[{...manifest.layers[1],fps:0}]}}), /animation for layer: b/);
  await assert.rejects(createRoomRenderer({manifest:{...manifest,width:0}}), /positive dimensions/);
});

test('room renderer matches linear-light independent CPU reference on Chromium', {skip:!process.env.MESHMINT_CHROMIUM,timeout:30_000}, async t => {
  const html = `<pre id="out"></pre><script type="module">
    import {createRoomRenderer} from '/runtime/room.mjs';
    const out = document.getElementById('out');
    try {
      const manifest = ${JSON.stringify(manifest)};
      const poses = ${JSON.stringify(poses)};
      const frames = [];
      for (const background of ['transparent','#a08040']) {
        const canvas = document.createElement('canvas');
        const handle = await createRoomRenderer({canvas,manifest:{...manifest,background}});
        const gl = handle.renderer.getContext();
        for (const args of poses) {
          handle.render(...args);
          const px = new Uint8Array(24);
          gl.readPixels(0,0,3,2,gl.RGBA,gl.UNSIGNED_BYTE,px);
          frames.push([...px.slice(12),...px.slice(0,12)]);
        }
        handle.dispose(); handle.dispose();
        try { handle.render(0,0); throw new Error('expected disposed failure'); }
        catch (e) { if (e.message !== 'Room renderer is disposed.') throw e; }
      }
      out.textContent = JSON.stringify(frames);
    } catch(e){ out.textContent = e.stack; }
  </script>`;
  const allowed = new Set(['/runtime/room.mjs','/dist/vendor/render/build/three.module.js','/dist/vendor/render/build/three.core.js']);
  const server = createServer(async (req,res) => {
    if (req.url === '/') return res.writeHead(200,{'content-type':'text/html'}).end(html);
    if (req.url === '/r.png' || req.url === '/b.png') {
      return res.writeHead(200,{'content-type':'image/png'}).end(Buffer.from(req.url === '/r.png' ? red : blue,'base64'));
    }
    if (!allowed.has(req.url)) return res.writeHead(404).end();
    try { res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(root+req.url.slice(1))); }
    catch (e) { res.destroy(e); }
  });
  await new Promise((resolve,reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  t.after(() => server.close());
  const args = ['--headless','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--virtual-time-budget=6000','--dump-dom'];
  if (process.env.MESHMINT_CHROMIUM_NO_SANDBOX === '1') args.push('--no-sandbox');
  const url = 'http://127.0.0.1:'+server.address().port;
  const child = spawn(process.env.MESHMINT_CHROMIUM,[...args,url],{stdio:['ignore','pipe','pipe']});
  t.after(() => child.kill());
  let dom='', errors='';
  child.stdout.on('data', c => dom += c);
  child.stderr.on('data', c => errors += c);
  const status = await new Promise((resolve,reject) => {child.on('error',reject);child.on('close',resolve);});
  assert.equal(status,0,errors);
  const gpuFrames = JSON.parse(dom.match(/<pre id="out">(.*?)<\/pre>/s)?.[1] ?? 'null');
  const cpuFrames = [[0,0,0,0],[160,128,64,255]].flatMap(bg => poses.map(pose => reference(bg,pose)));
  assert.equal(gpuFrames.length,cpuFrames.length);
  for(let i=0;i<gpuFrames.length;i++) {
    assert.equal(gpuFrames[i].length,cpuFrames[i].length);
    const error = Math.max(...gpuFrames[i].map((v,j) => Math.abs(v-cpuFrames[i][j])));
    assert.ok(error <= 1, `Frame ${i} deviated ${error} byte levels from independent CPU reference`);
  }
});
