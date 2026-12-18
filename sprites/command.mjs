import {readFile,stat,writeFile,mkdir,mkdtemp,rm,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {RecipeError,fixedCamera,FIXED_CAMERA_DISTANCE as FIXED_CAMERA_DISTANCE_M} from '../dist/index.js';
import {capture} from '../capture/command.mjs';
import {decodePng,encodePng,encodePngCompact} from '../atlas/png.mjs';
import {inkSprite} from '../dist/ink-sprite.js';
import {inkCharacterRegions} from '../dist/character-art.js';
import {placeTrimmed} from './trim.mjs';
import {incrementalSprites} from './incremental.mjs';
import {projectSpritePivot} from './camera.mjs';
import {MAX_SPRITE_CLIP_FRAMES} from './player.mjs';
import {partIdPixels,PART_COLORS,PART_ID_ENCODING,PART_ID_NOTE} from './recolor.mjs';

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
 // A GLB without clips (a prop) is fine: it bakes as one still pose.
 const animations=Array.isArray(gltf.animations)?gltf.animations:[];
 if(animations.length&&!Array.isArray(gltf.accessors))fail('$sprites.asset','Animation clips need GLB accessors.');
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
 for(const clip of animations){
  if(typeof clip?.name!=='string'||!clip.name)continue;
  if(result.has(clip.name))fail('$sprites.asset','Duplicate GLB clip name: '+clip.name+'.');
  if(!Array.isArray(clip.samplers)||!clip.samplers.length)continue;
  const ends=clip.samplers.map(s=>gltf.accessors[s?.input]?.max?.[0]);
  if(!ends.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=3600))continue;
  const duration=ends.reduce((max,x)=>Math.max(max,x),0);
  if(duration>0)result.set(clip.name,{duration,loop:clip.extras?.meshmint?.loop===true});
 }
 Object.defineProperty(result,'unreadableClips',{value:animations.length-result.size});
 return result;
}

// A still pose: the rest pose, one frame (per direction), for props without clips.
export const STILL_ID='still';
const stillClip=()=>({id:STILL_ID,still:true,duration:0,loop:false,frames:[0],events:[]});
function parseClips(raw,metadata,{fps,perSample=1,sampleLimit=192}){
 if(raw.clips===undefined)return [stillClip()];
 if(!Array.isArray(raw.clips)||raw.clips.length<1||raw.clips.length>24)fail('$sprites.clips','Select 1–24 named GLB clips, or omit clips to bake the still pose.');
 const used=new Set();
 let frameBudget=0;
 return raw.clips.map((c,i)=>{
  const p='$sprites.clips.'+i;
  clean(c,p,['clip','id','events','loop','fps','hide','regionInk']);
  const clip=typeof c.clip==='string'?metadata.get(c.clip):undefined;
  if(!clip)fail(p+'.clip',metadata.size?'Unknown or unreadable clip. Available: '+[...metadata.keys()].join(', ')+'.':
   metadata.unreadableClips?'No readable clips. Export animations with input accessor max values, or omit clips to bake the still pose.':
   'This GLB has no animation clips. Omit clips to bake its still pose.');
  const id=c.id??c.clip;
  if(!safeId(id)||used.has(id.toLowerCase()))fail(p+'.id','Use a unique portable file ID (letters, digits, _ or -).');
  used.add(id.toLowerCase());
  if(c.loop!==undefined&&typeof c.loop!=='boolean')fail(p+'.loop','Use a Boolean.');
  const loop=c.loop??clip.loop,requestedFps=integer(c.fps??fps,1,60,p+'.fps'),duration=clip.duration;
  // Ignore f32 timestamp noise at exact multiples of the requested frequency.
  const steps=Math.max(1,Math.ceil(duration*requestedFps-1e-6));
  const count=steps+(loop?0:1);
  if(count>MAX_SPRITE_CLIP_FRAMES)fail(p+'.fps','This clip needs '+count+' frames; limit is '+MAX_SPRITE_CLIP_FRAMES+'. Lower fps or shorten the clip.');
  frameBudget+=(count+(loop?1:0))*perSample;
  if(frameBudget>sampleLimit)fail(p+'.fps',perSample===1&&sampleLimit===192?'The full plan is limited to 192 samples including loop checks.':
   'The full plan is limited to '+sampleLimit+' samples (frames times directions, including loop checks). Lower fps or use fewer directions.');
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
  return {id,clip:c.clip,duration,loop,requestedFps,sampleRate:steps/duration,frames,events,...(hiddenNodes?{hide,hiddenNodes}:{}),...(regionInk?{regionInk}:{})};
 });
}
// Part masks: named node groups whose coverage goes into a pixel-aligned part-ID sheet (see sprites/recolor.mjs).
function parseMasks(raw,metadata,clips){
 if(raw.masks===undefined)return undefined;
 if(!Array.isArray(raw.masks)||!raw.masks.length||raw.masks.length>PART_COLORS.length)fail('$sprites.masks','List 1–8 parts: {"id":"brew","nodes":["brew","bubble-a"]}.');
 const ids=new Set();
 const masks=raw.masks.map((m,i)=>{
  const p='$sprites.masks.'+i;clean(m,p,['id','nodes']);
  if(!safeId(m.id)||ids.has(m.id.toLowerCase()))fail(p+'.id','Use a unique portable part ID.');ids.add(m.id.toLowerCase());
  if(!Array.isArray(m.nodes)||!m.nodes.length||m.nodes.length>64||new Set(m.nodes).size!==m.nodes.length)fail(p+'.nodes','Use 1–64 distinct exported node names.');
  for(const id of m.nodes)if(typeof id!=='string'||metadata.nodeNames?.get(id)?.length!==1)
   fail(p+'.nodes','Unknown or ambiguous exported node: '+id+'. List names with capture-parts.');
  return {id:m.id,nodes:m.nodes,color:PART_COLORS[i]};
 });
 const names=new Set(clips.map(c=>c.id.toLowerCase()));
 for(const c of clips)if(names.has((c.id+'-masks').toLowerCase()))fail('$sprites.masks','Clip '+c.id+'-masks would share a file name with the part masks of clip '+c.id+'. Rename one clip id.');
 for(const c of clips){
  const inked=c.regionInk??[];
  if(inked.length+masks.length>8)fail('$sprites.masks','Clip '+c.id+' has '+inked.length+' regionInk masks; with part masks a clip may use 8 in all.');
  for(const r of inked)if(ids.has(r.id.toLowerCase()))fail('$sprites.masks','Part '+r.id+' also names a regionInk region of clip '+c.id+'. Rename one.');
 }
 return masks;
}

