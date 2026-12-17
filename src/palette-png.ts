// Small deterministic PNG encoder. These palettes have <=64 pixels per channel
// (plus rectangular padding); a single stored zlib block avoids platform codecs.
const crcTable=Uint32Array.from({length:256},(_,x)=>{
 for(let i=0;i<8;i++)x=(x&1)?0xedb88320^(x>>>1):x>>>1;
 return x;
});
function chunk(tag:string,bytes:Uint8Array){
 const out=new Uint8Array(12+bytes.length),d=new DataView(out.buffer);
 d.setUint32(0,bytes.length);
 for(let i=0;i<4;i++)out[i+4]=tag.charCodeAt(i);
 out.set(bytes,8);
 let crc=0xffffffff;
 for(let i=4;i<8+bytes.length;i++)crc=crcTable[(crc^out[i])&255]^(crc>>>8);
 d.setUint32(8+bytes.length,crc^0xffffffff);
 return out;
}
export function palettePng(width:number,height:number,rgb:Uint8Array){
 const h=new Uint8Array(13),header=new DataView(h.buffer);
 header.setUint32(0,width);header.setUint32(4,height);h[8]=8;h[9]=2;
 const stride=width*3,raw=new Uint8Array((stride+1)*height);
 for(let y=0;y<height;y++)raw.set(rgb.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);
 const data=new Uint8Array(raw.length+11),d=new DataView(data.buffer);
 data.set([0x78,0x01,0x01]);d.setUint16(3,raw.length,true);d.setUint16(5,(~raw.length)&65535,true);
 data.set(raw,7);
 let a=1,b=0;
 for(const x of raw){a=(a+x)%65521;b=(b+a)%65521;}
 d.setUint32(7+raw.length,(b<<16)|a);
 const i=chunk('IHDR',h),z=chunk('IDAT',data),end=chunk('IEND',new Uint8Array());
 const out=new Uint8Array(8+i.length+z.length+end.length);
 out.set([137,80,78,71,13,10,26,10]);out.set(i,8);out.set(z,8+i.length);out.set(end,8+i.length+z.length);
 return out;
}
