import {RecipeError} from './compile.js';
import {buildHeroSculptAsync, type HeroSculptPlan, type SculptBrush} from './hero-sculpt.js';
import type {V3} from './types.js';

type BrushValues<T> = T extends SculptBrush ? Readonly<Partial<Omit<T,'id'|'shape'>> & {id?:never;shape?:never}> : never;
export type SculptBrushEdit = {id:string} & ({set:BrushValues<SculptBrush>;scaleStrokeRadii?:never}|{scaleStrokeRadii:number;set?:never});
export type SculptRevisionPlan = {
 patches:readonly SculptBrushEdit[];
 protect:readonly {id:string;min:V3;max:V3}[];
};
type Zone = SculptRevisionPlan['protect'][number];
type Dict = Record<string,unknown>;
type Canonical = Map<string,number>;
const fields:Readonly<Record<SculptBrush['shape'],readonly string[]>>={
 ellipsoid:['at','radii','rotate'],stroke:['points','flatten'],
 ring:['at','innerRadius','outerRadius','height','round','rotate'],box:['at','size','round','rotate'],arch:['at','size','rise','rotate'],
};
const common=['op','blend','mirror','mask'];
function fail(code:string,path:string,message:string):never{
 throw new RecipeError([{code,path,message,severity:'error'}]);
}
function obj(x:unknown,path:string):Dict{
 if(!x||typeof x!=='object'||Array.isArray(x)||(Object.getPrototypeOf(x)!==Object.prototype&&Object.getPrototypeOf(x)!==null))
  return fail('SCULPT_REVISE_OBJECT',path,'Expected a JSON object.');
 return x as Dict;
}
function keys(x:Dict,allow:readonly string[],path:string){
 for(const k of Object.keys(x))if(!allow.includes(k))
  fail('SCULPT_REVISE_KEY',path+'.'+k,'Not editable here. Allowed keys: '+allow.join(', ')+'.');
}
function id(x:unknown,path:string):string{
 if(typeof x!=='string'||! /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(x))
  return fail('SCULPT_REVISE_ID',path,'Expected a stable ID of up to 80 letters, digits, periods, dashes or underscores.');
 return x;
}
function xyz(x:unknown,path:string):V3{
 if(!Array.isArray(x)||x.length!==3||!x.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=100))
  return fail('SCULPT_REVISE_REGION',path,'Expected three finite coordinates in meters between -100 and 100.');
 return [x[0],x[1],x[2]];
}
function canonical(a:string,b:string,c:string){
 // Ignore glTF index assignment, triangle ordering and cyclic rotations;
 // reversing the order remains a real change.
 const a1=a+'/'+b+'/'+c,b1=b+'/'+c+'/'+a,c1=c+'/'+a+'/'+b;
 return a1<b1?(a1<c1?a1:c1):(b1<c1?b1:c1);
}
const add=(m:Canonical,k:string)=>m.set(k,(m.get(k)??0)+1);
function delta(a:Canonical,b:Canonical){
 let removed=0,added=0;
 for(const [k,n] of a)removed+=Math.max(0,n-(b.get(k)??0));
 for(const [k,n] of b)added+=Math.max(0,n-(a.get(k)??0));
 return {removed,added};
}
type Accessor={bufferView:number;byteOffset?:number;componentType:number;count:number;type:string};
type BufferView={buffer:number;byteOffset?:number;byteStride?:number;byteLength:number};
type GlbShape={
 meshes:{primitives:{attributes:{POSITION:number;NORMAL:number;COLOR_0?:number};indices:number;material:number;mode?:number}[]}[];
 nodes:Record<string,unknown>[];scenes:{nodes:number[]}[];scene?:number;
 accessors:Accessor[];bufferViews:BufferView[];materials:Record<string,unknown>[];
};
type Vertex={p:V3;position:string;surface:string};

