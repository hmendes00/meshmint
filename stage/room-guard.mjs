const round=x=>Math.round(x*1e6)/1e6;

/** Audit optical coverage of a painted plate, NOT hitboxes or collision.
 * Projected layers must be ordered back to front; their alpha already includes
 * placement, mask, opacity and clipping.
 */
export function auditRoomOcclusion(width,height,projected,cameraId){
 const reports=[],issues=[];
 const first=projected.findIndex(layer=>layer.protect!==undefined);
 if(first<0)return {reports,issues};
 // One viewport-sized plane, rather than accumulating a copy per target.
 const count=width*height,
  all=projected.some(layer=>layer.protect&&layer.protect.by!=='foreground')?new Float32Array(count):null,
  foreground=projected.some(layer=>layer.protect?.by==='foreground')?new Float32Array(count):null;
 for(let i=projected.length-1;i>=first;i--){
  const {id,role,rgba,protect}=projected[i];
  if(protect!==undefined){
   const {maxOcclusion,by='all-front'}=protect,front=by==='foreground'?foreground:all;
   const projection=projected[i].source??[0,0];
   const path='$room.cameras.'+cameraId+'.layers.'+id+'.protect';
   const what=by==='foreground'?'foreground layers':'front layers';
   const check=(rect,limit,region)=>{
    let source=0,hidden=0,minX=width,minY=height,maxX=-1,maxY=-1;
    const left=Math.max(0,rect[0]),top=Math.max(0,rect[1]),right=Math.min(width,rect[0]+rect[2]),bottom=Math.min(height,rect[1]+rect[3]);
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
     const j=y*width+x,p=j*4+3;
     if(rgba[p]===0)continue;
     const coverage=rgba[p]/255;
     source+=coverage;
     if(front[j]===0)continue;
     hidden+=coverage*front[j];
     minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
    }
    const ratio=source?hidden/source:null;
    // Allow Float32 rounding around a positive threshold. Zero protection
    // still rejects any genuine nonzero PNG alpha overlap.
    const over=ratio!==null&&ratio>limit*(1+2e-7);
    const hiddenBounds=maxX<0?null:[minX,minY,maxX-minX+1,maxY-minY+1];
    const record={status:!source?'not-visible':over?'over-budget':'pass',maxOcclusion:limit,
     occlusionFraction:ratio===null?null:round(ratio),coveredEquivalentPixels:round(source),
     visibleEquivalentPixels:round(source-hidden),hiddenEquivalentPixels:round(hidden),hiddenBounds};
    if(over){
     const percent=n=>n>0&&n<.000001?'<0.0001%':(100*n).toFixed(4).replace(/\.?0+$/,'')+'%';
     issues.push({code:region?'ROOM_OCCLUSION_REGION':'ROOM_OCCLUSION',path:path+(region?'.regions.'+region:''),
      message:`Camera "${cameraId}": ${what} hide ${percent(ratio)} of "${id}"${region?' region "'+region+'"':''} alpha coverage (maximum ${percent(limit)}).`,severity:'error'});
    }
    return record;
   };
   const row={layer:id,role,by,...check([0,0,width,height],maxOcclusion)};
   if(protect.regions)row.regions=protect.regions.map(({id,rect:[x,y,w,h],maxOcclusion:threshold})=>({
    id,sourceRect:[x,y,w,h],...check([x-projection[0],y-projection[1],w,h],threshold??maxOcclusion,id)
   }));
   if(protect.byLayer){
    // Frontmost contribution first; blocking alpha is not counted twice when
    // blockers overlap. Fractions use the full visible target as denominator.
    const hidden=new Float64Array(projected.length-i-1), eligible=[];
    for(let j=projected.length-1;j>i;j--)if(by!=='foreground'||projected[j].role==='foreground')eligible.push(j);
    let target=0;
    for(let p=3,j=0;j<count;j++,p+=4){
     if(rgba[p]===0)continue;
     let visible=rgba[p]/255;target+=visible;
     if(front[j]===0)continue;
     for(const k of eligible){
      const a=visible*projected[k].rgba[p]/255;
      hidden[k-i-1]+=a;
      visible-=a;
      if(visible<=0)break;
     }
    }
    row.blockers=eligible.map(k=>({layer:projected[k].id,hiddenEquivalentPixels:round(hidden[k-i-1]),occlusionFraction:target?round(hidden[k-i-1]/target):0}))
     .filter((r,n)=>hidden[eligible[n]-i-1]>0).sort((a,b)=>b.hiddenEquivalentPixels-a.hiddenEquivalentPixels);
   }
   reports.push(row);
  }
  if(i===first)break;
  for(const front of [all,role==='foreground'?foreground:null])if(front)
  for(let j=0,p=3;j<count;j++,p+=4){
   if(rgba[p]===0||front[j]===1)continue;
   front[j]+= (1-front[j])*(rgba[p]/255);
  }
 }
 return {reports:reports.reverse(),issues:issues.reverse()};
}
