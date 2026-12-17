import type {PaintBitmap} from './paint.js';
export type InkBand={at:number;color:string};
export type InkSpriteOptions={
  /** sRGB luminance thresholds, beginning at 0. A band is held until the next threshold. */
  palette:readonly InkBand[];
  /** Width around each threshold for the transition; 0 gives discrete bands. */
  transition?:number;
  /** Fraction of original RGB retained so material hue can show through. */
  retainColor?:number;
  /** Alpha-aware prefilter of color only; useful for hard facet boundaries. */
  softness?:number;
  /** Strength of deterministic fine paper grain and coarse pigment pooling. */
  grain?:number;
  pigment?:number;
  seed?:number;
  /** Opt-in directional dry-brush tooth. Changes pigment coverage but never alpha. */
  dryBrush?:{strength:number;scalePx?:number;angle?:number;elongation?:number};
  /** Interior-only edge based on surrounding alpha. Does not extend the sprite. */
  edge?:{color:string;radius:number;strength:number;
   /** 0 keeps the soft legacy contour; 1 switches to a crisp interior ink line. */
   hardness?:number;
   /** Deterministic variation in line coverage. Does not deform the silhouette. */
   variation?:number;
  };
};
type RGB=[number,number,number];
export const inkBitmapLimits={side:4096,pixels:8_400_000} as const;
const saturate=(x:number)=>Math.min(1,Math.max(0,x));
const value=(x:unknown,lo:number,hi:number,label:string)=>{
 if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError(label+' must be from '+lo+' to '+hi+'.');return x;
};
const rgb=(x:unknown):RGB=>{
 if(typeof x!=='string'||!/^#[0-9a-f]{6}$/i.test(x))throw new RangeError('Use a six-digit ink color.');
 return [parseInt(x.slice(1,3),16),parseInt(x.slice(3,5),16),parseInt(x.slice(5,7),16)];
};
const keys=(o:object,k:readonly string[])=>{
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(x=>!k.includes(x)))
  throw new TypeError('Invalid ink sprite fields. Allowed: '+k.join(', ')+'.');
};
const mix=(a:number,b:number,w:number)=>a+(b-a)*w;
const smooth=(t:number)=>t*t*(3-2*t);
function noise(x:number,y:number,seed:number){
 let n=Math.imul(x,0x7feb352d)^Math.imul(y,0x846ca68b)^seed;
 n=Math.imul(n^(n>>>16),0x45d9f3b);n=Math.imul(n^(n>>>16),0x45d9f3b);
 return ((n^(n>>>16))>>>0)/0xffffffff-.5;
}
function mottled(x:number,y:number,seed:number){
 const ix=Math.floor(x),iy=Math.floor(y),sx=smooth(x-ix),sy=smooth(y-iy);
 return mix(mix(noise(ix,iy,seed),noise(ix+1,iy,seed),sx),
  mix(noise(ix,iy+1,seed),noise(ix+1,iy+1,seed),sx),sy);
}
/** Converts a shaded render into art-directed ink/paper color bands. Gold,
 * bloom, or cast shadows outside the cutout should be authored as separate layers. */
