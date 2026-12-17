import {readFile,stat,writeFile,mkdir,mkdtemp,rm,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {RecipeError} from '../dist/index.js';
import {capture} from '../capture/command.mjs';
import {decodePng,encodePng,encodePngCompact} from '../atlas/png.mjs';
import {inkSprite} from '../dist/ink-sprite.js';
import {inkCharacterRegions} from '../dist/character-art.js';
import {placeTrimmed} from './trim.mjs';
import {incrementalSprites} from './incremental.mjs';
import {projectSpritePivot} from './camera.mjs';
import {MAX_SPRITE_CLIP_FRAMES} from './player.mjs';

const fail=(path,message,code='SPRITES')=>{throw new RecipeError([{code,path,message,severity:'error'}]);};
const number=(x,lo,hi,p)=>typeof x==='number'&&Number.isFinite(x)&&x>=lo&&x<=hi?x:fail(p,`Use a number from ${lo} to ${hi}.`);
const integer=(x,lo,hi,p)=>Number.isInteger(x)?number(x,lo,hi,p):fail(p,'Use a whole number.');
const vec=(x,p)=>Array.isArray(x)&&x.length===3?x.map((v,i)=>number(v,-10000,10000,p+'.'+i)):fail(p,'Use [x,y,z] coordinates in meters.');
const clean=(x,p,keys)=>{
 if(!x||typeof x!=='object'||Array.isArray(x))fail(p,'Expected an object.');
 for(const key of Object.keys(x))if(!keys.includes(key))fail(p+'.'+key,'Unknown field. Allowed: '+keys.join(', ')+'.');
};
const compact=x=>+x.toFixed(8);
const own=(x,k)=>Object.hasOwn(x,k);
const safeId=x=>typeof x==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(x)&&!/^(CON|AUX|NUL|PRN|COM[0-9]|LPT[0-9])$/i.test(x);
const hash=b=>createHash('sha256').update(b).digest('hex');
const nameOf=i=>'frame-'+String(i).padStart(2,'0');


export function spriteAssetMetadata(b){
 if(b.length<32||b.length>8*1024*1024||b.readUInt32LE(0)!==0x46546c67||b.readUInt32LE(4)!==2||
  b.readUInt32LE(8)!==b.length||b.readUInt32LE(16)!==0x4e4f534a)fail('$sprites.asset','Use a self-contained GLB 2.0 under 8 MiB.');
 const end=20+b.readUInt32LE(12);
 if(end>b.length-8||b.readUInt32LE(end+4)!==0x004e4942||end+8+b.readUInt32LE(end)!==b.length)fail('$sprites.asset','GLB must have embedded JSON and BIN chunks.');
 let gltf;
 try{gltf=JSON.parse(b.toString('utf8',20,end));}catch{fail('$sprites.asset','Invalid GLB JSON.');}
 if(!gltf||gltf.asset?.version!=='2.0'||!Array.isArray(gltf.buffers)||!Array.isArray(gltf.images??[])||
  [...gltf.buffers,...gltf.images??[]].some(x=>!x||own(x,'uri')))fail('$sprites.asset','External buffers and image URIs are not supported.');
 if(!Array.isArray(gltf.animations)||!Array.isArray(gltf.accessors))fail('$sprites.asset','No named animation clips in this GLB.');
 const result=new Map(), nodes=gltf.nodes??[], scene=gltf.scenes?.[gltf.scene??0];
 // Match original glTF IDs, not the renderer's sanitized and uniquified names.
 const seen=new Set(), named=new Map(), queue=Array.isArray(scene?.nodes)?[...scene.nodes]:[];
 for(let i=0;i<queue.length;i++){
  const index=queue[i],node=nodes[index];
  if(!Number.isInteger(index)||!node||seen.has(index))continue;
  seen.add(index);
  if(typeof node.name==='string'&&node.name){
   const matches=named.get(node.name);
   if(matches)matches.push(index);else named.set(node.name,[index]);
  }
  if(Array.isArray(node.children))for(const child of node.children)queue.push(child);
 }
 // Keep the existing Map contract for callers that only consume clips.
 Object.defineProperty(result,'nodeNames',{value:named});
 for(const clip of gltf.animations){
  if(typeof clip?.name!=='string'||!clip.name)continue;
  if(result.has(clip.name))fail('$sprites.asset','Duplicate GLB clip name: '+clip.name+'.');
  if(!Array.isArray(clip.samplers)||!clip.samplers.length)continue;
  const ends=clip.samplers.map(s=>gltf.accessors[s?.input]?.max?.[0]);
  if(!ends.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=3600))continue;
  const duration=ends.reduce((max,x)=>Math.max(max,x),0);
  if(duration>0)result.set(clip.name,{duration,loop:clip.extras?.meshmint?.loop===true});
 }
 if(!result.size)fail('$sprites.asset','No readable clips. Export animations with input accessor max values.');
 return result;
}

