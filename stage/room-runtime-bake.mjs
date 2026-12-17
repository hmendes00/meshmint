import {writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {encodePng} from '../atlas/png.mjs';

/** Trim transparent gutters in all phases together without moving registration. */
export async function writeRoomRuntime(plan,out){
 const {width,height,background,cameras,cameraLimits,layers}=plan;
 const dir=join(out,'runtime');await mkdir(dir);
 const records=[];
 for(const l of layers){
  const images=l.liveBitmaps??[l.bitmap],{width:w,height:h}=images[0],opacity=l.opacity;
  let x0=w,y0=h,x1=-1,y1=-1;
  for(const {rgba} of images)for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   if(rgba[(y*w+x)*4+3]*opacity<.5)continue;
   if(x<x0)x0=x;if(y<y0)y0=y;if(x>x1)x1=x;if(y>y1)y1=y;
  }
  // PNGs require both axes >=2. An empty phase has no bearing on other bounds.
  if(x1<0)x0=y0=0,x1=y1=1;
  if(x0===x1){if(x0>0)x0--;else x1++;}
  if(y0===y1){if(y0>0)y0--;else y1++;}
  const sw=x1-x0+1,sh=y1-y0+1,frames=[],hashes=[];
  const rgba=new Uint8Array(sw*sh*4);
  for(const [i,bmp] of images.entries()){
   for(let y=0;y<sh;y++){
    const src=((y+y0)*w+x0)*4;
    rgba.set(bmp.rgba.subarray(src,src+sw*4),y*sw*4);
   }
   for(let p=0;p<rgba.length;p+=4){
    const a=Math.round(rgba[p+3]*opacity);
    if(!a)rgba[p]=rgba[p+1]=rgba[p+2]=0;
    rgba[p+3]=a;
   }
   const file=l.id+(images.length>1?'-'+i:'')+'.png';
   const png=encodePng({width:sw,height:sh,rgba},{maxSide:8192,maxPixels:8_400_000});
   await writeFile(join(dir,file),png,{flag:'wx'});
   frames.push(file);hashes.push(createHash('sha256').update(png).digest('hex'));
  }
  records.push({id:l.id,role:l.role,image:frames[0],origin:[l.origin[0]+x0,l.origin[1]+y0],factor:l.factor,
   width:sw,height:sh,...(frames.length>1?{frames,fps:l.runtime.fps}:{}),sha256:hashes});
 }
 const m={format:'meshmint.room-runtime.v1',width,height,background:background??'transparent',cameras,
  ...(cameraLimits===undefined?{}:{cameraLimits}),layers:records};
 await writeFile(join(dir,'room-runtime.json'),JSON.stringify(m,null,2)+'\n',{flag:'wx'});
 return 'runtime/room-runtime.json';
}
