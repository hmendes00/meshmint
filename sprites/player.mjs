// Browser-native loader for MeshMint sprite-sheet.json. No renderer dependency.
export const MAX_SPRITE_CLIP_FRAMES=144;
const portableId = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const finite = Number.isFinite;
const pair = (v, check) => Array.isArray(v) && v.length === 2 && v.every(check);
const requireData = (condition, message) => {
 if (!condition) throw new TypeError('MeshMint sprite: '+message);
};
const positiveInteger = v => Number.isInteger(v) && v > 0;

export function validateSpriteManifest(manifest,{inferAlphaBounds=false}={}) {
 requireData(manifest?.format === 'meshmint.sprite.v1', 'expected meshmint.sprite.v1.');
 requireData(pair(manifest.frameSize, positiveInteger), 'invalid frameSize.');
 requireData(pair(manifest.pivot, finite) && manifest.pivot.every((p,i)=>p>=0&&p<=manifest.frameSize[i]), 'invalid pivot.');
 const trimmed=manifest.packing==='alpha-trim-v1';
 requireData(manifest.packing===undefined||trimmed,'unsupported atlas packing.');
 const clips=manifest.clips;
 requireData(clips && typeof clips === 'object' && !Array.isArray(clips), 'expected named clips.');
 const entries=Object.entries(clips);
 requireData(entries.length>0 && entries.length<=24, 'expected 1–24 clips.');
 for(const [id,c] of entries){
  requireData(portableId.test(id) && c?.image===id+'.png', 'invalid clip or atlas name: '+id+'.');
  requireData(pair(c.sheetSize, positiveInteger) && c.sheetSize.every(v=>v<=2048), 'invalid sheetSize: '+id+'.');
  requireData(finite(c.duration) && c.duration>0 && typeof c.loop==='boolean', 'invalid timing: '+id+'.');
  requireData(Array.isArray(c.frames)&&c.frames.length>0&&c.frames.length<=MAX_SPRITE_CLIP_FRAMES, 'invalid frame count: '+id+'.');
  for(const [i, f] of c.frames.entries()){
   requireData(finite(f?.time) && (i?f.time>c.frames[i-1].time:f.time===0) &&
     (c.loop?f.time<c.duration:f.time<=c.duration), 'invalid frame time: '+id+'.');
   const r=f.rect;
   requireData(Array.isArray(r)&&r.length===4&&r.every(Number.isInteger) &&
     r[0]>=0&&r[1]>=0&&r[2]>0&&r[3]>0&&
     r[0]+r[2]<=c.sheetSize[0]&&r[1]+r[3]<=c.sheetSize[1], 'invalid frame rectangle: '+id+'.');
   if(trimmed){
    const offset=f.offset,b=f.alphaBounds;
    requireData(pair(offset,v=>Number.isInteger(v)&&v>=0)&&offset[0]+r[2]<=manifest.frameSize[0]&&offset[1]+r[3]<=manifest.frameSize[1],
     'invalid crop offset: '+id+'.');
    requireData((inferAlphaBounds&&b===undefined)||(Array.isArray(b)&&b.length===4&&b.every(Number.isInteger)&&b[2]>0&&b[3]>0&&
     b[0]>offset[0]&&b[1]>offset[1]&&b[0]+b[2]<offset[0]+r[2]&&b[1]+b[3]<offset[1]+r[3]),
     'invalid crop bounds or transparent guard: '+id+'.');
   }else requireData(r[2]===manifest.frameSize[0]&&r[3]===manifest.frameSize[1]&&f.offset===undefined,
    'invalid frame rectangle: '+id+'.');
  }
 }
 return manifest;
}

function clipNamed(manifest, id) {
 requireData(Object.hasOwn(manifest.clips,id), 'unknown clip '+id+'.');
 return manifest.clips[id];
}

// Time is elapsed seconds since this clip started. A one-shot holds its last frame.
export function sampleSpriteFrame(manifest, id, seconds) {
 const c=clipNamed(manifest,id);
 requireData(finite(seconds), 'elapsed time must be finite seconds.');
 let time=Math.max(seconds,0);
 if(c.loop) time%=c.duration;
 else time=Math.min(time,c.duration);
 let lo=0,hi=c.frames.length;
 while(lo+1<hi){
  const mid=(lo+hi)>>>1;
  if(c.frames[mid].time<=time)lo=mid;
  else hi=mid;
 }
 return c.frames[lo];
}

// imageOverrides can supply already-finished HTMLImageElement/Canvas/ImageBitmap atlases.
export async function loadSpriteSheet(url,{imageOverrides={}}={}) {
 const manifestURL=new URL(url,document.baseURI);
 const response=await fetch(manifestURL);
 if(!response.ok) throw new Error('MeshMint sprite: manifest request failed ('+response.status+').');
 const manifest=validateSpriteManifest(await response.json());
 const images=Object.create(null);
 await Promise.all(Object.entries(manifest.clips).map(async ([id,clip])=>{
  let image=Object.hasOwn(imageOverrides,id)?imageOverrides[id]:undefined;
  if(!image){
   image=new Image();
   image.src=new URL(clip.image,response.url||manifestURL).href;
   await image.decode();
  }
  const dimensions=[image.naturalWidth??image.width,image.naturalHeight??image.height];
  requireData(dimensions.every((v,i)=>v===clip.sheetSize[i]), 'atlas dimensions do not match the manifest: '+id+'.');
  images[id]=image;
 }));
 return {manifest,images};
}

// (x,y) is the projected world origin (typically the feet), not the frame corner.
export function drawSpriteFrame(ctx,sheet,id,seconds,x,y,{scale=1,flipX=false}={}) {
 requireData(finite(x)&&finite(y)&&finite(scale)&&scale>0,'expected finite position and positive scale.');
 const frame=sampleSpriteFrame(sheet.manifest,id,seconds),[sx,sy,w,h]=frame.rect;
 const [px,py]=sheet.manifest.pivot,image=sheet.images[id];
 const [ox,oy]=frame.offset??[0,0];
 const dx=(ox-px)*scale,dy=(oy-py)*scale;
 requireData(image,'missing atlas: '+id+'.');
 if(flipX){
  ctx.save();
  try{
   ctx.translate(x,y);ctx.scale(-1,1);
   ctx.drawImage(image,sx,sy,w,h,dx,dy,w*scale,h*scale);
  }finally{ctx.restore();}
 }else ctx.drawImage(image,sx,sy,w,h,x+dx,y+dy,w*scale,h*scale);
 return frame;
}
