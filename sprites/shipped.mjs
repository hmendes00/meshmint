// Read the final textures without decoding or treating them as source sprites.
import {lstat,readFile,realpath} from 'node:fs/promises';
import {dirname,resolve,relative,isAbsolute,sep} from 'node:path';
import {RecipeError} from '../dist/index.js';
const fail=(path,message)=>{throw new RecipeError([{code:'NPC_SHIP',path,message,severity:'error'}]);};
const check=(value,path,message)=>{if(!value)fail(path,message);};
const ascii=(b,a,n=4)=>b.toString('latin1',a,a+n);
const u24=(b,i)=>b.readUIntLE(i,3);
const dimensions=(w,h,p)=>{check(w>0&&h>0&&w<=16384&&h<=16384,p,'Invalid texture size (maximum 16384 px per side).');return [w,h];};

function png(b,p){
 let off=8,w,h,data=false,ended=false;
 while(off+12<=b.length){
  const n=b.readUInt32BE(off),id=ascii(b,off+4),end=off+12+n;
  check(end<=b.length,p,'Truncated PNG chunk.');
  if(off===8){
   check(id==='IHDR'&&n===13,p,'Invalid PNG header.');
   [w,h]=dimensions(b.readUInt32BE(off+8),b.readUInt32BE(off+12),p);
   const depth=b[off+16],type=b[off+17],depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
   check(depths[type]?.includes(depth)&&!b[off+18]&&!b[off+19]&&b[off+20]<=1,p,'Invalid PNG image settings.');
  }
  check(off===8||id!=='IHDR',p,'Duplicate PNG header.');
  check(!['acTL','fcTL','fdAT'].includes(id),p,'Animated PNG is not supported.');
  if(id==='IDAT'&&n)data=true;
  if(id==='IEND'){check(n===0&&end===b.length,p,'Invalid PNG end chunk.');ended=true;break;}
  off=end;
 }
 check(w&&data&&ended,p,'Incomplete PNG envelope.');
 return [w,h];
}

function webp(b,p){
 check(b.length>=20&&b.readUInt32LE(4)===b.length-8,p,'Invalid WebP container length.');
 let off=12,canvas,frame,alpha=false;
 while(off+8<=b.length){
  const id=ascii(b,off),n=b.readUInt32LE(off+4),start=off+8,end=start+n;
  check(end+(n&1)<=b.length&&(!(n&1)||b[end]===0),p,'Truncated WebP chunk or invalid padding.');
  if(id==='VP8X'){
   check(off===12&&n===10&&(b[start]&0xc3)===0&&!b[start+1]&&!b[start+2]&&!b[start+3],p,'Invalid or animated WebP extended header.');
   canvas=dimensions(1+u24(b,start+4),1+u24(b,start+7),p);
  }else if(id==='VP8 '){
   check(!frame&&n>10&&(b[start]&1)===0&&b[start+3]===157&&b[start+4]===1&&b[start+5]===42,p,'Invalid or repeated WebP lossy frame.');
   frame=dimensions(b.readUInt16LE(start+6)&16383,b.readUInt16LE(start+8)&16383,p);
  }else if(id==='VP8L'){
   check(!frame&&!alpha&&n>5&&b[start]===47,p,'Invalid or repeated WebP lossless frame.');
   const bits=b.readUInt32LE(start+1);
   check(bits>>>29===0,p,'Invalid WebP lossless version.');
   frame=dimensions((bits&16383)+1,((bits>>>14)&16383)+1,p);
  }else if(id==='ALPH'){
   check(canvas&&!alpha&&!frame&&n>1&&(b[start]&0xc0)===0,p,'Invalid WebP alpha chunk.');alpha=true;
  }else check(id!=='ANIM'&&id!=='ANMF',p,'Animated WebP is not supported.');
  off=end+(n&1);
 }
 check(off===b.length&&frame&&(!canvas||canvas.every((v,i)=>v===frame[i])),p,'Missing WebP image or frame dimensions do not match canvas.');
 return frame;
}

async function read(file,limit,p){
 try{
  const st=await lstat(file);
  check(st.isFile()&&st.size<=limit,p,'Expected a local regular file at most '+limit+' bytes.');
  const b=await readFile(file);
  check(b.length<=limit,p,'File exceeds read limit.');
  return {b,key:st.dev+':'+st.ino};
 }catch(e){if(e.diagnostics)throw e;fail(p,'Could not read file ('+(e.code??'IO')+').');}
}
const fields=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
const keys=['maxBytes','maxDecodedRGBABytes','maxSheetSide'];
const limit=128*1024*1024;
export async function checkShippedAtlas(packageFile,budget={}){
 check(fields(budget,keys),'$profile.rules.shipBudget','Invalid shipped budget fields.');
 for(const k of Object.keys(budget))check(Number.isSafeInteger(budget[k])&&budget[k]>0,'$profile.rules.shipBudget.'+k,'Expected a positive safe integer.');
 const {b}=await read(packageFile,128*1024,'$ship');
 let pack;
 try{pack=JSON.parse(b);}catch{fail('$ship','Invalid JSON.');}
 check(fields(pack,['textures'])&&Array.isArray(pack.textures)&&pack.textures.length>=1&&pack.textures.length<=32,'$ship.textures','List 1–32 local PNG/WebP file paths.');
 const base=await realpath(dirname(resolve(packageFile)));
 const seen=new Set(),textures=[];
 let bytes=0,decodedRGBABytes=0,maxSheetSide=0;
 for(const [i,f] of pack.textures.entries()){
  const p='$ship.textures.'+i;
  check(typeof f==='string'&&f.length<=512&&!isAbsolute(f)&&!/[\\:\x00-\x1f]/.test(f)&&!f.split('/').some(s=>s==='.'||s==='..'||!s)&&/\.(png|webp)$/i.test(f),p,'Use a relative PNG or WebP path inside the package directory.');
  const path=resolve(base,f);
  let actual;
  try{actual=await realpath(path);}catch{fail(p,'Could not resolve texture path.');}
  const rel=relative(base,actual);
  check(rel&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep),p,'Texture path escapes the package directory.');
  const {b,key}=await read(path,limit-bytes,p);
  check(!seen.has(key),p,'Duplicate texture file.');seen.add(key);
  const format=f.toLowerCase().endsWith('.png')?'png':'webp';
  check(format==='png'?b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):ascii(b,0)==='RIFF'&&ascii(b,8)==='WEBP',p,'Texture signature does not match its extension.');
  const [width,height]=format==='png'?png(b,p):webp(b,p);
  const decoded=width*height*4;
  bytes+=b.length;decodedRGBABytes+=decoded;maxSheetSide=Math.max(maxSheetSide,width,height);
  textures.push({file:f,format,width,height,bytes:b.length,decodedRGBABytes:decoded});
 }
 const report={ok:true,format:'meshmint.shipped-atlas.v1',bytes,decodedRGBABytes,maxSheetSide,textures};
 for(const [k,value] of keys.map((k,i)=>[k,[bytes,decodedRGBABytes,maxSheetSide][i]])){
  if(budget[k]!==undefined&&value>budget[k]){
   throw new RecipeError([{code:'NPC_SHIP_BUDGET',path:'$ship.'+k,message:'Measured '+value+'; budget is '+budget[k]+'.',severity:'error',measured:value,limit:budget[k]}]);
  }
 }
 return report;
}
