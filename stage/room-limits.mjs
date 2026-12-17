// Source-space coverage checks use the same rounded camera translation as room rendering.
const issue=(path,message,detail={})=>({code:'ROOM_LIMITS',path,message,severity:'error',...detail});
const reject=(path,message)=>{throw Object.assign(new Error(message),{diagnostics:[issue(path,message)]});};
const strict=(v,p,keys)=>{
 if(!v||typeof v!=='object'||Array.isArray(v))reject(p,'Expected an object.');
 for(const k of Object.keys(v))if(!keys.includes(k))reject(p+'.'+k,'Unknown screen or travel setting.');
};
const point=(v,p)=>{
 if(!Array.isArray(v)||v.length!==2||v.some(x=>typeof x!=='number'||!Number.isFinite(x)||Math.abs(x)>100000))
  reject(p,'Expected a finite camera point [x,y] within [-100000,100000].');
 return v;
};
function coverFor(w,h,screen,path,required){
 if(screen===undefined)return required?[0,0,w,h]:null;
 strict(screen,path,['cover']);
 const v=screen.cover;
 if(!Array.isArray(v)||v.length!==4||!v.every(Number.isSafeInteger)||v[0]<0||v[1]<0||v[2]<1||v[3]<1||v[0]+v[2]>w||v[1]+v[3]>h)
  reject(path+'.cover','Use a positive viewport rectangle [x,y,width,height] within the frame.');
 return v;
}
function window(layer,lo,hi,cover){
 const [x,y,w,h]=cover;
 // Room prepares nonnegative factors. Math.round is monotone (even for negative
 // coordinates). Over a continuous rectangular range, each rounded integer
 // translation between extrema is attained, so the required source union
 // is exactly one rectangle, not merely the sum of named camera snapshots.
 const offset=(v,i)=>Math.round(v*(Array.isArray(layer.factor)?layer.factor[i]:layer.factor))-layer.origin[i];
 return [offset(lo[0],0)+x,offset(lo[1],1)+y,offset(hi[0],0)+x+w,offset(hi[1],1)+y+h];
}
function displayRect([x,y,r,b]){return [x||0,y||0,r-x,b-y];}
function measure(layer,[x,y,r,b]){
 const {width:w,height:h,rgba}=layer.bitmap;
 const edgePx={left:Math.max(0,-x),top:Math.max(0,-y),right:Math.max(0,r-w),bottom:Math.max(0,b-h)};
 const x0=Math.max(0,x),x1=Math.min(w,r),y0=Math.max(0,y),y1=Math.min(h,b);
 const available=Math.max(0,x1-x0)*Math.max(0,y1-y0),missingBoundsPixels=(r-x)*(b-y)-available;
 if(!available)return {edgePx,missingBoundsPixels,alphaPixels:0};
 let alphaPixels=0,firstAlpha;
 if(Math.round(layer.opacity*255)!==255){
  // A sub-opaque layer makes every in-bounds pixel fail, even at source alpha 255.
  const a=Math.round(rgba[(y0*w+x0)*4+3]*layer.opacity);
  const alphaRuns=[[x0,y0,x1-x0]], total=y1-y0;
  if(total>1)alphaRuns.push([x0,y1-1,x1-x0]);
  return {edgePx,missingBoundsPixels,alphaPixels:available,firstAlpha:{source:[x0,y0],alpha:a},
   alphaBounds:[x0,y0,x1-x0,y1-y0],alphaRuns,alphaRunCount:total};
 }
 let left=x1,right=x0,top=y1,bottom=y0,count=0,last;
 const alphaRuns=[];
 for(let v=y0;v<y1;v++){
  let run=-1;
  for(let u=x0,p=(v*w+x0)*4+3;u<=x1;u++,p+=4){
   const a=u<x1?Math.round(rgba[p]*layer.opacity):255;
   if(a!==255){
    alphaPixels++;
    if(run<0){run=u;firstAlpha??={source:[u,v],alpha:a};}
   }else if(run>=0){
    left=Math.min(left,run);right=Math.max(right,u);top=Math.min(top,v);bottom=v+1;
    last=[run,v,u-run];count++;
    if(alphaRuns.length<7)alphaRuns.push(last);
    run=-1;
   }
  }
 }
 if(count>7)alphaRuns.push(last);
 return {edgePx,missingBoundsPixels,alphaPixels,firstAlpha,
  ...(alphaPixels?{alphaBounds:[left,top,right-left,bottom-top],alphaRuns,alphaRunCount:count}:{})};
}
/** Guarantee opacity inside a layer's nominated viewport rectangle through a
 * continuous axis-aligned camera travel box, or only at named views without one. */
export function auditRoomLimits(width,height,cameras,layers,raw){
 const issues=[];
 let min,max;
 if(raw!==undefined){
  strict(raw,'$room.cameraLimits',['min','max']);
  min=point(raw.min,'$room.cameraLimits.min');max=point(raw.max,'$room.cameraLimits.max');
  if(min.some((v,i)=>v>max[i]))reject('$room.cameraLimits','Each maximum must be at least its corresponding minimum.');
  for(const c of cameras)if(c.at.some((v,i)=>v<min[i]||v>max[i]))
   issues.push(issue('$room.cameras.'+c.id+'.at',`Camera "${c.id}" is outside the declared travel bounds.`,{code:'ROOM_CAMERA_RANGE',camera:c.id,at:c.at}));
 }else if(!layers.some(l=>l.screen!==undefined))return {report:null,issues};
 const records=[];
 for(let i=0;i<layers.length;i++){
  const l=layers[i],p=l.path??'$room.layers.'+i;
  const cover=coverFor(width,height,l.screen,p+'.screen',l.requireCoverage);
  if(!cover||(!min&&l.screen===undefined))continue;
  const scopes=min?[{id:null,lo:min,hi:max}]:cameras.map(c=>({id:c.id,lo:c.at,hi:c.at}));
  const checks=scopes.map(({id,lo,hi})=>{
   const source=window(l,lo,hi,cover),m=measure(l,source);
   const record={...(id?{camera:id}:{}),sourceRect:displayRect(source),...m};
   if(m.missingBoundsPixels){
    const {left,top,right,bottom}=m.edgePx;
    record.paddingRepair={
     size:[l.bitmap.width+left+right,l.bitmap.height+top+bottom],
     origin:[l.origin[0]-left,l.origin[1]-top]
    };
    const detail=Object.entries(m.edgePx).filter(([,n])=>n>0).map(([side,n])=>`${side} ${n} px`).join(', ');
    issues.push(issue(p+(l.screen?'.screen.cover':'.requireCoverage'),
     `Layer "${l.id}" needs extra opaque art (${detail}) ${id?'at camera "'+id+'"':'across the allowed camera travel'}.`,
     {code:'ROOM_TRAVEL_COVERAGE',layer:l.id,...record}));
   }
   if(m.alphaPixels)issues.push(issue(p+(l.screen?'.screen.cover':'.requireCoverage'),
    `Layer "${l.id}" has ${m.alphaPixels} non-opaque source pixels ${id?'at camera "'+id+'"':'in its swept coverage'}; bounds [${m.alphaBounds}], ${m.alphaRunCount} row spans.`,
    {code:'ROOM_TRAVEL_ALPHA',layer:l.id,...record}));
   return record;
  });
  records.push({layer:l.id,cover,checks});
 }
 return {report:{mode:min?'continuous':'named-views',...(min?{min,max}:{}),layers:records},issues};
}
