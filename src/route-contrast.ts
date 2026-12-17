import type {LandingSpan} from './landing-lip.js';
import type {PaintBitmap} from './paint.js';
import type {V2} from './types.js';

export type RouteContrastOptions={
 camera:{target:V2;orthoHeight:number}; ledges:readonly LandingSpan[];
 /** Edge band directly below the authoritative landing plane, measured in meters. */
 edgeBand?:number; minContrast?:number; minCoverage?:number; samples?:number; maxDrift?:number;
};
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const unit=(n:unknown):n is number=>finite(n)&&n>=0&&n<=1;
const luma=(p:Uint8Array,i:number)=>(.2126*p[i]+.7152*p[i+1]+.0722*p[i+2])/255;
const fail=(m:string):never=>{throw new RangeError(m);};
/** Score display-referred luma separation at an exact +Z orthographic view. This is
 * a diagnostic, not a visual-quality score or a geometry/occlusion detector. */
export function routeContrast(input:RouteContrastOptions,frames:readonly PaintBitmap[]){
 const {camera,ledges,edgeBand=.09,minContrast=.11,minCoverage=.72,samples=32,maxDrift=.03}=input??{};
 if(!camera||!Array.isArray(camera.target)||camera.target.length!==2||![...camera.target].every(finite)||!finite(camera.orthoHeight)||camera.orthoHeight<=0||
 !Array.isArray(ledges)||ledges.length<1||ledges.length>64||!finite(edgeBand)||edgeBand<=0||!unit(minContrast)||!unit(minCoverage)||!unit(maxDrift)||
 !Number.isInteger(samples)||samples<8||samples>128)
  return fail('Provide a +Z orthographic camera, ledges, positive edgeBand, and valid thresholds.');
 if(!Array.isArray(frames)||frames.length<1||frames.length>120)return fail('Provide 1–120 registered frames.');
 const {width,height}=frames[0]??{};
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>8192||height>8192||
   frames.some(f=>!f||f.width!==width||f.height!==height||!(f.rgba instanceof Uint8Array)||f.rgba.length!==width*height*4))
  return fail('Use equal-sized RGBA frames.');
 const px=height/camera.orthoHeight;
 const band=Math.max(1,Math.round(edgeBand*px));
 const sep=Math.max(1,Math.round(.035*px));
 const ids=new Set<string>();
 const results=Array.from(ledges,(l)=>{
  if(!l||typeof l.id!=='string'||!l.id||ids.has(l.id)||![l.x0,l.x1,l.y].every(finite)||l.x1<=l.x0)return fail('Use unique finite ledge IDs and bounds.');
  ids.add(l.id);
  const left=width/2+(l.x0-camera.target[0])*px,right=width/2+(l.x1-camera.target[0])*px;
  const edge=height/2-(l.y-camera.target[1])*px;
  const row=Math.ceil(edge-.5),r0=row-sep-band,r1=row+band-1;
  const byX=[...new Set(Array.from({length:samples},(_,i)=>Math.floor(left+(right-left)*(.04+.92*(i+.5)/samples))))];
  if(left<0||right>width||r0<0||r1>=height||byX.length<4){
   return {id:l.id,visible:false,reason:'cropped-or-too-small',pass:false} as const;
  }
  const sample=(f:PaintBitmap,x:number,y:number)=>{
   const i=(y*width+x)*4;
   return f.rgba[i+3]===255?luma(f.rgba,i):fail('Composite PNG frames onto an opaque game background before measuring.');
  };
  const tones=frames.map(f=>byX.map(x=>{
   let a=0,b=0;
   for(let n=0;n<band;n++){a+=sample(f,x,r0+n);b+=sample(f,x,row+n);}
   return [a/band,b/band] as const;
  }));
  const scored=tones.map(f=>f.map(([a,b])=>Math.abs(b-a)));
  const coverage=scored.map(f=>f.filter(v=>v>=minContrast).length/byX.length);
  const drift=tones.map(f=>f.reduce((s,t,i)=>s+Math.abs(t[1]-tones[0][i][1]),0)/byX.length);
  const mean=scored.map(f=>f.reduce((s,d)=>s+d,0)/byX.length);
  const weakest=coverage.indexOf(Math.min(...coverage));
  const maxEdgeDrift=Math.max(...drift);
  return {id:l.id,visible:true,samples:byX.length,edgeY:edge,worstCoverage:coverage[weakest],weakestFrame:weakest,
    minMeanContrast:Math.min(...mean),maxEdgeDrift,pass:coverage[weakest]>=minCoverage&&maxEdgeDrift<=maxDrift} as const;
 });
 return {width,height,frames:frames.length,bandPixels:band,pass:results.every(x=>x.pass),ledges:results};
}
