import {RecipeError} from './compile.js';
import {snapshotRevision} from './revision-contract.js';
import type {V3} from './types.js';
import {outcome} from './outcome.js';

/** Route points are feet/anchor positions in GLB world meters; offset locates the body center. */
export type RouteClearancePlan={
 body:{size:V3;offset?:V3};points:readonly V3[];ignore?:readonly string[];contact?:'allow'|'block';
};
type Box={id:string;min:V3;max:V3};
const origin=[0,0,0] as const;
const axes=['x','y','z'] as const;
const BAD=(path:string,message:string):never=>{throw new RecipeError([{code:'ROUTE_CLEARANCE',path,message,severity:'error'}]);};
const object=(value:unknown,path:string,keys:string[])=>{
 if(value===null||typeof value!=='object'||Array.isArray(value))return BAD(path,'Expected an object.');
 const v=value as Record<string,unknown>;
 for(const k of Object.keys(v))if(!keys.includes(k))BAD(path+'.'+k,'Unknown field.');
 return v;
};
function v3(v:unknown,path:string,positive=false):V3{
 if(!Array.isArray(v)||v.length!==3||!v.every(x=>Number.isFinite(x)&&Math.abs(x)<=100000&&(!positive||x>0)))
  return BAD(path,positive?'Provide three strictly positive sizes up to 100,000 m.':'Provide three coordinates from −100,000 to +100,000 m.');
 return [v[0],v[1],v[2]];
}
function glbBoxes(glb:Uint8Array,ignore:Set<string>):Box[]{
 // The revision reader performs header validation, traverses the active scene,
 // and recovers the real exported world transform of every collider.
 let contract:ReturnType<typeof snapshotRevision>;
 try{contract=snapshotRevision(glb);}catch(e){return BAD('$asset',e instanceof Error?e.message:String(e));}
 const colliders=contract.markers.filter(m=>m.kind==='collider');
 for(const id of ignore)if(!colliders.some(c=>c.id===id))BAD('$route.ignore','Ignored collider not found: '+id);
 const included=colliders.filter(c=>!ignore.has(c.id));
 if(!included.length||included.length>4096)return BAD('$asset','Audit 1–4,096 included named box colliders.');
 if(contract.clips.length){
  const v=new DataView(glb.buffer,glb.byteOffset,glb.byteLength);
  const g=JSON.parse(new TextDecoder().decode(glb.subarray(20,20+v.getUint32(12,true)))) as {
   scene?:number;scenes:{nodes?:number[]}[];nodes:{children?:number[];name?:string;extras?:{meshmint?:{kind?:string}}}[];
   animations:{channels?:{target:{node?:number}}[]}[];
  };
  const moving=new Set(g.animations.flatMap(c=>(c.channels??[]).map(ch=>ch.target.node))),roots=g.scenes[g.scene??0].nodes??[];
  const stack=roots.map(i=>({i,animated:false}));
  while(stack.length){
   const {i,animated}=stack.pop()!,node=g.nodes[i],changed=animated||moving.has(i);
   if(changed&&node.extras?.meshmint?.kind==='collider'&&!ignore.has(node.name!))
    BAD('$asset.colliders.'+node.name,'This collider or an ancestor is animated. Use a static collision export; animated boxes are not audited.');
   for(const child of node.children??[])stack.push({i:child,animated:changed});
  }
 }
 return included.map(c=>{
  const w=c.world,size=c.size!,path='$asset.colliders.'+c.id;
  if(w[3]||w[7]||w[11]||w[15]!==1)BAD(path,'Expected an affine collider transform.');
  const used=new Set<number>();
  for(let j=0;j<3;j++){
   const values=axes.map((_,i)=>Math.abs(w[4*j+i])),max=Math.max(...values),dominant=values.indexOf(max);
   if(max===0||used.has(dominant)||values.some((a,i)=>i!==dominant&&a>max*1e-12))
    BAD(path,'Collider is not a world-axis-aligned box. Bake a static AABB or use an engine sweep for this shape.');
   used.add(dominant);
  }
  // Enclose floating-point residuals from quarter-turn bases, rather than
  // dropping their contribution to the emitted world-axis extents.
  const h=axes.map((_,i)=>(Math.abs(w[i])*size[0]+Math.abs(w[i+4])*size[1]+Math.abs(w[i+8])*size[2])/2);
  const min=v3(h.map((v,i)=>w[i+12]-v),path),max=v3(h.map((v,i)=>w[i+12]+v),path);
  if(min.some((a,i)=>a>=max[i]))BAD(path,'World bounds have a collapsed axis.');
  return {id:c.id,min,max};
 });
}
function intersection(start:V3,end:V3,min:V3,max:V3,blockContact:boolean){
 let lo=0,hi=1;
 const parallel=(v:number,a:number,b:number)=>blockContact?v>=a&&v<=b:v>a&&v<b;
 for(let j=0;j<3;j++){
  const d=end[j]-start[j];
  if(d===0){if(!parallel(start[j],min[j],max[j]))return;continue;}
  const a=(min[j]-start[j])/d,b=(max[j]-start[j])/d;
  lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
  if(blockContact?lo>hi:lo>=hi)return;
 }
 // Entry can be tangency; with open slabs the midpoint supplies a true
 // overlap witness. Zero-length interior sweeps give [0,1].
 return {entryT:lo,exitT:hi,witnessT:blockContact?lo:lo+(hi-lo)/2};
}
const at=(a:V3,b:V3,t:number):V3=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];