export function spritePlan(raw,metadata){
 clean(raw,'$sprites',['width','height','orthoHeight','target','origin','fps','clips','padding','margin','maxSheet','lighting','direction','position','ink','trim']);
 const width=integer(raw.width??192,64,512,'$sprites.width'),height=integer(raw.height??192,64,512,'$sprites.height');
 const fps=integer(raw.fps??12,1,60,'$sprites.fps'),orthoHeight=number(raw.orthoHeight,.01,1000,'$sprites.orthoHeight');
 const target=vec(raw.target,'$sprites.target'),origin=vec(raw.origin??[0,0,0],'$sprites.origin');
 const explicitDirection=own(raw,'direction'),explicitPosition=own(raw,'position');
 if(explicitDirection&&explicitPosition)fail('$sprites.position','Use either direction or position, not both.');
 const position=explicitPosition?vec(raw.position,'$sprites.position'):undefined;
 const direction=explicitDirection?vec(raw.direction,'$sprites.direction'):undefined;
 const back=position?position.map((v,i)=>v-target[i]):direction??[0,0,1];
 if(!back.some(x=>x!==0))fail(position?'$sprites.position':'$sprites.direction',position?'Position must differ from target.':'Direction must be nonzero.');
 const ppm=height/orthoHeight,pivot=projectSpritePivot(width,height,ppm,origin,target,back).map(compact);
 const view=position?{position}:{direction:direction??[0,0,1]};
 const explicitView=explicitDirection||explicitPosition,ink=raw.ink;
 if(own(raw,'ink'))try {
  inkSprite({width:2,height:2,rgba:new Uint8Array(16)},ink);
 }catch(e){fail('$sprites.ink',e.message);}
 if(raw.trim!==undefined&&typeof raw.trim!=='boolean')fail('$sprites.trim','Use a Boolean.');
 const trim=raw.trim===true;
 const padding=integer(raw.padding??2,2,12,'$sprites.padding'),margin=integer(raw.margin??2,1,48,'$sprites.margin');
 const maxSheet=integer(raw.maxSheet??2048,128,2048,'$sprites.maxSheet'),lighting=raw.lighting??'flat';
 if(!['flat','pbr'].includes(lighting))fail('$sprites.lighting','Choose flat (unlit) or pbr.');
 if(pivot[0]<0||pivot[0]>width||pivot[1]<0||pivot[1]>height)fail('$sprites.origin','The projected origin must be within the frame. Adjust origin or target.');
 if(!Array.isArray(raw.clips)||raw.clips.length<1||raw.clips.length>24)fail('$sprites.clips','Select 1–24 named GLB clips.');
 const used=new Set();
 let frameBudget=0;
 const clips=raw.clips.map((c,i)=>{
  const p='$sprites.clips.'+i;
  clean(c,p,['clip','id','events','loop','fps','hide','regionInk']);
  const clip=typeof c.clip==='string'?metadata.get(c.clip):undefined;
  if(!clip)fail(p+'.clip','Unknown or unreadable clip. Available: '+[...metadata.keys()].join(', ')+'.');
  const id=c.id??c.clip;
  if(!safeId(id)||used.has(id.toLowerCase()))fail(p+'.id','Use a unique portable file ID (letters, digits, _ or -).');
  used.add(id.toLowerCase());
  if(c.loop!==undefined&&typeof c.loop!=='boolean')fail(p+'.loop','Use a Boolean.');
  const loop=c.loop??clip.loop,requestedFps=integer(c.fps??fps,1,60,p+'.fps'),duration=clip.duration;
  // Ignore f32 timestamp noise at exact multiples of the requested frequency.
  const steps=Math.max(1,Math.ceil(duration*requestedFps-1e-6));
  const count=steps+(loop?0:1);
  if(count>MAX_SPRITE_CLIP_FRAMES)fail(p+'.fps','This clip needs '+count+' frames; limit is '+MAX_SPRITE_CLIP_FRAMES+'. Lower fps or shorten the clip.');
  frameBudget+=count+(loop?1:0);
  if(frameBudget>192)fail(p+'.fps','The full plan is limited to 192 samples including loop checks.');
  const frames=Array.from({length:count},(_,k)=>duration*k/steps);
  const sourceEvents=c.events??[];
  if(!Array.isArray(sourceEvents)||sourceEvents.length>64)fail(p+'.events','Use a list of up to 64 {time,name} entries.');
  const eventKeys=new Set(),events=sourceEvents.map((event,j)=>{
   const ep=p+'.events.'+j;clean(event,ep,['time','name']);
   const time=number(event.time,0,duration+1e-6,ep+'.time');
   if(loop&&time>=duration-1e-7)fail(ep+'.time','A loop event at the seam belongs at time 0.');
   if(!safeId(event.name))fail(ep+'.name','Use a short event name such as foot_down.');
   const exact=compact(Math.abs(time-duration)<=1e-6?duration:time),key=exact+':'+event.name;
   if(eventKeys.has(key))fail(ep,'Duplicate event at this time.');
   eventKeys.add(key);
   return {name:event.name,time:exact,frame:Math.max(0,frames.findLastIndex(t=>compact(t)<=exact))};
  }).sort((a,b)=>a.time-b.time||(a.name<b.name?-1:a.name>b.name?1:0));
  const cell=[width+padding*2,height+padding*2],grid=[];
  for(let cols=1;cols<=count;cols++){
   const rows=Math.ceil(count/cols),w=cols*cell[0],h=rows*cell[1];
   if(w<=maxSheet&&h<=maxSheet)grid.push({cols,width:w,height:h});
  }
  grid.sort((a,b)=>a.width*a.height-b.width*b.height||Math.max(a.width,a.height)-Math.max(b.width,b.height)||a.cols-b.cols);
  if(!grid.length&&!trim)fail(p+'.fps','Frames do not fit the sheet. Lower frame size or fps, or raise maxSheet.');
  const hide=c.hide;
  let hiddenNodes;
  if(hide!==undefined){
   if(!Array.isArray(hide)||hide.length<1||hide.length>256)fail(p+'.hide','List 1–256 unique node IDs to hide for this clip.');
   const unique=new Set();
   hiddenNodes=hide.map((id,j)=>{
    const field=p+'.hide.'+j;
    if(typeof id!=='string'||!id||unique.has(id))fail(field,'Expected a unique non-empty glTF node ID.');
    unique.add(id);
    const matches=metadata.nodeNames?.get(id);
    if(!matches?.length)fail(field,'Unknown node "'+id+'" in the default glTF scene.');
    if(matches.length!==1)fail(field,'Ambiguous node "'+id+'"; rename duplicate glTF nodes before export.');
    return matches[0];
   });
  }
  let regionInk;
  if(c.regionInk!==undefined){
   if(!Array.isArray(c.regionInk)||!c.regionInk.length||c.regionInk.length>4)fail(p+'.regionInk','Use 1–4 disjoint named ink regions per clip.');
   const ids=new Set();
   regionInk=c.regionInk.map((r,j)=>{
    const path=p+'.regionInk.'+j;
    clean(r,path,['id','nodes','ink','strength']);
    if(!safeId(r.id)||ids.has(r.id.toLowerCase()))fail(path+'.id','Use a unique portable mask ID.');ids.add(r.id.toLowerCase());
    if(!Array.isArray(r.nodes)||!r.nodes.length||r.nodes.length>64||new Set(r.nodes).size!==r.nodes.length)
     fail(path+'.nodes','Use 1–64 distinct exported node IDs.');
    for(const id of r.nodes)if(typeof id!=='string'||metadata.nodeNames?.get(id)?.length!==1)fail(path+'.nodes','Unknown or ambiguous exported node: '+id+'.');
    try{inkSprite({width:2,height:2,rgba:new Uint8Array(16)},r.ink);}catch(e){fail(path+'.ink',e.message);}
    return {id:r.id,nodes:r.nodes,ink:r.ink,strength:number(r.strength??1,0,1,path+'.strength')};
   });
  }
  return {id,clip:c.clip,duration,loop,requestedFps,sampleRate:steps/duration,frames,events,grid:grid[0],cell,...(hiddenNodes?{hide,hiddenNodes}:{}),...(regionInk?{regionInk}:{})};
 });
 return {width,height,orthoHeight,target,origin,pivot,pixelsPerMeter:compact(ppm),padding,margin,lighting,clips,view,explicitView,ink,trim,maxSheet};
}

