/** Optional optical surface recipes. No material in this module changes collision,
 * gameplay friction, coverage, or the source pixel grid. */
const profiles={
 dampWood:{tint:'#69594a',gain:.78,chroma:.72,mix:.18,grain:.38,scale:1,axis:[3,31]},
 dryStraw:{tint:'#b39360',gain:1.1,chroma:.96,mix:.15,grain:.48,scale:1,axis:[3,19]},
 inkGlass:{tint:'#7b807d',gain:.9,chroma:.44,mix:.21,grain:.2,scale:1,axis:[42,4]},
 blackWater:{tint:'#292f2d',gain:.58,chroma:.65,mix:.12,grain:.34,scale:1,axis:[37,3]}
};
const keys=['preset','strength','seed','mask','grain','scale','tint'];
const linear=Float64Array.from({length:256},(_,i)=>{
 const v=i/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
});
const sat=n=>Math.min(1,Math.max(0,n));
const display=n=>Math.round(255*(n<=.0031308?n*12.92:1.055*n**(1/2.4)-.055));
const lerp=(a,b,t)=>a+(b-a)*t;
const error=(p,message)=>{throw Object.assign(new Error(message),{diagnostics:[{code:'ROOM_MATERIAL',path:p,message,severity:'error'}]});};
const number=(n,lo,hi,path,integer=false)=>typeof n==='number'&&Number.isFinite(n)&&n>=lo&&n<=hi&&(!integer||Number.isInteger(n))?n
 :error(path,`Expected ${integer?'a whole':'a finite'} number from ${lo} to ${hi}.`);
function valid(b,w,h){
 return b?.width===w&&b?.height===h&&b.rgba instanceof Uint8Array&&b.rgba.length===w*h*4;
}
function hash(x,y,seed){
 let q=Math.imul(x,0x517cc1b7)^Math.imul(y,0x9e3779b9)^seed;
 q=Math.imul(q^(q>>>16),0x7feb352d);q=Math.imul(q^(q>>>15),0x846ca68b);
 return ((q^(q>>>16))>>>0)/0xffffffff;
}
function tooth(x,y,seed){
 const i=Math.floor(x),j=Math.floor(y),dx=x-i,dy=y-j;
 const t=dx*dx*(3-2*dx),u=dy*dy*(3-2*dy);
 return lerp(lerp(hash(i,j,seed),hash(i+1,j,seed),t),lerp(hash(i,j+1,seed),hash(i+1,j+1,seed),t),u);
}
const rgbTint=(color,p)=>{
 if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))error(p,'Use a color such as #69594a.');
 return [1,3,5].map(i=>linear[parseInt(color.slice(i,i+2),16)]);
};
export function applyRoomMaterial(bitmap,spec,getMask,path='$room.material',origin=[0,0]){
 if(spec===undefined)return bitmap;
 if(typeof spec==='string')spec={preset:spec};
 if(!spec||typeof spec!=='object'||Array.isArray(spec))error(path,'Name a preset or use a material object.');
 for(const key of Object.keys(spec))if(!keys.includes(key))error(path+'.'+key,'Unknown material field.');
 const preset=spec.preset;
 if(typeof preset!=='string'||!Object.hasOwn(profiles,preset))error(path+'.preset','Use '+Object.keys(profiles).join(', ')+'.');
 const p=profiles[preset],{width:w,height:h,rgba}=bitmap??{};
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>8192||h>8192||w*h>8_400_000||!valid(bitmap,w,h))
  error(path,'Expected a registered RGBA bitmap within 8.4 million pixels.');
 if(!Array.isArray(origin)||origin.length!==2)error(path+'.origin','Use a world pixel point [x,y].');
 const ox=number(origin[0],-100000,100000,path+'.origin.0',true),oy=number(origin[1],-100000,100000,path+'.origin.1',true);
 const strength=number(spec.strength===undefined?.75:spec.strength,0,1,path+'.strength'),grain=number(spec.grain===undefined?p.grain:spec.grain,0,1,path+'.grain'),
  scale=number(spec.scale===undefined?p.scale:spec.scale,.5,4,path+'.scale'),seed=number(spec.seed===undefined?43:spec.seed,0,0xffffffff,path+'.seed',true);
 const tint=rgbTint(spec.tint===undefined?p.tint:spec.tint,path+'.tint');
 let mask;
 if(spec.mask!==undefined){
  if(typeof spec.mask!=='string'||!spec.mask||typeof getMask!=='function')error(path+'.mask','Use a registered mask name.');
  const registered=getMask(spec.mask,path+'.mask');
  if(!valid(registered,w,h))error(path+'.mask','Mask must match the material source plate dimensions.');
  mask=registered.rgba;
 }
 if(!strength)return bitmap;
 const out=new Uint8Array(rgba),[ax,ay]=p.axis.map(n=>n*scale);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4,coverage=mask?mask[i+3]/255:1;
  if(!coverage||!rgba[i+3])continue;
  const wx=x+ox,wy=y+oy;
  // Angled straw, broad horizontal glaze, and long wood fibres remain
  // in object space. Interpolate cell corners to avoid rectangular tile seams.
  const u=(preset==='dryStraw'?wx-.23*wy:wx)/ax,v=wy/ay;
  const fleck=grain?grain*(tooth(u,v,seed)-.5)*.60:0;
  const r=linear[rgba[i]],g=linear[rgba[i+1]],b=linear[rgba[i+2]],l=.2126*r+.7152*g+.0722*b;
  const gain=p.gain+fleck;
  for(let k=0;k<3;k++){
   const source=k===0?r:k===1?g:b;
   const surface=lerp(sat(lerp(l,source,p.chroma)*gain),tint[k],p.mix);
   out[i+k]=display(sat(lerp(source,surface,strength*coverage)));
  }
 }
 return {...bitmap,rgba:out};
}
