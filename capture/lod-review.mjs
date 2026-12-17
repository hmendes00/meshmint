// LOD release gate on registered, gameplay-size alpha plus local landmarks.
import {lstat,mkdir,mkdtemp,realpath,readFile,rm,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {decodePng,encodePng} from '../atlas/png.mjs';
import {RecipeError,rasterize,readRasterScene} from '../dist/index.js';

const fail=(path,message)=>{throw new RecipeError([{code:'LOD_REVIEW',path,message,severity:'error'}]);};
const assert=(x,p,m)=>{if(!x)fail(p,m);};
const id=x=>typeof x==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(x);
const object=(o,k,p)=>assert(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(x=>k.includes(x)),p,'Unexpected field or invalid object.');
const fraction=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1;
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const under=(dir,f)=>{const x=relative(dir,f);return x!==''&&x!=='..'&&!x.startsWith('..'+sep)&&!isAbsolute(x);};
const fixed=x=>x===null?null:Number(x.toFixed(6));
async function file(p,max,label){
 let s;try{s=await lstat(p);}catch(e){fail(label,'Cannot read local file ('+e.code+').');}
 assert(s.isFile()&&s.size<=max,label,'Expected a regular file within the byte budget.');
 const b=await readFile(p);
 assert(b.length<=max,label,'File exceeds byte budget.');
 return b;
}
async function json(p,max,label){
 const b=await file(p,max,label);
 try{return JSON.parse(b);}catch{fail(label,'Invalid JSON.');}
}
async function inside(dir,name,label,ext){
 assert(typeof name==='string'&&name.length<=240&&!isAbsolute(name)&&!/[\\:\x00-\x1f]/.test(name)
  &&!name.split('/').some(s=>s==='..'||!s)&&(!ext||name.toLowerCase().endsWith(ext)),label,'Use a relative path inside the plan directory.');
 let f;try{f=await realpath(resolve(dir,name));}catch(e){fail(label,'Path does not resolve ('+e.code+').');}
 assert(under(dir,f),label,'Path escapes the plan directory.');
 return f;
}
function glbTriangles(b,label){
 assert(b.length>=20&&b.readUInt32LE(0)===0x46546c67&&b.readUInt32LE(4)===2&&b.readUInt32LE(8)===b.length,label,'Expected a GLB version 2 file.');
 const n=b.readUInt32LE(12);
 assert(n>0&&n%4===0&&n<=b.length-20&&b.readUInt32LE(16)===0x4e4f534a,label,'Invalid GLB JSON chunk.');
 let g;try{g=JSON.parse(b.toString('utf8',20,20+n));}catch{fail(label,'Invalid GLB JSON.');}
 const roots=g?.scenes?.[g.scene??0]?.nodes,nodes=g?.nodes,visited=new Set();
 assert(Array.isArray(roots)&&Array.isArray(nodes)&&nodes.length<=30_000,label,'Expected an active bounded GLB scene.');
 const todo=[...roots];let triangles=0;
 while(todo.length){
  const i=todo.pop(),v=nodes[i];
  assert(integer(i,0,nodes.length-1)&&v&&!visited.has(i),label,'Invalid active GLB node hierarchy.');
  visited.add(i);
  assert(!v.extensions?.EXT_mesh_gpu_instancing,label,'GPU-instanced GLBs are not supported for this triangle accounting.');
  if(v.children!==undefined){
   assert(Array.isArray(v.children)&&v.children.length<=nodes.length&&todo.length+v.children.length<=60_000,label,'Invalid GLB node children.');
   todo.push(...v.children);
  }
  if(v.mesh===undefined)continue;
  const mesh=g.meshes?.[v.mesh];
  assert(integer(v.mesh,0,g.meshes?.length-1)&&Array.isArray(mesh?.primitives)&&mesh.primitives.length<=12_000,label,'Invalid GLB primitives.');
  for(const p of mesh.primitives){
   const mode=p?.mode??4,a=p?.indices??p?.attributes?.POSITION,count=g.accessors?.[a]?.count;
   assert([4,5,6].includes(mode)&&integer(a,0,g.accessors?.length-1)&&integer(count,3,0x7fffffff)&&(mode!==4||count%3===0),label,'Use ordinary triangle-list, strip, or fan primitives with valid counts.');
   triangles+=mode===4?count/3:count-2;
   assert(Number.isSafeInteger(triangles),label,'Triangle count exceeds accounting budget.');
  }
 }
 assert(triangles>0,label,'No triangles in the active GLB scene.');
 return triangles;
}
function regions(kind,arr,w,h,p){
 assert(Array.isArray(arr)&&arr.length<=16,p,'Provide up to 16 measurement regions.');
 const used=new Set();
 return arr.map((a,i)=>{
  const at=p+'.'+i;object(a,['id','rect','minRetained','minPixels'],at);
  assert(id(a.id)&&!used.has(a.id),at+'.id','Provide a unique region ID.');used.add(a.id);
  const r=a.rect;
  assert(Array.isArray(r)&&r.length===4&&r.every(x=>Number.isSafeInteger(x)),at+'.rect','Use [x,y,width,height] in gameplay frame pixels.');
  const [x,y,rw,rh]=r;
  assert(x>=0&&y>=0&&rw>=1&&rh>=1&&x+rw<=w&&y+rh<=h,at+'.rect','Region must fit the gameplay frame.');
  const minRetained=a.minRetained??.9,minPixels=a.minPixels??4;
  assert(fraction(minRetained)&&integer(minPixels,1,rw*rh),at,'Set a retained fraction from 0 to 1 and meaningful baseline support within the region.');
  return {kind,id:a.id,rect:r,minRetained,minPixels};
 });
}
function bbox(){
 return {l:Infinity,t:Infinity,r:-1,b:-1};
}
const include=(v,x,y)=>{v.l=Math.min(v.l,x);v.t=Math.min(v.t,y);v.r=Math.max(v.r,x);v.b=Math.max(v.b,y);};
const rect=v=>v.r<0?null:[v.l,v.t,v.r-v.l+1,v.b-v.t+1];
function analyze(a,b,view,lock,defaults){
 const warnings=[],{width:w,height:h}=a,p='$review.views.'+view,{alpha,minIoU}=defaults;
 const global=bbox(),changed=bbox();
 let intersection=0,union=0,before=0,after=0,added=0,removed=0;
 for(let i=0;i<w*h;i++){
  const k=i*4+3,aa=a.rgba[k]>=alpha,bb=b.rgba[k]>=alpha,x=i%w,y=(i/w)|0;
  if(aa){before++;include(global,x,y);}
  if(bb)after++;
  if(aa||bb)union++;
  if(aa&&bb)intersection++;
  if(aa!==bb){include(changed,x,y);if(aa)removed++;else added++;}
 }
 const issue=(code,data)=>warnings.push({code,view,...data});
 const iou=union?intersection/union:null;
 if(!before||!after||before===w*h||after===w*h)issue('LOD_NOT_TRANSPARENT',{message:'Both frames need visible mesh and clear background.'});
 if(iou===null||iou<minIoU)issue('LOD_GLOBAL_IOU',{actual:fixed(iou),limit:minIoU,bounds:rect(changed)});
 const measurements=[
  ...regions('opening',lock.openings??[],w,h,p+'.openings'),
  ...regions('landmark',lock.landmarks??[],w,h,p+'.landmarks')
 ].map(rule=>{
  const {kind,id,rect:[x,y,rw,rh],minPixels,minRetained}=rule,changed=bbox();
  const clear=kind==='opening';
  let total=0,retained=0;
  for(let yy=y;yy<y+rh;yy++)for(let xx=x;xx<x+rw;xx++){
   const k=(yy*w+xx)*4+3,aa=(a.rgba[k]<alpha)===clear,bb=(b.rgba[k]<alpha)===clear;
   if(aa){total++;if(bb)retained++;else include(changed,xx,yy);}
  }
  const ratio=total?retained/total:null;
  const row={...rule,baselinePixels:total,retainedPixels:retained,retainedFraction:fixed(ratio),lostBounds:rect(changed)};
  if(total<minPixels||clear&&(x<global.l||y<global.t||x+rw-1>global.r||y+rh-1>global.b)){
   issue('LOD_REGION_BAD_BASELINE',{kind,region:id,rect:rule.rect,baselinePixels:total,message:'Region lacks meaningful reference support or extends beyond the projected reference bounds.'});
  }else if(ratio<minRetained)issue(clear?'LOD_OPENING_FILLED':'LOD_LANDMARK_LOST',{kind,region:id,rect:rule.rect,actual:fixed(ratio),limit:minRetained,bounds:row.lostBounds});
  return row;
 });
 return {row:{view,size:[w,h],iou:fixed(iou),minIoU,intersection,union,added,removed,changedBounds:rect(changed),regions:measurements},warnings};
}
function overlay(a,b,regions,alpha){
 const {width,height}=a,rgba=new Uint8Array(a.rgba.length);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const k=(y*width+x)*4,aa=a.rgba[k+3]>=alpha,bb=b.rgba[k+3]>=alpha;
  let color=aa?[110,114,124,255]:[22,29,42,255];
  if(aa!==bb)color=aa?[255,171,59,255]:[229,86,130,255];
  for(const {kind,rect:[l,t,w,h]} of regions)if(x>=l&&x<l+w&&y>=t&&y<t+h){
   if(kind==='opening'&&!aa&&bb)color=[255,74,71,255];
   else if(kind==='landmark'&&aa&&!bb)color=[255,74,71,255];
   else if(x===l||x===l+w-1||y===t||y===t+h-1)color=[83,221,186,255];
  }
  rgba.set(color,k);
 }
 return encodePng({width,height,rgba});
}

