import type {Instance,Mesh,Node} from './compile.js';
import type {V3} from './types.js';
import {cross,dot,minus,mul,plus,quat,rotate,times,unit,zero} from './geometry.js';

const one:V3=[1,1,1];
type Fail=(code:string,path:string,message:string)=>never;
export type Skin={name:string;skeleton:number;joints:number[];inverse:Float32Array;parts:string[];vertices:number;blendedVertices:number;maxInfluences:number};
export type Binding={node:number;instance:Instance;value:unknown;path:string;authoredVertices?:readonly V3[]};
export const link=(n:Node,parent:Instance['world']):Instance['world']=>v=>parent(plus(n.translation,rotate(mul(v,n.scale),n.rotation)));
const identity=(v:V3)=>v;
const basis=(world:Instance['world'])=>{
 const o=world(zero);return {o,x:minus(world([1,0,0]),o),y:minus(world([0,1,0]),o),z:minus(world([0,0,1]),o)};
};
function inverseRigid(world:Instance['world']){
 const {o,x,y,z}=basis(world);
 return [x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,o),-dot(y,o),-dot(z,o),1];
}
function inverseAt(a:Float32Array,i:number,p:V3,direction=false):V3{
 const j=i*16,k=direction?0:1;
 return [a[j]*p[0]+a[j+4]*p[1]+a[j+8]*p[2]+k*a[j+12],a[j+1]*p[0]+a[j+5]*p[1]+a[j+9]*p[2]+k*a[j+13],a[j+2]*p[0]+a[j+6]*p[1]+a[j+10]*p[2]+k*a[j+14]];
}
const vertex=(p:Float32Array,i:number):V3=>[p[i],p[i+1],p[i+2]];
function bake(mesh:Mesh,world:Instance['world'],ji:Uint8Array,weights:Float32Array):Mesh{
 const p=new Float32Array(mesh.positions.length),n=new Float32Array(mesh.normals.length);
 const tan=mesh.tangents?new Float32Array(mesh.tangents.length):undefined;
 const {x,y,z}=basis(world),xx=cross(y,z),yy=cross(z,x),zz=cross(x,y);
 const direction=(v:V3)=>plus(plus(times(x,v[0]),times(y,v[1])),times(z,v[2]));
 for(let i=0;i<p.length;i+=3){
  p.set(world(vertex(mesh.positions,i)),i);
  const a=vertex(mesh.normals,i),b=unit(plus(plus(times(xx,a[0]),times(yy,a[1])),times(zz,a[2])));n.set(b,i);
  if(tan&&mesh.tangents){const j=i/3*4,q=direction(vertex(mesh.tangents,j)),t=unit(minus(q,times(b,dot(b,q))));tan.set([...t,mesh.tangents[j+3]],j)}
 }
 return {...mesh,positions:p,normals:n,...(tan?{tangents:tan}:{}),jointIndices:ji,jointWeights:weights};
}
export function prepareSkins(raw:unknown,bindings:Binding[],nodes:Node[],roots:number[],meshes:Mesh[],shift:V3,reserve:(id:string,path:string,field?:string)=>void,fail:Fail,anchor:(id:string,tag:string,world:Instance['world'])=>void):Skin[]{
 const obj=(v:unknown,p:string)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:fail('SKIN',p,'Expected an object.');
 const arr=(v:unknown,p:string,min:number,max:number)=>Array.isArray(v)&&v.length>=min&&v.length<=max?v:fail('SKIN',p,`Expected ${min}–${max} entries.`);
 const key=(v:unknown,p:string)=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,59}$/.test(v)?v:fail('SKIN',p,'Use a joint or rig name with letters, numbers, dots, dashes, or underscores.');
 const num=(v:unknown,p:string)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=10000?v:fail('SKIN',p,'Use a finite number within ±10000.');
 const vec=(v:unknown,p:string):V3=>arr(v,p,3,3).map((n,i)=>num(n,p+'.'+i)) as unknown as V3;
 const keys=(o:Record<string,unknown>,allowed:string[],p:string)=>{for(const k of Object.keys(o))if(!allowed.includes(k))fail('UNKNOWN_KEY',p+'.'+k,'Allowed: '+allowed.join(', ')+'.')};
 const data=raw===undefined?{}:obj(raw,'$.rigs'),names=Object.keys(data);
 if(names.length>16)fail('LIMIT','$.rigs','Use at most sixteen independent rigs.');
 const skins:Skin[]=[], lookup=new Map<string,{index:number;names:Map<string,{local:number;node:number;world:Instance['world']}>}>();
 for(const name of names){
  const p='$.rigs.'+name;key(name,p);
  const r=obj(data[name],p);keys(r,['joints'],p);
  const ids:number[]=[],labels=new Map<string,{local:number;node:number;world:Instance['world']}>(),ibm:number[]=[];
  const joints=arr(r.joints,p+'.joints',1,128);let skeleton=-1;
  for(let i=0;i<joints.length;i++){
   const q=p+'.joints.'+i,j=obj(joints[i],q);keys(j,['id','exportName','parent','at','rotate','sockets'],q);
   const local=key(j.id,q+'.id');if(labels.has(local))fail('JOINT',q+'.id','Joint already exists: '+local+'.');
   const id=name+'/'+local;reserve(id,q);
   const exportName=j.exportName===undefined?undefined:key(j.exportName,q+'.exportName');
   if(exportName!==undefined)reserve(exportName,q,'exportName');
   const parent=j.parent===undefined?undefined:labels.get(key(j.parent,q+'.parent'));
   if(j.parent!==undefined&&!parent)fail('JOINT',q+'.parent','Declare the parent joint before its children.');
   if(!parent&&i!==0)fail('JOINT',q+'.parent','Only the first joint can be the rig root.');
   const pos=j.at===undefined?zero:vec(j.at,q+'.at');
   const node:Node={name:id,...(exportName?{exportName}:{}),translation:parent?pos:plus(pos,shift),rotation:quat(j.rotate===undefined?zero:vec(j.rotate,q+'.rotate')),scale:one,children:[]};
   const index=nodes.push(node)-1;ids.push(index);if(parent)nodes[parent.node].children.push(index);else{roots.push(index);skeleton=index}
   const world=link(node,parent?.world??identity);ibm.push(...inverseRigid(world));labels.set(local,{local:i,node:index,world});
   if(j.sockets!==undefined)arr(j.sockets,q+'.sockets',0,32).forEach((raw,k)=>{
     const path=q+'.sockets.'+k,s=obj(raw,path);keys(s,['id','socket','at','rotate','scale'],path);
     const socketId=id+'/'+key(s.id,path+'.id'),tag=key(s.socket,path+'.socket');
     reserve(socketId,path);
     const scale=s.scale===undefined?one:vec(s.scale,path+'.scale');
     if(scale.some(v=>v<.001||v>100))fail('SKIN',path+'.scale','Socket scale must be positive and within 0.001–100.');
     const child:Node={name:socketId,translation:s.at===undefined?zero:vec(s.at,path+'.at'),rotation:quat(s.rotate===undefined?zero:vec(s.rotate,path+'.rotate')),scale,children:[],extras:{meshmint:{kind:'socket',tag}}};
     node.children.push(nodes.push(child)-1);anchor(socketId,tag,link(child,world));
   });
  }
  const index=skins.length;skins.push({name,skeleton,joints:ids,inverse:new Float32Array(ibm),parts:[],vertices:0,blendedVertices:0,maxInfluences:0});lookup.set(name,{index,names:labels});
 }
 for(const b of bindings){
  const path=b.path,o=obj(b.value,path);keys(o,['rig','joint','axis','space','blend','weights'],path);
  const rig=key(o.rig,path+'.rig'),found=lookup.get(rig);
  if(!found)return fail('SKIN_RIG',path+'.rig','Unknown rig '+rig+'.');
  const {names,index}=found,skin=skins[index];
  const j=(v:unknown,p:string)=>names.get(key(v,p))?.local??fail('SKIN_JOINT',p,'Unknown joint. Use: '+[...names.keys()].join(', ')+'.');
  const m=meshes[b.instance.mesh],n=nodes[b.node],indices=new Uint8Array(m.positions.length/3*4),weights=new Float32Array(indices.length);
  if(o.weights!==undefined){
   if(o.joint!==undefined||o.axis!==undefined||o.blend!==undefined||o.space!==undefined)
    fail('SKIN',path,'Use weights, joint, or axis and blend; do not combine them.');
   const source=b.authoredVertices??fail('SKIN',path+'.weights','Indexed weights require an authored mesh without face operations.');
   const rows=arr(o.weights,path+'.weights',source.length,source.length);
   const posKey=(p:V3)=>p.map(x=>Math.fround(x)).join(',');
   const map=new Map<string,{index:number;weight:number}[]>();
   rows.forEach((row,i)=>{
    const q=path+'.weights.'+i;
    const a=arr(row,q,1,4).map((w,k)=>{
     const p=q+'.'+k,[label,value]=arr(w,p,2,2);
     const weight=num(value,p+'.1');if(weight<=0)fail('SKIN_WEIGHT',p+'.1','Use positive weight values.');
     return {index:j(label,p+'.0'),weight};
    });
    if(new Set(a.map(x=>x.index)).size!==a.length)fail('SKIN_WEIGHT',q,'Combine duplicate joint influences.');
    const sum=a.reduce((n,x)=>n+x.weight,0),sorted=a.map(x=>({index:x.index,weight:x.weight/sum})).sort((a,b)=>b.weight-a.weight||a.index-b.index);
    const current=posKey(source[i]),prior=map.get(current);
    if(prior&&JSON.stringify(prior)!==JSON.stringify(sorted))fail('SKIN_WEIGHT',q,'Coincident source vertices must have the same weights.');
    map.set(current,sorted);
   });
   for(let i=0;i<m.positions.length;i+=3){
    const row=map.get(posKey(vertex(m.positions,i)))??fail('SKIN_WEIGHT',path+'.weights','Could not match a generated vertex to an authored vertex.');
    for(const [k,influence] of row.entries()){indices[i/3*4+k]=influence.index;weights[i/3*4+k]=influence.weight;}
   }
  }else if(o.joint!==undefined){
   if(o.axis!==undefined||o.blend!==undefined||o.space!==undefined)fail('SKIN',path,'Use either joint or axis and blend, not both.');
   const k=j(o.joint,path+'.joint');for(let i=0;i<indices.length;i+=4){indices[i]=k;weights[i]=1}
  }else{
   const axis=o.axis==='x'?0:o.axis==='y'?1:o.axis==='z'?2:fail('SKIN',path+'.axis','Choose x, y, or z in the mesh’s local coordinates.');
   const space=o.space===undefined||o.space==='local'?'local':o.space==='bind'?'bind':fail('SKIN',path+'.space','Choose local or bind.');
   const stops=arr(o.blend,path+'.blend',2,64).map((v,i)=>{
    const p=path+'.blend.'+i,[x,id]=arr(v,p,2,2);return {x:num(x,p+'.0'),index:j(id,p+'.1')};
   });
   if(stops.some((v,i)=>i>0&&v.x<=stops[i-1].x))fail('SKIN',path+'.blend','Blend coordinates must increase strictly.');
   for(let i=0;i<m.positions.length;i+=3){
    const x=space==='bind'?b.instance.world(vertex(m.positions,i))[axis]-shift[axis]:m.positions[i+axis],l=i/3*4;let hi=0;
    while(hi<stops.length-1&&stops[hi].x<x)hi++;
    const end=stops[hi],a=stops[Math.max(0,hi-1)],t=end===a?0:Math.max(0,Math.min(1,(x-a.x)/(end.x-a.x)));
    if(a.index===end.index||t<=0.000001){indices[l]=a.index;weights[l]=1}
    else if(t>=0.999999){indices[l]=end.index;weights[l]=1}
    else{indices[l]=a.index;indices[l+1]=end.index;weights[l]=1-t;weights[l+1]=t}
   }
  }
  meshes[b.instance.mesh]=bake(m,b.instance.world,indices,weights);
  b.instance.world=identity;n.translation=zero;n.rotation=[0,0,0,1];n.scale=one;n.skin=index;
  skin.parts.push(b.instance.id);skin.vertices+=indices.length/4;
  skin.maxInfluences=Math.max(skin.maxInfluences,1);
  for(let i=0;i<weights.length;i+=4){
   const count=Number(weights[i]>0)+Number(weights[i+1]>0)+Number(weights[i+2]>0)+Number(weights[i+3]>0);
   if(count>1)skin.blendedVertices++;skin.maxInfluences=Math.max(skin.maxInfluences,count);
  }
 }
 for(const s of skins)if(!s.parts.length)fail('SKIN_RIG','$.rigs.'+s.name,'Bind at least one mesh part to this rig.');
 return skins;
}
export function deform(mesh:Mesh,skin:Skin,worlds:readonly Instance['world'][]):Mesh{
 const {jointIndices:ji,jointWeights:weights}=mesh;
 if(!ji||!weights)return mesh;
 const positions=new Float32Array(mesh.positions.length),normals=new Float32Array(mesh.normals.length);
 for(let i=0;i<positions.length;i+=3){
  const p=vertex(mesh.positions,i),n=vertex(mesh.normals,i);let q:V3=zero,v:V3=zero;
  for(let w=i/3*4;w<i/3*4+4;w++)if(weights[w]>0){
   const k=ji[w],world=worlds[skin.joints[k]],o=world(zero),local=inverseAt(skin.inverse,k,p),direction=inverseAt(skin.inverse,k,n,true);
   q=plus(q,times(world(local),weights[w]));v=plus(v,times(minus(world(direction),o),weights[w]));
  }
  positions.set(q,i);normals.set(Math.hypot(...v)>1e-9?unit(v):n,i);
 }
 return {...mesh,positions,normals};
}