const fourEdges=['left','top','right','bottom'];
function alphaBounds(img){
 const {width,height,rgba}=img,bounds=[width,height,-1,-1];
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(rgba[(y*width+x)*4+3]>0){
  bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);
  bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);
 }
 return bounds[2]<0?undefined:bounds;
}
const namedEdges=values=>Object.fromEntries(fourEdges.map((side,i)=>[side,values[i]]));
function frameError(clip,index,margin,clear,message){
 const time=compact(index<clip.frames.length?clip.frames[index]:clip.duration);
 return new RecipeError([{path:'$sprites.clips.'+clip.id+'.frames.'+index,
  message:'Pose at '+time+' s '+message,code:clear?'FRAME_MARGIN':'EMPTY_FRAME',severity:'error',
  frame:{clip:clip.id,index,time,marginPx:margin,clearancePx:clear?namedEdges(clear):null,
   ...(clear?{marginShortfallPx:namedEdges(clear.map(x=>Math.max(0,margin-x)))}:{})}}]);
}
// A single failure-only probe. Keep the identical camera/pose and texel
// scale, widening the canvas by an integral number of pixels on each edge.
async function diagnoseOverflow(err,plan,snapshot,stage,frame){
 const e=err.diagnostics?.[0],f=e?.frame;
 if(!f||!frame?.framing||!(f.clearancePx===null||Object.values(f.clearancePx).some(x=>x===0)))return;
 const {width:w,height:h}=plan,px=Math.floor(w/2),py=Math.floor(h/2),ww=w+2*px,hh=h+2*py;
 const {position,target,near,far}=frame.framing,dir=join(stage,'overflow-probe'),shot=join(stage,'overflow.json');
 try{
  await writeFile(shot,JSON.stringify({width:ww,height:hh,stage:'transparent',lighting:plan.lighting,shadows:false,
   views:[{id:'probe',position,target,near,far,orthoHeight:plan.orthoHeight*hh/h,pose:frame.pose}]}));
  await capture([snapshot],shot,dir,{maxViews:1});
  const b=alphaBounds(decodePng(await readFile(join(dir,'probe.png'))));
  if(!b){
   f.probe={status:'empty'};e.message+=' No silhouette was visible in the wider same-scale probe.';return;
  }
  const clear=[b[0]-px,b[1]-py,ww-1-b[2]-px,hh-1-b[3]-py];
  const bounds=[b[0]===0,b[1]===0,b[2]===ww-1,b[3]===hh-1];
  f.clearancePx=namedEdges(clear);
  f.marginShortfallPx=namedEdges(clear.map(x=>Math.max(0,plan.margin-x)));
  f.overflowPx=namedEdges(clear.map(x=>Math.max(0,-x)));
  const lower=fourEdges.filter((_,i)=>bounds[i]);f.probe={status:'measured',lowerBoundEdges:lower};
  const hit=fourEdges.map((side,i)=>clear[i]<0?side+' '+(bounds[i]?'at least ':'')+(-clear[i])+' px outside':null).filter(Boolean);
  if(hit.length){
   e.message+=' Same-scale probe: '+hit.join(', ')+'.';
   if((clear[0]<0||clear[2]<0)&&!bounds[0]&&!bounds[2]){
    const minWidth=w+2*Math.max(0,plan.margin-clear[0],plan.margin-clear[2]);
    f.suggestedCenteredWidthPx=minWidth;
    e.message+=' With the same target and scale, use width '+minWidth+' or more for the horizontal margin.';
   }
  }
  else e.message+=' The wider same-scale probe found no pixels beyond the frame.';
 }catch{
  f.probe={status:'unavailable'};
  e.message+=' Off-frame extent could not be measured; shown clearances are from the original capture.';
 }
}