export function spritePlan(raw,metadata){
 if(raw&&typeof raw==='object'&&!Array.isArray(raw)&&own(raw,'directions'))return directionsPlan(raw,metadata);
 clean(raw,'$sprites',['width','height','orthoHeight','target','origin','fps','clips','padding','margin','maxSheet','lighting','direction','position','ink','trim','masks']);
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
 const clips=parseClips(raw,metadata,{fps}).map((clip,i)=>{
  const count=clip.frames.length,cell=[width+padding*2,height+padding*2],grid=[];
  for(let cols=1;cols<=count;cols++){
   const rows=Math.ceil(count/cols),w=cols*cell[0],h=rows*cell[1];
   if(w<=maxSheet&&h<=maxSheet)grid.push({cols,width:w,height:h});
  }
  grid.sort((a,b)=>a.width*a.height-b.width*b.height||Math.max(a.width,a.height)-Math.max(b.width,b.height)||a.cols-b.cols);
  if(!grid.length&&!trim)fail(clip.still?'$sprites.maxSheet':'$sprites.clips.'+i+'.fps','Frames do not fit the sheet. Lower frame size or fps, or raise maxSheet.');
  const {hide,hiddenNodes,regionInk,...rest}=clip;
  return {...rest,grid:grid[0],cell,...(hiddenNodes?{hide,hiddenNodes}:{}),...(regionInk?{regionInk}:{})};
 });
 const masks=parseMasks(raw,metadata,clips);
 if(masks&&trim)fail('$sprites.masks','Part masks need untrimmed frames. Remove trim.');
 return {width,height,orthoHeight,target,origin,pivot,pixelsPerMeter:compact(ppm),padding,margin,lighting,clips,view,explicitView,ink,trim,maxSheet,...(masks?{masks}:{})};
}

