// Group members provide actual registered alpha after masks and opacity. No
// opaque clear color, NPC, or foreground can silently fill a nominated hole.
const issue=(path,message,detail={})=>({code:'ROOM_GROUP_COVERAGE',path,message,severity:'error',...detail});
const fail=(path,message)=>{throw Object.assign(new Error(message),{diagnostics:[issue(path,message)]});};
const factor=(l,i)=>Array.isArray(l.factor)?l.factor[i]:l.factor;
const offset=(l,i,v)=>Math.round(v*factor(l,i))-l.origin[i];

function coverageStates(lo,hi,axis,layers,path){
 const events=new Set([lo]);
 for(const l of layers){
  const f=factor(l,axis),start=Math.round(lo*f),end=Math.round(hi*f);
  if(end-start>8192)fail(path,'Combined coverage has too many camera translations; split the travel box.');
  for(let n=start+1;n<=end;n++){
   // First representable camera value at which the renderer's rounded
   // translation reaches this bin. Ties and negative coordinates follow JS.
   let a=lo,b=hi;
   for(let k=0;k<128;k++){
    const m=a+(b-a)/2;if(m===a||m===b)break;
    if(Math.round(m*f)>=n)b=m;else a=m;
   }
   events.add(b);
  }
 }
 return [...events].sort((a,b)=>a-b);
}

