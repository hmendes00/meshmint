// Continuous rectangular footprint audit for aligned 2x2 box mips + clamp/bilinear.
import {lstat,readFile,realpath} from 'node:fs/promises';
import {dirname,isAbsolute,relative,resolve,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {RecipeError} from '../dist/index.js';
import {decodePng} from './png.mjs';

const reject=(path,message)=>{throw new RecipeError([{code:'ATLAS_BLEED_INPUT',path,message,severity:'error'}]);};
const need=(pass,path,msg)=>{if(!pass)reject(path,msg);};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const tuple=(x,n,valid)=>Array.isArray(x)&&x.length===n&&x.every(valid);
const has=(x,k)=>Object.hasOwn(x,k);
const whole=Number.isSafeInteger;
const axes=['left','top','right','bottom'];
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const rect=(l,t,r,b)=>[l,t,r-l,b-t];
const ends=([x,y,w,h])=>[x,y,x+w,y+h];
const overlap=([x,y,r,b],[a,c,s,d])=>x<s&&a<r&&y<d&&c<b;
const contains=([x,y,r,b],[a,c,s,d])=>x<=a&&y<=c&&r>=s&&b>=d;
const finite=Number.isFinite;
const id=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(s);
function fields(x, allowed, path){
 need(object(x),path,'Use an object.');
 for(const key of Object.keys(x))need(allowed.includes(key),path+'.'+key,'Unknown field.');
}
async function file(filePath,max,path){
 try{
  const s=await lstat(filePath);
  need(s.isFile()&&s.size<=max,path,'Use a local regular file of at most '+max+' bytes.');
  const b=await readFile(filePath);
  need(b.length===s.size,path,'File size changed while reading.');return b;
 }catch(e){if(e.diagnostics)throw e;reject(path,'Unable to read file ('+(e.code??'IO')+').');}
}
async function json(filePath,path){
 const b=await file(filePath,1024*1024,path);
 try{return JSON.parse(b);}catch{reject(path,'Invalid JSON.');}
}
async function local(root,name,ext,p){
 need(typeof name==='string'&&name.length<=512&&name.toLowerCase().endsWith(ext)&&!isAbsolute(name)&&
 !/[\\:\u0000-\u001f]/.test(name)&&name.split('/').every(x=>x&&x!=='.'&&x!=='..'),p,'Use a local relative '+ext+' path.');
 const f=resolve(root,name);let actual;
 try{actual=await realpath(f);}catch(e){reject(p,'Unable to resolve file ('+(e.code??'IO')+').');}
 const rel=relative(root,actual);
 need(rel&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep),p,'Path escapes the settings folder.');
 return f;
}
const boundsFromSlot=(s,p)=>{
 need(object(s)&&['x','y','width','height'].every(k=>has(s,k)),p,'Missing slot rectangle.');
 return [s.x,s.y,s.width,s.height];
};
function inAtlas(r,w,h,p){
 need(tuple(r,4,whole)&&r[0]>=0&&r[1]>=0&&r[2]>0&&r[3]>0&&r[0]+r[2]<=w&&r[1]+r[3]<=h,p,'Use an integer [x,y,width,height] within the bitmap.');
 return ends(r);
}
function perAxis(lo,hi,step,limit){
 // At an exact texel center the neighboring sample's coefficient is zero.
 const n=limit/step;
 return [clamp(Math.floor(lo/step-.5),0,n-1)*step,(clamp(Math.ceil(hi/step-.5),0,n-1)+1)*step];
}
function footprint([l,t,r,b],w,h,step){
 const [x0,x1]=perAxis(l,r,step,w),[y0,y1]=perAxis(t,b,step,h);
 return [x0,y0,x1,y1];
}
function filterTaps(u,s,limit){
 const z=u/s-.5,i=Math.floor(z),lerp=z-i,n=limit/s;
 return [[clamp(i,0,n-1)*s,1-lerp],[clamp(i+1,0,n-1)*s,lerp]];
}
function witness([l,t,r,b],owner,w,h,step){
 let best={at:[l,t],outsideWeight:0,taps:[]};
 for(const x of [l,r])for(const y of [t,b]){
  const byBlock=new Map();
  for(const [u,wx] of filterTaps(x,step,w))for(const [v,wy] of filterTaps(y,step,h)){
   const weight=wx*wy;
   if(!weight)continue;
   const key=u+','+v;
   const block=byBlock.get(key);
   if(block){block.weight+=weight;continue;}
   const nx=Math.max(0,Math.min(owner[2],u+step)-Math.max(owner[0],u));
   const ny=Math.max(0,Math.min(owner[3],v+step)-Math.max(owner[1],v));
   byBlock.set(key,{block:[u,v,step,step],weight,outsideFraction:1-nx*ny/(step*step)});
  }
  const taps=[...byBlock.values()],outsideWeight=taps.reduce((sum,b)=>sum+b.weight*b.outsideFraction,0);
  if(outsideWeight>best.outsideWeight)best={at:[x,y],outsideWeight,taps};
 }
 return best;
}
function edgeCopy({width,rgba},content,owner){
 const [x,y,r,b]=content,[l,t,w,h]=owner;
 let checked=0,changed=0,first;
 for(let j=t;j<h;j++)for(let i=l;i<w;i++){
  if(i>=x&&i<r&&j>=y&&j<b)continue;
  const a=(j*width+i)*4,sx=clamp(i,x,r-1),sy=clamp(j,y,b-1),p=(sy*width+sx)*4;
  checked++;
  if(rgba[a]===rgba[p]&&rgba[a+1]===rgba[p+1]&&rgba[a+2]===rgba[p+2]&&rgba[a+3]===rgba[p+3])continue;
  changed++;
  if(!first)first={at:[i,j],source:[sx,sy],expected:Array.from(rgba.slice(p,p+4)),actual:Array.from(rgba.slice(a,a+4))};
 }
 return{checked,changed,...(first?{first}:{})};
}
/**
 * Proves footprint containment for the declared UV domains, not that the
 * renderer's UVs/sampler/mips actually match the declaration.
 */
