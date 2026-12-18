import {mkdtemp,readFile,mkdir,rm,writeFile,stat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {RecipeError} from '../dist/index.js';

const fail=(path,message)=>{throw new RecipeError([{code:'CAPTURE',path,message,severity:'error'}]);};
const sandboxHint='Keep the Chromium sandbox enabled on ordinary hosts. For a trusted, already isolated container only, set MESHMINT_CHROME_NO_SANDBOX=1 explicitly (this disables Chromium sandbox protections).';
function sandboxArgs(value){
 if(value===undefined||value==='0')return [];
 if(value==='1')return ['--no-sandbox'];
 return fail('$capture.renderer','MESHMINT_CHROME_NO_SANDBOX must be unset, 0 or 1. '+sandboxHint);
}
function chromeFailure(code,stderr,signal){
 const lines=stderr.split('\n');
 const sandbox=lines.some(x=>/Running as root without --no-sandbox|No usable sandbox|Failed to move to new namespace/i.test(x));
 if(sandbox)return Error('Chromium exited '+code+': its sandbox could not start. '+sandboxHint);
 const detail=lines.filter(x=>/FATAL|ERROR|not found|cannot open shared object/i.test(x)).slice(-3).join(' ');
 return Error('Chromium exited '+(signal??code)+'.'+(detail?' '+detail:''));
}
const checkKeys=(data,keys,path)=>{
 if(!data||typeof data!=='object'||Array.isArray(data))fail(path,'Expected a capture settings object.');
 for(const k of Object.keys(data))if(!keys.includes(k))fail(path+'.'+k,'Unknown capture setting.');
};
const num=(v,min,max,path)=>typeof v==='number'&&v>=min&&v<=max?v:fail(path,'Use a number from '+min+' to '+max+'.');
const int=(v,min,max,path)=>Number.isInteger(v)?num(v,min,max,path):fail(path,'Use a whole number.');
const v3=(v,path)=>Array.isArray(v)&&v.length===3?v.map((x,i)=>num(x,-100000,100000,path+'.'+i)):fail(path,'Use [x,y,z].');
const color=(v,path)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:fail(path,'Use a hex color like #293942.');
const id=v=>typeof v==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(v);
const finiteKeys=['views','width','height','stage','lighting','background','floorColor','environment','keyAt','keyColor','keyIntensity','shadows','exposure','pixelThreshold','maxChangedPercent','assetLights','masks'];
export const MAX_CAPTURE_VIEWS=24;
export function validateShot(s,maxViews=MAX_CAPTURE_VIEWS){
 checkKeys(s,finiteKeys,'$shot');
 const stage=s.stage??'grounded',lighting=s.lighting??'pbr';
 if(!['pbr','flat','normal'].includes(lighting))fail('$shot.lighting','Choose pbr, flat (unlit base color), or normal (camera-space RGB vector).');
 if(lighting!=='pbr'&&s.shadows===true)fail('$shot.shadows','Only pbr lighting can cast shadows.');
 if(lighting==='normal'&&stage!=='transparent')fail('$shot.stage','Normal captures require the transparent stage.');
 if(s.shadows!==undefined&&typeof s.shadows!=='boolean')fail('$shot.shadows','Use a Boolean.');
 if(s.assetLights!==undefined&&typeof s.assetLights!=='boolean')fail('$shot.assetLights','Use true or false.');
 if(s.assetLights&&lighting!=='pbr')fail('$shot.assetLights','Use pbr lighting to include imported lights.');
 if(!['grounded','solid','transparent','silhouette'].includes(stage))fail('$shot.stage','Choose grounded, solid, transparent, or silhouette.');
 const {keyAt=[2.5,5,3],exposure=1,views=undefined}=s,unique=new Set();
 const light=v3(keyAt,'$shot.keyAt');if(!light.some(x=>x!==0))fail('$shot.keyAt','Use a nonzero light direction.');
 if(!Array.isArray(views)||!views.length||views.length>maxViews)fail('$shot.views','Provide 1–'+maxViews+' views.');
 const cameras=views.map((v,i)=>{
  const p='$shot.views.'+i;
  checkKeys(v,['id','direction','position','target','fov','orthoHeight','near','far','pose','crop'],p);
  if(!id(v.id)||unique.has(v.id))fail(p+'.id','Use a unique shot ID.');
  unique.add(v.id);
  if((v.direction===undefined)===(v.position===undefined))fail(p,'Use exactly one of direction (auto-fit) or position (world coordinates).');
  const direction=v.direction===undefined?undefined:v3(v.direction,p+'.direction');
  if(direction&&!direction.some(x=>x!==0))fail(p+'.direction','Direction must be nonzero.');
  const position=v.position===undefined?undefined:v3(v.position,p+'.position');
  const target=v.target===undefined?undefined:v3(v.target,p+'.target');
  if(position&&target&&position.every((x,i)=>x===target[i]))fail(p+'.target','Target must differ from camera position.');
  const near=v.near===undefined?undefined:num(v.near,1e-5,100000,p+'.near'),far=v.far===undefined?undefined:num(v.far,1e-5,1000000,p+'.far');
  if(near!==undefined&&far!==undefined&&near>=far)fail(p+'.far','Far must exceed near.');
  let pose;
  if(v.pose!==undefined){
   checkKeys(v.pose,['clip','time','hiddenNodes'],p+'.pose');
   if(typeof v.pose.clip!=='string'||!v.pose.clip.length||v.pose.clip.length>100)fail(p+'.pose.clip','Provide a glTF clip name.');
   const hiddenNodes=v.pose.hiddenNodes;
   if(hiddenNodes!==undefined&&(!Array.isArray(hiddenNodes)||hiddenNodes.length<1||hiddenNodes.length>256||
    new Set(hiddenNodes).size!==hiddenNodes.length||hiddenNodes.some(n=>!Number.isInteger(n)||n<0)))
    fail(p+'.pose.hiddenNodes','List 1–256 distinct, nonnegative glTF node indices.');
   pose={clip:v.pose.clip,time:num(v.pose.time,0,3600,p+'.pose.time'),...(hiddenNodes?{hiddenNodes}:{})};
  }
  const edges=['left','right','top','bottom'];
  const crop=v.crop===undefined?undefined:v.crop;
  if(crop!==undefined&&(!Array.isArray(crop)||!crop.length||crop.length>4||
   new Set(crop).size!==crop.length||crop.some(e=>!edges.includes(e))))
   fail(p+'.crop','List only the distinct intentionally cropped edges: left, right, top, bottom.');
  const orthoHeight=v.orthoHeight===undefined?undefined:num(v.orthoHeight,.01,100000,p+'.orthoHeight');
  if(orthoHeight!==undefined&&(!target||v.fov!==undefined))fail(p+'.orthoHeight','Set an explicit target and omit fov for a fixed orthographic frame.');
  return {id:v.id,direction,position,target,orthoHeight,fov:num(v.fov??35,10,100,p+'.fov'),near,far,pose,...(crop?{crop}:{})};
 });
 const width=int(s.width??640,64,4096,'$shot.width'),height=int(s.height??480,64,4096,'$shot.height');
 if(width*height>8_388_608)fail('$shot','A single view may contain at most 8,388,608 pixels. Lower width or height.');
 const maskIds=new Set(), masks=s.masks;
 if(masks!==undefined&&(!Array.isArray(masks)||!masks.length||masks.length>8||stage!=='transparent'||lighting==='normal'))
  fail('$shot.masks','Supply 1–8 named masks with stage transparent and flat or pbr lighting.');
 const named=masks?.map((m,i)=>{
  const p='$shot.masks.'+i;checkKeys(m,['id','nodes','mode'],p);
  if(!id(m.id)||maskIds.has(m.id.toLowerCase()))fail(p+'.id','Use a unique portable mask ID.');
  maskIds.add(m.id.toLowerCase());
  const mode=m.mode??'visible';
  if(!['visible','isolated'].includes(mode))fail(p+'.mode','Use visible or isolated.');
  if(!Array.isArray(m.nodes)||!m.nodes.length||m.nodes.length>64||new Set(m.nodes).size!==m.nodes.length||
   m.nodes.some(n=>!(typeof n==='string'&&n.length>0&&n.length<=256)&&!(Number.isSafeInteger(n)&&n>=0)))
   fail(p+'.nodes','Use 1–64 distinct exact glTF node names or nonnegative node indexes.');
  return {id:m.id,nodes:m.nodes,mode};
 });
 return {views:cameras,width,height,...(named?{masks:named}:{}),
  stage,lighting,shadows:s.shadows??(stage==='grounded'&&lighting==='pbr'),...(s.assetLights?{assetLights:true}:{}),background:color(s.background??'#263239','$shot.background'),floorColor:color(s.floorColor??'#68706b','$shot.floorColor'),
  environment:num(s.environment??.85,0,5,'$shot.environment'),keyAt:light,
  keyColor:color(s.keyColor??'#fff2dc','$shot.keyColor'),keyIntensity:num(s.keyIntensity??2.5,0,15,'$shot.keyIntensity'),
  exposure:num(exposure,.01,5,'$shot.exposure'),pixelThreshold:int(s.pixelThreshold??12,0,255,'$shot.pixelThreshold'),
  ...(s.maxChangedPercent!==undefined?{maxChangedPercent:num(s.maxChangedPercent,0,100,'$shot.maxChangedPercent')}:{}),
 };
}
function checkedGlb(data,i,json=false){
 const p='$capture.assets.'+i;
 if(data.length<32||data.length>8*1024*1024||data.readUInt32LE(0)!==0x46546c67||data.readUInt32LE(4)!==2||data.readUInt32LE(8)!==data.length||data.readUInt32LE(16)!==0x4e4f534a)
  return fail(p,'Use a local, self-contained GLB 2.0 under 8 MiB.');
 const end=20+data.readUInt32LE(12);if(end>data.length)return fail(p,'Invalid GLB chunk length.');
 let g;try{g=JSON.parse(data.subarray(20,end));}catch{return fail(p,'Invalid GLB JSON.');}
 if([...(g.buffers??[]),...(g.images??[])].some(x=>Object.hasOwn(x,'uri')))
  return fail(p,'Only bin-chunk GLBs with embedded bufferView images are supported; external URIs are never fetched.');
 return json?g:data.toString('base64');
}
/** Discover the actual selectors accepted by the browser, without launching it. */
export async function captureParts(file){
 const info=await stat(file);
 if(!info.isFile()||info.size>8*1024*1024)fail('$capture.parts','Use a local, self-contained GLB 2.0 under 8 MiB.');
 const g=checkedGlb(await readFile(file),0,true),nodes=g.nodes, roots=g.scenes?.[g.scene??0]?.nodes;
 if(!Array.isArray(nodes)||nodes.length>30000||!Array.isArray(roots))fail('$capture.parts','Use an active scene with up to 30,000 nodes.');
 const records=[],visited=new Set(),names=new Map(),todo=roots.map(index=>({index,parent:null})).reverse();
 while(todo.length){
  const row=todo.pop(),{index}=row,n=nodes[index];
  if(!Number.isInteger(index)||!n||visited.has(index)||n.children!==undefined&&!Array.isArray(n.children))fail('$capture.parts','Invalid node hierarchy in the active scene.');
  visited.add(index);
  row.name=typeof n.name==='string'?n.name:null;
  row.meshNodes=Number.isInteger(n.mesh)?1:0;
  if(row.name)names.set(row.name,(names.get(row.name)??0)+1);
  records.push(row);
  if(n.children)for(let i=n.children.length-1;i>=0;i--)todo.push({index:n.children[i],parent:row});
 }
 for(let i=records.length-1;i>=0;i--){const r=records[i];if(r.parent)r.parent.meshNodes+=r.meshNodes;}
 return {ok:true,parts:records.filter(r=>r.meshNodes).map(({index,name,parent,meshNodes})=>({
  index,name,parent:parent?.index??null,meshNodes,
  selector:name&&name.length<=256&&names.get(name)===1?name:index
 }))};
}
function chrome(bin,flags,env){
 return new Promise((resolve,reject)=>{
  const p=spawn(bin,flags,{env,stdio:['ignore','pipe','pipe']});
  let output='',errors='',done=false;
  const timer=setTimeout(()=>{p.kill('SIGKILL');reject(Error('Chromium render timeout.'));},90000);
  p.stdout.setEncoding('utf8').on('data',x=>{output+=x;if(output.length>112*1024*1024){p.kill('SIGKILL');reject(Error('Chromium image output limit. Use smaller shots.'));}});
  p.stderr.setEncoding('utf8').on('data',x=>errors=(errors+x).slice(-6000));
  p.on('error',e=>{done=true;clearTimeout(timer);reject(e);});
  p.on('close',(code,signal)=>{clearTimeout(timer);if(!done){if(code===0)resolve({html:output,stderr:errors});else reject(chromeFailure(code,errors,signal));}});
 });
}
function decode(x){return x.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');}
export async function capture(files,config,out,{maxViews=MAX_CAPTURE_VIEWS}={}){
 const shot=validateShot(JSON.parse(await readFile(config,'utf8')),maxViews), assets=await Promise.all(files.map(async (f,i)=>checkedGlb(await readFile(f),i)));
 if(shot.masks){
  const names=new Set(['capture-report.json']), reserve=value=>{
   const key=value.toLowerCase();if(names.has(key))fail('$shot.masks','Output name collision: '+value+'. Rename a view or mask.');names.add(key);
  };
  for(const {id} of shot.views){
   if(files.length===1)reserve(id+'.png');else for(const tag of ['base','revision','diff'])reserve(id+'-'+tag+'.png');
   for(const m of shot.masks)for(const tag of (files.length===1?['']:['-base','-revision']))reserve(id+tag+'-mask-'+m.id+'.png');
  }
 }
 const imageCount=shot.views.length*((files.length===2?3:1)+(shot.masks?.length??0)*files.length);
 if(shot.width*shot.height*imageCount>18_874_368)fail('$shot.views','This job exceeds 18,874,368 output pixels (a comparison writes three images per view). Use fewer views, smaller frames, or split the job.');
 const sandbox=sandboxArgs(process.env.MESHMINT_CHROME_NO_SANDBOX);
 const rt=new URL('../dist/vendor/render/',import.meta.url),entry=new URL('./page.mjs',import.meta.url);
 const scratch=await mkdtemp(join(tmpdir(),'meshmint-capture-')),file=join(scratch,'index.html');
 const output=await (async()=>{
  try {
   const imports=JSON.stringify({imports:{three:new URL('build/three.module.js',rt).href,'three-render/':rt.href}});
   const input=JSON.stringify({assets,shot}).replace(/</g,'\\u003c');
   await writeFile(file,'<!doctype html><meta charset="utf-8"><title>MeshMint GPU capture</title><script type="importmap">'+imports+'</script><script id="meshmint-input" type="application/json">'+input+'</script><script type="module" src="'+entry.href+'"></script><body></body>');
   const browser=process.env.MESHMINT_CHROME??'chromium';
   const baseFlags=[...sandbox,'--headless','--no-first-run','--disable-background-networking','--disable-dev-shm-usage','--disable-sync',
    '--allow-file-access-from-files','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND','--use-gl=angle','--use-angle=swiftshader',
    '--enable-unsafe-swiftshader','--dump-dom'];
   const resultTag=/<pre id="meshmint-result">([^]*?)<\/pre>/;
   let match,stderr='';
   for(const budget of [15000,45000]){
    try{
     const result=await chrome(browser,[...baseFlags,'--virtual-time-budget='+budget,'--user-data-dir='+join(scratch,'profile-'+budget),pathToFileURL(file).href],
      {...process.env,XDG_CACHE_HOME:join(scratch,'cache')});
     match=result.html.match(resultTag);stderr=result.stderr;
    }catch(e){return fail('$capture.renderer',e.message+' Set MESHMINT_CHROME to a working Chromium or Chrome Headless Shell executable.');}
    if(match)break;
   }
   if(!match)return fail('$capture.renderer','Chromium exited normally but did not return a rendered frame after a longer-budget retry. Check WebGL2 availability and the bundled renderer files.'+
    (stderr.trim()?' Browser stderr: '+stderr.trim().split('\n').slice(-2).join(' ').slice(0,900):''));
   const value=JSON.parse(decode(match[1]));
   if(!value.ok)return fail('$capture.renderer',value.error.split('\n')[0]);
   return value;
  }finally{await rm(scratch,{recursive:true,force:true});}
 })();
 await mkdir(out);
 const issues=[],views=[];
 for(const frame of output.views){
  const {png,base,revision,diff,masks,...metrics}=frame,id=metrics.id;
  const images=png?{[id+'.png']:png}:{[id+'-base.png']:base,[id+'-revision.png']:revision,[id+'-diff.png']:diff};
  if(masks)metrics.masks=masks.map(({png,...m})=>{
   const image=id+(m.asset==='single'?'':'-'+m.asset)+'-mask-'+m.id+'.png';
   images[image]=png;return {...m,image};
  });
  await Promise.all(Object.entries(images).map(([name,b64])=>writeFile(join(out,name),Buffer.from(b64,'base64'),{flag:'wx'})));
  if(!metrics.foreground||metrics.revisionForeground===0)issues.push({code:'EMPTY',view:id});
  const allowed=shot.views.find(v=>v.id===id).crop??[];
  const touched=Object.keys(metrics.edgeHits).filter(k=>metrics.edgeHits[k]||metrics.revisionEdgeHits?.[k]);
  const unexpected=touched.filter(k=>!allowed.includes(k));
  if(unexpected.length)issues.push({code:'TOUCHES_FRAME',view:id,edges:unexpected});
  if(allowed.length)metrics.intentionalCrop=touched.filter(k=>allowed.includes(k));
  if(shot.maxChangedPercent!==undefined&&metrics.changedPercent>shot.maxChangedPercent)
   issues.push({code:'VISUAL_DELTA',view:id,limit:shot.maxChangedPercent,actual:metrics.changedPercent});
  views.push({...metrics,images:Object.keys(images)});
 }
 const report={renderer:output.renderer,graphics:output.graphics,width:shot.width,height:shot.height,restBounds:output.restBounds,views,issues};
 await writeFile(join(out,'capture-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 return report;
}