export function inkSprite({width,height,rgba}:PaintBitmap,options:InkSpriteOptions):PaintBitmap{
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||width>inkBitmapLimits.side||height>inkBitmapLimits.side||width*height>inkBitmapLimits.pixels||
  !(rgba instanceof Uint8Array)||rgba.length!==4*width*height)
  throw new RangeError('Provide an 8-bit RGBA bitmap, 2–4096 px per side and up to 8.4 million pixels.');
 keys(options,['palette','transition','retainColor','softness','grain','pigment','seed','edge','dryBrush']);
 const {palette}=options;
 if(!Array.isArray(palette)||palette.length<2||palette.length>8)throw new RangeError('Use 2–8 ink bands.');
 const bands=palette.map((b,i)=>{
  keys(b,['at','color']);const at=value(b.at,0,1,'Band threshold');
  if(i===0?at!==0:at<=palette[i-1].at)throw new RangeError('Band thresholds must start at 0 and increase.');
  return {at,color:rgb(b.color)};
 });
 const transition=value(options.transition??.035,0,.35,'transition'),retain=value(options.retainColor??.18,0,1,'retainColor'),
  grain=value(options.grain??.09,0,.5,'grain'),pigment=value(options.pigment??.14,0,.5,'pigment'),seed=options.seed??0,softness=value(options.softness??0,0,1,'softness');
 if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new RangeError('Use an integer seed between 0 and 4294967295.');
 let brushStrength=0,uX=0,uY=0,vX=0,vY=0;
 if(options.dryBrush!==undefined){
  const d=options.dryBrush;keys(d,['strength','scalePx','angle','elongation']);
  brushStrength=value(d.strength,0,1,'Dry-brush strength');
  const scale=value(d.scalePx??3,1,64,'Dry-brush scalePx'),
   angle=value(d.angle??25,-360,360,'Dry-brush angle')*Math.PI/180,
   elongation=value(d.elongation??4,1,24,'Dry-brush elongation');
  uX=Math.cos(angle)/(scale*elongation);uY=Math.sin(angle)/(scale*elongation);
  vX=-Math.sin(angle)/scale;vY=Math.cos(angle)/scale;
 }
 let edge:RGB|undefined,radius=0,edgeStrength=0,hardness=0,variation=0;
 if(options.edge!==undefined){
  keys(options.edge,['color','radius','strength','hardness','variation']);const e=options.edge;
  edge=rgb(e.color);radius=value(e.radius,1,12,'Edge radius');edgeStrength=value(e.strength,0,1,'Edge strength');
  hardness=value(e.hardness??0,0,1,'Edge hardness');variation=value(e.variation??0,0,.5,'Edge variation');
  if(!Number.isInteger(radius))throw new RangeError('Edge radius must be an integer.');
 }
 const samples=edgeStrength?[[radius,0],[-radius,0],[0,radius],[0,-radius],
  [Math.round(radius*.707),Math.round(radius*.707)],[-Math.round(radius*.707),Math.round(radius*.707)],
  [Math.round(radius*.707),-Math.round(radius*.707)],[-Math.round(radius*.707),-Math.round(radius*.707)]]:null;
 const ramp=(lum:number)=>{
  let color=bands[0].color;
  for(let i=1;i<bands.length;i++){
   const cur=bands[i],prev=bands[i-1],
    half=Math.min(transition*.5,(cur.at-prev.at)*.45,i+1<bands.length?(bands[i+1].at-cur.at)*.45:Infinity);
   if(lum<cur.at-half)break;
   if(half&&lum<cur.at+half){
    const w=smooth((lum-cur.at+half)/(2*half));
    return [mix(prev.color[0],cur.color[0],w),mix(prev.color[1],cur.color[1],w),mix(prev.color[2],cur.color[2],w)];
   }
   color=cur.color;
  }
  return color;
 };
 const lut=Array.from({length:1025},(_,i)=>ramp(i/1024));
 const out=new Uint8Array(rgba.length);
 for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i+=4){
  const a=rgba[i+3];
  if(a===0)continue; // sanitize invisible RGB to avoid a fringe after resampling
  const fine=grain?noise(x,y,seed):0,pool=pigment?mottled(x/7,y/5,seed^0x45d9f3b):0;
  const fleck=grain*fine+pigment*pool;
  let r=rgba[i],g=rgba[i+1],b=rgba[i+2];
  if(softness){
   let ar=0,ag=0,ab=0,sum=0;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    const xx=x+dx,yy=y+dy;
    if(xx<0||xx>=width||yy<0||yy>=height)continue;
    const p=(yy*width+xx)*4,w=rgba[p+3]*(!dx&&!dy?4:dx&&dy?1:2);
    ar+=rgba[p]*w;ag+=rgba[p+1]*w;ab+=rgba[p+2]*w;sum+=w;
   }
   // Center is covered, so the sum cannot be zero.
   r=mix(r,ar/sum,softness);g=mix(g,ag/sum,softness);b=mix(b,ab/sum,softness);
  }
  const source=[r,g,b];
  const luma=(.2126*r+.7152*g+.0722*b)/255;
  // Raised fibres skip some ink in strokes, largely in the middle values. Black
  // silhouettes, paper whites and alpha stay put rather than growing a halo.
  const tooth=brushStrength?brushStrength*
   smooth(saturate((mottled(x*uX+y*uY,x*vX+y*vY,seed^0x53a9)+.25)/.67))*
   (4*luma*(1-luma))**2:0;
  const lum=saturate(luma+fleck*.27+tooth*.085);
  const tone=lut[Math.round(lum*1024)];let edgeMix=0;
  if(samples){
   let missing=0;
   for(const [dx,dy] of samples){
    const xx=x+dx,yy=y+dy;
    const near=xx>=0&&xx<width&&yy>=0&&yy<height?rgba[(yy*width+xx)*4+3]:0;
    missing+=Math.max(0,a-near)/255;
   }
   let contour=saturate(missing/samples.length*2.6);
   if(contour&&variation) contour=saturate(contour*(1+2*variation*mottled(x/4,y/4,seed^0x3a6129)));
   edgeMix=edgeStrength*mix(contour,smooth(saturate((contour-.2)/.32)),hardness);
  }
  for(let c=0;c<3;c++){
   const base=mix(tone[c],source[c],retain);
   out[i+c]=Math.round(255*saturate(mix(base,edge?.[c]??base,edgeMix*(1-tooth*.35))/255+fleck*.35+tooth*.022));
  }
  out[i+3]=a;
 }
 return {width,height,rgba:out};
}
