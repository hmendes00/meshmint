import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {capture} from './command.mjs';
import {RecipeError} from '../dist/index.js';
const issue=(path,message)=>{throw new RecipeError([{code:'MOTION_PREVIEW',path,message,severity:'error'}]);};
export async function motionPreview(files,settings,out){
 if(![1,2].includes(files.length))issue('$preview.assets','Provide one or two GLBs.');
 if(!settings||typeof settings!=='object'||Array.isArray(settings)||Object.keys(settings).some(k=>!['clip','duration','fps','size','position','target','fov'].includes(k)))
  issue('$preview','Use {clip,duration,fps?,size?,position,target,fov?}.');
 const {clip,duration,fps=15,size=192,position,target,fov=28}=settings;
 if(typeof clip!=='string'||!clip.trim())issue('$preview.clip','Use a clip name present in both GLBs.');
 if(!Number.isFinite(duration)||duration<=0||duration>8)issue('$preview.duration','Choose a duration from 0 to 8 seconds.');
 if(!Number.isInteger(fps)||fps<6||fps>24)issue('$preview.fps','Use 6 to 24 FPS.');
 if(!Number.isInteger(size)||size<96||size>300)issue('$preview.size','Use 96 to 300 pixels.');
 if(!Array.isArray(position)||!Array.isArray(target))issue('$preview','Supply the same explicit camera position and target for both files.');
 const frames=Math.max(2,Math.ceil(duration*fps));
 if(frames>144)issue('$preview','Use at most 144 frames. Reduce the preview duration or FPS.');
 const shots={width:size,height:size,stage:'grounded',background:'#293837',floorColor:'#65766b',environment:1.3,keyIntensity:2.5,shadows:false,
  views:Array.from({length:frames},(_,i)=>({id:'frame-'+String(i).padStart(3,'0'),position,target,fov,pose:{clip,time:i*duration/frames}}))};
 const tmp=await mkdtemp(join(tmpdir(),'meshmint-motion-'));
 try{
  const reportParts=[];
  // Batch to bound Chromium result size, and keep one camera/light across all chunks.
  for(let i=0;i<frames;i+=24){
   const cfg=join(tmp,'shot-'+i+'.json'),p=join(tmp,'renders-'+i);
   await writeFile(cfg,JSON.stringify({...shots,views:shots.views.slice(i,i+24)}));
   let r;
   for(let k=0;k<3;k++)try{r=await capture(files,cfg,p,{maxViews:24});break;}catch(e){
    if(k===2||!/did not return a rendered frame/.test(e.message))throw e;
   }
   reportParts.push({r,p});
  }
  const imgs=await Promise.all(reportParts.flatMap(({r,p})=>r.views.map(v=>
   Promise.all(v.images.slice(0,files.length).map(async f=>(await readFile(join(p,f))).toString('base64'))))));
  const report={clip,duration,fps:frames/duration,size,frames,variants:files.length,
   changes:files.map((_,lane)=>new Set(imgs.map(f=>f[lane])).size),issues:reportParts.flatMap(({r})=>r.issues)};
  const data=JSON.stringify({imgs,report}).replace(/</g,'\\u003c');
  const player=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Motion preview</title>
  <style>*{box-sizing:border-box}body{margin:0;background:#152522;color:#f3eddb;font:15px system-ui,sans-serif}main{max-width:760px;margin:0 auto;padding:28px 16px}h1{font-size:28px;margin:0 0 8px}.stage{display:flex;justify-content:center;gap:12px;flex-wrap:wrap;text-align:center}figure{margin:8px 0}canvas{width:min(42vw,${size}px);height:auto;display:block;border:1px solid #46655d;border-radius:12px}figcaption{margin:6px;color:#b5d5c4}.control{display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:center;margin:18px 0}input{width:min(47vw,320px);accent-color:#b0e0af}button{background:#d1e8ba;border:0;padding:8px 13px;border-radius:8px;color:#12251c}small{color:#a9beb7}</style>
  <main><h1>Game-scale motion</h1><small id="info">Loading embedded frames…</small><div class="stage" id="stage"></div><div class="control"><button id="play" disabled>Pause</button><input id="time" type="range" min="0" value="0" aria-label="Frame" disabled><output id="clock"></output></div></main>
  <script id="data" type="application/json">${data}</script><script>
  const {imgs,report}=JSON.parse(document.getElementById('data').textContent),by=id=>document.getElementById(id);
  const play=by('play'),input=by('time'),clock=by('clock'),stage=by('stage');
  const contexts=Array.from({length:report.variants},(_,i)=>{
   const f=document.createElement('figure'),c=document.createElement('canvas'),b=document.createElement('figcaption');
   c.width=c.height=report.size;b.textContent=report.variants===2?(i?'Beats version':'Control'):'Exported animation';
   f.append(c,b);stage.append(f);return c.getContext('2d');
  });
  const frame=(i)=>{pictures[i].forEach((im,n)=>contexts[n].drawImage(im,0,0));input.value=i;clock.value=(i/report.fps).toFixed(2)+' s';};
  const pictures=imgs.map(group=>group.map(data=>{const im=new Image();im.src='data:image/png;base64,'+data;return im;}));
  Promise.all(pictures.flat().map(im=>im.decode())).then(()=>{
   let playing=!matchMedia('(prefers-reduced-motion: reduce)').matches, start=performance.now(),i=0;
   input.max=imgs.length-1;input.disabled=play.disabled=false;
   by('info').textContent=report.clip+' · '+report.size+' px · '+report.fps.toFixed(1)+' fps · same camera';
   const state=()=>{play.textContent=playing?'Pause':'Play';};
   play.onclick=()=>{playing=!playing;if(playing)start=performance.now()-1000*i/report.fps;state();};
   input.oninput=()=>{playing=false;state();i=Number(input.value);frame(i);};state();frame(0);
   if(new URL(location.href).searchParams.has('test')){
    const a=contexts.map(c=>c.canvas.toDataURL());frame(Math.floor(imgs.length*.35));const b=contexts.map(c=>c.canvas.toDataURL());
    const p=document.createElement('pre');p.id='relay-result';p.hidden=true;p.textContent=JSON.stringify({ok:a.every((v,n)=>v!==b[n]),lanes:a.length,frames:imgs.length});document.body.appendChild(p);return;
   }
   function tick(ms){if(playing){const next=Math.floor(Math.max(0,ms-start)*report.fps/1000)%imgs.length;if(i!==next){i=next;frame(i);}}requestAnimationFrame(tick);}
   requestAnimationFrame(tick);
  }).catch(()=>{by('info').textContent='Could not decode the embedded frames.';});
  </script></html>`;
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'motion.html'),player),
   writeFile(join(out,'motion-preview.json'),JSON.stringify(report,null,2)+'\n'),
  ]);
  return report;
 }finally{await rm(tmp,{force:true,recursive:true});}
}