// The same paired capture folder as Chromium source mode, drawn by the CPU rasterizer: alpha coverage only.
async function cpuCapture(assets,shot,out){
 const views=[],issues=[],scenes=assets.map(b=>readRasterScene(b));
 // A 2x2 supersample per pixel, as long as one frame stays within 4,194,304 samples.
 const supersample=shot.width*shot.height<=1_048_576?2:1;
 await mkdir(out);
 for(const v of shot.views){
  const frames=scenes.map(s=>rasterize(s,{position:v.position,target:v.target,orthoHeight:v.orthoHeight,near:v.near,far:v.far},{width:shot.width,height:shot.height,supersample}));
  const stats=frames.map(({rgba})=>{
   let foreground=0;const sides={left:0,right:0,top:0,bottom:0};
   for(let i=0;i<shot.width*shot.height;i++)if(rgba[i*4+3]>16){
    foreground++;const x=i%shot.width,y=(i/shot.width)|0;
    if(x===0)sides.left++;if(x===shot.width-1)sides.right++;if(y===0)sides.top++;if(y===shot.height-1)sides.bottom++;
   }
   return {foreground,sides};
  });
  if(!stats[0].foreground||!stats[1].foreground)issues.push({code:'EMPTY',view:v.id});
  const touched=Object.keys(stats[0].sides).filter(k=>stats[0].sides[k]||stats[1].sides[k]).filter(k=>!(v.crop??[]).includes(k));
  if(touched.length)issues.push({code:'TOUCHES_FRAME',view:v.id,edges:touched});
  await Promise.all(frames.map((f,i)=>writeFile(join(out,v.id+(i?'-revision':'-base')+'.png'),encodePng(f),{flag:'wx'})));
  views.push({id:v.id,foreground:stats[0].foreground,revisionForeground:stats[1].foreground});
 }
 await writeFile(join(out,'capture-report.json'),JSON.stringify({renderer:'meshmint-cpu',supersample,width:shot.width,height:shot.height,views,issues}),{flag:'wx'});
}

