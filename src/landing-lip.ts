import {RecipeError} from './compile.js';
import {polygon} from './geometry.js';
import type {Part,V2,V3,MeshFace} from './types.js';

export type LandingSpan={id:string;x0:number;x1:number;y:number};
export type LandingProfile=readonly [fraction:number,drop:number,bevel?:number];
export type LandingLipOptions={
 front:number; depth:number; bevel:number; profile:readonly LandingProfile[];
 material:string; rim?:string; face?:string;
};
const fail=(p:string,m:string):never=>{throw new RecipeError([{code:'LANDING_LIP',path:'$lip'+p,message:m,severity:'error'}]);};
const num=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=10000;
const label=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,39}$/.test(x);

/** Closed visual lip sharing exact span and top Y with a collision manifest.
 * Only the underside varies. No collision is made or moved. */
export function landingLip(span:LandingSpan,opts:LandingLipOptions):Extract<Part,{shape:'mesh'}>{
 if(!span||!label(span.id)||!num(span.x0)||!num(span.x1)||!num(span.y)||span.x1-span.x0<.001)
  return fail('.span','Use a stable ID and finite {x0,x1,y} with x1 greater than x0.');
 if(!opts||!num(opts.front)||!num(opts.depth)||!num(opts.bevel)||opts.bevel<.001||opts.depth-opts.bevel<.001)
  return fail('.bevel','Use finite front Z and a positive bevel smaller than lip depth.');
 const {front,depth,bevel,profile,material,rim=material,face=material}=opts;
 if(![material,rim,face].every(label))return fail('.material','Use valid palette IDs for material, rim and face.');
 if(!Array.isArray(profile)||profile.length<2||profile.length>48||profile[0]?.[0]!==0||profile.at(-1)?.[0]!==1)
  return fail('.profile','Use 2–48 [fraction,drop] stations spanning 0 to 1.');
 const verts:V3[]=[],faces:MeshFace[]=[],surfaces:Record<string,string>={};
 function add(id:string,indices:number[],m:string){faces.push({id,vertices:indices});if(m!==material)surfaces[id]=m;}
 let prev=-1,w=span.x1-span.x0;
 const sections:V2[][]=Array.from(profile,(p,i)=>{
  if(!Array.isArray(p)||p.length<2||p.length>3||!num(p[0])||!num(p[1])||p[0]-prev<.001||p[0]>1)
   return fail('.profile.'+i,'Use increasing [fraction,drop,optional bevel] stations.');
  const [t,drop,b=bevel]=p;prev=t;
  if(!num(b)||b<.001||drop-b<.001||depth-b<.001)
   return fail('.profile.'+i,'Keep each bevel positive and smaller than the local drop and lip depth.');
  const x=t===0?span.x0:t===1?span.x1:span.x0+t*w;
  const section:V2[]=[[0,front-depth],[0,front-b],[-b,front],[-drop,front],[-drop,front-depth]];
  for(const [y,z] of section)verts.push([x,span.y+y,z]);
  return section;
 });
 const tags=['top','rim','face','base','back'],mats=[material,rim,face,face,face];
 for(let i=0;i<sections.length-1;i++)for(let j=0;j<5;j++){
  const n=(j+1)%5,a=i*5+j,b=i*5+n,c=b+5,d=a+5,key=tags[j]+'-'+i;
  add(key+'-a',[a,b,c],mats[j]);add(key+'-b',[a,c,d],mats[j]);
 }
 const last=verts.length-5;
 for(const [k,[a,b,c]] of polygon(sections[0]).ears.entries())add('start-'+k,[c,b,a],face);
 for(const [k,[a,b,c]] of polygon(sections.at(-1)!).ears.entries())add('end-'+k,[a+last,b+last,c+last],face);
 return {id:span.id+'-lip',shape:'mesh',material,vertices:verts,faces,surfaces};
}
