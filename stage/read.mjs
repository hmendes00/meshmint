import {readFile,stat,mkdir,writeFile,realpath} from 'node:fs/promises';
import {dirname,join,resolve,relative,isAbsolute,sep} from 'node:path';
import {decodePng,encodePng} from '../atlas/png.mjs';

const fail=(key,message)=>{throw Object.assign(new Error(message),{diagnostics:[{code:'STAGE_READ',path:'$stageRead'+(key?'.'+key:''),message,severity:'error'}]});};
const unit=(v,key)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1?v:fail(key,'Use a number from 0 to 1.');
const light=(r,g,b)=>.2126*r+.7152*g+.0722*b;
const round=v=>Number(v.toFixed(5));
const linear=Float64Array.from({length:256},(_,i)=>i/255<=.04045?i/255/12.92:((i/255+.055)/1.055)**2.4);
const srgb=x=>255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055);
async function load(folder,name,key){
 if(typeof name!=='string'||name.length>240||isAbsolute(name)||name.includes('\\')||name.includes(':')||name.split('/').includes('..')||!/[.]png$/i.test(name))fail(key,'Use a relative PNG inside the settings folder.');
 let file;
 try{file=await realpath(resolve(folder,name));}catch{fail(key,'Could not find the PNG.');}
 const rel=relative(folder,file);
 if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))fail(key,'PNG must resolve inside the settings folder.');
 const info=await stat(file);
 if(!info.isFile()||info.size>36*1024*1024)fail(key,'Use a PNG no larger than 36 MiB.');
 const png=await readFile(file);
 if(png.length<24||png.readUInt32BE(16)*png.readUInt32BE(20)>8_400_000)fail(key,'Use a PNG under 8.4 megapixels.');
 try{return decodePng(png,{maxSide:8192,maxPixels:8_400_000});}catch(e){fail(key,e.message);}
}

/** One-pixel boundary of the actor's half-alpha mask, at the delivered game scale.
 * Delta is alpha-weighted, normalized sRGB luma (not a perceptual quality score). */
export async function stageReadCommand(settingsPath,outPath,strict=false){
 if((await stat(settingsPath)).size>32768)fail('','Use settings JSON under 32 KiB.');
 const plan=JSON.parse(await readFile(settingsPath,'utf8'));
 if(!plan||typeof plan!=='object'||Array.isArray(plan))fail('','Expected a settings object.');
 for(const k of Object.keys(plan))if(!['actor','background','roi','minDelta','minFraction','matte'].includes(k))fail(k,'Unknown setting.');
 let matte;
 if(plan.matte!==undefined){
  if(typeof plan.matte!=='string'||!/^#[0-9a-f]{6}$/i.test(plan.matte))fail('matte','Use a #RRGGBB color behind the background PNG.');
  matte=[1,3,5].map(i=>linear[parseInt(plan.matte.slice(i,i+2),16)]);
 }
 const minDelta=unit(plan.minDelta??.10,'minDelta'),minFraction=unit(plan.minFraction??.60,'minFraction');
 const folder=await realpath(dirname(resolve(settingsPath)));
 const actor=await load(folder,plan.actor,'actor'),back=await load(folder,plan.background,'background');
 const {width:w,height:h,rgba:a}=actor,b=back.rgba;
 if(w!==back.width||h!==back.height)fail('background','Both PNGs must use the same registered frame size.');
 const roi=plan.roi??[0,0,w,h];
 if(!Array.isArray(roi)||roi.length!==4||!roi.every(Number.isInteger)||roi[0]<0||roi[1]<0||roi[2]<1||roi[3]<1||roi[0]+roi[2]>w||roi[1]+roi[3]>h)fail('roi','Use [left,top,width,height] inside the frame.');
 const [lx,ty,rw,rh]=roi;
 const mask=new Uint8Array(w*h*4);let count=0,pass=0,sum=0,left=w,top=h,right=-1,bottom=-1,unresolved=0,firstUnresolved;
 for(let y=ty;y<ty+rh;y++)for(let x=lx;x<lx+rw;x++){
  const i=(y*w+x)*4,alpha=a[i+3];if(alpha<128)continue;
  // The analysis ROI does not cut the silhouette and manufacture false edges.
  // Likewise, the frame border is not evidence of a visible edge.
  const edge=(x>0&&a[i-1]<128)||(x<w-1&&a[i+7]<128)||
   (y>0&&a[i-w*4+3]<128)||(y<h-1&&a[i+w*4+3]<128);
  if(!edge)continue;
  if(b[i+3]!==255&&!matte){
   unresolved++;firstUnresolved??=[x,y];mask.set([253,204,108,225],i);continue;
  }
  const q=b[i+3]/255;
  const delta=Math.abs(q===1?light(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]):
   light(...[0,1,2].map(c=>a[i+c]-srgb(q*linear[b[i+c]]+(1-q)*matte[c]))))*(alpha/(255*255));
  count++;sum+=delta;
  left=Math.min(x,left);right=Math.max(x,right);top=Math.min(y,top);bottom=Math.max(y,bottom);
  if(delta>=minDelta){pass++;mask.set([126,210,162,225],i);}
  else mask.set([255,121,101,225],i);
 }
 const issues=[],edgePixels=count+unresolved,fraction=edgePixels?pass/edgePixels:null;
 if(unresolved)issues.push(`${unresolved} silhouette edge samples have a non-opaque backdrop. Set matte to the game’s clear color or supply a composited PNG.`);
 if(fraction===null&&!unresolved)issues.push('No actor silhouette edge samples in ROI.');
 else if(fraction!==null&&fraction<minFraction)issues.push('Only '+pass+' of '+edgePixels+' silhouette pixels meet the luma delta threshold.');
 const report={ok:!strict||issues.length===0,format:'meshmint.stage-read.v1',width:w,height:h,roi,minDelta,minFraction,
  ...(matte?{matte:plan.matte}:{}),...(unresolved?{evaluatedEdgePixels:count,unresolvedEdgePixels:unresolved,firstUnresolved}:{}),edgePixels,passingPixels:pass,passingFraction:fraction===null?null:round(fraction),
  meanDelta:count?round(sum/count):null,edgeBounds:count?[left,top,right-left+1,bottom-top+1]:null,issues};
 await mkdir(outPath);
 await writeFile(join(outPath,'edge-mask.png'),encodePng({width:w,height:h,rgba:mask},{maxSide:8192,maxPixels:8_400_000}),{flag:'wx'});
 await writeFile(join(outPath,'read-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 return report;
}
