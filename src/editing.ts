import { bounds,cross,dot,insetPolygon,minus,plus,polygon,times,unit,GeometryError } from './geometry.js';
import type {Triangle} from './geometry.js';
import type {Shape,V2,V3,FaceEdit,FaceTopology,FaceInfo} from './types.js';
type Box = Extract<Shape,{shape:'box'}>;
type Poly = Extract<Shape,{shape:'mesh'}>;
type Loop = {id:string;loop:number[]};
type Plane = {p:V3[];q:V2[];axis:V3;side:V3;normal:V3;ears:[number,number,number][]};
const eps=1e-8;
const fail=(field:string,msg:string,code?:string):never=>{throw new GeometryError(field,msg,code)};
const ed=(a:number,b:number)=>a<b?a+':'+b:b+':'+a;

function boxSeed([w,h,d]:V3):{vertices:V3[];faces:Loop[]}{
 const [x,y,z]=[w/2,h/2,d/2];
 return {vertices:[[-x,-y,-z],[x,-y,-z],[x,y,-z],[-x,y,-z],[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z]],
  faces:[
   {id:'back',loop:[3,2,1,0]},{id:'front',loop:[4,5,6,7]},
   {id:'left',loop:[0,4,7,3]},{id:'right',loop:[1,2,6,5]},
   {id:'bottom',loop:[0,1,5,4]},{id:'top',loop:[3,7,6,2]}
  ]};
}
function toPlane(vertices:V3[],face:Loop,loc:string):Plane{
 const p=face.loop.map(i=>vertices[i]),orig=p[0];
 const a=p.reduce((acc,v,i)=>plus(acc,cross(minus(v,orig),minus(p[(i+1)%p.length],orig))),[0,0,0] as V3);
 if(Math.hypot(...a)<eps)fail(loc,'Face has zero area or crosses itself.');
 const normal=unit(a),first=minus(p[1],p[0]);
 if(Math.hypot(...first)<eps)fail(loc,'A face edge has repeated coordinates.');
 const axis=unit(first),side=unit(cross(normal,axis)),extent=Math.max(1,...p.map(v=>Math.hypot(...minus(v,orig))));
 const q=p.map(v=>{const d=minus(v,orig);if(Math.abs(dot(d,normal))>1e-7*extent)fail(loc,'Face is not planar. Split it into planar rings.');return [dot(d,axis),dot(d,side)] as V2});
 let ears:[number,number,number][];
 try{ears=polygon(q).ears}catch(e){return fail(loc,e instanceof Error?e.message:'Invalid polygon.')}
 return {p,q,axis,side,normal,ears};
}
const tris=(p:Plane):Triangle[]=>p.ears.map(([i,j,k])=>[p.p[i],p.p[j],p.p[k]]);
function sphereVolume(triangles:Triangle[],origin:V3){
 return triangles.reduce((sum,[a,b,c])=>sum+dot(minus(a,origin),cross(minus(b,origin),minus(c,origin)))/6,0);
}
function edgeUses(faces:Loop[]){
 const all=new Map<string,{a:number;b:number;face:number}[]>();
 faces.forEach((f,i)=>f.loop.forEach((a,j)=>{
  const b=f.loop[(j+1)%f.loop.length],key=ed(a,b),links=all.get(key)??[];
  links.push({a,b,face:i});all.set(key,links);
 }));
 return all;
}
// Open sheets (cards, leaves, banners): no volume, but shared edges still need opposite winding.
function sheet(faces:Loop[],loc:string):{edges:number;boundary:number}{
 const all=edgeUses(faces);let boundary=0;
 for(const [e,v] of all){
  const at=loc==='faces'?'faces.'+v.at(-1)!.face+'.vertices':loc,ids=v.map(x=>faces[x.face].id);
  if(v.length>2)fail(at,'Edge '+e+' is shared by '+v.length+' faces ('+ids.join(', ')+'). An open surface edge joins at most two faces. Move the extra faces to another part or give them their own vertices.','OPEN_EDGE');
  if(v.length===2&&v[0].a===v[1].a)fail(at,'Faces '+ids[0]+' and '+ids[1]+' run edge '+e+' in the same direction. Reverse the vertex order of one face so neighbours wind the same way.','OPEN_WINDING');
  if(v.length===1)boundary++;
 }
 return {edges:all.size,boundary};
}
function closed(faces:Loop[],kin:Plane[],loc:string):number{
 const all=edgeUses(faces);
 const adjacent=Array.from({length:faces.length},()=>[] as number[]);
 for(const [e,v] of all){
  if(v.length!==2||v[0].a!==v[1].b||v[0].b!==v[1].a)fail(loc,'Edge '+e+' needs two faces with opposite winding. Close the shell or reverse one face.'+(v.length===1?' For a card, leaf or banner, set surface "open".':''));
  adjacent[v[0].face].push(v[1].face);adjacent[v[1].face].push(v[0].face);
 }
 const seen=new Set<number>();
 for(let i=0;i<faces.length;i++)if(!seen.has(i)){
  const stack=[i];let vol=0;const origin=kin[i].p[0];
  while(stack.length){const next=stack.pop()!;if(seen.has(next))continue;seen.add(next);vol+=sphereVolume(tris(kin[next]),origin);stack.push(...adjacent[next])}
  if(vol<=1e-10)fail(loc,'Component volume must be positive. Use outward-facing face loops.');
 }
 return all.size;
}
function hit(origin:V3,direction:V3,[a,b,c]:Triangle){
 const e1=minus(b,a),e2=minus(c,a),h=cross(direction,e2),det=dot(e1,h);
 if(Math.abs(det)<1e-10)return Infinity;
 const t=minus(origin,a),u=dot(t,h)/det,q=cross(t,e1),v=dot(direction,q)/det;
 if(u<-eps||v<-eps||u+v>1+eps)return Infinity;
 const range=dot(e2,q)/det;
 return range>2e-7?range:Infinity;
}
function faceInfo(face:Loop,plane:Plane,triangleStart:number):FaceInfo{
 const area=plane.q.reduce((n,a,i)=>{const b=plane.q[(i+1)%plane.q.length];return n+a[0]*b[1]-a[1]*b[0]},0)/2;
 let h=0xcbf29ce484222325n;
 const coords=plane.p.map(v=>v.map(x=>Math.round(x*1e9)).join(',')).join(';');
 for(let i=0;i<coords.length;i++)h=BigInt.asUintN(64,(h^BigInt(coords.charCodeAt(i)))*0x100000001b3n);
 return {id:face.id,fingerprint:h.toString(16).padStart(16,'0'),normal:plane.normal,area,bounds:bounds(plane.p),vertices:face.loop.length,triangles:plane.ears.length,triangleStart};
}
export function supportsFaceTopology(s:Shape):s is Box|Poly{return s.shape==='mesh'||(s.shape==='box'&&!s.bevel)}
export type ChartFrame={origin:V3;axis:V3;side:V3;min:V2;max:V2};
function chart(plane:Plane):ChartFrame{
 const a=plane.q.map(p=>p[0]),b=plane.q.map(p=>p[1]);
 return {origin:plane.p[0],axis:plane.axis,side:plane.side,min:[Math.min(...a),Math.min(...b)],max:[Math.max(...a),Math.max(...b)]};
}
export function buildEditable(shape:Box|Poly):{triangles:Triangle[];topology:FaceTopology;frames:ChartFrame[]}{
 const seed=shape.shape==='box'?boxSeed(shape.size):{vertices:[...shape.vertices],faces:shape.faces.map(f=>({id:f.id,loop:[...f.vertices]}))};
 const {vertices,faces}=seed,ids=new Set<string>(),ops=new Set<string>();
 const open=shape.shape==='mesh'&&shape.surface==='open',check=(planes:Plane[],loc:string)=>open?sheet(faces,loc):{edges:closed(faces,planes,loc),boundary:0};
 for(let i=0;i<faces.length;i++){
  const f=faces[i],p='faces.'+i;
  if(ids.has(f.id))fail(p+'.id','Duplicate face ID '+f.id+'.');
  ids.add(f.id);
  if(new Set(f.loop).size!==f.loop.length||f.loop.some(i=>!vertices[i]))fail(p+'.vertices','Use distinct existing vertex indices.');
 }
 const loc=shape.shape==='box'?'faceOps':'faces';
 let planes=faces.map((f,i)=>toPlane(vertices,f,loc+(shape.shape==='mesh'?'.'+i+'.vertices':'')));
 let {edges,boundary}=check(planes,loc);
 for(let ei=0;ei<(shape.faceOps?.length??0);ei++){
  const edit:FaceEdit=shape.faceOps![ei],path='faceOps.'+ei;
  if(ops.has(edit.id))fail(path+'.id','Edit IDs must be unique.');ops.add(edit.id);
  const index=faces.findIndex(f=>f.id===edit.face);
  if(index<0)fail(path+'.face','Unknown face '+edit.face+'. Try: '+faces.slice(0,9).map(f=>f.id).join(', ')+'.');
  const target=faces[index],plane=planes[index],distance=edit.extrude??0,inset=edit.inset??0;
  if(!inset&&!distance)fail(path,'Set a nonzero inset or extrusion.');
  if(distance<0&&open)fail(path+'.extrude','An open surface has no inside to recess into. Use a positive extrude, an inset, or surface "closed".','OPEN_RECESS');
  if(distance<0&&inset===0)fail(path+'.inset','Recesses need a positive inset so the pocket does not cross the outer rim.');
  const ring=(p:V3[])=>p.map(v=>vertices.push(v)-1);
  let near=target.loop;
  const additions:Loop[]=[];
  const addBand=(from:number[],to:number[],kind:string)=>{
   for(let i=0;i<from.length;i++){const j=(i+1)%from.length,id=target.id+'~'+edit.id+'/'+kind+'/'+i;
    if(ids.has(id))fail(path+'.id','Generated face ID collided: '+id+'.');
    ids.add(id);additions.push({id,loop:[from[i],from[j],to[j],to[i]]});
   }
  };
  if(inset){
   let q:V2[];
   try{q=insetPolygon(plane.q,inset)}catch(e){return fail(path+'.inset',e instanceof Error?e.message.replace(/^Extrusion bevels need/,'Face insets need').replace(/Remove bevel for concave profiles\./,'Use convex target faces.').replace(/smaller bevel/,'smaller inset'):'Invalid inset.')}
   near=ring(q.map(([x,y])=>plus(plane.p[0],plus(times(plane.axis,x),times(plane.side,y)))));
   addBand(target.loop,near,'rim');
  }
  let cap=near;
  if(distance){
   if(distance<0){
    const other=planes.flatMap((pl,i)=>i===index?[]:tris(pl)),dir=times(plane.normal,-1);
    const inside=near.map(i=>vertices[i]); const center=times(inside.reduce(plus,[0,0,0]),1/inside.length);
    const probes=[...inside,center,...inside.map((v,i)=>times(plus(v,inside[(i+1)%inside.length]),.5))];
    for(const v of probes){const max=other.reduce((d,tr)=>Math.min(d,hit(v,dir,tr)),Infinity);
     if(!Number.isFinite(max)||-distance>=max-1e-6)fail(path+'.extrude','The recess touches or cuts through existing geometry. Reduce its depth or use a solid subtraction.');
    }
   }
   cap=ring(near.map(i=>plus(vertices[i],times(plane.normal,distance))));
   addBand(near,cap,'wall');
  }
  faces[index]={id:target.id,loop:cap};
  faces.push(...additions);
  if(faces.length>2048||vertices.length>4096)fail(path,'Editable geometry exceeds the face or vertex limit.');
  planes=faces.map(f=>toPlane(vertices,f,path));({edges,boundary}=check(planes,path));
 }
 let start=0;const report=faces.map((f,i)=>{const info=faceInfo(f,planes[i],start);start+=info.triangles;return info});
 return {triangles:planes.flatMap(tris),frames:planes.map(chart),topology:{vertices:vertices.length,edges,...(open?{surface:'open' as const,boundaryEdges:boundary}:{}),faces:report}};
}