/** Inspect only the current static hero-sculpt GLB layout. Reject unsupported transforms rather than silently check local coordinates. */
function inspect(glb:Uint8Array,zones:readonly Zone[]){
 const buf=new DataView(glb.buffer,glb.byteOffset,glb.byteLength);
 const invalid=():never=>fail('SCULPT_REVISE_GLB','$','Unexpected generated static hero-sculpt GLB layout.');
 if(glb.length<28||buf.getUint32(0,true)!==0x46546c67||buf.getUint32(4,true)!==2||buf.getUint32(8,true)!==glb.length||
    buf.getUint32(16,true)!==0x4e4f534a)return invalid();
 const jlen=buf.getUint32(12,true);
 if(jlen+28>glb.length||buf.getUint32(24+jlen,true)!==0x004e4942)return invalid();
 const g=JSON.parse(new TextDecoder().decode(glb.subarray(20,20+jlen))) as GlbShape;
 const bin=28+jlen,limit=bin+buf.getUint32(20+jlen,true);
 const node=g.nodes?.[0];
 const identity=(v:unknown,expected:readonly number[])=>v===undefined||
   Array.isArray(v)&&v.length===expected.length&&v.every((x,i)=>x===expected[i]);
 if(limit!==glb.length||g.meshes?.length!==1||g.nodes?.length!==1||!node||node.mesh!==0||
   g.scenes?.[g.scene??0]?.nodes?.length!==1||g.scenes[g.scene??0].nodes[0]!==0||
   node.matrix!==undefined||node.skin!==undefined||node.children!==undefined||
   !identity(node.translation,[0,0,0])||!identity(node.rotation,[0,0,0,1])||!identity(node.scale,[1,1,1]))
  return invalid();
 function accessor(i:number,type:string,components:number,widths:Readonly<Record<number,number>>){
  const a=g.accessors?.[i],v=a&&g.bufferViews?.[a.bufferView];
  const width=a&&widths[a.componentType];
  if(!a||!v||!width||v.buffer!==0||a.type!==type||!Number.isInteger(a.count)||a.count<1)return invalid();
  const start=bin+(v.byteOffset??0)+(a.byteOffset??0),stride=v.byteStride??width*components;
  if(start<bin||stride<width*components||start+(a.count-1)*stride+width*components>limit)return invalid();
  return {a,width,start,stride};
 }
 const geom=new Map<string,number>(),protectedFaces=zones.map(()=>({faces:new Map<string,number>(),count:0}));
 const points=new Map<string,Vertex[]>();
 for(const p of g.meshes[0].primitives){
  if(p.mode!==undefined&&p.mode!==4||!g.materials?.[p.material])return invalid();
  // Exact palette material at the triangle, independent of slot number.
  const palette=JSON.stringify(g.materials[p.material]);
  const attr=p.attributes;
  const vertexKey=[attr.POSITION,attr.NORMAL,attr.COLOR_0??''].join(':');
  let vs=points.get(vertexKey);
  if(!vs){
   const pos=accessor(attr.POSITION,'VEC3',3,{5126:4}),normal=accessor(attr.NORMAL,'VEC3',3,{5126:4});
   const color=attr.COLOR_0===undefined?undefined:accessor(attr.COLOR_0,'VEC3',3,{5126:4});
   if(pos.a.count!==normal.a.count||(color&&color.a.count!==pos.a.count))return invalid();
   const bits=(a:typeof pos,i:number)=>[0,4,8].map(d=>buf.getUint32(a.start+i*a.stride+d,true).toString(16)).join(',');
   vs=Array.from({length:pos.a.count},(_,i)=>{
    const start=pos.start+i*pos.stride;
    const xyz:V3=[buf.getFloat32(start,true),buf.getFloat32(start+4,true),buf.getFloat32(start+8,true)];
    const position=bits(pos,i);
    return {p:xyz,position,surface:position+'|'+bits(normal,i)+(color?'|'+bits(color,i):'')};
   });
   points.set(vertexKey,vs);
  }
  const ix=accessor(p.indices,'SCALAR',1,{5123:2,5125:4});
  if(ix.a.count%3)return invalid();
  const at=(i:number)=>vs![ix.width===2?buf.getUint16(ix.start+i*ix.stride,true):buf.getUint32(ix.start+i*ix.stride,true)];
  for(let i=0;i<ix.a.count;i+=3){
   const a=at(i),b=at(i+1),c=at(i+2);
   if(!a||!b||!c)return invalid();
   add(geom,canonical(a.position,b.position,c.position));
   let signature:string|undefined;
   for(let j=0;j<zones.length;j++){
    const z=zones[j];
    // Include every triangle whose bounding box touches the inclusive region.
    // This never misses a triangle that intersects it, but can conservatively reject near boundaries.
    let overlap=true;
    for(let d=0;d<3;d++)if(Math.min(a.p[d],b.p[d],c.p[d])>z.max[d]||Math.max(a.p[d],b.p[d],c.p[d])<z.min[d]){
     overlap=false;break;
    }
    if(overlap){
     const f=protectedFaces[j];f.count++;
     signature??=canonical(a.surface,b.surface,c.surface)+'#'+palette;
     add(f.faces,signature);
    }
   }
  }
 }
 return {geom,protectedFaces};
}

