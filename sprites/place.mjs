import {lstat,readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {RecipeError} from '../dist/compile.js';
import {encodePng} from '../atlas/png.mjs';
import {sampleSpriteFrame} from './player.mjs';
import {spritePreflight} from './preflight.mjs';

const reject=(path,message)=>{throw new RecipeError([{code:'SPRITE_PLACE',path,message,severity:'error'}]);};
const num=(v,min,max,p)=>typeof v==='number'&&v>=min&&v<=max?v:reject(p,`Expected a number from ${min} to ${max}.`);
const int=(v,min,max,p)=>Number.isInteger(v)?num(v,min,max,p):reject(p,'Expected a whole number.');
function keys(o,valid,p){
 if(!o||typeof o!=='object'||Array.isArray(o))reject(p,'Expected an object.');
 for(const k of Object.keys(o))if(!valid.includes(k))reject(p+'.'+k,'Unknown place setting.');
}
const signedArea=(a,b,j)=>Math.max(0,Math.min(b,j+1)-Math.max(a,j));
const snap=x=>Math.abs(x-Math.round(x))<1e-9?Math.round(x):x;
const round=n=>Math.round(n*1e6)/1e6;
function over(out,q,a,r,g,b){
 const prior=out[q+3]/255,keep=prior*(1-a),total=a+keep;
 out[q]=Math.round((r*a+out[q]*keep)/total);
 out[q+1]=Math.round((g*a+out[q+1]*keep)/total);
 out[q+2]=Math.round((b*a+out[q+2]*keep)/total);
 out[q+3]=Math.round(total*255);
}
function toAxes(first,last,invert,sourceLength,filter){
 // Exact box resampling in premultiplied space: distant sprites keep thin
 // features without sampling the neighboring packed cell.
 const rows=[];
 for(let j=first;j<last;j++){
  const a=invert(j),b=invert(j+1);
  if(filter==='nearest'){
   const center=Math.floor(snap((a+b)/2));
   rows.push(center>=0&&center<sourceLength?[[center,1]]:[]);
   continue;
  }
  const lo=snap(Math.min(a,b)),hi=snap(Math.max(a,b)),weights=[];
  for(let x=Math.max(0,Math.floor(lo));x<Math.min(sourceLength,Math.ceil(hi));x++){
   const fraction=signedArea(lo,hi,x)/(hi-lo);
   if(fraction)weights.push([x,fraction]);
  }
  rows.push(weights);
 }
 return rows;
}
export async function spritePlaceCommand(directory,path,out){
 const p='$place',meta=await lstat(path);
 if(!meta.isFile()||meta.size>65536)reject(p,'Use a local JSON file up to 64 KiB.');
 let plan;
 try{plan=JSON.parse(await readFile(path,'utf8'));}catch{reject(p,'Could not read valid placement JSON.');}
 keys(plan,['width','height','placements'],p);
 const w=int(plan.width,2,4096,p+'.width'),h=int(plan.height,2,4096,p+'.height');
 if(w*h>8_400_000)reject(p,'Placement plate area exceeds 8.4 million pixels.');
 if(!Array.isArray(plan.placements)||!plan.placements.length||plan.placements.length>32)
  reject(p+'.placements','Provide 1–32 ordered placements.');
 let outRGBA,loads=0;const placed=[],declared=new Set();
 await spritePreflight(directory,undefined,{
  manifest(m){
   for(let i=0;i<plan.placements.length;i++){
    const v=plan.placements[i],pp=p+'.placements.'+i;
    keys(v,['id','clip','frame','time','at','scale','flipX','filter','allowCrop'],pp);
    if(typeof v.id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(v.id)||declared.has(v.id))reject(pp+'.id','Choose a unique, short placement ID.');
    declared.add(v.id);
    if(typeof v.clip!=='string'||!Object.hasOwn(m.clips,v.clip))reject(pp+'.clip','Choose a clip from the atlas: '+Object.keys(m.clips).join(', ')+'.');
    if(v.frame!==undefined&&v.time!==undefined)reject(pp,'Use either frame or time, not both.');
    const c=m.clips[v.clip];
    const f=v.frame!==undefined?c.frames[int(v.frame,0,c.frames.length-1,pp+'.frame')]
     :sampleSpriteFrame(m,v.clip,num(v.time??0,0,86400,pp+'.time'));
    if(!Array.isArray(v.at)||v.at.length!==2)reject(pp+'.at','Give the projected scene pivot [x,y].');
    const [atX,atY]=v.at.map((n,j)=>num(n,-8192,8192,pp+'.at.'+j));
    const scale=num(v.scale??1,.125,8,pp+'.scale'),filter=v.filter??'box';
    if(filter!=='box'&&filter!=='nearest')reject(pp+'.filter','Use box or nearest.');
    for(const k of ['flipX','allowCrop'])if(v[k]!==undefined&&typeof v[k]!=='boolean')reject(pp+'.'+k,'Expected a Boolean.');
    const [sx,sy,sw,sh]=f.rect,[ox,oy]=f.offset??[0,0],dir=v.flipX?-1:1;
    const gx=atX+dir*scale*(ox-m.pivot[0]),gy=atY+scale*(oy-m.pivot[1]);
    const b=[Math.floor(snap(Math.min(gx,gx+dir*scale*sw))),Math.floor(snap(gy)),
     Math.ceil(snap(Math.max(gx,gx+dir*scale*sw))),Math.ceil(snap(gy+scale*sh))];
    loads+=(b[2]-b[0])*(b[3]-b[1])*Math.ceil(1/scale+1)**2;
    if(loads>32_000_000)reject(pp,'Placement exceeds the pixel work budget. Reduce scale or split the plate.');
    placed.push({...v,atX,atY,scale,filter,gx,gy,dir,b,sx,sy,sw,sh,frame:c.frames.indexOf(f),time:f.time,pp});
   }
   outRGBA=new Uint8Array(w*h*4);
  },
  atlas(id,img){
   for(const s of placed)if(s.clip===id){
    // SpritePreflight retains at most one decoded sheet; keep only the source
    // rects requested by placements and preserve their configured order.
    const data=new Uint8Array(s.sw*s.sh*4);
    for(let y=0;y<s.sh;y++){
     const q=((s.sy+y)*img.width+s.sx)*4;
     data.set(img.rgba.subarray(q,q+s.sw*4),y*s.sw*4);
    }
    s.pixels=data;
   }
  }
 });
 const reports=[];
 for(const s of placed){
  const {gx,gy,dir,b,scale,sw,sh,filter,pixels,pp}=s;
  const xs=toAxes(b[0],b[2],x=>(x-gx)*dir/scale,sw,filter);
  const ys=toAxes(b[1],b[3],y=>(y-gy)/scale,sh,filter);
  let l=w,t=h,r=-1,bot=-1,croppedPixels=0;
  for(let i=0;i<ys.length;i++)for(let j=0;j<xs.length;j++){
   let a=0,red=0,green=0,blue=0;
   for(const [iy,wy] of ys[i])for(const [ix,wx] of xs[j]){
    const k=(iy*sw+ix)*4,alpha=pixels[k+3]/255*wy*wx;
    a+=alpha;red+=pixels[k]*alpha;green+=pixels[k+1]*alpha;blue+=pixels[k+2]*alpha;
   }
   if(a*255<.5)continue;
   const x=b[0]+j,y=b[1]+i;
   if(x<0||x>=w||y<0||y>=h){croppedPixels++;continue;}
   over(outRGBA,(y*w+x)*4,a,red/a,green/a,blue/a);
   l=Math.min(x,l);t=Math.min(y,t);r=Math.max(x,r);bot=Math.max(y,bot);
  }
  if(croppedPixels&&!s.allowCrop)reject(pp+'.at',`Placement "${s.id}" loses ${croppedPixels} visible scene pixels at this anchor. Move it inside or explicitly set allowCrop.`);
  if(r<l)reject(pp+'.at',`Placement "${s.id}" has no visible pixels in the output.`);
  reports.push({id:s.id,clip:s.clip,frame:s.frame,time:s.time,pivot:[s.atX,s.atY],scale:round(scale),
   flipX:s.dir===-1,pixelBounds:[l,t,r-l+1,bot-t+1],croppedPixels});
 }
 const report={ok:true,format:'meshmint.sprite-place.v1',size:[w,h],placements:reports};
 await mkdir(out);
 await writeFile(join(out,'placed.png'),encodePng({width:w,height:h,rgba:outRGBA}),{flag:'wx'});
 await writeFile(join(out,'placement-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 return report;
}
