import {readFile,stat,realpath,mkdir,writeFile} from 'node:fs/promises';
import {dirname,resolve,sep,extname,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {decodePng,encodePng} from '../atlas/png.mjs';

const error=(path,message,details)=>({code:'STAGE_PAN',path,message,severity:'error',...details});
function fail(path,message,details){throw Object.assign(new Error(message),{diagnostics:[error(path,message,details)]});}
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const idPattern=/^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
function object(v,path,allow){
 if(!v||typeof v!=='object'||Array.isArray(v))fail(path,'Expected an object.');
 for(const k of Object.keys(v))if(!allow.includes(k))fail(path+'.'+k,'Unknown field. Allowed: '+allow.join(', ')+'.');
}
function number(v,path,min,max,integer=false){
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isInteger(v)))
  fail(path,'Use '+(integer?'an integer':'a number')+' from '+min+' to '+max+'.');
 return v;
}
function point(v,path,integer=false){
 if(!Array.isArray(v)||v.length!==2)fail(path,'Use [x,y] in pixels.');
 return v.map((n,i)=>number(n,path+'.'+i,-1_000_000,1_000_000,integer));
}
function list(v,path,max){if(!Array.isArray(v)||v.length<1||v.length>max)fail(path,'Provide 1–'+max+' entries.');return v;}
function id(value,used,path){
 if(typeof value!=='string'||!idPattern.test(value)||used.has(value.toLowerCase())||
 /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value))fail(path,'Use a unique portable ID, beginning with a letter.');
 used.add(value.toLowerCase());
 return value;
}
function validate(cfg){
 object(cfg,'$pan',['width','height','cameras','layers']);
 const width=number(cfg.width,'$pan.width',2,4096,true),height=number(cfg.height,'$pan.height',2,4096,true);
 const pixels=width*height,cameraIds=new Set(),layerIds=new Set();
 const cameras=list(cfg.cameras,'$pan.cameras',32).map((v,i)=>{
  const path='$pan.cameras.'+i;object(v,path,['id','at']);
  return {id:id(v.id,cameraIds,path+'.id'),at:point(v.at,path+'.at')};
 });
 const layers=list(cfg.layers,'$pan.layers',16).map((v,i)=>{
  const path='$pan.layers.'+i;object(v,path,['id','image','origin','factor','requireCoverage']);
  if(typeof v.image!=='string'||v.image.length>239||isAbsolute(v.image)||v.image.includes('\\')||v.image.includes(':')||
     v.image.includes('\0')||v.image.split('/').includes('..')||extname(v.image).toLowerCase()!=='.png')
    fail(path+'.image','Use a relative PNG inside the settings directory.');
  if(v.requireCoverage!==undefined&&typeof v.requireCoverage!=='boolean')fail(path+'.requireCoverage','Use true or false.');
  return {id:id(v.id,layerIds,path+'.id'),path,image:v.image,origin:point(v.origin??[0,0],path+'.origin',true),
   factor:Array.isArray(v.factor)?(v.factor.length===2?v.factor.map((f,j)=>number(f,path+'.factor.'+j,0,1)):fail(path+'.factor','Use [xRate,yRate].')):number(v.factor??1,path+'.factor',0,1),requireCoverage:v.requireCoverage??false};
 });
 if(pixels>8_400_000||pixels*cameras.length>20_000_000||pixels*cameras.length*layers.length>100_000_000)
  fail('$pan','Pan exceeds the frame, total output, or layer-work pixel budget. Reduce dimensions, cameras, or layers.');
 return {width,height,cameras,layers};
}

