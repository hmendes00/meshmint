// Offline audit of exported atlas files, not a source-render or engine test.
import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {RecipeError} from '../dist/index.js';
import {decodePng} from '../atlas/png.mjs';
import {validateSpriteManifest} from './player.mjs';
import {projectSpritePivot} from './camera.mjs';

const fail=(code,path,message)=>{throw new RecipeError([{code,path,message,severity:'error'}]);};
const check=(ok,code,path,message)=>{if(!ok)fail(code,path,message);};
const same=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
const ints=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isSafeInteger);
const vec=a=>Array.isArray(a)&&a.length===3&&a.every(v=>typeof v==='number'&&Math.abs(v)<=10000);
const ticks=t=>Math.round(t*1e8);
const safeName=s=>typeof s==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(s)&&!/^(CON|AUX|NUL|PRN|COM[0-9]|LPT[0-9])$/i.test(s);
const overlap=([x,y,w,h],[a,b,c,d])=>x<a+c&&a<x+w&&y<b+d&&b<y+h;
async function file(path,limit,code,key){
 let s;
 try{s=await lstat(path);}catch(e){fail(code,key,'Cannot read file ('+e.code+').');}
 check(s.isFile()&&s.size<=limit,code,key,'Expected a regular file at most '+limit+' bytes.');
 try{return await readFile(path);}catch(e){fail(code,key,'Cannot read file ('+e.code+').');}
}
async function readJson(path,code,key){
 const b=await file(path,512*1024,code,key);
 try{return JSON.parse(b);}catch{fail(code,key,'Invalid JSON.');}
}
function verifyPivot(m){
 if(m.camera===undefined&&m.origin===undefined)return 'in-frame-only';
 const c=m.camera;
 check(c&&vec(c.target)&&vec(m.origin)&&Number.isFinite(c.orthoHeight)&&c.orthoHeight>=.01&&c.orthoHeight<=1000,
  'SPRITE_PIVOT','$.camera','Expected a valid camera target, orthoHeight, and world origin.');
 check(!(c.direction!==undefined&&c.position!==undefined)&&[c.direction,c.position].every(v=>v===undefined||vec(v)),
  'SPRITE_PIVOT','$.camera','Use either direction or position as an XYZ vector.');
 const back=c.position?c.position.map((v,i)=>v-c.target[i]):c.direction??[0,0,1];
 check(back.some(v=>v!==0),'SPRITE_PIVOT','$.camera','Camera view must be nonzero.');
 const ppm=m.frameSize[1]/c.orthoHeight;
 const pivot=projectSpritePivot(m.frameSize[0],m.frameSize[1],ppm,m.origin,c.target,back);
 check(pivot.every((v,i)=>Math.abs(v-m.pivot[i])<=1e-5),'SPRITE_PIVOT','$.pivot',
  'Projected world origin is ['+pivot.join(', ')+']; got ['+m.pivot.join(', ')+'].');
 if(m.pixelsPerMeter!==undefined)check(Math.abs(ppm-m.pixelsPerMeter)<=1e-5&&Number.isFinite(m.pixelsPerMeter),
  'SPRITE_PIVOT','$.pixelsPerMeter','Does not match logical height / orthographic height.');
 return 'camera';
}

