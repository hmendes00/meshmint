import type {Bounds,V3} from './types.js';
import type {Compiled} from './compile.js';
import {cross,dot,minus,plus,times,unit} from './geometry.js';
export const views=['iso','front','side','top'] as const;
export type View=typeof views[number];
const cameras:Record<View,V3>={iso:[1.12,.83,1.25],front:[0,0,1],side:[1,0,0],top:[0,1,0]};
const light=unit([.42,1,.6]);
const rgb=(hex:string,shade:number)=>'#'+hex.slice(1).match(/../g)!.map(h=>Math.round(parseInt(h,16)*shade).toString(16).padStart(2,'0')).join('');
const srgbLut=Array.from({length:1025},(_,i)=>{const v=i/1024;return Math.round(255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055)).toString(16).padStart(2,'0')});
const hexToLinear=(hex:string):V3=>[1,3,5].map(i=>{const v=parseInt(hex.slice(i,i+2),16)/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}) as unknown as V3;
const xml=(x:string)=>x.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
export function render(s:Compiled,view:View='iso',width=640,frame?:Pick<Bounds,'min'|'max'>):string{
 if(!Object.hasOwn(cameras,view))throw new RangeError('Unknown preview view: '+view);
 if(!Number.isInteger(width)||width<160||width>1600)throw new RangeError('Preview width must be an integer from 160 to 1600.');
 const dir=unit(cameras[view]),rs=unit(cross(view==='top'?[0,0,-1]:[0,1,0],dir)),up=cross(dir,rs);
 const triangles:{points:V3[];color:string;lighting?:readonly [number,number,number];tint?:V3[]}[]=[];
 let xl=Infinity,xh=-Infinity,yl=Infinity,yh=-Infinity;
 const project=(p:V3):V3=>[dot(p,rs),dot(p,up),dot(p,dir)];
 if(frame)for(const x of [frame.min[0],frame.max[0]])for(const y of [frame.min[1],frame.max[1]])for(const z of [frame.min[2],frame.max[2]]){
  const q=project([x,y,z]);xl=Math.min(xl,q[0]);xh=Math.max(xh,q[0]);yl=Math.min(yl,q[1]);yh=Math.max(yh,q[1]);
 }
 for(const o of s.instances){
  const m=s.meshes[o.mesh],world:V3[]=[],uv:V3[]=[],lit:number[]=[];
  if(m.smooth){
   const center=o.world([0,0,0]),x=minus(o.world([1,0,0]),center),y=minus(o.world([0,1,0]),center),z=minus(o.world([0,0,1]),center);
   const ax=cross(y,z),ay=cross(z,x),az=cross(x,y),d=dot(x,ax)<0?-1:1;
   for(let j=0;j<m.normals.length;j+=3){
    const v=plus(plus(times(ax,m.normals[j]*d),times(ay,m.normals[j+1]*d)),times(az,m.normals[j+2]*d));
    lit.push(.61+Math.max(0,dot(unit(v),light))*.39);
   }
  }
  for(let j=0;j<m.positions.length;j+=3){const v=o.world([m.positions[j],m.positions[j+1],m.positions[j+2]]),q=project(v);world.push(v);uv.push(q);xl=Math.min(xl,q[0]);xh=Math.max(xh,q[0]);yl=Math.min(yl,q[1]);yh=Math.max(yh,q[1])}
  for(let j=0;j<m.indices.length;j+=3){const mat=s.materials[m.triangleMaterials?.[j/3]??m.material],color=mat.color;const [a,b,c]=[m.indices[j],m.indices[j+1],m.indices[j+2]];let n=unit(cross(minus(world[b],world[a]),minus(world[c],world[a])));
   // Back of a double-sided open sheet: draw it flat-lit with the flipped normal, as a glTF viewer would.
   const back=dot(n,dir)<=.00001;if(back&&!(m.surface&&mat.doubleSided))continue;if(back)n=times(n,-1);const points=[uv[a],uv[b],uv[c]];
   if(m.colors){
    const factor=hexToLinear(color);
    const tint=[a,b,c].map(i=>factor.map((v,k)=>v*m.colors![i*3+k]) as unknown as V3);
    const shade=.61+Math.max(0,dot(n,light))*.39;
    triangles.push({points,color,tint,lighting:lit.length&&!back?[lit[a],lit[b],lit[c]]:[shade,shade,shade]});
   }else triangles.push(lit.length&&!back?{points,color,lighting:[lit[a],lit[b],lit[c]]}:{points,color:rgb(color,.61+Math.max(0,dot(n,light))*.39)});
  }
 }
 const w=width,h=Math.round(width*.76),k=Math.min((w*.81)/Math.max(xh-xl,.00001),(h*.74)/Math.max(yh-yl,.00001));
 const px=(x:number)=>(x-(xl+xh)/2)*k+w/2,py=(y:number)=>h*.47-(y-(yl+yh)/2)*k;
 const z=new Float64Array(w*h).fill(-Infinity), pixels=new Int32Array(w*h), colors=new Map<string,number>();
 const colorId=(x:string)=>{let id=colors.get(x);if(id===undefined){id=colors.size+1;colors.set(x,id)}return id};
 const smoothColor=new Map<string,Int32Array>();
 for(const {points:[a,b,c],color,lighting,tint} of triangles){
  const ax=px(a[0]),bx=px(b[0]),cx=px(c[0]),ay=py(a[1]),by=py(b[1]),cy=py(c[1]);
  const den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);if(Math.abs(den)<1e-9)continue;
  const loX=Math.max(0,Math.floor(Math.min(ax,bx,cx))),hiX=Math.min(w-1,Math.ceil(Math.max(ax,bx,cx)));
  const loY=Math.max(0,Math.floor(Math.min(ay,by,cy))),hiY=Math.min(h-1,Math.ceil(Math.max(ay,by,cy)));
  const flat=lighting?0:colorId(color);
  let lut=smoothColor.get(color);
  if(lighting&&!lut&&!tint){lut=new Int32Array(101);for(let i=60;i<=100;i++)lut[i]=colorId(rgb(color,i/100));smoothColor.set(color,lut)}
  for(let y=loY;y<=hiY;y++)for(let x=loX;x<=hiX;x++){
    const ix=x+.5-cx,iy=y+.5-cy, u=((by-cy)*ix+(cx-bx)*iy)/den,v=((cy-ay)*ix+(ax-cx)*iy)/den,k=1-u-v;
    if(u<-1e-8||v<-1e-8||k<-1e-8)continue;
    const d=u*a[2]+v*b[2]+k*c[2],i=y*w+x;if(d<=z[i])continue;
    z[i]=d;
    const lit=lighting?u*lighting[0]+v*lighting[1]+k*lighting[2]:1;
    if(tint){
     const channel=(k0:number)=>srgbLut[Math.round(Math.max(0,Math.min(1,(u*tint[0][k0]+v*tint[1][k0]+k*tint[2][k0])*lit))*1024)];
     pixels[i]=colorId('#'+channel(0)+channel(1)+channel(2));
    }else pixels[i]=lighting&&lut?lut[Math.max(60,Math.min(100,Math.round(lit*100)))]:flat;
  }
 }
 const runs:string[][]=Array.from({length:colors.size+1},()=>[]);
 for(let y=0;y<h;y++)for(let x=0;x<w;){
  const id=pixels[y*w+x];let end=x+1;while(end<w&&pixels[y*w+end]===id)end++;
  if(id){const n=end-x;runs[id].push('M'+x+' '+y+'h'+n+'v1h-'+n+'z')}x=end;
 }
 const p=[...colors].filter(([,id])=>runs[id].length).map(([color,id])=>'<path fill="'+color+'" d="'+runs[id].join('')+'"/>').join('');
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" role="img"><title>'+xml(s.report.name)+' · '+view+'</title><rect width="100%" height="100%" fill="#14251f"/><rect x="9" y="9" width="'+(w-18)+'" height="'+(h-18)+'" rx="10" fill="#1c342a" stroke="#587d6b"/><g>'+p+'</g><text x="22" y="'+(h-22)+'" fill="#bde3ca" font-size="14" font-family="system-ui">'+xml(s.report.name)+' · '+view.toUpperCase()+'</text></svg>';
}
