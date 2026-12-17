import {contactMask} from './contact-mask.js';
import {waterRipples} from './waterline.js';
import {RecipeError} from './compile.js';
import {drawBrush,prepareBrush,type BrushPath} from './brush.js';
type Pair=readonly [number,number];
export type PaintBitmap={width:number;height:number;rgba:Uint8Array};
export type DepthGrade={preset?:'near'|'middle'|'far';contrast?:number;pivot?:number;saturation?:number;color?:string;haze?:number|Pair;clip?:string};
export type PaintLayer={layer:string;opacity?:number;gain?:number;/** Radius in pixels; fractional radii blend adjacent integer-radius filters in linear light. */softness?:number;grade?:DepthGrade|readonly DepthGrade[]};
export type PaintWash={center:Pair;radius:Pair;color:string;opacity:number;falloff?:number;mode?:'over'|'screen'|'multiply';alphaMode?:'over'|'preserve';angle?:number;clip?:string};
export type PaintStroke={strokes:readonly BrushPath[];color:string;opacity:number;mode?:PaintWash['mode'];alphaMode?:PaintWash['alphaMode'];clip?:string;feather?:number;roughness?:number;seed?:number};
export type PaintContact={occluder:string;receiver?:string;offset:Pair;blur?:number;edge?:'inside'|'outside';color?:string;opacity:number;mode?:PaintWash['mode'];alphaMode?:PaintWash['alphaMode']};
export type PaintReflection={normals:string;direction:readonly [number,number,number];spread:number;color:string;opacity:number;clip?:string;mode?:PaintWash['mode'];alphaMode?:PaintWash['alphaMode']};
/** Draw a flat water cross-section below a screen-space Y, with broken marks in a thin surface band. */
export type PaintWaterline={waterline:number;color:string;opacity?:number;rippleColor?:string;band?:number;rippleOpacity?:number;spacing?:number;seed?:number;phase?:number;originX?:number;clip?:string};
/** Start against an opaque #RRGGBB fill or transparent RGBA. */
export type PaintPlan={width:number;height:number;background:string;ops:readonly (PaintLayer|PaintWash|PaintStroke|PaintContact|PaintReflection|PaintWaterline)[];grain?:{seed:number;strength:number}};
const fail=(path:string,message:string):never=>{throw new RecipeError([{path,message,code:'PAINT',severity:'error'}]);};
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const toL=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const toS=(v:number)=>v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055;
const lut=Float32Array.from({length:256},(_,i)=>toL(i/255));
const col=(x:unknown,p:string)=>{
 if(typeof x!=='string'||!/^#[0-9a-f]{6}$/i.test(x))return fail(p,'Use a six-digit sRGB color, such as #272749.');
 return [1,3,5].map(i=>lut[parseInt(x.slice(i,i+2),16)]);
};
const num=(n:unknown,a:number,b:number,p:string)=>typeof n==='number'&&Number.isFinite(n)&&n>=a&&n<=b?n:fail(p,'Use a finite number from '+a+' to '+b+'.');
const MAX_SIDE=4096,MAX_PIXELS=8_400_000,MAX_FRAME_WORK=420_000_000,MAX_BRUSH_WORK=80_000_000;
const width=(n:unknown,p:string)=>Number.isInteger(n)?num(n,2,MAX_SIDE,p):fail(p,'Use an integer dimension.');
/** Share size validation with the CLI so oversized jobs fail before PNG decoding. */
export function paintDimensions(widthInput:unknown,heightInput:unknown){
 const w=width(widthInput,'$paint.width'),h=width(heightInput,'$paint.height');
 if(w*h>MAX_PIXELS)return fail('$paint','Frame area exceeds 8.4 million pixels. Reduce render resolution or split the output into plates.');
 return {width:w,height:h};
}
const object=(v:unknown,p:string,keys:string[])=>{
 if(!v||typeof v!=='object'||Array.isArray(v))return fail(p,'Expected an object.');
 const o=v as Record<string,unknown>;for(const k of Object.keys(o))if(!keys.includes(k))fail(p+'.'+k,'Unknown field. Allowed: '+keys.join(', ')+'.');
 return o;
};
const pair=(a:unknown,min:number,max:number,p:string)=>{
 if(!Array.isArray(a)||a.length!==2)return fail(p,'Use [x,y].');
 return [num(a[0],min,max,p+'.0'),num(a[1],min,max,p+'.1')] as const;
};
const blend=(a:number,b:number,t:number)=>a+(b-a)*t;
const gradePresets={
 near:{contrast:1.12,saturation:1.07,haze:[0,0]},
 middle:{contrast:1,saturation:.96,haze:[.012,.026]},
 far:{contrast:.83,saturation:.72,haze:[.04,.075]}
} as const;
function prepareGrade(input:unknown,p:string){
 const o=object(input,p,['preset','contrast','pivot','saturation','color','haze','clip']),k=o.preset;
 if(k!==undefined&&k!=='near'&&k!=='middle'&&k!=='far')return fail(p+'.preset','Pick near, middle or far.');
 const d=k===undefined?{contrast:1,saturation:1,haze:[0,0] as const}:gradePresets[k];
 const haze=o.haze===undefined?d.haze:Array.isArray(o.haze)?pair(o.haze,0,.65,p+'.haze'):
  [num(o.haze,0,.65,p+'.haze'),num(o.haze,0,.65,p+'.haze')] as const;
 return {haze,contrast:num(o.contrast??d.contrast,.2,3,p+'.contrast'),
  saturation:num(o.saturation??d.saturation,0,2,p+'.saturation'),
  pivot:Math.max(.0001,Math.min(.9999,toL(num(o.pivot??.23,0,1,p+'.pivot')))),
  color:col(o.color??'#445675',p+'.color'),clip:o.clip};
}
function rand(i:number){
 i=Math.imul(i^(i>>>16),0x7feb352d);i=Math.imul(i^(i>>>15),0x846ca68b);return ((i^(i>>>16))>>>0)/0xffffffff;
}
// Premultiplied local blur affects shading only. Reuse original alpha when compositing.
function* softenRows(img:PaintBitmap,r:number){
 const {width:w,height:h,rgba}=img,stride=w*4,rows=Math.min(h,2*r+1),
  ring=new Float32Array(stride*rows),sums=new Float64Array(stride),value=new Float32Array(stride);
 // Preserve the order of additions for each channel, and keep the previous
 // Float32 rounding of the horizontal pass. Only 2r+1 rows are live.
 const row=(y:number)=>{
  const off=(y%rows)*stride,horizontal=[0,0,0,0];
  const apply=(x:number,side:number)=>{
   if(x<0||x>=w)return;
   const i=(y*w+x)*4,a=rgba[i+3]/255;
   for(let k=0;k<3;k++)horizontal[k]+=side*a*lut[rgba[i+k]];
   horizontal[3]+=side*a;
  };
  for(let j=0;j<=r;j++)apply(j,1);
  for(let x=0;x<w;x++){
   ring.set(horizontal,off+x*4);
   apply(x-r,-1);apply(x+r+1,1);
  }
 };
 const apply=(y:number,side:number)=>{
  const off=(y%rows)*stride;
  for(let x=0;x<stride;x++)sums[x]+=side*ring[off+x];
 };
 for(let y=0;y<=Math.min(r,h-1);y++){row(y);apply(y,1);}
 for(let y=0;y<h;y++){
  const off=y*stride;
  for(let x=0;x<stride;x+=4){
   const a=sums[x+3],i=off+x;
   for(let k=0;k<3;k++)value[x+k]=a>1e-10?clamp(sums[x+k]/a):lut[rgba[i+k]];
  }
  // The caller consumes this row before advancing the generator.
  yield value;
  if(y-r>=0)apply(y-r,-1);
  if(y+r+1<h){row(y+r+1);apply(y+r+1,1);}
 }
}
/** Paint frame from editable transparent captures + analytical lighting. Never fetches assets. */
export function paintFrame(input:PaintPlan,layers:ReadonlyMap<string,PaintBitmap>){
 const raw=object(input,'$paint',['width','height','background','ops','grain']),{width:w,height:h}=paintDimensions(raw.width,raw.height);
 const bg=raw.background==='transparent'?undefined:col(raw.background,'$paint.background');
 if(!Array.isArray(raw.ops)||raw.ops.length<1||raw.ops.length>64)return fail('$paint.ops','Use 1–64 ordered layer, wash, stroke, contact, reflection or waterline operations.');
 const bitmap=(id:unknown,p:string)=>{
  const layer=typeof id==='string'?layers.get(id):undefined;
  if(!layer)return fail(p,'Unknown layer ID.');
  if(layer.width!==w||layer.height!==h||!(layer.rgba instanceof Uint8Array)||layer.rgba.length!==w*h*4)
   return fail(p,'Rasters must be RGBA8 and match the exact frame size.');
  return layer;
 };
 const blendMode=(m:unknown,p:string)=>m===undefined?'over':m==='over'||m==='screen'||m==='multiply'?m:fail(p,'Use over, screen or multiply.');
 const preserveAlpha=(v:unknown,p:string)=>v==='preserve'?true:v===undefined||v==='over'?false:fail(p,'Use over or preserve.');
 // Keep the original guard for sprite-sized frames; room-sized frames get
 // a bigger budget, and both benefit from sparse brush tiling.
 const brushLimit=w*h<=2_100_000?20_000_000:MAX_BRUSH_WORK,roomWork=w*h>2_100_000||raw.ops.length>40;
 let brushWork=0,totalPaths=0,contacts=0,reflections=0,waters=0,frameWork=w*h*2;
 const countWork=(work:number,path:string)=>{
  frameWork+=work;
  if(roomWork&&frameWork>MAX_FRAME_WORK)fail(path,'Painting exceeds the frame work budget. Reduce resolution, split layers, or use fewer full-frame effects.');
 };
 // Validate every operation before allocating or painting any frame.
 const ops=raw.ops.map((item,i)=>{
  const p='$paint.ops.'+i,has=(key:string)=>!!item&&typeof item==='object'&&Object.hasOwn(item,key);
  if(has('layer')){
   const o=object(item,p,['layer','opacity','gain','softness','grade']),layer=bitmap(o.layer,p+'.layer');
   const softness=num(o.softness??0,0,12,p+'.softness');
   const values=o.grade===undefined?[]:Array.isArray(o.grade)?o.grade:[o.grade];
   if(values.length>4)return fail(p+'.grade','Use up to four ordered grades on a layer.');
   countWork(w*h*(1+values.length+2*(Number(softness>=1)+Number(softness%1!==0))),p);
   const grade=values.map((x,i)=>{
    const at=p+'.grade'+(Array.isArray(o.grade)?'.'+i:''),g=prepareGrade(x,at);
    return {...g,clip:g.clip===undefined?undefined:bitmap(g.clip,at+'.clip')};
   });
   return {layer,softness,opacity:num(o.opacity??1,0,1,p+'.opacity'),gain:num(o.gain??1,0,4,p+'.gain'),grade} as const;
  }
  if(has('waterline')){
   const o=object(item,p,['waterline','color','opacity','rippleColor','band','rippleOpacity','spacing','seed','phase','originX','clip']);
   if(++waters>8)return fail(p+'.waterline','Use at most eight waterline operations per frame.');
   const waterline=num(o.waterline,0,h,p+'.waterline'),band=num(o.band??12,0,64,p+'.band'),seed=num(o.seed??0,0,0x7fffffff,p+'.seed');
   if(!Number.isInteger(seed))return fail(p+'.seed','Use a whole number.');
   const rippleColor=col(o.rippleColor??'#756b60',p+'.rippleColor'),opacity=num(o.opacity??1,0,1,p+'.opacity');
   const rippleOpacity=num(o.rippleOpacity??.55,0,1,p+'.rippleOpacity'),spacing=num(o.spacing??24,6,128,p+'.spacing');
   const originX=num(o.originX??0,-8192,8192,p+'.originX');
   if(!Number.isInteger(originX))return fail(p+'.originX','Use a whole pixel offset for the shared water plate.');
   countWork(w*(h-Math.floor(waterline)+Math.ceil(band)*4),p);
   return {waterline,band,seed,spacing,originX,phase:num(o.phase??0,0,1,p+'.phase'),color:col(o.color,p+'.color'),
    rippleColor,opacity,rippleOpacity,clip:o.clip===undefined?undefined:bitmap(o.clip,p+'.clip')} as const;
  }
  if(has('normals')){
   const o=object(item,p,['normals','direction','spread','color','opacity','clip','mode','alphaMode']);
   if(++reflections>12)return fail(p+'.normals','Use at most 12 reflection operations per frame.');
   countWork(w*h*2,p);
   if(!Array.isArray(o.direction)||o.direction.length!==3)return fail(p+'.direction','Use non-zero [x,y,z] in camera space.');
   const dir=o.direction.map((n,i)=>num(n,-100,100,p+'.direction.'+i)),len=Math.hypot(...dir);
   if(len<1e-6)return fail(p+'.direction','Use a non-zero direction.');
   return {normals:bitmap(o.normals,p+'.normals'),direction:dir.map(x=>x/len),spread:num(o.spread,.002,2,p+'.spread'),
    opacity:num(o.opacity,0,1,p+'.opacity'),color:col(o.color,p+'.color'),mode:blendMode(o.mode??'screen',p+'.mode'),preserve:preserveAlpha(o.alphaMode,p+'.alphaMode'),
    clip:o.clip===undefined?undefined:bitmap(o.clip,p+'.clip')} as const;
  }
  if(has('occluder')){
   const o=object(item,p,['occluder','receiver','offset','blur','edge','color','opacity','mode','alphaMode']);
   if(++contacts>12)return fail(p+'.occluder','Use at most 12 contact operations per frame.');
   const occluder=bitmap(o.occluder,p+'.occluder'),receiver=o.receiver===undefined?undefined:bitmap(o.receiver,p+'.receiver');
   const blur=num(o.blur??4,0,48,p+'.blur'),edge=o.edge??'outside';
   if(!Number.isInteger(blur))return fail(p+'.blur','Use a whole pixel radius.');
   if(edge!=='outside'&&edge!=='inside')return fail(p+'.edge','Choose outside or inside.');
   countWork(w*h*(blur>1?6:blur?4:2),p);
   return {occluder,receiver,offset:pair(o.offset,-96,96,p+'.offset'),blur,edge,
    color:col(o.color??'#000000',p+'.color'),opacity:num(o.opacity,0,1,p+'.opacity'),
    mode:blendMode(o.mode??'multiply',p+'.mode'),preserve:preserveAlpha(o.alphaMode,p+'.alphaMode')} as const;
  }
  if(has('strokes')){
   const o=object(item,p,['strokes','color','opacity','mode','alphaMode','clip','roughness','feather','seed']);
   if(!Array.isArray(o.strokes)||o.strokes.length<1||o.strokes.length>128)
    return fail(p+'.strokes','Use 1–128 paths in a stroke group.');
   totalPaths+=o.strokes.length;if(totalPaths>512)return fail(p+'.strokes','Use at most 512 brush paths per frame.');
   const paths:BrushPath[]=o.strokes.map((path,i)=>{
    const at=p+'.strokes.'+i;
    if(!Array.isArray(path)||path.length<2||path.length>32)return fail(at,'Use 2–32 [x,y,radius] knots.');
    return path.map((v,j)=>{
     const pt=at+'.'+j;
     if(!Array.isArray(v)||v.length!==3)return fail(pt,'Use [x,y,radius] in pixels.');
     return [num(v[0],-4096,8192,pt+'.0'),num(v[1],-4096,8192,pt+'.1'),num(v[2],.15,128,pt+'.2')] as const;
    });
   });
   const seed=num(o.seed??0,0,0x7fffffff,p+'.seed');
   if(!Number.isInteger(seed))return fail(p+'.seed','Use a whole number.');
   const {tiles,work}=prepareBrush(paths,w,h,brushLimit-brushWork);
   brushWork+=work;if(brushWork>brushLimit)return fail(p+'.strokes','Brush rasterization exceeds the frame budget. Use tighter radii or fewer paths.');
   countWork(work,p+'.strokes');
   return {tiles,seed,clip:o.clip===undefined?undefined:bitmap(o.clip,p+'.clip'),
    color:col(o.color,p+'.color'),opacity:num(o.opacity,0,1,p+'.opacity'),mode:blendMode(o.mode,p+'.mode'),preserve:preserveAlpha(o.alphaMode,p+'.alphaMode'),
    feather:num(o.feather??.25,0,1,p+'.feather'),roughness:num(o.roughness??0,0,1,p+'.roughness')} as const;
  }
  const o=object(item,p,['center','radius','color','opacity','falloff','mode','alphaMode','angle','clip']),mode=blendMode(o.mode,p+'.mode');
  const radius=pair(o.radius,.2,8192,p+'.radius');
  countWork(Math.min(w*h,Math.ceil(2*Math.max(...radius)+2)**2),p);
  return {center:pair(o.center,-4096,8192,p+'.center'),radius,color:col(o.color,p+'.color'),
   clip:o.clip===undefined?undefined:bitmap(o.clip,p+'.clip'),opacity:num(o.opacity,0,1,p+'.opacity'),falloff:num(o.falloff??2,1,8,p+'.falloff'),angle:num(o.angle??0,-360,360,p+'.angle')*Math.PI/180,mode,preserve:preserveAlpha(o.alphaMode,p+'.alphaMode')} as const;
 });
 let grain=0,seed=0;
 if(raw.grain!==undefined){
  const g=object(raw.grain,'$paint.grain',['seed','strength']);grain=num(g.strength,0,.18,'$paint.grain.strength');
  seed=num(g.seed,0,0x7fffffff,'$paint.grain.seed');
  if(!Number.isInteger(seed))return fail('$paint.grain.seed','Use a whole number.');
 }
 const rgb=new Float32Array(w*h*3),alpha=bg?undefined:new Float64Array(w*h);
 if(bg)for(let i=0;i<rgb.length;i+=3){rgb[i]=bg[0];rgb[i+1]=bg[1];rgb[i+2]=bg[2];}
 // Keep alpha in Float64 so half-byte ties round correctly. Preserve the
 // existing opaque fast path (no per-pixel alpha allocation).
 /** Return source interpolation weight in straight linear RGB for source-over. */
 function coverage(p:number,a:number){
  if(!alpha)return a;
  const after=a+alpha[p]*(1-a);
  alpha[p]=after;
  return a/after;
 }
 function pigment(j:number,a:number,color:number[],mode:'over'|'screen'|'multiply',preserve:boolean){
  if(!a)return;
  const d=alpha?.[j/3]??1;
  if(!d&&preserve)return;
  if(alpha&&!preserve&&d<1&&mode!=='over'){
   // A blend mode only sees destination color where the destination actually
   // covers the pixel. The portion over empty canvas keeps the source color.
   const mix=coverage(j/3,a);
   for(let k=0;k<3;k++){
    const v=rgb[j+k],c=color[k],overlap=mode==='screen'?v+(1-v)*c:v*c;
    rgb[j+k]=blend(v,blend(c,overlap,d),mix);
   }
   return;
  }
  if(alpha&&!preserve)a=coverage(j/3,a);
  for(let k=0;k<3;k++){
   const v=rgb[j+k],c=color[k];
   rgb[j+k]=mode==='screen'?v+(1-v)*c*a:mode==='multiply'?v*(1-(1-c)*a):blend(v,c,a);
  }
 }
 for(const op of ops){
  if('layer' in op&&op.layer){
   const rgba=op.layer.rgba,r=Math.floor(op.softness),mix=op.softness-r;
   const lowRows=r?softenRows(op.layer,r):undefined,highRows=mix?softenRows(op.layer,r+1):undefined;
   for(let y=0;y<h;y++){
    const start=y*w,end=start+w,offset=start*4,low=lowRows?.next().value,high=highRows?.next().value;
    const channel=(i:number)=>high?blend(low?low[i-offset]:lut[rgba[i]],high[i-offset],mix):low?low[i-offset]:lut[rgba[i]];
    if(!op.grade.length){
     for(let p=start;p<end;p++){
      const i=p*4,j=p*3;let a=rgba[i+3]/255*op.opacity;if(!a)continue;a=coverage(p,a);
      for(let k=0;k<3;k++)rgb[j+k]=blend(rgb[j+k],clamp(channel(i+k)*op.gain),a);
     }
     continue;
    }
    const grades=op.grade.map(g=>({...g,fog:blend(g.haze[0],g.haze[1],y/(h-1))}));
    for(let p=start;p<end;p++){
     const i=p*4,j=p*3;let a=rgba[i+3]/255*op.opacity;if(!a)continue;a=coverage(p,a);
     let r=clamp(channel(i)*op.gain),
      gg=clamp(channel(i+1)*op.gain),
      b=clamp(channel(i+2)*op.gain);
     for(const g of grades){
      const m=g.clip?g.clip.rgba[i+3]/255:1;if(!m)continue;
      const l=clamp(r*.2126+gg*.7152+b*.0722);
      const step=g.contrast===1?l:l<=g.pivot?g.pivot*(l/g.pivot)**g.contrast:
       1-(1-g.pivot)*((1-l)/(1-g.pivot))**g.contrast;
      r=blend(r,blend(clamp(step+(r-l)*g.saturation),g.color[0],g.fog),m);
      gg=blend(gg,blend(clamp(step+(gg-l)*g.saturation),g.color[1],g.fog),m);
      b=blend(b,blend(clamp(step+(b-l)*g.saturation),g.color[2],g.fog),m);
     }
     rgb[j]=blend(rgb[j],r,a);rgb[j+1]=blend(rgb[j+1],gg,a);rgb[j+2]=blend(rgb[j+2],b,a);
    }
   }
  }else if('waterline' in op&&op.waterline!==undefined){
   if(!op.opacity)continue;
   const {waterline,seed,spacing,phase,originX,band,clip,color,rippleColor,rippleOpacity}=op;
   const {rowStart,marks}=waterRipples(w,h,waterline,rippleOpacity?band:0,spacing,seed,phase,originX);
   for(let y=rowStart;y<h;y++){
    const rowOpacity=op.opacity*clamp(y+1-waterline);
    for(let x=0;x<w;x++){
     const p=y*w+x,i=p*4,j=p*3, a=rowOpacity*(clip?clip.rgba[i+3]/255:1);
     if(!a)continue;
     // Ripples tint the water rather than adding another layer of coverage.
     // This keeps phase from changing antialiased mask edges.
     const t=(marks[(y-rowStart)*w+x]??0)*rippleOpacity;
     const m=coverage(p,a);
     for(let k=0;k<3;k++)rgb[j+k]=blend(rgb[j+k],blend(color[k],rippleColor[k],t),m);
    }
   }
  }else if('normals' in op&&op.normals){
   if(!op.opacity)continue;
   const a=op.normals.rgba,clip=op.clip?.rgba,[lx,ly,lz]=op.direction;
   for(let i=0,j=0;i<a.length;i+=4,j+=3){
    if(!a[i+3]||(clip&&!clip[i+3]))continue;
    const nx=a[i]/127.5-1,ny=a[i+1]/127.5-1,nz=a[i+2]/127.5-1,n=Math.hypot(nx,ny,nz);
    if(n<.05)continue;
    const u=clamp((nx*lx+ny*ly+nz*lz)/n/op.spread+1-1/op.spread);
    const opacity=op.opacity*u*u*(3-2*u)*a[i+3]/255*(clip?clip[i+3]/255:1);
    pigment(j,opacity,op.color,op.mode,op.preserve);
   }
  }else if('occluder' in op&&op.occluder){
   if(!op.opacity)continue;
   const a=op.occluder.rgba,r=op.receiver?.rgba,field=contactMask(a,w,h,...op.offset,op.blur),inner=op.edge==='inside';
   for(let i=0,k=3;i<field.length;i++,k+=4){
    const coverage=inner?a[k]/255*(1-field[i]):(1-a[k]/255)*field[i];
    const receiver=r?r[k]/255:1;
    pigment(i*3,coverage*receiver*op.opacity,op.color,op.mode,op.preserve);
   }
  }else if('tiles' in op&&op.tiles){
   drawBrush(op.tiles,w,op.feather,op.roughness,op.seed,(i,coverage)=>{
    const a=op.opacity*coverage*(op.clip?op.clip.rgba[i*4+3]/255:1);
    pigment(i*3,a,op.color,op.mode,op.preserve);
   });
  }else if('center' in op&&op.center){
   const [cx,cy]=op.center,[rx,ry]=op.radius;
   const sn=Math.sin(op.angle),cs=Math.cos(op.angle),extentX=Math.hypot(rx*cs,ry*sn),extentY=Math.hypot(rx*sn,ry*cs);
   for(let y=Math.max(0,Math.floor(cy-extentY));y<Math.min(h,Math.ceil(cy+extentY));y++)
    for(let x=Math.max(0,Math.floor(cx-extentX));x<Math.min(w,Math.ceil(cx+extentX));x++){
     const xx=x+.5-cx,yy=y+.5-cy,dx=(xx*cs+yy*sn)/rx,dy=(-xx*sn+yy*cs)/ry;
     const d=dx*dx+dy*dy;if(d>=1)continue;
     const i=y*w+x,a=op.opacity*(1-d)**op.falloff*(op.clip?op.clip.rgba[i*4+3]/255:1),j=i*3;
     pigment(j,a,op.color,op.mode,op.preserve);
    }
  }
 }
 const rgba=new Uint8Array(w*h*4);
 for(let i=0,j=0;i<rgba.length;i+=4,j+=3){
  const a=alpha?Math.round(255*clamp(alpha[i>>2])):255;
  if(!a)continue; // Preserve canonical transparent black even below 1/255.
  const g=grain?(rand((i>>2)^seed)-.5)*grain:0;
  for(let k=0;k<3;k++){
   const d=toS(clamp(rgb[j+k]));rgba[i+k]=Math.round(255*clamp(d+g*Math.sqrt(d)));
  }
  rgba[i+3]=a;
 }
 return {width:w,height:h,rgba};
}