function timing(c,p){
 const duration=ticks(c.duration);
 check(duration>0&&Number.isSafeInteger(duration),'SPRITE_TIMING',p+'.duration','Duration is outside supported timeline precision.');
 for(const [i,f] of c.frames.entries()){
  const n=ticks(f.time),prev=i?ticks(c.frames[i-1].time):-1;
  check(n>prev&&(c.loop?n<duration:n<=duration),'SPRITE_TIMING',p+'.frames.'+i+'.time','Times must increase at timeline precision and fit the clip.');
 }
 if(!c.loop)check(ticks(c.frames.at(-1).time)===duration,'SPRITE_TIMING',p+'.frames','A non-looping export must include its final pose.');
 if(c.seam!==undefined)check(c.loop&&c.seam?.changedPixels===0,'SPRITE_LOOP',p+'.seam','Expected a closed seam declaration on a looping clip.');
 const cues=c.events===undefined?[]:c.events,seen=new Set();
 check(Array.isArray(cues)&&cues.length<=64,'SPRITE_CUE',p+'.events','Use an array of up to 64 cues.');
 for(const [i,e] of cues.entries()){
  const key=p+'.events.'+i,n=ticks(e?.time);
  check(Number.isFinite(e?.time)&&e.time>=0&&(c.loop?n<duration:n<=duration)&&safeName(e?.name),
   'SPRITE_CUE',key,'Use a portable cue name and time inside the clip; put a loop seam cue at 0.');
  check(!seen.has(n+':'+e.name),'SPRITE_CUE',key,'Duplicate cue at this time.');
  seen.add(n+':'+e.name);
  if(e.frame!==undefined)check(e.frame===c.frames.findLastIndex(f=>ticks(f.time)<=n),'SPRITE_CUE',key+'.frame','Does not point to the frame active at the cue time.');
 }
 return cues.length;
}
function groundSettings(raw,m){
 if(raw===undefined)return;
 const code='SPRITE_GROUND_CONFIG',p='$budget.ground';
 check(raw&&typeof raw==='object'&&!Array.isArray(raw),code,p,'Use a ground check object.');
 for(const k of Object.keys(raw))check(['clips','y','x','tolerance','minAlpha','minPixels'].includes(k),code,p+'.'+k,'Unknown ground check field.');
 const [width,height]=m.frameSize,y=raw.y??m.pivot[1],x=raw.x??[0,width],
  tolerance=raw.tolerance??1,minAlpha=raw.minAlpha??128,minPixels=raw.minPixels??2;
 check(Number.isFinite(y)&&y>=0&&y<=height,code,p+'.y','Use a logical frame Y between 0 and frame height.');
 check(ints(x,2)&&x[0]>=0&&x[1]<=width&&x[0]<x[1],code,p+'.x','Use [left,right) in logical frame pixels.');
 check(Number.isFinite(tolerance)&&tolerance>=0&&tolerance<=height,code,p+'.tolerance','Use a nonnegative tolerance in logical pixels.');
 check(Number.isSafeInteger(minAlpha)&&minAlpha>=1&&minAlpha<=255,code,p+'.minAlpha','Use an alpha threshold from 1 to 255.');
 check(Number.isSafeInteger(minPixels)&&minPixels>=1&&minPixels<=x[1]-x[0],code,p+'.minPixels','Use at least one pixel and no more than the X span.');
 const clips=new Map(),src=raw.clips;
 const set=(id,frames)=>{
  const at=p+'.clips',c=typeof id==='string'&&Object.hasOwn(m.clips,id)?m.clips[id]:undefined;
  check(c&&!clips.has(id),code,at,'Use unique exported clip IDs; unknown or duplicate '+JSON.stringify(id)+'.');
  check(frames===undefined||(Array.isArray(frames)&&frames.length>0&&frames.length<=c.frames.length&&
   new Set(frames).size===frames.length&&frames.every(v=>Number.isSafeInteger(v)&&v>=0&&v<c.frames.length)),
   code,at+'.'+id,'Use unique exported frame indices within this clip.');
  clips.set(id,frames===undefined?null:new Set(frames));
 };
 if(src===undefined)for(const id of Object.keys(m.clips))set(id);
 else if(Array.isArray(src))for(const id of src)set(id);
 else if(src&&typeof src==='object')for(const [id,indices] of Object.entries(src))set(id,indices);
 check(clips.size>0,code,p+'.clips','Select clips by ID array or map IDs to checked frame indices.');
 return {y,x,tolerance,minAlpha,minPixels,clips};
}
function pixels(c,img,p,padding,trim,ground,id,inferBounds){
 const {width,height,rgba}=img;
 const rects=c.frames.map((f,i)=>{
  const key=p+'.frames.'+i+'.rect',[x,y,w,h]=f.rect;
  const expanded=[x-padding,y-padding,w+2*padding,h+2*padding];
  check(x>=padding&&y>=padding&&x+w+padding<=width&&y+h+padding<=height,
   'SPRITE_GUTTER',key,'Needs '+padding+' px of gutter on every side.');
  return expanded;
 });
 for(let i=0;i<rects.length;i++)for(let j=0;j<i;j++)
  check(!overlap(rects[i],rects[j]),'SPRITE_OVERLAP',p+'.frames.'+i+'.rect','Padded frame overlaps frame '+j+'.');
 let used=0;
 const contacts=[];
 for(const [i,f] of c.frames.entries()){
  const key=p+'.frames.'+i,[x,y,w,h]=f.rect,[ox,oy]=f.offset??[0,0];
  let l=w,t=h,r=-1,b=-1;
  const selection=ground?.clips.get(id);
  const rows=selection===null||selection?.has(i)?new Uint16Array(h):undefined;
  for(let Y=y-padding;Y<y+h+padding;Y++)for(let X=x-padding;X<x+w+padding;X++){
   const alpha=rgba[(Y*width+X)*4+3];
   if(alpha===0)continue;
   const a=X-x,d=Y-y;
   if(a<0||d<0||a>=w||d>=h)fail('SPRITE_GUTTER',key+'.rect','Opaque gutter pixel at atlas ['+X+', '+Y+'].');
   if(trim&&(a===0||d===0||a===w-1||d===h-1))fail('SPRITE_GUARD',key+'.rect','Opaque guard pixel at atlas ['+X+', '+Y+'].');
   if(rows&&alpha>=ground.minAlpha&&ox+a>=ground.x[0]&&ox+a<ground.x[1])rows[d]++;
   l=Math.min(l,a);t=Math.min(t,d);r=Math.max(r,a);b=Math.max(b,d);used++;
  }
  check(r>=0,'SPRITE_ALPHA',key,'No visible pixels in this pose.');
  const actual=[ox+l,oy+t,r-l+1,b-t+1];
  if(inferBounds&&f.alphaBounds===undefined)f.alphaBounds=actual;
  check(ints(f.alphaBounds,4)&&same(f.alphaBounds,actual),'SPRITE_ALPHA',key+'.alphaBounds',
   'Actual logical alpha bounds are ['+actual.join(', ')+'].');
  if(rows){
   const row=rows.findLastIndex(n=>n>=ground.minPixels);
   const when='Clip '+id+' frame '+i+' at '+f.time+' s';
   check(row>=0,'SPRITE_GROUND',key,when+' has no visible support meeting the configured X span, alpha and pixel thresholds.');
   const bottom=oy+row+1,gap=Math.round((ground.y-bottom)*1e8)/1e8;
   if(Math.abs(gap)>ground.tolerance)throw new RecipeError([{code:'SPRITE_GROUND',path:key,severity:'error',
    message:when+' '+(gap>0?'floats':'sinks')+' '+Math.abs(gap)+' px (signed gap '+(gap>0?'+':'')+gap+' px, tolerance '+ground.tolerance+' px).',
    frame:{clip:id,index:i,time:f.time,groundY:ground.y,bottomY:bottom,gapPx:gap,tolerancePx:ground.tolerance}}]);
   contacts.push({frame:i,time:f.time,bottom,gap});
  }
 }
 let visible=0;
 for(let i=3;i<rgba.length;i+=4)if(rgba[i]!==0)visible++;
 check(visible===used,'SPRITE_GUTTER',p+'.image',(visible-used)+' visible pixels outside declared frames and gutters.');
 return contacts;
}
const budgetKeys=['maxPngBytes','maxDecodedRGBABytes','maxSheetSide'];
export async function spritePreflight(directory,budgetPath,observer,{manifest,budget:directBudget}={}){
 const m=manifest??await readJson(join(directory,'sprite-sheet.json'),'SPRITE_MANIFEST','$');
 try{validateSpriteManifest(m,{inferAlphaBounds:manifest!==undefined});}catch(e){fail('SPRITE_MANIFEST','$',e.message);}
 const padding=m.padding;
 check(Number.isSafeInteger(padding)&&padding>=2&&padding<=12,'SPRITE_GUTTER','$.padding','Expected 2–12 px of atlas padding.');
 check(m.frameSize.every(v=>v>=64&&v<=512),'SPRITE_MANIFEST','$.frameSize','Expected 64–512 px logical frame dimensions.');
 const pivotCheck=verifyPivot(m),trim=m.packing==='alpha-trim-v1';
 const budget=directBudget??(budgetPath===undefined?{}:await readJson(budgetPath,'SPRITE_BUDGET','$budget'));
 check(budget&&typeof budget==='object'&&!Array.isArray(budget),'SPRITE_BUDGET','$budget','Use a JSON object.');
 for(const [k,v] of Object.entries(budget))if(k!=='ground')check(budgetKeys.includes(k)&&Number.isSafeInteger(v)&&v>0,
  'SPRITE_BUDGET','$budget.'+k,'Use positive whole numbers for '+budgetKeys.join(', ')+'.');
 const ground=groundSettings(budget.ground,m),groundClips=Object.create(null);
 observer?.manifest?.(m);
 const clips=Object.create(null),seen=new Set();
 let pngBytes=0,decodedRGBABytes=0,sheetSide=0,frames=0,cues=0,checksums=0;
 for(const [id,c] of Object.entries(m.clips)){
  const p='$.clips.'+id;
  check(safeName(id)&&!seen.has(id.toLowerCase()),'SPRITE_MANIFEST',p+'.image','Use a unique portable clip ID and PNG name.');
  seen.add(id.toLowerCase());
  const numCues=timing(c,p);
  const bytes=await file(join(directory,c.image),24*1024*1024,'SPRITE_PNG',p+'.image');
  if(c.bytes!==undefined)check(c.bytes===bytes.length,'SPRITE_PNG',p+'.bytes','Actual PNG size is '+bytes.length+' bytes.');
  if(c.sha256!==undefined){
   check(c.sha256===createHash('sha256').update(bytes).digest('hex'),'SPRITE_HASH',p+'.sha256','PNG does not match its declared SHA-256.');
   checksums++;
  }
  let img;
  try{img=decodePng(bytes);}catch(e){fail('SPRITE_PNG',p+'.image',e.message);}
  check(same(c.sheetSize,[img.width,img.height]),'SPRITE_PNG',p+'.sheetSize','Actual dimensions are '+img.width+' × '+img.height+' px.');
  const contacts=pixels(c,img,p,padding,trim,ground,id,manifest!==undefined);
  if(contacts.length)groundClips[id]=contacts;
  observer?.atlas?.(id,img);
  pngBytes+=bytes.length;decodedRGBABytes+=img.rgba.length;
  sheetSide=Math.max(sheetSide,img.width,img.height);frames+=c.frames.length;cues+=numCues;
  clips[id]={frames:c.frames.length,cues:numCues,loop:c.loop,sheetSize:c.sheetSize,pngBytes:bytes.length,decodedRGBABytes:img.rgba.length};
 }
 for(const [i,measured] of [pngBytes,decodedRGBABytes,sheetSide].entries()){
  const k=budgetKeys[i];
  if(budget[k]!==undefined)check(measured<=budget[k],'SPRITE_BUDGET','$budget.'+k,'Measured '+measured+'; limit '+budget[k]+' (over by '+(measured-budget[k])+').');
 }
 return {ok:true,format:'meshmint.sprite-preflight.v1',packing:trim?m.packing:'grid',frameSize:m.frameSize,pivot:m.pivot,pivotCheck,
  frames,cues,checksums,pngBytes,decodedRGBABytes,maxSheetSide:sheetSide,clips,
  ...(ground?{ground:{y:ground.y,x:ground.x,tolerance:ground.tolerance,minAlpha:ground.minAlpha,minPixels:ground.minPixels,clips:groundClips}}:{})};
}