export function packClip(plan,clip,shots,masks){
 if(shots.length!==clip.frames.length+Number(clip.loop))fail('$sprites.clips.'+clip.id,'Capture count does not match the clip plan.');
 const {width,height,padding,margin,trim}=plan;
 let g=clip.grid,rgba=trim?undefined:new Uint8Array(g.width*g.height*4),first,last,firstFinished,lastFinished;
 const frames=[],unique=new Set(),tiles=[];
 for(const [i,b] of shots.entries()){
  const source=decodePng(b);
  let img=plan.ink===undefined?source:inkSprite(source,plan.ink);
  if(clip.regionInk){
   if(!Array.isArray(masks?.[i])||masks[i].length!==clip.regionInk.length)fail('$sprites.clips.'+clip.id+'.regionInk','Registered sprite masks are missing.');
   try{img=inkCharacterRegions(img,clip.regionInk.map((r,j)=>({...r,mask:decodePng(masks[i][j])})));}catch(e){fail('$sprites.clips.'+clip.id+'.regionInk.'+i,e.message);}
  }
  if(img.width!==width||img.height!==height)fail('$sprites.clips.'+clip.id,'The capture frame size was inconsistent.');
  const bounds=alphaBounds(img);
  if(!bounds)throw frameError(clip,i,margin,null,'has no visible pixels in the frame. Verify the camera and mesh visibility.');
  const clear=[bounds[0],bounds[1],width-bounds[2]-1,height-bounds[3]-1];
  const crowded=fourEdges.filter((_,index)=>clear[index]<margin);
  if(crowded.length){
   const vertical=clear[1]<margin||clear[3]<margin,horizontal=clear[0]<margin||clear[2]<margin;
   const minW=width+2*Math.max(0,margin-clear[0],margin-clear[2]);
   const where=crowded.map(side=>side+' '+clear[fourEdges.indexOf(side)]+' px').join(', ');
   const horizontalHint=horizontal&&(clear[0]&&clear[2])?' At the same height and orthoHeight, try width '+minW+' or wider.':'';
   const verticalHint=vertical?' Recenter target or increase orthoHeight for vertical clearance; keep camera settings identical across clips.':'';
   throw frameError(clip,i,margin,clear,'has '+where+' of clearance; need '+margin+' px.'+horizontalHint+verticalHint);
  }
  if(i<clip.frames.length){
   const alphaBounds=[bounds[0],bounds[1],bounds[2]-bounds[0]+1,bounds[3]-bounds[1]+1];
   const time=compact(clip.frames[i]);
   if(trim){
    // Leave one transparent texel inside each frame's source rectangle
    // for the bilinear footprint, in addition to zeroed atlas gutters.
    const [a,y0,c,h0]=alphaBounds,x=a-1,y=y0-1,w=c+2,h=h0+2;
    const pixels=new Uint8Array(w*h*4);
    for(let row=0;row<h;row++){
     const pos=((y+row)*width+x)*4;
     pixels.set(img.rgba.subarray(pos,pos+w*4),row*w*4);
    }
    tiles.push({x,y,w,h,pixels,time,alphaBounds});
   }else{
    const x=i%g.cols*clip.cell[0]+padding,y=Math.floor(i/g.cols)*clip.cell[1]+padding;
    for(let row=0;row<height;row++)rgba.set(img.rgba.subarray(row*width*4,(row+1)*width*4),((y+row)*g.width+x)*4);
    frames.push({time,rect:[x,y,width,height],alphaBounds});
   }
  }
  unique.add(hash(img.rgba));
  if(clip.loop&&i===0){first=source.rgba;firstFinished=img.rgba;}
  if(clip.loop&&i===shots.length-1){last=source.rgba;lastFinished=img.rgba;}
 }
 let seam;
 if(clip.loop){
  const a=first,z=last;let changed=0;
  for(let i=0;i<a.length;i+=4)if(a[i]!==z[i]||a[i+1]!==z[i+1]||a[i+2]!==z[i+2]||a[i+3]!==z[i+3])changed++;
  if(clip.regionInk&&!changed)for(let i=0;i<firstFinished.length;i+=4)
   if(firstFinished[i]!==lastFinished[i]||firstFinished[i+1]!==lastFinished[i+1]||firstFinished[i+2]!==lastFinished[i+2]||firstFinished[i+3]!==lastFinished[i+3])changed++;
  seam={changedPixels:changed};
  // Inclusive final sample is only used to validate seam closure, not replayed on loop.
  if(changed)fail('$sprites.clips.'+clip.id+'.loop','First and last pose differ at '+changed+' pixels. Close the source loop or export as nonlooping.','OPEN_LOOP');
 }
 if(trim){
  g=placeTrimmed(tiles,plan.maxSheet,padding,g,clip.cell);
  if(!g)fail('$sprites.clips.'+clip.id,'Trimmed poses and gutters do not fit '+plan.maxSheet+'×'+plan.maxSheet+'. Reduce frame size or fps, or raise maxSheet.','SHEET_SIZE');
  rgba=new Uint8Array(g.width*g.height*4);
  for(const [i,tile] of tiles.entries()){
   const [x,y]=g.positions[i].map(v=>v+padding);
   const {w,h,pixels}=tile;
   for(let row=0;row<h;row++)rgba.set(pixels.subarray(row*w*4,(row+1)*w*4),((y+row)*g.width+x)*4);
   frames.push({time:tile.time,rect:[x,y,w,h],alphaBounds:tile.alphaBounds,offset:[tile.x,tile.y]});
  }
 }
 return {png:(trim?encodePngCompact:encodePng)({width:g.width,height:g.height,rgba}),frames,seam,uniqueFrames:unique.size,sheetSize:[g.width,g.height]};
}

