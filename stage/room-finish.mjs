const keys=new Set(['gain','saturation','tint','tintStrength','softness','mask']);
const fail=(path,message)=>{throw Object.assign(new Error(message),{diagnostics:[{code:'ROOM_FINISH',path,message,severity:'error'}]});};
const linear=Float64Array.from({length:256},(_,i)=>{
 const t=i/255;return t<=.04045?t/12.92:((t+.055)/1.055)**2.4;
});
const clamp=x=>Math.max(0,Math.min(1,x));
const srgb=x=>{
 x=clamp(x);return Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055));
};
const lerp=(a,b,t)=>a+(b-a)*t;
function num(v,min,max,p){
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(p,`Use a number from ${min} through ${max}.`);
 return v;
}
const bitmapOK=(b,w,h)=>b?.width===w&&b?.height===h&&b?.rgba instanceof Uint8Array&&b.rgba.length===w*h*4;

/** Ordered, source-space RGB treatments. Coverage is always a separate concern. */
export function finishLayer(bitmap, finishes, getMask, path='$room.layer.finish'){
 if(finishes===undefined)return bitmap;
 if(!Array.isArray(finishes)||finishes.length>4)fail(path,'Use an array of up to four finish steps.');
 const {width:w,height:h}=bitmap;
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>8192||h>8192||w*h>8_400_000||!bitmapOK(bitmap,w,h))
  fail(path,'Expected a registered RGBA bitmap up to 8192 px per side and 8.4 million pixels.');
 let work=0;
 const steps=finishes.map((raw,i)=>{
  const p=path+'.'+i;
  if(!raw||typeof raw!=='object'||Array.isArray(raw))fail(p,'Expected a finish object.');
  for(const k of Object.keys(raw))if(!keys.has(k))fail(p+'.'+k,'Unknown layer finish setting.');
  const gain=num(raw.gain===undefined?1:raw.gain,0,4,p+'.gain'),saturation=num(raw.saturation===undefined?1:raw.saturation,0,2,p+'.saturation');
  const softness=num(raw.softness===undefined?0:raw.softness,0,1,p+'.softness');
  let tint;
  if(raw.tint!==undefined){
   if(typeof raw.tint!=='string'||!/^#[0-9A-Fa-f]{6}$/.test(raw.tint))fail(p+'.tint','Expected a hex color such as #aa8b68.');
   tint=[1,3,5].map(i=>linear[parseInt(raw.tint.slice(i,i+2),16)]);
  }else if(raw.tintStrength!==undefined)fail(p+'.tintStrength','Provide tint when specifying tintStrength.');
  const tintStrength=tint?num(raw.tintStrength===undefined?.25:raw.tintStrength,0,1,p+'.tintStrength'):0;
  let mask;
  if(raw.mask!==undefined){
   if(typeof raw.mask!=='string'||!raw.mask.length)fail(p+'.mask','Use a registered mask name.');
   mask=getMask(raw.mask,p+'.mask');
   if(!bitmapOK(mask,w,h))fail(p+'.mask','Mask dimensions must match the entire source layer.');
  }
  const active=gain!==1||saturation!==1||tintStrength>0||softness>0;
  if(active)work+=w*h*(softness?9:1);
  if(work>96_000_000)fail(p,'Layer finish exceeds the pixel work budget. Use fewer softness steps or a smaller plate.');
  return {gain,saturation,softness,tint,tintStrength,mask:mask?.rgba,active};
 });
 let data=bitmap.rgba;
 for(const {gain,saturation,softness,tint,tintStrength,mask,active} of steps){
  if(!active)continue;
  const next=new Uint8Array(data);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const p=(y*w+x)*4, coverage=mask?mask[p+3]/255:1;
   if(!coverage||!data[p+3])continue;
   const r=linear[data[p]],g=linear[data[p+1]],b=linear[data[p+2]];
   let R=r,G=g,B=b;
   if(softness){
    let rr=0,gg=0,bb=0,weight=0;
    for(let j=Math.max(0,y-1);j<=Math.min(h-1,y+1);j++)for(let i=Math.max(0,x-1);i<=Math.min(w-1,x+1);i++){
     const q=(j*w+i)*4,a=data[q+3]*(mask?mask[q+3]/255:1);
     rr+=a*linear[data[q]];gg+=a*linear[data[q+1]];bb+=a*linear[data[q+2]];weight+=a;
    }
    R=lerp(R,rr/weight,softness);G=lerp(G,gg/weight,softness);B=lerp(B,bb/weight,softness);
   }
   const lum=.2126*R+.7152*G+.0722*B;
   R=clamp(lerp(lum,R,saturation)*gain);G=clamp(lerp(lum,G,saturation)*gain);B=clamp(lerp(lum,B,saturation)*gain);
   if(tintStrength){
    R=lerp(R,tint[0],tintStrength);G=lerp(G,tint[1],tintStrength);B=lerp(B,tint[2],tintStrength);
   }
   next[p]=srgb(lerp(r,R,coverage));next[p+1]=srgb(lerp(g,G,coverage));next[p+2]=srgb(lerp(b,B,coverage));
  }
  data=next;
 }
 return data===bitmap.rgba?bitmap:{...bitmap,rgba:data};
}
