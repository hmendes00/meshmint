import {deflateSync,inflateSync} from 'node:zlib';
const SIGNATURE=Buffer.from([137,80,78,71,13,10,26,10]);
const table=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc(data){
 let c=0xffffffff;for(const n of data)c=table[(c^n)&255]^(c>>>8);return (c^0xffffffff)>>>0;
}
function chunk(name,data){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(name,4,4,'ascii');data.copy(b,8);
 b.writeUInt32BE(crc(b.subarray(4,-4)),b.length-4);return b;
}
function dims(w,h,{maxSide=4096,maxPixels=16_777_216}={}){
 if(!Number.isSafeInteger(maxSide)||maxSide<2||maxSide>8192||!Number.isSafeInteger(maxPixels)||maxPixels<4||maxPixels>16_777_216)
  throw new RangeError('Invalid PNG codec dimensions policy.');
 return Number.isInteger(w)&&Number.isInteger(h)&&w>=2&&h>=2&&w<=maxSide&&h<=maxSide&&w*h<=maxPixels;
}
function paeth(a,b,c){
 const p=a+b-c,x=Math.abs(p-a),y=Math.abs(p-b),z=Math.abs(p-c);
 return x<=y&&x<=z?a:y<=z?b:c;
}
const predictor=(mode,a,b,c)=>mode===0?0:mode===1?a:mode===2?b:mode===3?(a+b)>>1:paeth(a,b,c);
export function decodePng(b,limits){
 if(b.length<45||!b.subarray(0,8).equals(SIGNATURE))throw Error('Not a PNG.');
 let width=0,height=0,channels=0,kind,palette,alpha,end=false,data=[];
 for(let i=8;i+12<=b.length;){
  const len=b.readUInt32BE(i),next=i+len+12;if(next>b.length)throw Error('Truncated PNG chunk.');
  const name=b.toString('ascii',i+4,i+8),v=b.subarray(i+8,next-4);
  if(crc(b.subarray(i+4,next-4))!==b.readUInt32BE(next-4))throw Error('PNG chunk checksum is invalid.');
  if(i===8&&name!=='IHDR')throw Error('Missing PNG header.');
  if(name==='IHDR'){
   if(i!==8||len!==13)throw Error('Invalid PNG header.');
   width=v.readUInt32BE(0);height=v.readUInt32BE(4);kind=v[9];
   channels=({0:1,2:3,3:1,4:2,6:4})[kind];
   if(!dims(width,height,limits)||!channels||v[8]!==8||v[10]||v[11]||v[12])
    throw Error('Use a noninterlaced 8-bit RGB, RGBA, grayscale, or indexed PNG, 2–'+(limits?.maxSide??4096)+' px per side within the raster pixel budget.');
  }else if(name==='PLTE')palette=v;
  else if(name==='tRNS')alpha=v;
  else if(name==='IDAT')data.push(v);
  else if(name==='IEND'){end=len===0&&next===b.length;break;}
  else if(name.charCodeAt(0)<97)throw Error('Unsupported critical PNG chunk '+name+'.');
  i=next;
 }
 if(!end||!data.length||(kind===3&&(!palette?.length||palette.length%3||palette.length>768))||
    (alpha&&((kind===0&&alpha.length!==2)||(kind===2&&alpha.length!==6)||(kind===3&&alpha.length>palette.length/3)||kind===4||kind===6)))
  throw Error('Invalid PNG chunk layout.');
 const stride=width*channels,encoded=inflateSync(Buffer.concat(data),{maxOutputLength:(stride+1)*height});
 if(encoded.length!==(stride+1)*height)throw Error('Invalid PNG scanline length.');
 const raw=new Uint8Array(stride*height);
 for(let y=0;y<height;y++){
  const mode=encoded[y*(stride+1)];if(mode>4)throw Error('Invalid PNG scanline filter.');
  for(let x=0;x<stride;x++){
   const k=y*stride+x,a=x>=channels?raw[k-channels]:0,b=y?raw[k-stride]:0,c=y&&x>=channels?raw[k-stride-channels]:0;
   raw[k]=encoded[y*(stride+1)+1+x]+predictor(mode,a,b,c);
  }
 }
 // RGBA8 is already interleaved after undoing the row filters.
 if(kind===6)return {width,height,rgba:raw};
 const rgba=new Uint8Array(width*height*4);
 for(let j=0;j<width*height;j++){
  const i=j*channels,d=j*4,q=raw[i];
  switch(kind){
   case 4: rgba[d]=rgba[d+1]=rgba[d+2]=q;rgba[d+3]=raw[i+1];break;
   case 3:
    if(q*3+2>=palette.length)throw Error('PNG palette index is out of bounds.');
    rgba[d]=palette[q*3];rgba[d+1]=palette[q*3+1];rgba[d+2]=palette[q*3+2];rgba[d+3]=alpha?.[q]??255;break;
   case 2:
    rgba[d]=q;rgba[d+1]=raw[i+1];rgba[d+2]=raw[i+2];
    rgba[d+3]=alpha&&q===alpha.readUInt16BE(0)&&raw[i+1]===alpha.readUInt16BE(2)&&raw[i+2]===alpha.readUInt16BE(4)?0:255;break;
   case 0: rgba[d]=rgba[d+1]=rgba[d+2]=q;rgba[d+3]=alpha&&q===alpha.readUInt16BE(0)?0:255;break;
  }
 }
 return {width,height,rgba};
}
export function encodePng({width,height,rgba},limits){
 if(!dims(width,height,limits)||rgba.length!==width*height*4)throw Error('Invalid RGBA bitmap.');
 const stride=width*4,h=Buffer.alloc(13),scan=Buffer.alloc((stride+1)*height);
 h.writeUInt32BE(width);h.writeUInt32BE(height,4);h[8]=8;h[9]=6;
 for(let y=0;y<height;y++){
  // Fixed Paeth keeps output deterministic and preserves normal flat-art compression.
  const row=y*(stride+1),i=y*stride;scan[row]=4;
  for(let x=0;x<stride;x++)scan[row+x+1]=rgba[i+x]-paeth(x>=4?rgba[i+x-4]:0,y?rgba[i+x-stride]:0,y&&x>=4?rgba[i+x-stride-4]:0);
 }
 return Buffer.concat([SIGNATURE,chunk('IHDR',h),chunk('IDAT',deflateSync(scan,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}

// Lossless search for trim exports only. Keep Paeth as a candidate so this
// never increases the encoded size for a given atlas pixel buffer.
export function encodePngCompact(bitmap){
 const baseline=encodePng(bitmap);
 const {width,height,rgba}=bitmap,stride=width*4;
 const raw=Buffer.alloc((stride+1)*height);
 for(let y=0;y<height;y++){
  // Zero filter byte followed by the original RGBA scanline.
  raw.set(rgba.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);
 }
 const packageIDAT=idat=>Buffer.concat([baseline.subarray(0,33),chunk('IDAT',idat),baseline.subarray(-12)]);
 const original=deflateSync(raw,{level:9});
 let best=original.length+57<baseline.length?packageIDAT(original):baseline;
 // Bellkeeper's textured atlases strongly prefer unfiltered repetition.
 // Try the extra row search only for smaller images where that cheap
 // pass did not already find a clear win. This bounds extra build work.
 if(width*height<=1_000_000&&best.length*100>baseline.length*98){
  const staged=Array.from({length:5},()=>new Uint8Array(stride));
  const abs8=n=>Math.min(n,256-n);
  for(let y=0;y<height;y++){
   const sums=[0,0,0,0,0],row=y*stride;
   for(let x=0;x<stride;x++){
    const i=row+x,v=rgba[i],a=x>=4?rgba[i-4]:0,b=y?rgba[i-stride]:0,c=y&&x>=4?rgba[i-stride-4]:0;
    sums[0]+=abs8(staged[0][x]=v);
    sums[1]+=abs8(staged[1][x]=(v-a)&255);
    sums[2]+=abs8(staged[2][x]=(v-b)&255);
    sums[3]+=abs8(staged[3][x]=(v-((a+b)>>1))&255);
    sums[4]+=abs8(staged[4][x]=(v-paeth(a,b,c))&255);
   }
   // Stable preference on equal scores: fixed Paeth first.
   let mode=4;for(let k=0;k<4;k++)if(sums[k]<sums[mode])mode=k;
   const offset=y*(stride+1);raw[offset]=mode;raw.set(staged[mode],offset+1);
  }
  const adaptive=deflateSync(raw,{level:9});
  if(adaptive.length+57<best.length)best=packageIDAT(adaptive);
 }
 return best;
}