export async function lodReview(planFile,out,strict=false){
 const p='$review',plan=await json(planFile,128*1024,p);
 object(plan,['capture','source','candidate','alpha','minIoU','views','maxTriangles'],p);
 const dir=await realpath(dirname(resolve(planFile))),alpha=plan.alpha??128,minIoU=plan.minIoU??.98;
 assert(integer(alpha,1,255)&&fraction(minIoU),p,'Expected alpha 1–255 and an IoU fraction from 0 to 1.');
 assert((plan.capture===undefined)!==(plan.source===undefined),p,'Use either a paired capture folder or a source render plan.');
 assert(Array.isArray(plan.views)&&plan.views.length>=1&&plan.views.length<=5,p+'.views','Provide all 1–5 measured views.');
 const map=new Map();
 for(const view of plan.views){
  object(view,['id','openings','landmarks'],p+'.views');
  assert(id(view.id)&&!map.has(view.id),p+'.views','Provide unique portable view IDs.');
  map.set(view.id,view);
 }
 const regionCount=plan.views.reduce((n,v)=>n+(Array.isArray(v.openings)?v.openings.length:0)+(Array.isArray(v.landmarks)?v.landmarks.length:0),0);
 assert(regionCount>0,p+'.views','Protect at least one opening or landmark; a global score alone cannot prove a local feature.');
 assert(plan.maxTriangles===undefined||integer(plan.maxTriangles,1,Number.MAX_SAFE_INTEGER),p+'.maxTriangles','Expected a positive triangle limit.');
 let capture,candidate,scratch,bytes,cpu=false;
 try{
  if(plan.source!==undefined){
   object(plan.source,['base','candidate','shots','renderer'],p+'.source');
   assert(plan.source.renderer===undefined||['chromium','cpu'].includes(plan.source.renderer),p+'.source.renderer','Use chromium (default) or cpu.');
   cpu=plan.source.renderer==='cpu';
   assert(plan.candidate===undefined,p+'.candidate','In source mode, use source.candidate.');
   const base=await inside(dir,plan.source.base,p+'.source.base','.glb');
   candidate=await inside(dir,plan.source.candidate,p+'.source.candidate','.glb');
   const shots=await inside(dir,plan.source.shots,p+'.source.shots','.json');
   const renderer=await import('./command.mjs');
   const rawShot=await json(shots,128*1024,p+'.source.shots'),config=renderer.validateShot(rawShot);
   assert(config.stage==='transparent'&&config.views.every(v=>v.position&&v.target&&v.orthoHeight),p+'.source.shots','Use transparent, fixed orthographic gameplay cameras.');
   assert(!cpu||config.views.every(v=>!v.pose)&&!config.masks,p+'.source.shots','The cpu renderer draws the rest pose without part masks. Remove pose and masks, or use the chromium renderer.');
   assert(config.width<=2048&&config.height<=2048&&config.width*config.height<=2_100_000&&2*config.width*config.height*config.views.length<=8_500_000,p+'.source.shots','Gameplay frames exceed the paired LOD review pixel budget.');
   scratch=await mkdtemp(join(tmpdir(),'meshmint-lod-review-'));
   capture=join(scratch,'paired');
   const [ref,revision,configFile]=['base.glb','candidate.glb','shots.json'].map(f=>join(scratch,f));
   bytes=await file(candidate,8*1024*1024,p+'.source.candidate');
   await Promise.all([
    writeFile(ref,await file(base,8*1024*1024,p+'.source.base'),{flag:'wx'}),
    writeFile(revision,bytes,{flag:'wx'}),writeFile(configFile,JSON.stringify(rawShot),{flag:'wx'})
   ]);
   if(cpu)await cpuCapture([await readFile(ref),bytes],config,capture);
   else await renderer.capture([ref,revision],configFile,capture);
  }else{
   capture=await inside(dir,plan.capture,p+'.capture');
   if(plan.candidate!==undefined)candidate=await inside(dir,plan.candidate,p+'.candidate','.glb');
  }
  assert(plan.maxTriangles===undefined||candidate,p+'.maxTriangles','Supply the GLB to which the triangle budget applies.');
  if(candidate&&!bytes)bytes=await file(candidate,16*1024*1024,p+'.candidate');
  const triangles=bytes?glbTriangles(bytes,p+'.candidate'):null;
  const limit=plan.maxTriangles??null;
  // Only direct source mode binds the geometry budget to the images being measured.
  const geometry={triangles,limit,boundToCapture:plan.source!==undefined,...(bytes?{candidateSha256:createHash('sha256').update(bytes).digest('hex')}:{})};
  const report=await json(await inside(capture,'capture-report.json',p+'.capture'),512*1024,p+'.capture');
  assert(Array.isArray(report?.views)&&report.views.length===map.size&&report.views.every(v=>id(v?.id)&&map.has(v.id))
   &&new Set(report.views.map(v=>v.id)).size===map.size,p+'.views','Measurement plan must cover exactly the paired capture views.');
  const result=[],issues=[],images=[];
  assert(report.issues===undefined||Array.isArray(report.issues),p+'.capture','Invalid capture issues.');
  for(const error of report.issues??[])if(['EMPTY','TOUCHES_FRAME'].includes(error?.code)&&map.has(error.view))
   issues.push({code:'LOD_CAPTURE_'+error.code,view:error.view,...(error.edges?{edges:error.edges}:{})});
  if(limit!==null&&triangles>limit)issues.push({code:'LOD_TRIANGLE_BUDGET',actual:triangles,limit});
  let pixels=0;
  for(const {id:view} of report.views){
   const load=async tag=>{
    const path=p+'.views.'+view,b=await file(await inside(capture,view+'-'+tag+'.png',path),16*1024*1024,path);
    let img;try{img=decodePng(b,{maxSide:2048,maxPixels:2_100_000});}catch(e){fail(path,e.message);}
    pixels+=img.width*img.height;
    assert(pixels<=8_500_000,path,'Registered image pixel budget exceeded.');
    return img;
   };
   const a=await load('base'),b=await load('revision');
   assert(a.width===b.width&&a.height===b.height&&a.width===report.width&&a.height===report.height,p+'.views.'+view,'Paired PNGs must match the capture frame dimensions.');
   const analyzed=analyze(a,b,view,map.get(view),{alpha,minIoU});
   if(analyzed.warnings.length){
    const filename=view+'-lod-diff.png';
    analyzed.row.evidence=filename;
    for(const warning of analyzed.warnings)warning.evidence=filename;
    images.push([filename,overlay(a,b,analyzed.row.regions,alpha)]);
   }
   result.push(analyzed.row);issues.push(...analyzed.warnings);
  }
  const pass=issues.length===0,value={format:'meshmint.lod-review.v1',ok:!strict||pass,pass,alpha,...(cpu?{renderer:'cpu'}:{}),geometry,views:result,issues};
  await mkdir(out);
  for(const [name,image] of images)await writeFile(join(out,name),image,{flag:'wx'});
  await writeFile(join(out,'lod-review.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  return value;
 }finally{if(scratch)await rm(scratch,{recursive:true,force:true});}
}