export async function auditAtlasBleed(configPath){
 const raw=await json(configPath,'$atlasBleed');
 fields(raw,['image','maxLevel','tiles','report'],'$atlasBleed');
 const max=raw.maxLevel;
 need(whole(max)&&max>=0&&max<=12,'$atlasBleed.maxLevel','Declare a maximum mip level from 0 to 12.');
 need(has(raw,'tiles')!==has(raw,'report'),'$atlasBleed','Supply either manual tiles or a MeshMint atlas report.');
 const root=await realpath(dirname(resolve(configPath)));
 const bytes=await file(await local(root,raw.image,'.png','$atlasBleed.image'),16*1024*1024,'$atlasBleed.image');
 let image;
 try{
  // A changing atlas is outside the declared static sampler model.
  for(let off=8;off+12<=bytes.length;){
   const len=bytes.readUInt32BE(off),name=bytes.toString('ascii',off+4,off+8);
   need(!['acTL','fcTL','fdAT'].includes(name),'$atlasBleed.image','Use a static PNG, not APNG.');
   off+=len+12;
  }
  image=decodePng(bytes);
 }catch(e){if(e.diagnostics)throw e;reject('$atlasBleed.image',e.message);}
 const {width:w,height:h}=image,div=2**max;
 need(w%div===0&&h%div===0,'$atlasBleed.maxLevel','Both bitmap sides must be divisible by 2^maxLevel for an aligned complete box chain.');
 let tiles=raw.tiles;
 if(has(raw,'report')){
  const m=await json(await local(root,raw.report,'.json','$atlasBleed.report'),'$atlasBleed.report');
  need(object(m)&&Array.isArray(m.slots)&&m.width===w&&m.height===h,'$atlasBleed.report','Report slots or dimensions do not match the bitmap.');
  need(m.slots.length>=1&&m.slots.length<=128,'$atlasBleed.report.slots','Report must have 1–128 atlas slots.');
  tiles=m.slots.map((s,i)=>{
   const p='$atlasBleed.report.slots.'+i;
   need(object(s)&&tuple(s.uv,4,v=>finite(v)&&v>=0&&v<=1),p+'.uv','Use a normalized UV rectangle from the atlas report.');
   return{id:s.tile,owned:boundsFromSlot(s.padded,p+'.padded'),content:boundsFromSlot(s.pixels,p+'.pixels'),sample:s.uv.map((x,j)=>x*(j%2?h:w))};
  });
 }
 need(Array.isArray(tiles)&&tiles.length>=1&&tiles.length<=128,'$atlasBleed.tiles','Declare 1–128 owned tiles.');
 const seen=new Map(),failures=[];
 const result=tiles.map((t,i)=>{
  const p='$atlasBleed.tiles.'+i;
  fields(t,['id','owned','content','sample'],p);
  need(id(t.id)&&!seen.has(t.id),p+'.id','Use a unique tile ID.');
  const own=inAtlas(t.owned,w,h,p+'.owned');
  for(const [other,a] of seen)need(!overlap(a,own),p+'.owned','Ownership overlaps tile '+other+'.');
  seen.set(t.id,own);
  const s=t.sample;
  need(tuple(s,4,finite)&&s[0]<=s[2]&&s[1]<=s[3]&&contains(own,s),p+'.sample','Use a closed [left,top,right,bottom] domain inside the owned rect.');
  let gutters;
  if(has(t,'content')){
   const c=inAtlas(t.content,w,h,p+'.content');
   need(contains(own,c)&&contains(c,s),p+'.content','Content must be inside ownership and contain the sample domain.');
   gutters=edgeCopy(image,c,own);
   if(gutters.changed)failures.push({code:'ATLAS_GUTTER_CONTENT',tile:t.id,changedPixels:gutters.changed,first:gutters.first});
  }
  const levels=[];
  for(let level=0;level<=max;level++){
   const step=2**level,f=footprint(s,w,h,step),safe=contains(own,f);
   levels.push({level,safe,footprint:rect(...f)});
   if(!safe){
    const outside=Object.fromEntries(axes.map((k,j)=>[k,Math.max(0,j<2?own[j]-f[j]:f[j]-own[j])]));
    failures.push({code:'ATLAS_MIP_FOOTPRINT',tile:t.id,level,footprint:rect(...f),outside,
      witness:witness(s,own,w,h,step)});
   }
  }
  return{id:t.id,sample:s,owned:t.owned,...(gutters?{gutters}:{}),levels};
 });
 const firstMip=failures.filter(f=>f.code==='ATLAS_MIP_FOOTPRINT').reduce((min,f)=>Math.min(min,f.level),Infinity);
 return{ok:failures.length===0,pass:failures.length===0,format:'meshmint.atlas-bleed.v1',
   scope:'declared rectangular UVs; aligned box mips + clamp-to-edge bilinear; both levels for trilinear; not anisotropic or engine-specific',
   image:{width:w,height:h,sha256:createHash('sha256').update(bytes).digest('hex')},maxLevel:max,
   firstUnsafeMip:finite(firstMip)?firstMip:null,tiles:result,failures};
}