function windowOf(layer,camera,w,h){
 const source=[0,1].map(i=>Math.round((Array.isArray(layer.factor)?layer.factor[i]:layer.factor)*camera.at[i])-layer.origin[i]);
 const [x,y]=source;
 const edgePx={left:Math.min(w,Math.max(0,-x)),right:Math.min(w,Math.max(0,x+w-layer.bitmap.width)),
  top:Math.min(h,Math.max(0,-y)),bottom:Math.min(h,Math.max(0,y+h-layer.bitmap.height))};
 const rect=[Math.max(0,edgePx.left),Math.max(0,edgePx.top),Math.max(0,w-edgePx.right),Math.max(0,h-edgePx.bottom)];
 return {source,edgePx,rect};
}
function coverage(layer,camera,w,h){
 const {source,edgePx,rect}=windowOf(layer,camera,w,h),[sx,sy]=source;
 const out={layer:layer.id,source,edgePx};
 if(!layer.requireCoverage)return out;
 if(Object.values(edgePx).some(Boolean))fail(layer.path+'.requireCoverage',
  'Camera '+camera.id+' exposes '+Object.entries(edgePx).filter(([,v])=>v>0).map(([k,v])=>k+' '+v+' px').join(', ')+
  ' beyond layer '+layer.id+'. Extend the plate, adjust its origin, or restrict the camera.',
  {camera:camera.id,layer:layer.id,source,edgePx});
 const {width,rgba}=layer.bitmap;
 for(let y=rect[1];y<rect[3];y++)for(let x=rect[0];x<rect[2];x++){
  const alpha=rgba[((y+sy)*width+x+sx)*4+3];
  if(alpha!==255)fail(layer.path+'.requireCoverage','Camera '+camera.id+' sees a non-opaque pixel at output ['+x+','+y+'] in '+layer.id+'. Use an opaque base or disable required coverage for a transparent overlay.',
   {camera:camera.id,layer:layer.id,outputPx:[x,y],sourcePx:[x+sx,y+sy],alpha});
 }
 return out;
}
function render(layers,camera,w,h){
 const rgba=new Uint8Array(w*h*4);
 for(const layer of layers){
  const {source:[sx,sy],rect:[x0,y0,x1,y1]}=windowOf(layer,camera,w,h);
  const {width,rgba:src}=layer.bitmap;
  for(let y=y0;y<y1;y++){
   let q=(y*w+x0)*4,p=((y+sy)*width+x0+sx)*4;
   for(let x=x0;x<x1;x++,p+=4,q+=4){
    const a=src[p+3],b=rgba[q+3];
    if(!a)continue;
    if(a===255||!b){rgba[q]=src[p];rgba[q+1]=src[p+1];rgba[q+2]=src[p+2];rgba[q+3]=a;continue;}
    const old=b*(255-a),sum=a*255+old;
    for(let c=0;c<3;c++)rgba[q+c]=Math.round((src[p+c]*a*255+rgba[q+c]*old)/sum);
    rgba[q+3]=Math.round(sum/255);
   }
  }
 }
 return {width:w,height:h,rgba};
}
export async function stagePanCommand(settingsPath,outPath){
 if((await stat(settingsPath)).size>65536)fail('$pan','Settings must be at most 64 KiB.');
 const {width,height,cameras,layers}=validate(JSON.parse(await readFile(settingsPath,'utf8')));
 const dir=await realpath(dirname(resolve(settingsPath))),cache=new Map();
 let decoded=0,compressed=0;
 for(const layer of layers){
  const path=await realpath(resolve(dir,layer.image)).catch(e=>e.code==='ENOENT'?fail(layer.path+'.image','Missing PNG: '+layer.image):Promise.reject(e));
  if(!path.startsWith(dir+sep))fail(layer.path+'.image','PNG must resolve inside the settings directory.');
  if(!cache.has(path)){
   const s=await stat(path);
   compressed+=s.size;
   if(!s.isFile()||s.size>40*1024*1024||compressed>96*1024*1024)fail(layer.path+'.image','Raster input must be a PNG under 40 MiB per file and 96 MiB total.');
   const bytes=await readFile(path);
   if(bytes.length<24||!bytes.subarray(0,8).equals(PNG))fail(layer.path+'.image','Expected an 8-bit PNG.');
   const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
   decoded+=w*h*4;
   if(w<2||h<2||w>8192||h>8192||w*h>8_400_000||decoded>192*1024*1024)fail(layer.path+'.image','Use 2–8192 px source rasters within 8.4 MP each and 192 MiB total decoded.');
   try{cache.set(path,decodePng(bytes,{maxSide:8192,maxPixels:8_400_000}));}catch(e){fail(layer.path+'.image',e.message);}
  }
  layer.bitmap=cache.get(path);
 }
 const views=cameras.map(c=>({id:c.id,at:c.at,image:c.id+'.png',layers:layers.map(l=>coverage(l,c,width,height))}));
 await mkdir(outPath);
 for(let i=0;i<cameras.length;i++){
  const png=encodePng(render(layers,cameras[i],width,height));
  views[i].sha256=createHash('sha256').update(png).digest('hex');
  await writeFile(resolve(outPath,views[i].image),png,{flag:'wx'});
 }
 const report={ok:true,format:'meshmint.stage-pan.v1',width,height,views};
 await writeFile(resolve(outPath,'pan-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 return report;
}
