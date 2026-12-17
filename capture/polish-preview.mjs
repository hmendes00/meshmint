import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {capture,validateShot} from './command.mjs';
import {RecipeError} from '../dist/index.js';
const fail=(path,message)=>{throw new RecipeError([{code:'POLISH_PREVIEW',path,message,severity:'error'}]);};
export async function polishPreview(files,config,out){
 if(files.length!==2)fail('$polish','Provide control and revised GLBs.');
 if(!config||typeof config!=='object'||Array.isArray(config)||Object.keys(config).some(k=>!['game','detail'].includes(k)))
  fail('$polish','Use {game:{views,...},detail:{views,...}} capture settings.');
 const game=config.game,detail=config.detail;
 // Keep the small panel small by default; reject values that accidentally hide game-scale issues.
 for(const [k,v,max] of [['game',game,240],['detail',detail,600]]){
  if(!v||typeof v!=='object'||!Array.isArray(v.views))fail('$polish.'+k,'Use explicit views and optional capture settings.');
  if(v.views.some(x=>!x||!x.position||!x.target||x.direction!==undefined))
   fail('$polish.'+k,'Use fixed position and target on every view, never independent auto-fit.');
  if((v.width??0)>max||(v.height??0)>max)fail('$polish.'+k,'Maximum panel dimension is '+max+' pixels.');
 }
 const tasks=[['game',{width:150,height:150,...game}],['silhouette',{width:150,height:150,...game,stage:'silhouette',shadows:false}],
  ['detail',{width:360,height:320,...detail}]];
 tasks.forEach(([_,settings])=>validateShot(settings));
 const tmp=await mkdtemp(join(tmpdir(),'meshmint-polish-'));
 try{
  await mkdir(out);
  const panels=await Promise.all(tasks.map(async ([kind,settings])=>{
   const cfg=join(tmp,kind+'.json'),path=join(out,kind);
   await writeFile(cfg,JSON.stringify(settings));
   let report;
   for(let i=0;i<3;i++)try{report=await capture(files,cfg,path);break;}
    catch(e){if(i===2||!/did not return a rendered frame/.test(e.message))throw e;}
   return {kind,report,path};
  }));
  const groups=await Promise.all(panels.map(({kind,report,path})=>Promise.all(report.views.map(async v=>{
   const sources=await Promise.all(v.images.slice(0,2).map(async p=>'data:image/png;base64,'+(await readFile(join(path,p))).toString('base64')));
   return {kind,id:v.id,pose:v.pose,mask:v.silhouetteIoU,calls:[v.assetDrawCalls,v.revisionDrawCalls],size:report.width,sources};
  }))));
  const data=JSON.stringify(groups.flat()).replace(/</g,'\\u003c');
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Game-camera polish review</title><style>body{margin:0;background:#142624;color:#efe7d5;font:16px system-ui}main{max-width:1100px;margin:auto;padding:20px}h1{margin:0}nav{margin:16px 0;display:flex;gap:10px;flex-wrap:wrap}button{padding:8px 14px;border:1px solid #7c9c83;border-radius:8px;color:#ececdc;background:#284642}button[aria-pressed=true]{background:#c5ddba;color:#182719}section{border-top:1px solid #4c665e;padding:11px 0}figure{margin:0;text-align:center}figcaption,small{color:#b2cdbb}img{display:block;max-width:100%;height:auto;margin:0 0 5px;border-radius:8px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));justify-content:start;gap:12px;max-width:max-content}h2{margin:0 0 8px;font-size:17px}</style>
  <main><h1>Game-camera polish review</h1><small>Same camera and lighting for both versions. Silhouette is the visible alpha mask; details are intentional crops.</small>
  <nav aria-label="Review mode"><button value="game">Game scale</button><button value="silhouette">Silhouette</button><button value="detail">Face &amp; bend</button></nav><div id="panels"></div></main>
  <script type="application/json" id="data">${data}</script><script>
  const rows=JSON.parse(document.getElementById('data').textContent),host=document.getElementById('panels');
  const el=(tag,text)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;return x;};
  async function show(mode){
   document.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.value===mode)));
   host.replaceChildren();
   const all=[];
   for(const r of rows.filter(r=>r.kind===mode)){
    const s=el('section'),header=el('h2',r.id+(r.pose?' · '+r.pose.time.toFixed(2)+' s':'')),g=el('div');g.className='pair';
    r.sources.forEach((src,i)=>{
     const f=el('figure'),p=el('img');p.src=src;p.width=r.size;p.alt=(i?'Revised ':'Control ')+r.id;
     f.append(p,el('figcaption',i?'Revised':'Control'));g.append(f);all.push(p);
    });
    s.append(header,g,el('small','Asset draws '+r.calls.join(' → ')+(r.mask===undefined?'':' · silhouette match '+(100*r.mask).toFixed(1)+'%')));host.append(s);
   }
   await Promise.all(all.map(p=>p.decode()));return all.length;
  }
  for(const b of document.querySelectorAll('button'))b.onclick=()=>show(b.value);
  if(new URL(location.href).searchParams.has('test'))(async()=>{
   const counts=[];for(const x of ['game','silhouette','detail'])counts.push(await show(x));
   const p=el('pre',JSON.stringify({ok:counts.every(n=>n>0),counts}));p.hidden=true;p.id='relay-result';document.body.append(p);
  })();else show('game');
  </script></html>`;
  const report=Object.fromEntries(panels.map(({kind,report:r})=>[kind,{
   rows:r.views.map(x=>({id:x.id,pose:x.pose,mask:x.silhouetteIoU,baseDraws:x.assetDrawCalls,revisedDraws:x.revisionDrawCalls,baseTriangles:x.assetDrawTriangles,revisedTriangles:x.revisionDrawTriangles})),
   issues:r.issues.filter(x=>kind!=='detail'||x.code!=='TOUCHES_FRAME'),expectedCrops:kind==='detail'?r.issues.filter(x=>x.code==='TOUCHES_FRAME').map(x=>x.view):[],
  }]));
  await Promise.all([writeFile(join(out,'polish.html'),html),writeFile(join(out,'polish-report.json'),JSON.stringify(report,null,2)+'\n')]);
  return report;
 }finally{await rm(tmp,{force:true,recursive:true});}
}