export async function spriteSheet(asset,raw,out,{incremental=false,reuseFrom}={}){
 if((await stat(asset)).size>8*1024*1024)fail('$sprites.asset','GLB exceeds 8 MiB.');
 try{await lstat(out);fail('$sprites.output','Choose a fresh output directory; existing files are untouched.');}
 catch(e){if(e.code!=='ENOENT')throw e;}
 const b=await readFile(asset),plan=spritePlan(raw,spriteAssetMetadata(b));
 const cache=incremental||reuseFrom!==undefined?await incrementalSprites({plan,sourceSHA256:hash(b),reuseFrom}):null;
 const stage=await mkdtemp(join(tmpdir(),'meshmint-sprite-'));
 const manifest={format:'meshmint.sprite.v1',sourceSHA256:hash(b),frameSize:[plan.width,plan.height],
  pivot:plan.pivot,pixelsPerMeter:plan.pixelsPerMeter,origin:plan.origin,
  orientation:plan.explicitView?'fixed orthographic camera, pivot in frame pixels':'camera +Z, world +X right and +Y up',
  camera:{target:plan.target,orthoHeight:plan.orthoHeight,lighting:plan.lighting,...(plan.explicitView?plan.view:{})},
  ...(plan.ink===undefined?{}:{finish:{type:'ink',settings:plan.ink}}),padding:plan.padding,
  ...(plan.trim?{packing:'alpha-trim-v1'}:{}),clips:Object.create(null)};
 try{
  const snapshot=join(stage,'source.glb');await writeFile(snapshot,b);
  for(const [i,clip] of plan.clips.entries()){
   const cached=await cache?.hit(clip);
   if(cached){
    await writeFile(join(stage,cached.entry.image),cached.png,{flag:'wx'});
    manifest.clips[clip.id]=cached.entry;
    cache.finish(clip,cached.entry,true);
    continue;
   }
   const files=join(stage,'frames-'+i),config=join(stage,'view.json');
   const times=[...clip.frames,...(clip.loop?[clip.duration]:[])];
   await writeFile(config,JSON.stringify({width:plan.width,height:plan.height,stage:'transparent',lighting:plan.lighting,shadows:false,
    ...(clip.regionInk?{masks:clip.regionInk.map(({id,nodes})=>({id,nodes}))}:{}),
    views:times.map((time,index)=>({id:nameOf(index),...plan.view,target:plan.target,orthoHeight:plan.orthoHeight,pose:{clip:clip.clip,time,...(clip.hiddenNodes?{hiddenNodes:clip.hiddenNodes}:{})}}))}));
   let report;
   for(let n=0;n<3;n++)try {
    report=await capture([snapshot],config,files,{maxViews:MAX_SPRITE_CLIP_FRAMES+1});break;
   }catch(e){if(n===2||!String(e.diagnostics?.[0]?.message).includes('did not return a rendered frame'))throw e;}
   const shots=await Promise.all(times.map((_,j)=>readFile(join(files,nameOf(j)+'.png'))));
   const masks=clip.regionInk?await Promise.all(times.map((_,i)=>Promise.all(clip.regionInk.map(({id})=>readFile(join(files,nameOf(i)+'-mask-'+id+'.png')))))):undefined;
   let packed;
   try{packed=packClip(plan,clip,shots,masks);}catch(e){
    const index=e.diagnostics?.[0]?.frame?.index;
    if(index!==undefined){await diagnoseOverflow(e,plan,snapshot,stage,report.views[index]);e.message=e.diagnostics[0].path+": "+e.diagnostics[0].message;}
    throw e;
   }
   const image=clip.id+'.png';
   await writeFile(join(stage,image),packed.png,{flag:'wx'});
   manifest.clips[clip.id]={clip:clip.clip,...(clip.hide?{hide:clip.hide}:{}),image,sheetSize:packed.sheetSize,duration:compact(clip.duration),
    loop:clip.loop,requestedFps:clip.requestedFps,sampleRate:compact(clip.sampleRate),frames:packed.frames,events:clip.events,
    ...(packed.seam?{seam:packed.seam}:{}),uniqueFrames:packed.uniqueFrames,bytes:packed.png.length,sha256:hash(packed.png)};
   cache?.finish(clip,manifest.clips[clip.id],false);
  }
  await mkdir(out);
  const entries=Object.values(manifest.clips);
  for(const c of entries)await writeFile(join(out,c.image),await readFile(join(stage,c.image)),{flag:'wx'});
  await writeFile(join(out,'sprite-sheet.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  if(cache)await writeFile(join(out,'sprite-build.json'),JSON.stringify(cache.build(),null,2)+'\n',{flag:'wx'});
  return {...(cache?{incremental:cache.report}:{}),format:manifest.format,frameSize:manifest.frameSize,pivot:manifest.pivot,pixelsPerMeter:manifest.pixelsPerMeter,
   clips:Object.fromEntries(entries.map((c,i)=>[plan.clips[i].id,{image:c.image,frames:c.frames.length,uniqueFrames:c.uniqueFrames,events:c.events.length,bytes:c.bytes,...(plan.trim?{sheetSize:c.sheetSize,decodedRGBABytes:c.sheetSize[0]*c.sheetSize[1]*4}:{})}]))};
 }finally{await rm(stage,{recursive:true,force:true});}
}