/** Continuous translation-only world AABB sweep against static exported boxes. */
export function auditRouteClearance(glb:Uint8Array,opts:RouteClearancePlan){
 const p=object(opts,'$route',['body','points','ignore','contact']),b=object(p.body,'$route.body',['size','offset']);
 const size=v3(b.size,'$route.body.size',true),offset=b.offset===undefined?origin:v3(b.offset,'$route.body.offset');
 if(!Array.isArray(p.points)||p.points.length<2||p.points.length>4096)return BAD('$route.points','Provide 2–4,096 route points.');
 const points=p.points.map((v,i)=>v3(v,'$route.points.'+i));
 const contact=p.contact??'allow';
 if(contact!=='allow'&&contact!=='block')BAD('$route.contact','Use allow (overlap only) or block (including tangency).');
 const ignored=p.ignore??[];
 if(!Array.isArray(ignored)||ignored.length>4096||!ignored.every(x=>typeof x==='string'&&x.length&&x.length<=256)||new Set(ignored).size!==ignored.length)
  return BAD('$route.ignore','Provide distinct existing collider IDs.');
 const boxes=glbBoxes(glb,new Set(ignored)),count=points.length-1;
 if(count*boxes.length>1_000_000)BAD('$route.points','Sweep at most one million segment/collider pairs per audit.');
 const envelope=(ok:boolean)=>outcome({ok,checked:['swept-box-vs-colliders'],
  unchecked:[{area:'visible-art',reason:'Only exported collision boxes were swept; visible triangles were not.',enable:'mesh-clearance'}]});
 const bodyAxes=points.map(v=>v3(v.map((x,j)=>x+offset[j]),'$route.body.offset'));
 const expanded=boxes.map(box=>({...box,sweepMin:box.min.map((v,i)=>v-size[i]/2) as unknown as V3,sweepMax:box.max.map((v,i)=>v+size[i]/2) as unknown as V3}));
 for(let i=0;i<count;i++){
  let first:undefined|({id:string;min:V3;max:V3}&NonNullable<ReturnType<typeof intersection>>);
  for(const box of expanded){
   const hit=intersection(bodyAxes[i],bodyAxes[i+1],box.sweepMin,box.sweepMax,contact==='block');
   if(hit&&(!first||hit.entryT<first.entryT))first={id:box.id,min:box.min,max:box.max,...hit};
  }
  if(first){
   const {id,min,max,entryT,exitT,witnessT}=first;
   return {...envelope(false),format:'meshmint.route-clearance.v1',units:'m',contact,segments:count,testedSegments:i+1,
    colliders:boxes.length,ignored,firstHit:{collider:id,segment:i,entryT,exitT,witnessT,entryPosition:at(points[i],points[i+1],entryT),
     witnessPosition:at(points[i],points[i+1],witnessT),witnessBodyCenter:at(bodyAxes[i],bodyAxes[i+1],witnessT),colliderBounds:{min,max}}};
  }
 }
 return {...envelope(true),format:'meshmint.route-clearance.v1',units:'m',contact,segments:count,testedSegments:count,colliders:boxes.length,ignored,firstHit:null};
}
