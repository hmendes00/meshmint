import {outcome} from './outcome.js';
export type SilhouetteFrame = {width:number;height:number;rgba:Uint8Array};
export type SilhouetteOptions = {alpha?:number; minHeight?:number; minPadding?:number; minChange?:number; protect?:readonly {id:string;rect:readonly [number,number,number,number];maxChanged:number}[]};
/** Fixed-camera alpha audit, not an aesthetic or pose score. */
export function reviewCharacterSilhouette(before:SilhouetteFrame,after:SilhouetteFrame,o:SilhouetteOptions={}){
 const {width:w,height:h}=before;
 if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>8_388_608||after.width!==w||after.height!==h||before.rgba.length!==w*h*4||after.rgba.length!==w*h*4)
  throw Error('Use registered RGBA frames of matching nonempty dimensions (max 8,388,608 pixels).');
 const {alpha=128,minHeight=1,minPadding=0,minChange=0,protect=[]}=o;
 if(!Number.isInteger(alpha)||alpha<1||alpha>255||![minHeight,minPadding].every(v=>Number.isSafeInteger(v)&&v>=0)||!fraction(minChange))throw Error('Invalid silhouette threshold, padding, height, or change fraction.');
 if(!Array.isArray(protect)||protect.length>32)throw Error('Use up to 32 protected rectangles.');
 const ids=new Set();
 for(const {id,rect,maxChanged} of protect){
  if(!id||ids.has(id)||!Array.isArray(rect)||rect.length!==4||!rect.every(Number.isSafeInteger)||!fraction(maxChanged))throw Error('Use a unique ID, integer [x,y,width,height] and a change fraction for each protected rectangle.');
  ids.add(id);
  const [x,y,rw,rh]=rect;
  if(x<0||y<0||rw<1||rh<1||x+rw>w||y+rh>h)throw Error('Protected rectangle out of frame: '+id);
 }
 const a={left:w,top:h,right:-1,bottom:-1,count:0},b={...a};
 function take(v:typeof a,x:number,y:number){v.count++;v.left=Math.min(v.left,x);v.top=Math.min(v.top,y);v.right=Math.max(v.right,x);v.bottom=Math.max(v.bottom,y)}
 let added=0,removed=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const p=(y*w+x)*4+3, k=before.rgba[p]>=alpha,m=after.rgba[p]>=alpha;
  if(k)take(a,x,y);
  if(m)take(b,x,y);
  if(m&&!k)added++;
  if(k&&!m)removed++;
 }
 const union=a.count+added, changedFraction=union?(added+removed)/union:0;
 const issues:{code:string;detail:string}[]=[];
 const add=(code:string,detail:string)=>issues.push({code,detail});
 if(!a.count||!b.count)add('EMPTY',!a.count&&!b.count?'Both frames are empty.':!a.count?'Before frame is empty.':'After frame is empty.');
 const summarize=(f:typeof a)=>!f.count?null:{bounds:[f.left,f.top,f.right+1,f.bottom+1],height:f.bottom-f.top+1,padding:{left:f.left,right:w-1-f.right,top:f.top,bottom:h-1-f.bottom},pixels:f.count};
 const frames={before:summarize(a),after:summarize(b)};
 for(const frame of ['before','after'] as const){
  const f=frames[frame];if(!f)continue;
  if(f.pixels===w*h)add('OPAQUE_FRAME',frame+' fills the frame; use a transparent capture.');
  if(f.height<minHeight)add('TOO_SMALL',frame+' height is '+f.height+' px; requires '+minHeight+' px.');
  for(const [edge,n] of Object.entries(f.padding))if(n<minPadding)add('PADDING',frame+' '+edge+' needs '+(minPadding-n)+' more px.');
 }
 if(changedFraction<minChange)add('TOO_SIMILAR','Silhouette change '+(changedFraction*100).toFixed(2)+'% is below '+(minChange*100).toFixed(2)+'%.');
 const protectedRegions=protect.map(({id,rect:[x,y,rw,rh],maxChanged})=>{
  let union=0,delta=0;
  for(let i=y;i<y+rh;i++)for(let j=x;j<x+rw;j++){
   const p=(i*w+j)*4+3,a=before.rgba[p]>=alpha,b=after.rgba[p]>=alpha;
   if(a||b)union++;
   if(a!==b)delta++;
  }
  if(!union)add('NO_REGION_COVERAGE',id+' has no silhouette in either frame.');
  const fraction=union?delta/union:0;
  if(fraction>maxChanged)add('PROTECTED_CHANGED',id+': '+delta+' of '+union+' occupied pixels changed.');
  return {id,union,changed:delta,fraction};
 });
 return {...outcome({ok:!issues.length,checked:['silhouette-regions']}),pass:!issues.length,frames,added,removed,changedFraction,protectedRegions,issues};
}
const fraction=(x:number)=>Number.isFinite(x)&&x>=0&&x<=1;