// ---------------------------------------------------------------- directions: one sheet, a fixed game camera turned around the asset
export const DIRECTIONS_FORMAT='meshmint.sprite-directions.v1';
export const DIRECTION_CONVENTION='Yaw is the camera\'s turn in degrees around the vertical (+Y) axis through origin. Yaw 0 puts the camera on +Z, looking toward -Z at the asset\'s +Z (front) side; yaw 90 puts it on +X. Yaw grows from +Z toward +X, which is counterclockwise seen from above. "from" is the unit vector from origin toward the camera; "sees" names the side of the asset facing the camera.';
const SIDES=['+Z','+Z+X','+X','+X-Z','-Z','-Z-X','-X','-X+Z'];
const seesSide=yaw=>{const r=((yaw%360)+360)%360;return Number.isInteger(r/45)?SIDES[r/45]:undefined;};
const MAX_DIRECTION_SAMPLES=1024;
function parseDirections(d){
 const p='$sprites.directions',even=(count,start)=>Array.from({length:count},(_,k)=>compact((start+360*k/count)%360));
 if(Number.isInteger(d))return even(integer(d,1,16,p),0);
 if(!d||typeof d!=='object'||Array.isArray(d))fail(p,'Use a count such as 8, {"count":8,"startYaw":0} or {"yaws":[0,90,180,270]}.');
 clean(d,p,['count','startYaw','yaws']);
 if(d.yaws!==undefined){
  if(d.count!==undefined||d.startYaw!==undefined)fail(p,'Use yaws alone, or count with an optional startYaw.');
  if(!Array.isArray(d.yaws)||d.yaws.length<1||d.yaws.length>16)fail(p+'.yaws','List 1–16 yaw angles in degrees.');
  const seen=new Set();
  return d.yaws.map((y,i)=>{
   const yaw=number(y,-360,360,p+'.yaws.'+i),key=compact(((yaw%360)+360)%360);
   if(seen.has(key))fail(p+'.yaws.'+i,'Each direction needs a different yaw.');seen.add(key);
   return compact(yaw);
  });
 }
 return even(integer(d.count,1,16,p+'.count'),number(d.startYaw??0,-360,360,p+'.startYaw'));
}
// Cells flow row by row. Default: each clip-direction strip is a row; all-still sheets put every direction of a clip on one row.
function directionsLayout(clips,count,columns,cell,maxSheet){
 const flow=columns!==undefined||clips.every(c=>c.frames.length===1);
 const C=columns??(flow?count:Math.max(...clips.map(c=>c.frames.length)));
 const cells=[];let row=0;
 for(const [ci,c] of clips.entries()){
  const n=c.frames.length;
  if(flow){for(let i=0;i<n*count;i++)cells.push({clip:ci,direction:Math.floor(i/n),frame:i%n,col:i%C,row:row+Math.floor(i/C)});row+=Math.ceil(n*count/C);}
  else for(let d=0;d<count;d++){for(let f=0;f<n;f++)cells.push({clip:ci,direction:d,frame:f,col:f,row});row++;}
 }
 const sheetSize=[C*cell[0],row*cell[1]];
 if(sheetSize[0]>maxSheet||sheetSize[1]>maxSheet)fail(columns===undefined?'$sprites.maxSheet':'$sprites.columns',
  'The sheet would be '+sheetSize.join('x')+', over maxSheet '+maxSheet+'. Set columns to rebalance it, lower the frame size or fps, use fewer directions, or raise maxSheet (up to 4096).','SHEET_SIZE');
 return {columns:C,rows:row,cells,sheetSize,order:flow?'row-major by clip, then direction, then frame; each clip starts a new row':'one row per clip and direction; frames left to right'};
}
function directionsPlan(raw,metadata){
 clean(raw,'$sprites',['width','height','pixelsPerMeter','orthoHeight','elevation','pivot','origin','directions','columns','fps','clips','padding','margin','maxSheet','lighting','ink','masks','renderer']);
 const width=integer(raw.width??128,64,1024,'$sprites.width'),height=integer(raw.height??128,64,1024,'$sprites.height');
 const fps=integer(raw.fps??12,1,60,'$sprites.fps');
 if(own(raw,'pixelsPerMeter')===own(raw,'orthoHeight'))fail('$sprites.pixelsPerMeter','Give exactly one of pixelsPerMeter (the game camera\'s scale) or orthoHeight (meters the frame height shows).');
 const ppm=own(raw,'pixelsPerMeter')?number(raw.pixelsPerMeter,.01,100000,'$sprites.pixelsPerMeter'):height/number(raw.orthoHeight,.01,1000,'$sprites.orthoHeight');
 const elevation=number(raw.elevation??30,-85,85,'$sprites.elevation'),origin=vec(raw.origin??[0,0,0],'$sprites.origin');
 const pivot=raw.pivot===undefined?[width/2,height*3/4]:Array.isArray(raw.pivot)&&raw.pivot.length===2?[number(raw.pivot[0],0,width,'$sprites.pivot.0'),number(raw.pivot[1],0,height,'$sprites.pivot.1')]:
  fail('$sprites.pivot','Use [x,y]: the frame pixel where origin is drawn, x right and y down from the top-left corner.');
 const yaws=parseDirections(raw.directions);
 const columns=raw.columns===undefined?undefined:integer(raw.columns,1,64,'$sprites.columns');
 const padding=integer(raw.padding??0,0,12,'$sprites.padding'),margin=integer(raw.margin??2,1,48,'$sprites.margin');
 const maxSheet=integer(raw.maxSheet??2048,128,4096,'$sprites.maxSheet'),lighting=raw.lighting??'flat',renderer=raw.renderer??'chromium';
 if(!['flat','pbr'].includes(lighting))fail('$sprites.lighting','Choose flat (unlit) or pbr.');
 if(!['chromium','cpu'].includes(renderer))fail('$sprites.renderer','Choose chromium (WebGL2 through MESHMINT_CHROME) or cpu (still poses, no browser).');
 const ink=raw.ink;
 if(own(raw,'ink'))try{inkSprite({width:2,height:2,rgba:new Uint8Array(16)},ink);}catch(e){fail('$sprites.ink',e.message);}
 const clips=parseClips(raw,metadata,{fps,perSample:yaws.length,sampleLimit:MAX_DIRECTION_SAMPLES});
 const masks=parseMasks(raw,metadata,clips);
 if(renderer==='cpu'&&(raw.clips!==undefined||masks))fail('$sprites.renderer','The cpu renderer draws the still pose only, without part masks. Omit clips and masks, or use chromium.');
 const directions=yaws.map((yaw,index)=>{
  const camera=fixedCamera({yaw,elevation,pixelsPerMeter:ppm,width,height,pivot,origin},'$sprites');
  return {index,yaw,...(seesSide(yaw)?{sees:seesSide(yaw)}:{}),from:camera.from,camera};
 });
 const cell=[width+padding*2,height+padding*2];
 return {mode:'directions',width,height,pixelsPerMeter:compact(ppm),orthoHeight:compact(height/ppm),elevation,origin,pivot:pivot.map(compact),directions,
  padding,margin,lighting,renderer,clips,ink,...(masks?{masks}:{}),maxSheet,cell,layout:directionsLayout(clips,yaws.length,columns,cell,maxSheet)};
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
function frameError(clip,index,margin,clear,message,dir){
 const time=compact(index<clip.frames.length?clip.frames[index]:clip.duration);
 return new RecipeError([{path:'$sprites.clips.'+clip.id+(dir?'.directions.'+dir.index:'')+'.frames.'+index,
  message:(clip.still?'Still pose':'Pose at '+time+' s')+(dir?' in direction '+dir.index+' (yaw '+dir.yaw+')':'')+' '+message,code:clear?'FRAME_MARGIN':'EMPTY_FRAME',severity:'error',
  frame:{clip:clip.id,...(dir?{direction:dir.index,yaw:dir.yaw}:{}),index,time,marginPx:margin,clearancePx:clear?namedEdges(clear):null,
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

/** Decode one capture, apply the finish (ink, region ink) and check it is visible with the margin clear on every side. */
export function finishFrame(plan,clip,i,b,masks,dir){
 const {width,height,margin}=plan;
 const source=decodePng(b);
 let img=plan.ink===undefined?source:inkSprite(source,plan.ink);
 if(clip.regionInk){
  if(!Array.isArray(masks)||masks.length!==clip.regionInk.length)fail('$sprites.clips.'+clip.id+'.regionInk','Registered sprite masks are missing.');
  try{img=inkCharacterRegions(img,clip.regionInk.map((r,j)=>({...r,mask:decodePng(masks[j])})));}catch(e){fail('$sprites.clips.'+clip.id+'.regionInk.'+i,e.message);}
 }
 if(img.width!==width||img.height!==height)fail('$sprites.clips.'+clip.id,'The capture frame size was inconsistent.');
 const bounds=alphaBounds(img);
 if(!bounds)throw frameError(clip,i,margin,null,'has no visible pixels in the frame. Verify the camera and mesh visibility.',dir);
 const clear=[bounds[0],bounds[1],width-bounds[2]-1,height-bounds[3]-1];
 const crowded=fourEdges.filter((_,index)=>clear[index]<margin);
 if(crowded.length){
  const where=crowded.map(side=>side+' '+clear[fourEdges.indexOf(side)]+' px').join(', ');
  if(dir)throw frameError(clip,i,margin,clear,'has '+where+' of clearance; need '+margin+' px. Keep the game camera and give the asset room: raise width or height, move pivot, or lower pixelsPerMeter.',dir);
  const vertical=clear[1]<margin||clear[3]<margin,horizontal=clear[0]<margin||clear[2]<margin;
  const minW=width+2*Math.max(0,margin-clear[0],margin-clear[2]);
  const horizontalHint=horizontal&&(clear[0]&&clear[2])?' At the same height and orthoHeight, try width '+minW+' or wider.':'';
  const verticalHint=vertical?' Recenter target or increase orthoHeight for vertical clearance; keep camera settings identical across clips.':'';
  throw frameError(clip,i,margin,clear,'has '+where+' of clearance; need '+margin+' px.'+horizontalHint+verticalHint);
 }
 return {source,img,bounds};
}

export function packClip(plan,clip,shots,masks,parts){
 if(shots.length!==clip.frames.length+Number(clip.loop))fail('$sprites.clips.'+clip.id,'Capture count does not match the clip plan.');
 const {width,height,padding,trim}=plan;
 let g=clip.grid,rgba=trim?undefined:new Uint8Array(g.width*g.height*4),first,last,firstFinished,lastFinished;
 const ids=plan.masks&&!trim?new Uint8Array(g.width*g.height*4):undefined;
 const frames=[],unique=new Set(),tiles=[];
 for(const [i,b] of shots.entries()){
  const {source,img,bounds}=finishFrame(plan,clip,i,b,masks?.[i]);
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
    if(ids){
     if(!Array.isArray(parts?.[i])||parts[i].length!==plan.masks.length)fail('$sprites.masks','Part masks are missing for frame '+i+' of clip '+clip.id+'.');
     const cell=partIdPixels(width,height,parts[i].map(m=>decodePng(m)));
     for(let row=0;row<height;row++)ids.set(cell.subarray(row*width*4,(row+1)*width*4),((y+row)*g.width+x)*4);
    }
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
 return {png:(trim?encodePngCompact:encodePng)({width:g.width,height:g.height,rgba}),frames,seam,uniqueFrames:unique.size,sheetSize:[g.width,g.height],
  ...(ids?{maskPng:encodePng({width:g.width,height:g.height,rgba:ids})}:{})};
}

export async function spriteSheet(asset,raw,out,{incremental=false,reuseFrom}={}){
 if((await stat(asset)).size>8*1024*1024)fail('$sprites.asset','GLB exceeds 8 MiB.');
 try{await lstat(out);fail('$sprites.output','Choose a fresh output directory; existing files are untouched.');}
 catch(e){if(e.code!=='ENOENT')throw e;}
 const b=await readFile(asset),plan=spritePlan(raw,spriteAssetMetadata(b));
 if(plan.mode==='directions'){
  if(incremental||reuseFrom!==undefined)fail('$sprites.directions','Incremental reuse covers per-clip sheets; bake a directions sheet without --incremental or --reuse.');
  return directionsSheet(b,plan,out);
 }
 if(plan.masks&&(incremental||reuseFrom!==undefined))fail('$sprites.masks','Incremental reuse does not cover part masks; bake without --incremental or --reuse.');
 const cache=incremental||reuseFrom!==undefined?await incrementalSprites({plan,sourceSHA256:hash(b),reuseFrom}):null;
 const stage=await mkdtemp(join(tmpdir(),'meshmint-sprite-'));
 const manifest={format:'meshmint.sprite.v1',sourceSHA256:hash(b),frameSize:[plan.width,plan.height],
  pivot:plan.pivot,pixelsPerMeter:plan.pixelsPerMeter,origin:plan.origin,
  orientation:plan.explicitView?'fixed orthographic camera, pivot in frame pixels':'camera +Z, world +X right and +Y up',
  camera:{target:plan.target,orthoHeight:plan.orthoHeight,lighting:plan.lighting,...(plan.explicitView?plan.view:{})},
  ...(plan.ink===undefined?{}:{finish:{type:'ink',settings:plan.ink}}),padding:plan.padding,
  ...(plan.trim?{packing:'alpha-trim-v1'}:{}),
  ...(plan.masks?{masks:{encoding:PART_ID_ENCODING,note:PART_ID_NOTE,parts:plan.masks.map(({id,nodes,color})=>({id,color,nodes}))}}:{}),clips:Object.create(null)};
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
    ...(clip.regionInk||plan.masks?{masks:[...clip.regionInk??[],...plan.masks??[]].map(({id,nodes})=>({id,nodes}))}:{}),
    views:times.map((time,index)=>({id:nameOf(index),...plan.view,target:plan.target,orthoHeight:plan.orthoHeight,...(clip.still?{}:{pose:{clip:clip.clip,time,...(clip.hiddenNodes?{hiddenNodes:clip.hiddenNodes}:{})}})}))}));
   let report;
   for(let n=0;n<3;n++)try {
    report=await capture([snapshot],config,files,{maxViews:MAX_SPRITE_CLIP_FRAMES+1});break;
   }catch(e){if(n===2||!String(e.diagnostics?.[0]?.message).includes('did not return a rendered frame'))throw e;}
   const shots=await Promise.all(times.map((_,j)=>readFile(join(files,nameOf(j)+'.png'))));
   const masks=clip.regionInk?await Promise.all(times.map((_,i)=>Promise.all(clip.regionInk.map(({id})=>readFile(join(files,nameOf(i)+'-mask-'+id+'.png')))))):undefined;
   const parts=plan.masks?await Promise.all(times.map((_,i)=>Promise.all(plan.masks.map(({id})=>readFile(join(files,nameOf(i)+'-mask-'+id+'.png')))))):undefined;
   let packed;
   try{packed=packClip(plan,clip,shots,masks,parts);}catch(e){
    const index=e.diagnostics?.[0]?.frame?.index;
    if(index!==undefined){await diagnoseOverflow(e,plan,snapshot,stage,report.views[index]);e.message=e.diagnostics[0].path+": "+e.diagnostics[0].message;}
    throw e;
   }
   const image=clip.id+'.png';
   await writeFile(join(stage,image),packed.png,{flag:'wx'});
   if(packed.maskPng)await writeFile(join(stage,clip.id+'-masks.png'),packed.maskPng,{flag:'wx'});
   manifest.clips[clip.id]={...(clip.still?{still:true,pose:'rest'}:{clip:clip.clip}),...(clip.hide?{hide:clip.hide}:{}),image,sheetSize:packed.sheetSize,duration:compact(clip.duration),
    loop:clip.loop,...(clip.still?{}:{requestedFps:clip.requestedFps,sampleRate:compact(clip.sampleRate)}),frames:packed.frames,events:clip.events,
    ...(packed.seam?{seam:packed.seam}:{}),uniqueFrames:packed.uniqueFrames,bytes:packed.png.length,sha256:hash(packed.png),
    ...(packed.maskPng?{masks:{image:clip.id+'-masks.png',bytes:packed.maskPng.length,sha256:hash(packed.maskPng)}}:{})};
   cache?.finish(clip,manifest.clips[clip.id],false);
  }
  await mkdir(out);
  const entries=Object.values(manifest.clips);
  for(const c of entries)for(const f of [c.image,...(c.masks?[c.masks.image]:[])])await writeFile(join(out,f),await readFile(join(stage,f)),{flag:'wx'});
  await writeFile(join(out,'sprite-sheet.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  if(cache)await writeFile(join(out,'sprite-build.json'),JSON.stringify(cache.build(),null,2)+'\n',{flag:'wx'});
  return {...(cache?{incremental:cache.report}:{}),format:manifest.format,frameSize:manifest.frameSize,pivot:manifest.pivot,pixelsPerMeter:manifest.pixelsPerMeter,
   clips:Object.fromEntries(entries.map((c,i)=>[plan.clips[i].id,{image:c.image,frames:c.frames.length,uniqueFrames:c.uniqueFrames,events:c.events.length,bytes:c.bytes,...(plan.trim?{sheetSize:c.sheetSize,decodedRGBABytes:c.sheetSize[0]*c.sheetSize[1]*4}:{})}]))};
 }finally{await rm(stage,{recursive:true,force:true});}
}

// ---------------------------------------------------------------- directions sheet
async function captureRetry(snapshot,config,files,maxViews){
 for(let n=0;;n++)try{return await capture([snapshot],config,files,{maxViews});}
 catch(e){if(n===2||!String(e.diagnostics?.[0]?.message).includes('did not return a rendered frame'))throw e;}
}
/** Render every clip, direction and sample through Chromium: rendered[clip][direction] = {shots, region, parts}. */
async function renderDirectionsChromium(plan,snapshot,stage){
 const {width:W,height:H}=plan,out=plan.clips.map(()=>plan.directions.map(()=>({shots:[],region:[],parts:[]})));
 let job=0;
 for(const [ci,clip] of plan.clips.entries()){
  const masks=[...clip.regionInk??[],...plan.masks??[]].map(({id,nodes})=>({id,nodes}));
  const times=[...clip.frames,...(clip.loop?[clip.duration]:[])],views=[];
  for(const dir of plan.directions)for(const [t,time] of times.entries()){
   const {position,target,orthoHeight,near,far}=dir.camera;
   views.push({d:dir.index,t,view:{id:'v'+dir.index+'-'+t,position,target,orthoHeight,near,far,
    ...(clip.still?{}:{pose:{clip:clip.clip,time,...(clip.hiddenNodes?{hiddenNodes:clip.hiddenNodes}:{})}})}});
  }
  // One Chromium run per chunk: within capture's view count and output pixel limits.
  const per=Math.max(1,Math.min(MAX_SPRITE_CLIP_FRAMES+1,Math.floor(18_874_368/(W*H*(1+masks.length)))));
  for(let i=0;i<views.length;i+=per){
   const chunk=views.slice(i,i+per),files=join(stage,'job-'+job),config=join(stage,'job-'+(job++)+'.json');
   await writeFile(config,JSON.stringify({width:W,height:H,stage:'transparent',lighting:plan.lighting,shadows:false,...(masks.length?{masks}:{}),views:chunk.map(v=>v.view)}));
   await captureRetry(snapshot,config,files,per);
   for(const {d,t,view} of chunk){
    const slot=out[ci][d],read=id=>readFile(join(files,view.id+'-mask-'+id+'.png'));
    slot.shots[t]=await readFile(join(files,view.id+'.png'));
    if(clip.regionInk)slot.region[t]=await Promise.all(clip.regionInk.map(r=>read(r.id)));
    if(plan.masks)slot.parts[t]=await Promise.all(plan.masks.map(m=>read(m.id)));
   }
  }
 }
 return {rendered:out,renderer:'chromium',warnings:[]};
}
/** The still pose through MeshMint's CPU rasterizer: no browser. flat is unlit base color; pbr becomes Lambert plus ambient. */
async function renderDirectionsCpu(plan,bytes){
 const [{readRasterScene,rasterize},{builtinBakeCodec}]=await Promise.all([import('../dist/raster.js'),import('../bake/command.mjs')]);
 const scene=readRasterScene(new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength),builtinBakeCodec);
 const light=plan.lighting==='flat'?{ambient:1,key:0}:{};
 const rendered=[plan.directions.map(dir=>{
  const {supersample:_,...px}=rasterize(scene,dir.camera,{width:plan.width,height:plan.height,supersample:2,...light});
  return {shots:[encodePng(px)],region:[],parts:[]};
 })];
 return {rendered,renderer:'meshmint-cpu',warnings:scene.warnings};
}
/** Place every finished frame (and its part-ID cell) on one sheet and check loop seams per direction. */
export function packDirections(plan,rendered){
 const {width:W,height:H,padding}=plan,[SW,SH]=plan.layout.sheetSize;
 const rgba=new Uint8Array(SW*SH*4),ids=plan.masks?new Uint8Array(SW*SH*4):undefined,frames=[],seams=[];
 const at=new Map(plan.layout.cells.map(c=>[c.clip+'/'+c.direction+'/'+c.frame,c]));
 const unique=plan.clips.map(()=>new Set());
 for(const [ci,clip] of plan.clips.entries())for(const dir of plan.directions){
  const slot=rendered[ci]?.[dir.index];
  if(!slot||slot.shots.length!==clip.frames.length+Number(clip.loop))fail('$sprites.clips.'+clip.id,'Capture count does not match the clip plan.');
  let first,last,firstFinished,lastFinished;
  for(const [i,b] of slot.shots.entries()){
   const {source,img,bounds}=finishFrame(plan,clip,i,b,slot.region[i],dir);
   unique[ci].add(hash(img.rgba));
   if(clip.loop&&i===0){first=source.rgba;firstFinished=img.rgba;}
   if(clip.loop&&i===slot.shots.length-1){last=source.rgba;lastFinished=img.rgba;}
   if(i>=clip.frames.length)continue;
   const cell=at.get(ci+'/'+dir.index+'/'+i),x=cell.col*plan.cell[0]+padding,y=cell.row*plan.cell[1]+padding;
   for(let row=0;row<H;row++)rgba.set(img.rgba.subarray(row*W*4,(row+1)*W*4),((y+row)*SW+x)*4);
   if(ids){
    if(!Array.isArray(slot.parts[i])||slot.parts[i].length!==plan.masks.length)fail('$sprites.masks','Part masks are missing for direction '+dir.index+'.');
    const idCell=partIdPixels(W,H,slot.parts[i].map(m=>decodePng(m)));
    for(let row=0;row<H;row++)ids.set(idCell.subarray(row*W*4,(row+1)*W*4),((y+row)*SW+x)*4);
   }
   frames.push({clip:clip.id,direction:dir.index,yaw:dir.yaw,frame:i,time:compact(clip.frames[i]),rect:[x,y,W,H],
    alphaBounds:[bounds[0],bounds[1],bounds[2]-bounds[0]+1,bounds[3]-bounds[1]+1]});
  }
  if(clip.loop){
   let changed=0;
   for(let i=0;i<first.length;i+=4)if(first[i]!==last[i]||first[i+1]!==last[i+1]||first[i+2]!==last[i+2]||first[i+3]!==last[i+3])changed++;
   if(clip.regionInk&&!changed)for(let i=0;i<firstFinished.length;i+=4)
    if(firstFinished[i]!==lastFinished[i]||firstFinished[i+1]!==lastFinished[i+1]||firstFinished[i+2]!==lastFinished[i+2]||firstFinished[i+3]!==lastFinished[i+3])changed++;
   if(changed)fail('$sprites.clips.'+clip.id+'.loop','In direction '+dir.index+' (yaw '+dir.yaw+') the first and last pose differ at '+changed+' pixels. Close the source loop or export as nonlooping.','OPEN_LOOP');
   seams.push({clip:clip.id,direction:dir.index,changedPixels:changed});
  }
 }
 frames.sort((a,b)=>a.rect[1]-b.rect[1]||a.rect[0]-b.rect[0]);
 return {png:encodePng({width:SW,height:SH,rgba}),...(ids?{maskPng:encodePng({width:SW,height:SH,rgba:ids})}:{}),frames,seams,uniqueFrames:unique.map(u=>u.size)};
}
export const DIRECTIONS_IMAGE='sheet.png',DIRECTIONS_MASKS='sheet-masks.png';
/**
 * Where the asset stands compared with the sprite origin (the world point drawn at the pivot pixel).
 * The ground footprint is the X/Z extent of the vertices within the lowest 5% of the height (at least 2 cm).
 * Conservative: warns only when the origin is more than a quarter of the asset's width (at least 5 cm) from
 * the footprint center, or more than a quarter of its height (at least 5 cm) from its lowest point.
 */
export async function spriteOriginWarnings(bytes,origin){
 let scene;
 try{const {readRasterScene}=await import('../dist/raster.js');scene=readRasterScene(new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength));}catch{return [];}
 const b=scene.bounds,floor=b.min[1],band=floor+Math.max(.02,.05*b.size[1]),lo=[Infinity,Infinity],hi=[-Infinity,-Infinity];
 for(const p of scene.prims)for(let i=0;i<p.pos.length;i+=3)if(p.pos[i+1]<=band){
  lo[0]=Math.min(lo[0],p.pos[i]);hi[0]=Math.max(hi[0],p.pos[i]);lo[1]=Math.min(lo[1],p.pos[i+2]);hi[1]=Math.max(hi[1],p.pos[i+2]);
 }
 if(!(lo[0]<=hi[0]))return [];
 const m=v=>+v.toFixed(3),cx=(lo[0]+hi[0])/2,cz=(lo[1]+hi[1])/2,off=Math.hypot(origin[0]-cx,origin[2]-cz),width=Math.max(b.size[0],b.size[2]),warnings=[];
 if(off>Math.max(.05,width/4))warnings.push({code:'SPRITE_ORIGIN_OFFSET',path:'$sprites.origin',
  message:`The asset's ground footprint is centered at x ${m(cx)}, z ${m(cz)} (it spans x ${m(lo[0])}..${m(hi[0])}, z ${m(lo[1])}..${m(hi[1])}), ${m(off)} m from origin [${origin.map(m).join(', ')}], which is drawn at the pivot pixel. `+
   'Game code that places this sprite by its pivot will put the asset off its spot. Set origin to where the asset stands, or check how the model was grounded (a recipe\'s "ground": true recenters X/Z on all parts; see GROUND_SHIFTED).'});
 if(Math.abs(origin[1]-floor)>Math.max(.05,b.size[1]/4))warnings.push({code:'SPRITE_ORIGIN_OFFSET',path:'$sprites.origin.1',
  message:`Origin y ${m(origin[1])} is ${m(Math.abs(origin[1]-floor))} m ${origin[1]>floor?'above':'below'} the asset's lowest point (y ${m(floor)}), so the pivot pixel is not where it touches the ground. Set origin y to ${m(floor)} unless the asset floats or hangs on purpose.`});
 return warnings;
}
async function directionsSheet(bytes,plan,out){
 const stage=await mkdtemp(join(tmpdir(),'meshmint-sprite-'));
 try{
  let render;
  if(plan.renderer==='cpu')render=await renderDirectionsCpu(plan,bytes);
  else{const snapshot=join(stage,'source.glb');await writeFile(snapshot,bytes);render=await renderDirectionsChromium(plan,snapshot,stage);}
  const packed=packDirections(plan,render.rendered),warnings=[...render.warnings,...await spriteOriginWarnings(bytes,plan.origin)];
  const manifest={format:DIRECTIONS_FORMAT,image:DIRECTIONS_IMAGE,sheetSize:plan.layout.sheetSize,sourceSHA256:hash(bytes),
   renderer:render.renderer==='chromium'?{name:'chromium',detail:'Three.js WebGL2 in headless Chromium (MESHMINT_CHROME)'}:{name:'meshmint-cpu',detail:'MeshMint CPU rasterizer, 2x2 supersampled'+(plan.lighting==='pbr'?'; pbr is approximated as Lambert key light plus ambient':'')},
   frameSize:[plan.width,plan.height],pixelsPerMeter:plan.pixelsPerMeter,pivot:plan.pivot,origin:plan.origin,
   camera:{projection:'orthographic',elevation:plan.elevation,orthoHeight:plan.orthoHeight,lighting:plan.lighting,distance:FIXED_CAMERA_DISTANCE_M},
   directions:{count:plan.directions.length,convention:DIRECTION_CONVENTION,
    list:plan.directions.map(({index,yaw,sees,from,camera})=>({index,yaw,...(sees?{sees}:{}),from,position:camera.position,target:camera.target}))},
   ...(plan.ink===undefined?{}:{finish:{type:'ink',settings:plan.ink}}),
   layout:{columns:plan.layout.columns,rows:plan.layout.rows,padding:plan.padding,order:plan.layout.order},
   ...(packed.maskPng?{masks:{image:DIRECTIONS_MASKS,encoding:PART_ID_ENCODING,note:PART_ID_NOTE,parts:plan.masks.map(({id,nodes,color})=>({id,color,nodes})),
    bytes:packed.maskPng.length,sha256:hash(packed.maskPng)}}:{}),
   clips:Object.fromEntries(plan.clips.map((c,i)=>[c.id,c.still?{still:true,pose:'rest',frames:1,uniqueFrames:packed.uniqueFrames[i]}:
    {clip:c.clip,...(c.hide?{hide:c.hide}:{}),duration:compact(c.duration),loop:c.loop,requestedFps:c.requestedFps,sampleRate:compact(c.sampleRate),
     frames:c.frames.length,events:c.events,uniqueFrames:packed.uniqueFrames[i]}])),
   ...(packed.seams.length?{seams:packed.seams}:{}),
   frames:packed.frames,bytes:packed.png.length,sha256:hash(packed.png),
   ...(warnings.length?{warnings:warnings.map(({code,path,message})=>({code,path,message}))}:{})};
  await mkdir(out);
  await writeFile(join(out,DIRECTIONS_IMAGE),packed.png,{flag:'wx'});
  if(packed.maskPng)await writeFile(join(out,DIRECTIONS_MASKS),packed.maskPng,{flag:'wx'});
  await writeFile(join(out,'sprite-sheet.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {format:manifest.format,image:manifest.image,sheetSize:manifest.sheetSize,frameSize:manifest.frameSize,pivot:manifest.pivot,pixelsPerMeter:manifest.pixelsPerMeter,
   renderer:manifest.renderer.name,directions:plan.directions.map(d=>d.yaw),clips:Object.keys(manifest.clips),frames:packed.frames.length,
   ...(manifest.masks?{masks:manifest.masks.image}:{}),...(manifest.warnings?{warnings:manifest.warnings}:{})};
 }finally{await rm(stage,{recursive:true,force:true});}
}