export function auditGroupedCoverage(width,height,cameras,layers,range){
 const records=[],issues=[],cache=new Map(),byId=new Map(layers.map(l=>[l.id,l]));
 let inspected=0,spans=0,rasterWork=0;
 const rowPool=new Map(),rowIds=new WeakMap(),empty=new Int32Array();rowIds.set(empty,0);rowPool.set('',empty);
 function rows(layer,path){
  if(cache.has(layer))return cache.get(layer);
  const {width:w,height:h,rgba}=layer.bitmap,result=new Array(h);
  rasterWork+=w*h;
  if(rasterWork>64_000_000)fail(path,'Combined coverage exceeds the 64 million source-pixel audit budget.');
  for(let y=0;y<h;y++){
   const pairs=[];
   if(Math.round(layer.opacity*255)===255){
    for(let x=0;x<w;){
     if(rgba[(y*w+x)*4+3]!==255){x++;continue;}
     const left=x++;
     while(x<w&&rgba[(y*w+x)*4+3]===255)x++;
     if(++spans>1_000_000)fail(path,'Combined coverage exceeds the opaque-span budget. Use simpler registration masks.');
     pairs.push(left,x);
    }
   }
   const key=pairs.join(',');
   let shared=rowPool.get(key);
   if(!shared){shared=Int32Array.from(pairs);rowIds.set(shared,rowPool.size);rowPool.set(key,shared);}
   result[y]=shared;
  }
  cache.set(layer,result);return result;
 }
 for(const l of layers){
  if(typeof l.requireCoverage!=='object')continue;
  const path=l.path+'.requireCoverage',withIds=l.requireCoverage.with;
  const cover=l.screen?.cover??[0,0,width,height];
  if(l.screen!==undefined&&(!l.screen||typeof l.screen!=='object'||Array.isArray(l.screen)||Object.keys(l.screen).some(k=>k!=='cover')||
     !Array.isArray(l.screen.cover)||l.screen.cover.length!==4))fail(l.path+'.screen','Use screen.cover: [x,y,width,height].');
  if(!cover.every(Number.isSafeInteger)||cover[0]<0||cover[1]<0||cover[2]<1||cover[3]<1||
      cover[0]+cover[2]>width||cover[1]+cover[3]>height)fail(l.path+'.screen.cover','Use a positive viewport rectangle within the frame.');
  let group=[l,...withIds.map(id=>byId.get(id)??fail(path+'.with','Unknown coverage layer: '+id+'.'))];
  if(new Set(group).size!==group.length)fail(path+'.with','List distinct companion layers, not the target itself.');
  if(group.some(e=>!['background','scenery','play'].includes(e.role)))fail(path+'.with','Use stable background, scenery, or play layers; actor and foreground plates are excluded.');
  const [x,y,w,h]=cover,right=x+w,stopY=y+h;
  group=group.map(source=>({source,rows:rows(source,path)}));
  const budget=()=>fail(path,'Combined camera coverage exceeds its work budget. Reduce the protected rectangle or split the travel box.');
  const signatureCache=new Map();
  // Intern the actual opaque row patterns. A wall, flat sky, or deck frequently
  // repeats the same rows. Combine identical rows per vertical camera state,
  // retaining the first row for the original row-major diagnostic.
  const patterns=(at)=>{
   const vertical=group.map(({source,rows})=>({dy:offset(source,1,at),rows}));
   const counts=new Map();
   for(let row=y;row<stopY;row++){
    inspected+=vertical.length;if(inspected>45_000_000)budget();
    const runs=vertical.map(({rows,dy})=>rows[row+dy]??empty);
    const key=runs.map(r=>rowIds.get(r)).join(',');
    let signature=signatureCache.get(key);
    if(!signature){
     signature={runs,results:new Map()};
     if(signatureCache.size<8192)signatureCache.set(key,signature);
    }
    const count=counts.get(key);
    if(count){count.n++;count.lastRow=row;}
    else counts.set(key,{signature,row,lastRow:row,n:1});
   }
   return counts.values();
  };
  let cachedResults=0;
  const measure=(pats,sources,key)=>{
   let missingPixels=0,first,minX=right,maxX=x,lastY=-1;
   for(const {signature,row,lastRow,n} of pats){
    if(++inspected>45_000_000)budget();
    let gap=signature.results.get(key);
    if(!gap){
     let missing=0,firstX,lastX,end=x;
     function miss(left,after){if(after>left){missing+=after-left;firstX??=left;lastX=after-1;}}
     const intervals=[];
     for(const [layer,list] of signature.runs.entries()){
      const dx=sources[layer];
      inspected+=1+list.length;if(inspected>45_000_000)budget();
      if(!list.length)continue;
      // A single full span proves coverage, without inspecting other plates.
      if(list.length===2&&list[0]-dx<=x&&list[1]-dx>=right){end=right;break;}
      let a=0,b=list.length/2;
      while(a<b){const m=(a+b)>>>1;if(list[2*m+1]-dx<=x)a=m+1;else b=m;}
      for(let i=a*2;i<list.length&&list[i]-dx<right;i+=2)
       intervals.push([Math.max(x,list[i]-dx),Math.min(right,list[i+1]-dx)]);
     }
     if(end<right){
      intervals.sort((a,b)=>a[0]-b[0]);
      for(const [left,after] of intervals){miss(end,left);if(after>end)end=after;}
      miss(end,right);
     }
     gap={missing,firstX,lastX};
     if(cachedResults<250_000){signature.results.set(key,gap);cachedResults++;}
    }
    if(gap.missing){
     missingPixels+=gap.missing*n;first??=[gap.firstX,row];
     minX=Math.min(minX,gap.firstX);maxX=Math.max(maxX,gap.lastX);lastY=Math.max(lastY,lastRow);
    }
   }
   return {missingPixels,...(first?{first,missingBounds:[minX,first[1],maxX-minX+1,lastY-first[1]+1]}:{})};
  };
  const horizontal=u=>{const offsets=group.map(({source})=>offset(source,0,u));return {u,offsets,key:offsets.join(',')};};
  const row={layer:l.id,with:withIds,cover,mode:range?.mode==='continuous'?'continuous':'named-views'};
  if(row.mode==='continuous'){
   const xStates=coverageStates(range.min[0],range.max[0],0,group.map(x=>x.source),path),
    yStates=coverageStates(range.min[1],range.max[1],1,group.map(x=>x.source),path);
   // The minimum cost is per state, not per viewport row per state.
   if(xStates.length*yStates.length+yStates.length*h*group.length>45_000_000)budget();
   const xs=xStates.map(horizontal);
   let worst={missingPixels:0},worstAt;
   for(const v of yStates){
    const pats=[...patterns(v)];
    for(const {u,offsets,key} of xs){
     const at=[u,v],m=measure(pats,offsets,key);
     if(m.missingPixels>worst.missingPixels){worst=m;worstAt=at;}
    }
   }
   row.checks=[{states:xStates.length*yStates.length,...worst,...(worstAt?{at:worstAt}:{})}];
  }else row.checks=cameras.map(c=>{
   const {offsets,key}=horizontal(c.at[0]);
   return {camera:c.id,at:c.at,...measure(patterns(c.at[1]),offsets,key)};
  });
  for(const check of row.checks)if(check.missingPixels)
   issues.push(issue(path,`Combined coverage for "${l.id}" and [${withIds.join(', ')}] leaves ${check.missingPixels} pixels uncovered at camera [${check.at}]; first at [${check.first}].`,
    {layer:l.id,with:withIds,...check}));
  records.push(row);
 }
 return {records,issues};
}