/** Patch existing authored brushes and ship only a revision which protects all named baked surfaces. */
export async function reviseSculpt(base:HeroSculptPlan,patchPlan:SculptRevisionPlan){
 const config=obj(patchPlan,'$patch');keys(config,['patches','protect'],'$patch');
 if(!Array.isArray(config.patches)||!config.patches.length||config.patches.length>32)
  fail('SCULPT_REVISE_PATCH','$patch.patches','Provide 1–32 edits to existing brush IDs.');
 if(!Array.isArray(config.protect)||!config.protect.length||config.protect.length>16)
  fail('SCULPT_REVISE_REGION','$patch.protect','Provide 1–16 protected regions with authored surfaces inside.');
 if(!base||!Array.isArray(base.brushes))
  fail('SCULPT_REVISE_OBJECT','$base.brushes','Expected an authored hero-sculpt plan.');
 const patches=new Map<string,Dict>();
 const original=new Map<string,SculptBrush>();
 for(const b of base.brushes){
  if(!b||typeof b!=='object'||typeof b.id!=='string'||original.has(b.id))
   fail('SCULPT_REVISE_ID','$base.brushes','Base brush IDs must be unique.');
  original.set(b.id,b);
 }
 (config.patches as unknown[]).forEach((input,i)=>{
  const path='$patch.patches.'+i,p=obj(input,path);keys(p,['id','set','scaleStrokeRadii'],path);
  const name=id(p.id,path+'.id'),brush=original.get(name);
  if(!brush)return fail('SCULPT_REVISE_ID',path+'.id','Unknown brush '+JSON.stringify(name)+'.');
  if(patches.has(name))return fail('SCULPT_REVISE_ID',path+'.id','Duplicate edit to brush '+JSON.stringify(name)+'.');
  if(Object.hasOwn(p,'scaleStrokeRadii')){
   const factor=p.scaleStrokeRadii;
   if(Object.hasOwn(p,'set'))return fail('SCULPT_REVISE_PATCH',path,'Use either set or scaleStrokeRadii, not both.');
   if(brush.shape!=='stroke'||!Array.isArray(brush.points))
    return fail('SCULPT_REVISE_PATCH',path+'.scaleStrokeRadii','Only an existing stroke brush supports uniform radius scaling.');
   if(typeof factor!=='number'||!Number.isFinite(factor)||factor<=0)
    return fail('SCULPT_REVISE_PATCH',path+'.scaleStrokeRadii','Expected a finite positive multiplier, e.g. 1.25.');
   const points=brush.points.map((point,j)=>{
    if(!Array.isArray(point)||point.length!==4||!point.every(Number.isFinite))
     return fail('SCULPT_REVISE_PATCH',path+'.scaleStrokeRadii','Invalid coordinate/radius at source point '+j+'.');
    return [point[0],point[1],point[2],point[3]*factor];
   });
   patches.set(name,{points});return;
  }
  const change=obj(p.set,path+'.set');
  const specific=Object.hasOwn(fields,brush.shape)?fields[brush.shape]:[];
  keys(change,[...common,...specific],path+'.set');
  if(!Object.keys(change).length||Object.values(change).some(v=>v===undefined))
   fail('SCULPT_REVISE_PATCH',path+'.set','Provide nonempty JSON values.');
  patches.set(name,change);
 });
 const zoneNames=new Set<string>();
 const zones=(config.protect as unknown[]).map((input,i):Zone=>{
  const path='$patch.protect.'+i,z=obj(input,path);keys(z,['id','min','max'],path);
  const name=id(z.id,path+'.id'),min=xyz(z.min,path+'.min'),max=xyz(z.max,path+'.max');
  if(zoneNames.has(name))return fail('SCULPT_REVISE_ID',path+'.id','Duplicate protected region '+JSON.stringify(name)+'.');
  zoneNames.add(name);
  if(min.some((v,j)=>v>=max[j]))return fail('SCULPT_REVISE_REGION',path,'Each minimum must be strictly below the corresponding maximum.');
  return {id:name,min,max};
 });
 // Deep clone so the returned plan neither mutates nor aliases the approved source.
 // Validate the edited values with the same hero-sculpt baker rather than a second brush schema.
 const baseline:HeroSculptPlan=structuredClone(base);
 const plan:HeroSculptPlan=structuredClone({...baseline,brushes:baseline.brushes.map(b=>({...b,...patches.get(b.id)}))});
 const a=await buildHeroSculptAsync(baseline),b=await buildHeroSculptAsync(plan);
 const aa=inspect(a.glb,zones),bb=inspect(b.glb,zones);
 const geometry=delta(aa.geom,bb.geom);
 const diagnostics=[];
 const checked=zones.map((z,i)=>{
  const x=aa.protectedFaces[i],y=bb.protectedFaces[i],d=delta(x.faces,y.faces);
  const path='$patch.protect.'+i;
  if(!x.count)diagnostics.push({
   code:'SCULPT_REVISE_EMPTY',path,message:'Protected region '+JSON.stringify(z.id)+' contains no source triangle bounds. Check the coordinates.',severity:'error' as const,
  });
  else if(d.added||d.removed)diagnostics.push({
   code:'SCULPT_REVISE_PROTECTED',path,message:'Protected region '+JSON.stringify(z.id)+' changed: '+d.removed+' removed and '+d.added+' added exact surface triangles ('+x.count+' before, '+y.count+' after).',severity:'error' as const,
  });
  return {id:z.id,min:z.min,max:z.max,trianglesBefore:x.count,trianglesAfter:y.count,added:d.added,removed:d.removed};
 });
 if(!geometry.removed&&!geometry.added)diagnostics.push({
  code:'SCULPT_REVISE_NO_CHANGE',path:'$patch.patches',message:'No change in baked triangle geometry; the brush edit may be hidden or below grid resolution.',severity:'error' as const,
 });
 if(diagnostics.length)throw new RecipeError(diagnostics);
 return {plan,glb:b.glb,report:{ok:true as const,editedBrushes:[...patches.keys()],geometry,protect:checked,
   levels:{before:a.report.level,after:b.report.level},triangles:{before:a.report.triangles,after:b.report.triangles},bake:b.report}};
}
