// Verify logical sprite samples and timeline against decoded, actually packaged PNGs.
import {lstat,readFile,realpath} from 'node:fs/promises';
import {dirname,isAbsolute,relative,resolve,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {RecipeError} from '../dist/index.js';
import {decodePng} from '../atlas/png.mjs';
import {spritePreflight} from './preflight.mjs';

const fail=(code,path,message,details)=>{throw new RecipeError([{code,path,message,severity:'error',...details}]);};
const need=(ok,p,msg)=>{if(!ok)fail('SPRITE_PACK_FORMAT',p,msg);};
const eq=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((n,i)=>n===b[i]);
const tuple=(x,n,pred)=>Array.isArray(x)&&x.length===n&&x.every(pred);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k);
const strict=(x,keys,p)=>{need(object(x),p,'Use an object.');for(const k of Object.keys(x))need(keys.includes(k),p+'.'+k,'Unknown field.');};
const finite=Number.isFinite, whole=Number.isSafeInteger;
const hash=b=>createHash('sha256').update(b).digest('hex');
const maxDecoded=64*1024*1024, maxEncoded=64*1024*1024, maxWork=128*1024*1024;
const safePath=x=>typeof x==='string'&&x.length<=255&&/\.png$/i.test(x)&&
 !isAbsolute(x)&&!/[\\:\u0000-\u001f]/.test(x)&&x.split('/').every(c=>c!=='.'&&c!=='..'&&c.length);
