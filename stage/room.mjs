import {readFile,stat,realpath,mkdir,writeFile} from 'node:fs/promises';
import {dirname,resolve,relative,sep,isAbsolute,extname,join} from 'node:path';
import {createHash} from 'node:crypto';
import {decodePng,encodePng} from '../atlas/png.mjs';
import {paintFrame,paintDimensions} from '../dist/paint.js';
import {finishLayer} from './room-finish.mjs';
import {auditRoomOcclusion} from './room-guard.mjs';
import {auditRoomPhysics} from './room-physics.mjs';
import {auditRoomLimits} from './room-limits.mjs';
import {auditGroupedCoverage} from './room-coverage.mjs';
import {bakeRoomReflection} from './room-reflection.mjs';
import {applyRoomMaterial} from './room-material.mjs';
import {writeRoomRuntime} from './room-runtime-bake.mjs';

const diagnostic=(path,message,more={})=>({code:'ROOM_PLAN',path,message,severity:'error',...more});
const fail=(path,message)=>{throw Object.assign(new Error(message),{diagnostics:[diagnostic(path,message)]});};
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const roles=['background','scenery','play','actor','foreground'];
const defaultFactor={background:.35,scenery:1,play:1,actor:1,foreground:1};
const num=(v,min,max,p,int=false)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!int||Number.isInteger(v))?v
 :fail(p,`Expected a ${int?'whole':'finite'} number from ${min} to ${max}.`);
const object=(v,p,keys)=>{
 if(!v||typeof v!=='object'||Array.isArray(v))fail(p,'Expected an object.');
 if(keys)for(const k of Object.keys(v))if(!keys.includes(k))fail(p+'.'+k,'Unknown field: '+k+'.');
 return v;
};
const list=(v,max,p,min=1)=>Array.isArray(v)&&v.length>=min&&v.length<=max?v:fail(p,`Expected ${min}–${max} entries.`);
const name=(v,p)=>typeof v==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(v)&&!/^(con|aux|nul|prn|com[1-9]|lpt[1-9])$/i.test(v)?v
 :fail(p,'Use a portable ID beginning with a letter (up to 32 characters).');
