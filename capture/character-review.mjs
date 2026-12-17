import {mkdir,readFile,realpath,stat,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {decodePng,encodePng} from '../atlas/png.mjs';

const id=v=>typeof v==='string'&&/^[A-Za-z][A-Za-z0-9_/-]{0,95}$/.test(v);
const assert=(ok,path,message)=>{
 if(!ok)throw Object.assign(new Error(message),{diagnostics:[{code:'CHARACTER_REVIEW',path,message,severity:'error'}]});
};
const metric=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
const fixed=v=>v===null?null:Number(v.toFixed(6));

/** Compare matching camera frames and visible part masks; PNG mask alpha is coverage. */
export async function characterReview(planPath,outPath,strict=false){
 assert((await stat(planPath)).size<=256*1024,'$review','Review plan exceeds 256 KiB.');
 const plan=JSON.parse(await readFile(planPath,'utf8'))??{};
 let {samples}=plan;
 const folder=await realpath(dirname(resolve(planPath)));
 if(plan.capture!==undefined){
  const source=plan.capture;
  assert(samples===undefined&&typeof source==='string'&&source.length<=160&&!isAbsolute(source)&&!/[\\:]/.test(source)&&!source.split('/').includes('..'),
   '$review.capture','Use a capture directory inside the review plan folder instead of explicit samples.');
  const f=await realpath(resolve(folder,source,'capture-report.json')),rel=relative(folder,f);
  assert(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)&&(await stat(f)).size<=512*1024,'$review.capture','Invalid capture report path or size.');
  const {views}=JSON.parse(await readFile(f,'utf8'));
  const safe=v=>typeof v==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(v);
  const planParts=plan.parts??(plan.scope!==undefined?[]:undefined);
  assert(Array.isArray(views)&&Array.isArray(planParts),'$review.capture','Use a paired capture report and an array of protected parts.');
  if(plan.scope!==undefined)assert(plan.scope&&typeof plan.scope==='object'&&!Array.isArray(plan.scope)&&safe(plan.scope.id)&&!Object.hasOwn(plan.scope,'mask'),
   '$review.scope','Name an approved baseline capture mask with scope.id.');
  samples=views.map(view=>{
   assert(safe(view?.id),'$review.capture','Invalid capture view ID.');
   return {view:view.id,...(view.pose??{}),
    before:source+'/'+view.id+'-base.png',after:source+'/'+view.id+'-revision.png',
    ...(plan.scope===undefined?{}:{scope:{...plan.scope,mask:source+'/'+view.id+'-base-mask-'+plan.scope.id+'.png'}}),
    parts:planParts.map(part=>{
     assert(safe(part?.id),'$review.parts','Use a matching capture mask ID.');
     return {...part,before:source+'/'+view.id+'-base-mask-'+part.id+'.png',after:source+'/'+view.id+'-revision-mask-'+part.id+'.png'};
    })};
  });
 }else assert(plan.scope===undefined,'$review.scope','Put scope on each explicit sample, or specify a paired capture directory.');
 assert(Array.isArray(samples)&&samples.length>=1&&samples.length<=128,'$review.samples','Use 1–128 paired samples.');
 let work=0,bytes=0;
 const load=async(name,path)=>{
  assert(typeof name==='string'&&name.length<=240&&!isAbsolute(name)&&!/[\\:\x00]/.test(name)&&!name.split('/').includes('..')&&/\.png$/i.test(name),path,'Use a relative PNG inside the review plan folder.');
  const f=await realpath(resolve(folder,name)),rel=relative(folder,f);
  assert(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep),path,'PNG must resolve inside the review plan folder.');
  const s=await stat(f);bytes+=s.size;
  assert(s.isFile()&&s.size<=16*1024*1024&&bytes<=192*1024*1024,path,'Review PNG byte budget exceeded.');
  const b=decodePng(await readFile(f),{maxSide:2048,maxPixels:2_100_000});
  work+=b.width*b.height;
  assert(work<=70_000_000,path,'Review pixel budget exceeded; split the samples.');
  return b;
 };
 const ordered=samples.map((sample,i)=>{
  const path='$review.samples.'+i;
  assert(sample&&id(sample.view)&&(!('clip'in sample)||id(sample.clip)),path,'Use a named view and optional clip.');
  assert(Number.isFinite(sample.time??0)&&(sample.time??0)>=0,path+'.time','Use a nonnegative time in seconds.');
  const parts=sample.parts??(sample.scope!==undefined?[]:undefined);
  assert(Array.isArray(parts)&&parts.length>=(sample.scope!==undefined?0:1)&&parts.length<=12,path+'.parts','Use 1–12 protected parts, or provide an authorized scope.');
  sample={...sample,parts};
  return {sample,i,path};
 }).sort((a,b)=>(a.sample.time??0)-(b.sample.time??0)||a.i-b.i);
 const results=[],issues=[],evidence=[],scopeEvidence=[];
 for(const {sample:s,path} of ordered){
  const before=await load(s.before,path+'.before'),after=await load(s.after,path+'.after');
  const {width:w,height:h}=before;
  assert(w===after.width&&h===after.height,path,'Before and after frames must share a fixed camera and dimensions.');
  let scope;
  if(s.scope!==undefined){
   const p=s.scope,key=path+'.scope';
   assert(p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).every(k=>['id','mask','minChangedPixels','maxOutsidePixels','pixelTolerance','maskMinAlpha'].includes(k)),key,'Use a scope with mask, optional ID and pixel thresholds.');
   assert(p.id===undefined||id(p.id),key+'.id','Use a mask identifier.');
   const maxOutside=p.maxOutsidePixels??0,minInside=p.minChangedPixels??1,tolerance=p.pixelTolerance??0,cutoff=p.maskMinAlpha??1;
   assert([minInside,maxOutside].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=w*h),key,'Changed-pixel limits must fit the registered frame.');
   assert(Number.isInteger(tolerance)&&tolerance>=0&&tolerance<=255,key+'.pixelTolerance','Use a maximum RGBA channel tolerance of 0–255.');
   assert(Number.isInteger(cutoff)&&cutoff>=1&&cutoff<=255,key+'.maskMinAlpha','Use a minimum authorization mask alpha of 1–255.');
   const mask=await load(p.mask,key+'.mask');
   assert(mask.width===w&&mask.height===h,key+'.mask','Scope mask must use the registered frame dimensions.');
   scope=scopeDiff(before,after,mask,{minInside,maxOutside,tolerance,cutoff});
   const at={view:s.view,clip:s.clip??null,time:s.time??0,scope:p.id??null};
   const issueStart=issues.length;
   const fail=(code,actual,limit,bounds,message)=>issues.push({code,...at,actual,limit,bounds,message});
   if(scope.outsideChangedPixels>maxOutside)fail('EDIT_OUTSIDE_SCOPE',scope.outsideChangedPixels,maxOutside,scope.outsideBounds,'Visible pixels changed outside the approved baseline mask.');
   if(scope.insideChangedPixels<minInside)fail('EDIT_NOT_VISIBLE',scope.insideChangedPixels,minInside,scope.insideBounds,'Too few visible pixels changed inside the approved baseline mask.');
   scope.status=scope.outsideChangedPixels<=maxOutside&&scope.insideChangedPixels>=minInside?'pass':'fail';
   if(scope.status==='fail'&&scopeEvidence.length<8){
    const file='scope-'+(scopeEvidence.length+1)+'-diff.png';
    scope.evidence=file;
    scopeEvidence.push([file,scopeOverlay(before,after,mask,tolerance,cutoff)]);
    for(const issue of issues.slice(issueStart))issue.evidence=file;
   }
  }
  const parts=[],seen=new Set();
  for(const [j,p] of s.parts.entries()){
   const key=path+'.parts.'+j;
   assert(p&&id(p.id)&&!seen.has(p.id),key+'.id','Give each part a unique ID.');seen.add(p.id);
   const maxVisibilityLoss=p.maxVisibilityLoss??.1,maxColorChange=p.maxColorChange??.1,maxSupportLoss=p.maxSupportLoss;
   assert(metric(maxVisibilityLoss)&&metric(maxColorChange)&&(maxSupportLoss===undefined||metric(maxSupportLoss)),key,'Visibility and color limits must be fractions from 0 to 1.');
   const a=await load(p.before,key+'.before'),b=await load(p.after,key+'.after');
   assert([a,b].every(x=>x.width===w&&x.height===h),key,'Both masks must use the registered frame dimensions.');
   let sumA=0,sumB=0,overlap=0,delta=0,x0=w,y0=h,x1=-1,y1=-1;
   for(let i=0;i<w*h;i++){
    const k=i*4,aa=a.rgba[k+3],bb=b.rgba[k+3],both=Math.min(aa,bb);
    if(aa||bb){const x=i%w,y=Math.floor(i/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
    sumA+=aa;sumB+=bb;overlap+=both;
    if(both)delta+=both*(Math.abs(before.rgba[k]-after.rgba[k])+Math.abs(before.rgba[k+1]-after.rgba[k+1])+Math.abs(before.rgba[k+2]-after.rgba[k+2]))/(3*255);
   }
   const visibilityLoss=sumA?Math.max(0,1-sumB/sumA):null, colorChange=overlap?delta/overlap:null;
   const supportLoss=sumA?Math.max(0,1-overlap/sumA):null;
   const row={...(maxSupportLoss===undefined?{}:{supportLoss:fixed(supportLoss),maxSupportLoss}),id:p.id,beforeEquivalentPixels:fixed(sumA/255),afterEquivalentPixels:fixed(sumB/255),comparedEquivalentPixels:fixed(overlap/255),
    visibilityLoss:fixed(visibilityLoss),colorChange:fixed(colorChange),maxVisibilityLoss,maxColorChange,status:'pass'};
   const at={view:s.view,clip:s.clip??null,time:s.time??0,part:p.id};
   const start=issues.length;
   if(!sumA)issues.push({code:'PART_BASELINE_NOT_VISIBLE',...at,message:'Protected part is not visible in the baseline; choose a visible pose or remove this protection.'});
   if(visibilityLoss!==null&&visibilityLoss>maxVisibilityLoss+1e-12)issues.push({code:'PART_VISIBILITY_LOSS',...at,actual:fixed(visibilityLoss),limit:maxVisibilityLoss,message:`"${p.id}" loses visible coverage in ${s.view} at ${at.time}s. Reduce overlap or restore its silhouette.`});
   if(maxSupportLoss!==undefined&&supportLoss!==null&&supportLoss>maxSupportLoss+1e-12)issues.push({code:'PART_SUPPORT_LOSS',...at,actual:fixed(supportLoss),limit:maxSupportLoss,message:`"${p.id}" loses registered baseline support in ${s.view} at ${at.time}s.`});
   if(colorChange!==null&&colorChange>maxColorChange+1e-12)issues.push({code:'PART_COLOR_CHANGE',...at,actual:fixed(colorChange),limit:maxColorChange,message:`"${p.id}" changes RGB on shared visible pixels in ${s.view} at ${at.time}s. Narrow the finish to the intended parts.`});
   if(sumA&&sumB&&!overlap)issues.push({code:'PART_NOT_REGISTERED',...at,message:'The part has no shared visible pixels, so its color cannot be compared. Check camera alignment or pose.'});
   if(issues.length>start){
    row.status='fail';
    if(x1>=0&&evidence.length<16){
     const rect=[Math.max(0,x0-4),Math.max(0,y0-4),Math.min(w,x1+5),Math.min(h,y1+5)];
     const base='failure-'+(evidence.length/2+1);
     row.evidence={rect:[rect[0],rect[1],rect[2]-rect[0],rect[3]-rect[1]],before:base+'-before.png',after:base+'-after.png'};
     evidence.push([row.evidence.before,crop(before,rect)],[row.evidence.after,crop(after,rect)]);
     for(const issue of issues.slice(start))issue.evidence=row.evidence;
    }
   }
   parts.push(row);
  }
  results.push({view:s.view,clip:s.clip??null,time:s.time??0,parts,...(scope?{scope}:{})});
 }
 const pass=issues.length===0,report={format:'meshmint.character-review.v1',ok:!strict||pass,pass,firstFailure:issues[0]??null,samples:results,issues};
 await mkdir(outPath);
 for(const [file,png] of [...evidence,...scopeEvidence])await writeFile(join(outPath,file),png,{flag:'wx'});
 await writeFile(join(outPath,'review-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 return report;
}
function crop(b,[x0,y0,x1,y1]){
 const width=Math.max(2,x1-x0),height=Math.max(2,y1-y0),rgba=new Uint8Array(width*height*4);
 for(let y=y0;y<y1;y++)rgba.set(b.rgba.subarray((y*b.width+x0)*4,(y*b.width+x1)*4),(y-y0)*width*4);
 return encodePng({width,height,rgba});
}

// Compare exact alpha and premultiplied channel numerators, so hidden RGB at
// alpha zero is ignored and a visible edit of even one sub-byte product counts.
function changed(a,b,k,tolerance){
 const aa=a[k+3],ab=b[k+3];
 const threshold=tolerance*255;
 return Math.abs(aa-ab)>tolerance||Math.abs(a[k]*aa-b[k]*ab)>threshold
  ||Math.abs(a[k+1]*aa-b[k+1]*ab)>threshold||Math.abs(a[k+2]*aa-b[k+2]*ab)>threshold;
}
function scopeDiff(a,b,m,{minInside,maxOutside,tolerance,cutoff}){
 const w=a.width,h=a.height;
 const bounds=()=>[w,h,-1,-1];
 const inside=bounds(),outside=bounds();
 const mark=(box,x,y)=>{box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y);box[2]=Math.max(box[2],x);box[3]=Math.max(box[3],y);};
 const rect=([l,t,r,bottom])=>r<l?null:[l,t,r-l+1,bottom-t+1];
 let allowedPixels=0,insideChangedPixels=0,outsideChangedPixels=0;
 for(let i=0;i<w*h;i++){
  const j=i*4,allowed=m.rgba[j+3]>=cutoff;
  if(allowed)allowedPixels++;
  if(!changed(a.rgba,b.rgba,j,tolerance))continue;
  if(allowed){insideChangedPixels++;mark(inside,i%w,Math.floor(i/w));}
  else{outsideChangedPixels++;mark(outside,i%w,Math.floor(i/w));}
 }
 return {allowedPixels,insideChangedPixels,outsideChangedPixels,insideBounds:rect(inside),outsideBounds:rect(outside),
  minChangedPixels:minInside,maxOutsidePixels:maxOutside,pixelTolerance:tolerance,maskMinAlpha:cutoff};
}
function scopeOverlay(a,b,m,tolerance,cutoff){
 const rgba=new Uint8Array(a.rgba.length);
 for(let k=0;k<rgba.length;k+=4){
  if(changed(a.rgba,b.rgba,k,tolerance)){
   rgba.set(m.rgba[k+3]>=cutoff?[73,208,148,255]:[251,70,86,255],k);
  }else if(m.rgba[k+3]>=cutoff)rgba.set([43,88,107,255],k);
  else rgba.set([25,31,43,255],k);
 }
 return encodePng({width:a.width,height:a.height,rgba});
}
