import type {V3, Material} from './types.js';

/** Use linear-light colors because glTF COLOR_0 stores linear multipliers. */
export function sculptLinearColor(m:Material):V3 {
 const input=typeof m==='string'?m:m.color;
 if(typeof input!=='string'||!/^#[0-9a-f]{6}$/i.test(input))throw Error('Sculpt tint requires six-digit hex colors.');
 const decode=(i:number)=>{
  const x=parseInt(input.slice(i,i+2),16)/255;
  return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
 };
 return [decode(1),decode(3),decode(5)];
}
type TintVolume={field:(x:number,y:number,z:number)=>number;material:string;feather:number};
export function paintSculptTint(vertices:readonly V3[],palette:Readonly<Record<string,Material>>,base:string,volumes:readonly TintVolume[]){
 const start=sculptLinearColor(palette[base]);
 const layers=volumes.map(v=>({...v,rgb:sculptLinearColor(palette[v.material])}));
 const colors=new Float32Array(vertices.length*3);
 let blendedVertices=0;
 for(let i=0;i<vertices.length;i++){
  const xyz=vertices[i];let r=start[0],g=start[1],b=start[2],edge=false;
  for(const v of layers){
   const d=v.field(...xyz);
   // Transition on both sides of the authored edge; coincident layers retain order.
   if(d>=v.feather&&d!==0)continue;
   if(!v.feather&&d>0)continue;
   const u=v.feather?Math.max(0,Math.min(1,.5-.5*d/v.feather)):1;
   const f=u*u*(3-2*u);
   if(f>0&&f<1)edge=true;
   r+=(v.rgb[0]-r)*f;g+=(v.rgb[1]-g)*f;b+=(v.rgb[2]-b)*f;
  }
  if(edge)blendedVertices++;
  colors[3*i]=r;colors[3*i+1]=g;colors[3*i+2]=b;
 }
 return {colors,blendedVertices};
}