function seen(v,set,p){
 const n=name(v,p);if(set.has(n.toLowerCase()))fail(p,'IDs must be unique, ignoring case.');set.add(n.toLowerCase());return n;
}
const point=(v,p,ints=false)=>Array.isArray(v)&&v.length===2?v.map((x,i)=>num(x,-100000,100000,p+'.'+i,ints)):fail(p,'Use a pixel point [x,y].');
function color(v,p){
 if(v==='transparent')return null;
 if(typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v))fail(p,'Use transparent or #RRGGBB.');
 return [parseInt(v.slice(1,3),16),parseInt(v.slice(3,5),16),parseInt(v.slice(5,7),16)];
}
const fmt=x=>Number(x.toFixed(6));
function validate(plan){
 object(plan,'$room',['width','height','background','cameras','masks','layers','physics','cameraLimits']);
 const width=num(plan.width,2,4096,'$room.width',true),height=num(plan.height,2,4096,'$room.height',true);
 const bg=color(plan.background??'transparent','$room.background');
 const camIds=new Set(),layerIds=new Set(),maskIds=new Set();
 const cameras=list(plan.cameras,32,'$room.cameras').map((c,i)=>{
  const p='$room.cameras.'+i;object(c,p,['id','at']);
  return {id:seen(c.id,camIds,p+'.id'),at:point(c.at,p+'.at')};
 });
 const maskInputs=object(plan.masks??{},'$room.masks');
 if(Object.keys(maskInputs).length>16)fail('$room.masks','Use at most 16 named local PNG masks.');
 for(const k of Object.keys(maskInputs))seen(k,maskIds,'$room.masks.'+k);
 let rank=-1;
 const layers=list(plan.layers,20,'$room.layers').map((l,i)=>{
  const p='$room.layers.'+i;object(l,p,['id','role','image','paint','reflection','origin','factor','opacity','mask','finish','material','protect','requireCoverage','screen','runtime']);
  const id=seen(l.id,layerIds,p+'.id'),role=l.role,r=roles.indexOf(role);
  if(r<0)fail(p+'.role','Use '+roles.join(', ')+'.');
  if(r<rank)fail(p+'.role','Order layers back-to-front: '+roles.join(', ')+'.');
  rank=r;
  if([l.image,l.paint,l.reflection].filter(x=>x!==undefined).length!==1)fail(p,'Set exactly one source: image, inline paint, or reflection.');
  const rawFactor=l.factor??defaultFactor[role];
  let factor=Array.isArray(rawFactor)?list(rawFactor,2,p+'.factor',2).map((v,j)=>num(v,0,1.5,p+'.factor.'+j)):num(rawFactor,0,1.5,p+'.factor');
  if(role==='play'||role==='actor'){
   if(Array.isArray(factor)?factor.some(v=>v!==1):factor!==1)
    fail(p+'.factor','Play and actor layers must use factor 1 or [1,1] to stay locked to gameplay.');
   factor=1;
  }
  const protect=l.protect===undefined?undefined:object(l.protect,p+'.protect',['maxOcclusion','by','regions','byLayer']);
  if(protect){
   num(protect.maxOcclusion,0,1,p+'.protect.maxOcclusion');
   if(protect.byLayer!==undefined&&typeof protect.byLayer!=='boolean')fail(p+'.protect.byLayer','Use true or false.');
   if(protect.regions!==undefined){
    const ids=new Set();
    for(const [j,r] of list(protect.regions,8,p+'.protect.regions').entries()){
     const key=p+'.protect.regions.'+j;object(r,key,['id','rect','maxOcclusion']);
     seen(r.id,ids,key+'.id');
     if(!Array.isArray(r.rect)||r.rect.length!==4||!r.rect.every(Number.isSafeInteger)||r.rect[0]<0||r.rect[1]<0||r.rect[2]<1||r.rect[3]<1)
      fail(key+'.rect','Use a positive layer-local rectangle [x,y,width,height].');
     if(r.maxOcclusion!==undefined)num(r.maxOcclusion,0,1,key+'.maxOcclusion');
    }
   }
   if(protect.by!==undefined&&!['foreground','all-front'].includes(protect.by))fail(p+'.protect.by','Use foreground or all-front.');
  }
  const finish=list(l.finish??[],4,p+'.finish',0);
  let runtime;
  if(l.runtime!==undefined){
   const r=object(l.runtime,p+'.runtime',['fps','images','phases']);
   const at=p+'.runtime',fps=num(r.fps,1,30,at+'.fps');
   if((r.images===undefined)===(r.phases===undefined))fail(at,'Set exactly one sequence: images or reflection phases.');
   if(r.images!==undefined){
    const images=list(r.images,16,at+'.images',2);
    if(typeof l.image!=='string'||images[0]!==l.image)fail(at+'.images.0','Start the sequence with this layer’s image so the static reference is frame zero.');
    runtime={fps,images};
   }else{
    const phases=list(r.phases,16,at+'.phases',2).map((v,i)=>num(v,0,1,at+'.phases.'+i));
    if(!l.reflection||phases[0]!==(l.reflection.phase??0))fail(at+'.phases.0','Start the sequence with this layer’s reflection phase.');
    runtime={fps,phases};
   }
  }
  return {id,role,factor,finish,path:p,image:l.image,paint:l.paint,reflection:l.reflection,material:l.material,screen:l.screen,protect,runtime,
   origin:point(l.origin??[0,0],p+'.origin',true),opacity:num(l.opacity??1,0,1,p+'.opacity'),
   mask:l.mask===undefined?undefined:name(l.mask,p+'.mask'),
   requireCoverage:l.requireCoverage===undefined?false:typeof l.requireCoverage==='boolean'?l.requireCoverage:{
    with:list(object(l.requireCoverage,p+'.requireCoverage',['with']).with,5,p+'.requireCoverage.with').map((v,i)=>name(v,p+'.requireCoverage.with.'+i))
   }};
 });
 if(width*height>8_400_000||width*height*cameras.length>20_000_000||
    width*height*layers.length>25_000_000||width*height*layers.length*cameras.length>65_000_000)
  fail('$room','Room exceeds the frame, camera, or layer-work pixel budget. Reduce dimensions, layers, or views.');
 return {width,height,bg,cameras,layers,maskInputs,cameraLimits:plan.cameraLimits,physics:plan.physics};
}
function putLayer(a,w,h,layer,c,checkNamedCoverage){
 const [sx,sy]=c.at.map((v,i)=>Math.round(v*(Array.isArray(layer.factor)?layer.factor[i]:layer.factor))-layer.origin[i]),{width,height,rgba:source}=layer.bitmap;
 const x0=Math.max(0,-sx),x1=Math.min(w,width-sx),y0=Math.max(0,-sy),y1=Math.min(h,height-sy);
 let rgba=source;
 if(sx!==0||sy!==0||width!==w||height!==h||layer.opacity!==1){
  rgba=new Uint8Array(w*h*4);
  if(x0<x1&&y0<y1)
  for(let y=y0;y<y1;y++){
   let start=((y+sy)*width+x0+sx)*4;rgba.set(source.subarray(start,start+(x1-x0)*4),(y*w+x0)*4);
   if(layer.opacity!==1)for(let x=x0;x<x1;x++)rgba[(y*w+x)*4+3]=Math.round(rgba[(y*w+x)*4+3]*layer.opacity);
  }
 }
 const info={layer:layer.id,source:[sx,sy]};
 if(checkNamedCoverage&&layer.requireCoverage===true&&layer.screen===undefined){
  let missing=0,first;
  for(let i=3;i<rgba.length;i+=4)if(rgba[i]!==255){
   missing++;if(!first){const q=(i-3)/4;first=[q%w,Math.floor(q/w)];}
  }
  info.coverage={missingPixels:missing,...(first?{first}:{}),opaqueFraction:fmt(1-missing/(w*h))};
 }
 a.push({id:layer.id,role:layer.role,protect:layer.protect,rgba,source:[sx,sy]});
 return info;
}
const linear=Float64Array.from({length:256},(_,i)=>i/255<=.04045?i/(255*12.92):((i/255+.055)/1.055)**2.4);
const sRGB=x=>Math.round(255*Math.max(0,Math.min(1,x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055)));
function composite(layers,bg,w,h){
 // Do not round alpha or RGB between layers. A one-to-one opaque plate is
 // returned at its original RGB values (and hidden RGB normalizes to 0).
 const accum=new Float32Array(w*h*4),result=new Uint8Array(accum.length);
 if(bg)for(let i=0;i<accum.length;i+=4){
  accum[i]=linear[bg[0]];accum[i+1]=linear[bg[1]];accum[i+2]=linear[bg[2]];accum[i+3]=1;
 }
 for(const {rgba} of layers)for(let i=0;i<rgba.length;i+=4){
  const a=rgba[i+3]/255;if(!a)continue;
  const b=1-a;
  accum[i]=linear[rgba[i]]*a+accum[i]*b;
  accum[i+1]=linear[rgba[i+1]]*a+accum[i+1]*b;
  accum[i+2]=linear[rgba[i+2]]*a+accum[i+2]*b;
  accum[i+3]=a+accum[i+3]*b;
 }
 for(let i=0;i<accum.length;i+=4){
  const a=accum[i+3],aa=Math.round(255*a);if(!aa)continue;
  result[i]=sRGB(accum[i]/a);result[i+1]=sRGB(accum[i+1]/a);result[i+2]=sRGB(accum[i+2]/a);result[i+3]=aa;
 }
 return result;
}
export async function roomCommand(file,out,strict=false,{live=false}={}){
 const info=await stat(file);
 if(!info.isFile()||info.size>128*1024)fail('$room','Room recipe must be a JSON file no larger than 128 KiB.');
 let raw;
 try{raw=JSON.parse(await readFile(file,'utf8'));}catch{fail('$room','Could not read valid room JSON.');}
 const {width,height,bg,cameras,layers,maskInputs,cameraLimits,physics}=validate(raw);
 const root=await realpath(dirname(resolve(file))),cache=new Map(),masks=new Map();
 let compressed=0,decoded=0,extra=0,filterWork=0,paintWork=0,liveWork=0,frameCount=0;
 async function image(v,p){
  if(typeof v!=='string'||v.length>239||isAbsolute(v)||v.includes('\\')||v.includes(':')||v.includes('\0')||
   v.split('/').includes('..')||extname(v).toLowerCase()!=='.png')fail(p,'Use a relative PNG inside the recipe folder.');
  let f;
  try{f=await realpath(resolve(root,v));}catch{fail(p,'Could not open layer PNG: '+v+'.');}
  const rel=relative(root,f);
  if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))fail(p,'Layer PNG must resolve inside the recipe folder.');
  if(cache.has(f))return cache.get(f);
  const meta=await stat(f);compressed+=meta.size;
  if(!meta.isFile()||meta.size>36*1024*1024||compressed>80*1024*1024)
   fail(p,'PNG must be under 36 MiB per file and 80 MiB total.');
  const b=await readFile(f);
  if(b.length<24||!b.subarray(0,8).equals(PNG))fail(p,'Expected an 8-bit PNG.');
  const n=b.readUInt32BE(16)*b.readUInt32BE(20);decoded+=n*4;
  if(!Number.isSafeInteger(n)||n>8_400_000||decoded>112*1024*1024)
   fail(p,'PNG exceeds the raster pixel or total decoded budget.');
  let bmp;try{bmp=decodePng(b,{maxSide:8192,maxPixels:8_400_000});}catch(e){fail(p,e.message);}
  cache.set(f,bmp);return bmp;
 }
 for(const [id,value] of Object.entries(maskInputs))masks.set(id,await image(value,'$room.masks.'+id));
 for(const l of layers){
  let bm;const p=l.path;
  if(l.image!==undefined)bm=await image(l.image,p+'.image');
  else if(l.reflection!==undefined){
   const spec=object(l.reflection,p+'.reflection');
   const w=num(spec.width,2,4096,p+'.reflection.width',true),h=num(spec.height,2,4096,p+'.reflection.height',true);
   extra+=w*h*4;
   if(w*h>8_400_000||extra>88*1024*1024)fail(p+'.reflection','Reflection exceeds the room working-raster budget.');
   bm=bakeRoomReflection(spec,{layers:layers.filter(x=>x.bitmap),origin:l.origin,factor:l.factor,path:p+'.reflection'});
  }else{
   const spec=object(l.paint,p+'.paint',['width','height','background','rasters','ops','grain']);
   const {rasters,...draw}=spec;
   let dim;
   try{dim=paintDimensions(draw.width,draw.height);}catch(e){
    if(Array.isArray(e.diagnostics))e.diagnostics=e.diagnostics.map(d=>({...d,path:p+'.paint'+d.path.replace(/^\$paint/,'')}));
    throw e;
   }
   paintWork+=dim.width*dim.height*(2+list(draw.ops,64,p+'.paint.ops').length);
   if(paintWork>110_000_000)fail(p+'.paint','Inline paint exceeds the room work budget. Use a baked PNG for complex plates.');
   extra+=dim.width*dim.height*4;
   if(extra>88*1024*1024)fail(p+'.paint','Procedural layers exceed the room working-raster budget.');
   const inputs=object(rasters??{},p+'.paint.rasters'),map=new Map();
   if(Object.keys(inputs).length>16)fail(p+'.paint.rasters','Use at most 16 inputs per paint layer.');
   for(const [id,value] of Object.entries(inputs))map.set(id,await image(value,p+'.paint.rasters.'+id));
   try{bm=paintFrame(draw,map);}catch(e){
    if(Array.isArray(e.diagnostics))throw Object.assign(e,{diagnostics:e.diagnostics.map(d=>({...d,path:p+'.paint'+d.path.replace(/^\$paint/,'')}))});
    throw e;
   }
  }
  function maskFor(bitmap,id,path){
   const sample=masks.get(id);
   if(!sample)fail(path,'Unknown mask: '+id+'.');
   if(sample.width!==bitmap.width||sample.height!==bitmap.height)
    fail(path,`Mask "${id}" must be registered to this ${bitmap.width}×${bitmap.height} layer.`);
   return sample;
  }
  function treatment(source){
   const mask=(id,path)=>maskFor(source,id,path);
   if(l.mask||l.finish.length||l.material!==undefined){
    extra+=source.rgba.length;
    filterWork+=source.width*source.height*(1+l.finish.length*3+(l.material===undefined?0:4));
    if(extra>88*1024*1024||filterWork>95_000_000)
     fail(p,'Room finishes exceed the working-raster or filter-work budget.');
   }
   if(l.mask){
    const a=mask(l.mask,p+'.mask').rgba,r=source.rgba.slice();
    for(let i=3;i<r.length;i+=4)r[i]=Math.round(r[i]*a[i]/255);
    source={...source,rgba:r};
   }
   if(l.material!==undefined)source=applyRoomMaterial(source,l.material,mask,p+'.material',l.origin);
   return finishLayer(source,l.finish,mask,p+'.finish');
  }
  const earlier=l.reflection?layers.filter(x=>x.bitmap):[];
  l.bitmap=treatment(bm);
  for(const [j,r] of (l.protect?.regions??[]).entries()){
   if(r.rect[0]+r.rect[2]>bm.width||r.rect[1]+r.rect[3]>bm.height)fail(p+'.protect.regions.'+j+'.rect','Protected region extends outside the target layer.');
  }
  if(live&&l.runtime){
   const {phases,images}=l.runtime,n=phases?.length??images.length;
   liveWork+=n*bm.width*bm.height;frameCount+=n;
   if(liveWork>20_000_000||frameCount>80)fail(p+'.runtime','Runtime animation exceeds the source-frame budget.');
   l.liveBitmaps=[l.bitmap];
   for(let i=1;i<n;i++){
    const variant=phases?bakeRoomReflection({...l.reflection,phase:phases[i]},{layers:earlier,origin:l.origin,factor:l.factor,path:p+'.runtime.phases.'+i})
      :await image(images[i],p+'.runtime.images.'+i);
    if(variant.width!==bm.width||variant.height!==bm.height)fail(p+'.runtime.images.'+i,'Animation images must match the first layer dimensions.');
    l.liveBitmaps.push(treatment(variant));
   }
  }

 }
 const protectWork=layers.reduce((sum,l,i)=>sum+(l.protect?(l.protect.byLayer?width*height*(layers.length-i-1):0)+(l.protect.regions??[]).reduce((n,{rect:r})=>n+Math.min(r[2],width)*Math.min(r[3],height),0):0),0)*cameras.length;
 if(protectWork>45_000_000)fail('$room.layers','Detailed occlusion exceeds the audit budget; reduce protected regions, blocker breakdowns, or camera count.');
 const travel=auditRoomLimits(width,height,cameras,layers.map(l=>typeof l.requireCoverage==='object'?{...l,requireCoverage:false,screen:undefined}:l),cameraLimits);
 const group=auditGroupedCoverage(width,height,cameras,layers,travel.report);
 const phys=physics===undefined?undefined:auditRoomPhysics(physics,layers,masks);
 await mkdir(out);
 if(phys)await writeFile(join(out,'room-physics.json'),JSON.stringify(phys.manifest,null,2)+'\n',{flag:'wx'});
 const views=[],issues=[...travel.issues,...group.issues,...(phys?.issues??[])];
 for(const c of cameras){
  const projected=[];
  const layersAtCamera=layers.map(l=>{
   const record=putLayer(projected,width,height,l,c,cameraLimits===undefined);
   const gaps=record.coverage?.missingPixels;
   if(gaps)issues.push(diagnostic(`$room.cameras.${c.id}.layers.${l.id}.requireCoverage`,
    `Camera "${c.id}" has ${gaps} uncovered pixels in "${l.id}"; first at [${record.coverage.first}].`,
    {code:'ROOM_COVERAGE',camera:c.id,layer:l.id,outputPx:record.coverage.first,missingPixels:gaps}));
   return record;
  });
  const guard=auditRoomOcclusion(width,height,projected,c.id);issues.push(...guard.issues);
  const image=c.id+'.png',png=encodePng({width,height,rgba:composite(projected,bg,width,height)});
  await writeFile(join(out,image),png,{flag:'wx'});
  views.push({id:c.id,at:c.at,image,sha256:createHash('sha256').update(png).digest('hex'),layers:layersAtCamera,protection:guard.reports});
 }
 const pass=issues.length===0,report={ok:!strict||pass,pass,format:'meshmint.room.v1',width,height,
  layers:layers.map(({id,role,factor,origin,opacity,mask,finish,protect,reflection,material,screen})=>({id,role,factor,origin,opacity,
   ...(mask?{mask}:{}),finishes:finish.length,...(protect?{protect}:{}),...(material===undefined?{}:{material}),
   ...(reflection===undefined?{}:{reflection:{waterline:reflection.waterline,band:reflection.band,sources:reflection.sources}}),...(screen===undefined?{}:{screen})})),
  ...(travel.report?{cameraLimits:travel.report}:{}),...(group.records.length?{groupedCoverage:group.records}:{}),...(phys?{physics:'room-physics.json'}:{}),views,issues};
 if(live&&(!strict||pass))report.runtime=await writeRoomRuntime({width,height,background:raw.background,cameras,cameraLimits,layers},out);
 await writeFile(join(out,'room-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 return report;
}