async function contents(path,max,p){
 try{
  const st=await lstat(path);need(st.isFile()&&st.size<=max,p,'Expected a local regular file at most '+max+' bytes.');
  const b=await readFile(path);need(b.length===st.size,p,'File size changed during audit.');return{b,identity:st.dev+':'+st.ino};
 }catch(e){if(e.diagnostics)throw e;fail('SPRITE_PACK_FORMAT',p,'Could not read file ('+(e.code??'IO')+').');}
}
async function loadPack(file){
 const {b}=await contents(file,2*1024*1024,'$pack');
 let p;
 try{p=JSON.parse(b);}catch{fail('SPRITE_PACK_FORMAT','$pack','Invalid JSON.');}
 strict(p,['format','frameSize','pivot','textures','clips'],'$pack');
 need(p.format==='meshmint.sprite-pack.v1','$pack.format','Use meshmint.sprite-pack.v1.');
 need(tuple(p.frameSize,2,x=>whole(x)&&x>=64&&x<=512),'$pack.frameSize','Use 64–512 px logical frame dimensions.');
 if(own(p,'pivot'))validPivot(p.pivot,p.frameSize,'$pack.pivot');
 need(Array.isArray(p.textures)&&p.textures.length>=1&&p.textures.length<=32&&new Set(p.textures).size===p.textures.length,'$pack.textures','List 1–32 unique local PNG textures.');
 need(object(p.clips)&&Object.keys(p.clips).length>=1&&Object.keys(p.clips).length<=24,'$pack.clips','List 1–24 named clips.');
 const dir=await realpath(dirname(resolve(file))), textures=new Map(), identities=new Set();
 let encoded=0,decoded=0;
 for(let i=0;i<p.textures.length;i++){
  const n=p.textures[i],k='$pack.textures.'+i;
  need(safePath(n),k,'Use a local relative static PNG path (no WebP).');
  const f=resolve(dir,n);
  let real;
  try{real=await realpath(f);}catch(e){fail('SPRITE_PACK_FORMAT',k,'Cannot resolve texture ('+(e.code??'IO')+').');}
  const rel=relative(dir,real);
  need(rel&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep),k,'Texture path escapes the pack.');
  const {b:data,identity}=await contents(f,Math.min(24*1024*1024,maxEncoded-encoded),k);
  need(!identities.has(identity),k,'Texture aliases are not supported; reference one path.');identities.add(identity);
  let im;
  try{
   // Bound memory before inflating the next texture, and exclude APNG animation.
   for(let off=8;off+12<=data.length;){
    const len=data.readUInt32BE(off),id=data.toString('ascii',off+4,off+8);
    need(!['acTL','fcTL','fdAT'].includes(id),k,'Animated PNG is not supported.');
    off+=len+12;
   }
   im=decodePng(data,{maxSide:4096,maxPixels:Math.min(8_388_608,Math.floor((maxDecoded-decoded)/4))});
  }catch(e){if(e.diagnostics)throw e;fail('SPRITE_PACK_FORMAT',k,e.message);}
  textures.set(n,{...im,file:n,bytes:data.length,sha256:hash(data)});
  encoded+=data.length;decoded+=im.rgba.length;
 }
 return{pack:p,textures,encoded,decoded,manifestSha256:hash(b)};
}
function validPivot(pivot,sz,p){
 need(tuple(pivot,2,finite)&&pivot.every((v,i)=>v>=0&&v<=sz[i]),p,'Use a finite pivot in the unrotated logical frame.');
}
function timeMatch(actual,expected,p,details,unit='seconds'){
 if(actual!==expected)fail('SPRITE_PACK_TIMELINE',p,'Expected '+expected+' '+unit+', got '+String(actual)+'.',details);
}
function compareCues(c,d,path,clip){
 const a=c.events??[],b=own(d,'events')?d.events:[];
 if(!Array.isArray(b)||b.length!==a.length)fail('SPRITE_PACK_CUE',path,'Expected '+a.length+' ordered cue(s).',{clip});
 for(let i=0;i<a.length;i++){
  const p=path+'.'+i,e=b[i];
  strict(e,['name','time','frame'],p);
  const f=a[i],idx=c.frames.findLastIndex(fr=>Math.round(fr.time*1e8)<=Math.round(f.time*1e8));
  if(f.name!==e.name||f.time!==e.time||(own(e,'frame')&&e.frame!==idx))
   fail('SPRITE_PACK_CUE',p,'Cue name, order, time or active frame changed.',{clip,cue:i,expected:{name:f.name,time:f.time,frame:idx},actual:e});
 }
 return a.length;
}
function comparePose(clip,i,f,im,g,atlas,path){
 const rgbaA=im.rgba,rgbaB=atlas.rgba;
 const [sx,sy,sw,sh]=f.rect,[ox,oy]=f.offset??[0,0];
 const [tx,ty,tw,th]=g.rect,[dx,dy]=g.offset;
 const r=g.rotate===90,w=r?th:tw,h=r?tw:th;
 const [l,t,bw,bh]=f.alphaBounds;
 let changed=0,first,minX=Infinity,minY=Infinity,maxX=-1,maxY=-1;
 // Preflight proved that all nonzero source alpha lies inside alphaBounds;
 // candidate may have extra pixels anywhere in its declared crop.
 const x0=Math.min(l,dx),y0=Math.min(t,dy),x1=Math.max(l+bw,dx+w),y1=Math.max(t+bh,dy+h);
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
  const a=x>=l&&x<l+bw&&y>=t&&y<t+bh?((sy+y-oy)*im.width+sx+x-ox)*4:-4;
  const xx=x-dx,yy=y-dy;
  const b=xx>=0&&xx<w&&yy>=0&&yy<h?
   (r?(ty+xx)*atlas.width+tx+(h-1-yy):(ty+yy)*atlas.width+tx+xx)*4:-4;
  const aa=rgbaA[a+3]??0,ab=rgbaB[b+3]??0;
  if(aa===ab&&(!aa||(rgbaA[a]===rgbaB[b]&&rgbaA[a+1]===rgbaB[b+1]&&rgbaA[a+2]===rgbaB[b+2])))continue;
  changed++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
  if(!first)first={x,y,expected:aa?Array.from(rgbaA.slice(a,a+4)):[0,0,0,0],actual:ab?Array.from(rgbaB.slice(b,b+4)):[0,0,0,0]};
 }
 if(changed)fail('SPRITE_PACK_PIXELS',path,'Clip '+clip+' frame '+i+' ('+f.time+' s) differs at '+changed+' logical pixels; first at ['+first.x+', '+first.y+'].',
  {clip,frame:i,time:f.time,changedPixels:changed,changedBounds:[minX,minY,maxX-minX+1,maxY-minY+1],first});
}
export async function checkSpriteEquivalence(sourceAtlasDirectory,shippedManifestJsonPath){
 const {pack,textures,encoded,decoded,manifestSha256}=await loadPack(shippedManifestJsonPath);
 let source,frames=0,cues=0,rotatedFrames=0,work=0;
 const slots=new Set(),used=new Set(),verified=Object.create(null);
 await spritePreflight(sourceAtlasDirectory,undefined,{
  manifest(m){
   source=m;
   if(!eq(m.frameSize,pack.frameSize))fail('SPRITE_PACK_LAYOUT','$pack.frameSize','Logical frame size differs.',{expected:m.frameSize,actual:pack.frameSize});
   const actual=Object.keys(pack.clips).sort(),expected=Object.keys(m.clips).sort();
   if(!eq(expected,actual))fail('SPRITE_PACK_CLIPS','$pack.clips','Clip names differ.',{expected,actual});
   for(const [id,c] of Object.entries(m.clips)){
    const d=pack.clips[id],p='$pack.clips.'+id;
    strict(d,['duration','loop','events','frames'],p);
    timeMatch(d.duration,c.duration,p+'.duration',{clip:id});
    if(d.loop!==c.loop||!Array.isArray(d.frames)||d.frames.length!==c.frames.length)
     fail('SPRITE_PACK_TIMELINE',p,'Loop flag or frame count changed.',{clip:id,expected:{loop:c.loop,frames:c.frames.length}});
    cues+=compareCues(c,d,p+'.events',id);
    for(let i=0;i<c.frames.length;i++){
     const f=c.frames[i],g=d.frames[i],k=p+'.frames.'+i;
     strict(g,['time','texture','rect','offset','rotate','pivot'],k);
     timeMatch(g.time,f.time,k+'.time',{clip:id,frame:i});
     const pivot=own(g,'pivot')?g.pivot:pack.pivot;
     validPivot(pivot,m.frameSize,k+'.pivot');
     if(!eq(pivot,m.pivot))fail('SPRITE_PACK_PIVOT',k+'.pivot','Logical pivot changed.',{clip:id,frame:i,time:f.time,expected:m.pivot,actual:pivot});
     const texture=textures.get(g.texture);
     need(texture,k+'.texture','Name a declared texture.');
     need(tuple(g.rect,4,whole),k+'.rect','Use [x,y,width,height] in the actual texture.');
     const [x,y,w,h]=g.rect;
     need(x>=0&&y>=0&&w>0&&h>0&&x+w<=texture.width&&y+h<=texture.height,k+'.rect','Rectangle falls outside its actual texture.');
     need(!own(g,'rotate')||g.rotate===0||g.rotate===90,k+'.rotate','Use 0 or 90 (clockwise stored pixels).');
     const r=g.rotate===90;
     need(tuple(g.offset,2,whole)&&g.offset.every((v,j)=>v>=0&&v+(j?(r?w:h):(r?h:w))<=m.frameSize[j]),
      k+'.offset','Unrotated crop falls outside its logical frame.');
     rotatedFrames+=+r;
     frames++;work+=m.frameSize[0]*m.frameSize[1];
     need(work<=maxWork,k,'Logical comparison work exceeds the 128 Mi-pixel limit.');
     slots.add(JSON.stringify([g.texture,...g.rect]));used.add(g.texture);
    }
   }
   need(used.size===textures.size,'$pack.textures','Every listed texture must be referenced by the checked clips.');
  },
  atlas(id,im){
   const c=source.clips[id],d=pack.clips[id],p='$pack.clips.'+id;
   c.frames.forEach((f,i)=>{const g=d.frames[i];comparePose(id,i,f,im,g,textures.get(g.texture),p+'.frames.'+i);});
   verified[id]={frames:c.frames.length,cues:c.events?.length??0};
  }
 });
 return{ok:true,format:'meshmint.sprite-equivalence.v1',scope:'visible RGBA8 samples and declared timeline, not runtime filtering or placement code',
  frameSize:source.frameSize,pivot:source.pivot,frames,cues,rotatedFrames,uniquePackedRects:slots.size,reusedFrames:frames-slots.size,
  ship:{bytes:encoded,decodedRGBABytes:decoded,manifestSha256,textures:[...textures.values()].map(({rgba,...im})=>im)},clips:verified};
}
