import {compile, RecipeError, type Compiled, type Mesh} from './compile.js';
import {bounds, cross, dot, minus, mul, plus, quat, rotate, times, unit} from './geometry.js';
import {makeGLB} from './glb.js';
import type {Unchecked} from './outcome.js';
import {paintSculptTint} from './sculpt-tint.js';
import {render, type View} from './preview.js';
import type {Bounds, Material, Transform, V3} from './types.js';

type Point = readonly [x:number,y:number,z:number,radius:number];
type Ellipsoid = {at:V3; radii:V3; rotate?:V3};
type Axis = 'x'|'y'|'z';
export type SculptBrush = {id:string; op?:'add'|'carve'; blend?:number;
 /** Evaluate an additional reflection about the named zero plane. */
 mirror?:Axis;
 /** Mask edit to the inside of this volume, fading across the boundary. */
 mask?:Ellipsoid & {fade?:number};
} & ({shape:'ellipsoid'} & Ellipsoid | {shape:'stroke'; points:readonly Point[]; flatten?:{normal:V3; ratio:number}}
 | ({at:V3;rotate?:V3;round?:number} & ({shape:'ring';innerRadius:number;outerRadius:number;height:number}|{shape:'box';size:V3}))
 | {shape:'arch';at:V3;size:V3;rise?:number;rotate?:V3});
export type SculptFinish = Ellipsoid & {id:string; material:string; mirror?:Axis; feather?:number};
export type HeroSculptPlan = {
 name:string; id?:string; bounds:Pick<Bounds,'min'|'max'>; material:string;
 palette:Readonly<Record<string,Material>>; brushes:readonly SculptBrush[];
 finish?:readonly SculptFinish[];
 /** Slots preserve per-region PBR; tint uses one material and linear COLOR_0. */
 finishMode?:'slots'|'tint';
 /** Long-axis grid levels, tried in explicit descending order if a budget is set. */
 levels?:readonly number[];
 maxTriangles?:number;
 /** Upper bound on grid volume times brush evaluations, per tier. Defaults to 30M. */
 maxFieldEvaluations?:number;
 /** Deterministic geometric (not material) relief in local meters. */
 relief?:{amplitude:number;wavelength:number;seed?:number};
 /** Reserve high grid resolution, then reduce against the triangle cap. Async entry point required. */
 decimate?:{maxError:number;protect?:readonly {min:V3;max:V3}[]};
};
type SculptSimplifier={
 ready:Promise<unknown>;supported:boolean;
 simplifyWithAttributes(indices:Uint32Array,positions:Float32Array,pstride:number,attributes:Float32Array,astride:number,
  weights:number[],lock:Uint8Array,target:number,maxError:number,flags:string[]):[Uint32Array,number];
};
let simplifierPromise:Promise<SculptSimplifier>|undefined;
const simplifyKernel=()=>simplifierPromise??=(async()=>{
 const {MeshoptSimplifier:s}=await import(new URL('./vendor/meshopt_simplifier.mjs',import.meta.url).href) as {MeshoptSimplifier:SculptSimplifier};
 if(!s.supported)return err('SCULPT_SIMPLIFY','$.decimate','WebAssembly unavailable.');
 await s.ready;return s;
})();
type F = (x:number,y:number,z:number)=>number;
type XYZ = (v:unknown, path:string, low?:number, high?:number)=>V3;
const err=(code:string,path:string,message:string):never=>{
 throw new RecipeError([{code,path,message,severity:'error'}]);
};
const obj=(v:unknown,p:string):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:err('SCULPT_OBJECT',p,'Expected an object.');
const only=(v:Record<string,unknown>,p:string,keys:string[])=>{
 for(const k of Object.keys(v))if(!keys.includes(k))err('SCULPT_KEY',p+'.'+k,'Unknown field.');
};
const n=(v:unknown,p:string,low:number,high:number):number=>typeof v==='number'&&Number.isFinite(v)&&v>=low&&v<=high?v:err('SCULPT_NUMBER',p,`Expected a number from ${low} through ${high}.`);
const list=(v:unknown,p:string,low:number,high:number):unknown[]=>Array.isArray(v)&&v.length>=low&&v.length<=high?v:err('SCULPT_ARRAY',p,`Expected ${low}–${high} entries.`);
const xyz:XYZ=(v,p,lo=-100,hi=100)=>{const q=list(v,p,3,3);return [n(q[0],p+'.0',lo,hi),n(q[1],p+'.1',lo,hi),n(q[2],p+'.2',lo,hi)];};
const id=(v:unknown,p:string):string=>typeof v==='string'&&/^[A-Za-z0-9][\w.-]{0,79}$/.test(v)?v:err('SCULPT_ID',p,'Expected a stable ID: letters, digits, underscores, periods or hyphens.');
const clip=(v:number)=>Math.max(0,Math.min(1,v));
function smin(a:number,b:number,k:number){
 if(!k)return Math.min(a,b);
 const h=Math.max(k-Math.abs(a-b),0)/k;
 return Math.min(a,b)-k*.25*h*h;
}
function ellipsoid(v:Record<string,unknown>,p:string):F {
 const [ax,ay,az]=xyz(v.at,p+'.at'),[rx,ry,rz]=xyz(v.radii,p+'.radii',.001,100);
 const inverse=v.rotate!==undefined?quat(times(xyz(v.rotate,p+'.rotate',-3600,3600),1)):undefined;
 const q=inverse?[-inverse[0],-inverse[1],-inverse[2],inverse[3]] as const:undefined;
 const m=Math.min(rx,ry,rz);
 // Belt-and-braces conservative radial field; not the exact Euclidean SDF of an ellipse.
 return (x,y,z)=>{
   x-=ax;y-=ay;z-=az;
   if(q)[x,y,z]=rotate([x,y,z],q);
   return (Math.hypot(x/rx,y/ry,z/rz)-1)*m;
 };
}
function planePrimitive(v:Record<string,unknown>,p:string):F{
 const [ax,ay,az]=xyz(v.at,p+'.at');
 const r=v.rotate!==undefined?quat(xyz(v.rotate,p+'.rotate',-3600,3600)):undefined;
 const q=r?[-r[0],-r[1],-r[2],r[3]] as const:undefined;
 let sample:F;
 if(v.shape==='arch'){
  const [w,h,d]=xyz(v.size,p+'.size',.002,200);
  const rise=v.rise===undefined?Math.min(w/2,h):n(v.rise,p+'.rise',.002,h);
  const spring=h/2-rise,hw=w/2;
  sample=(x,y,z)=>{
   // A continuous sign field across the springline with true elliptical cap and vertical jambs.
   const lateral=y<=spring?Math.abs(x)-hw:(Math.hypot(x/hw,(y-spring)/rise)-1)*hw;
   const a=Math.max(-y-h/2,lateral),b=Math.abs(z)-d/2;
   return Math.min(0,Math.max(a,b))+Math.hypot(Math.max(0,a),Math.max(0,b));
  };
 }else if(v.shape==='box'){
  const [w,h,d]=xyz(v.size,p+'.size',.002,200),round=v.round===undefined?0:n(v.round,p+'.round',0,Math.min(w,h,d)/2);
  const sx=w/2-round,sy=h/2-round,sz=d/2-round;
  sample=(x,y,z)=>{
   const i=Math.abs(x)-sx,j=Math.abs(y)-sy,k=Math.abs(z)-sz;
   return Math.min(0,Math.max(i,j,k))+Math.hypot(Math.max(0,i),Math.max(0,j),Math.max(0,k))-round;
  };
 }else{
  const inner=n(v.innerRadius,p+'.innerRadius',.001,99.998);
  const outer=n(v.outerRadius,p+'.outerRadius',inner+.002,100);
  const height=n(v.height,p+'.height',.002,200),hw=(outer-inner)/2,t=(outer+inner)/2;
  const round=v.round===undefined?0:n(v.round,p+'.round',0,Math.min(hw,height/2));
  const sx=hw-round,sy=height/2-round;
  sample=(x,y,z)=>{
   const i=Math.abs(Math.hypot(x,z)-t)-sx,j=Math.abs(y)-sy;
   return Math.min(0,Math.max(i,j))+Math.hypot(Math.max(0,i),Math.max(0,j))-round;
  };
 }
 return (x,y,z)=>{
  x-=ax;y-=ay;z-=az;
  if(q)[x,y,z]=rotate([x,y,z],q);
  return sample(x,y,z);
 };
}
function mirror(f:F,raw:unknown,p:string,k=0):F{
 if(raw===undefined)return f;
 if(raw!=='x'&&raw!=='y'&&raw!=='z')err('SCULPT_MIRROR',p,'Choose x, y, or z.');
 return (x,y,z)=>smin(f(x,y,z),f(raw==='x'?-x:x,raw==='y'?-y:y,raw==='z'?-z:z),k);
}
function stroke(raw:unknown,p:string,flatten?:unknown):{field:F; cost:number}{
 let normal:V3|undefined,ratio=1;
 if(flatten!==undefined){
  const q=obj(flatten,p.replace(/\.points$/,'.flatten'));only(q,p.replace(/\.points$/,'.flatten'),['normal','ratio']);
  const v=xyz(q.normal,p.replace(/\.points$/,'.flatten.normal'),-1,1);
  if(Math.hypot(...v)<1e-8)err('SCULPT_STROKE',p.replace(/\.points$/,'.flatten.normal'),'Choose a nonzero direction that points through the thin side of the stroke.');
  ratio=n(q.ratio,p.replace(/\.points$/,'.flatten.ratio'),.08,1);
  if(ratio!==1)normal=unit(v);
 }
 const transform=normal?((v:V3)=>plus(v,times(normal!,dot(normal!,v)*(1/ratio-1)))):(v:V3)=>v;
 const points=list(raw,p,2,32).map((v,i)=>{
  const [a,b,c,r]=list(v,p+'.'+i,4,4);
  return [...transform([n(a,p+'.'+i+'.0',-100,100),n(b,p+'.'+i+'.1',-100,100),n(c,p+'.'+i+'.2',-100,100)]),n(r,p+'.'+i+'.3',.001,100)] as const;
 });
 const segments=points.slice(1).map(([bx,by,bz,br],i)=>{
  const [ax,ay,az,ar]=points[i],dx=bx-ax,dy=by-ay,dz=bz-az,d=br-ar,ll=dx*dx+dy*dy+dz*dz;
  if(ll<1e-16)err('SCULPT_STROKE',p+'.'+(i+1),'Consecutive pressure points must differ in position.');
  if(d*d>=ll){
   const [x,y,z,r]=d>0?[bx,by,bz,br]:[ax,ay,az,ar];
   return (u:number,v:number,w:number)=>Math.hypot(u-x,v-y,w-z)-r;
  }
  const rate=d/Math.sqrt(ll-d*d);
  return (x:number,y:number,z:number)=>{
   x-=ax;y-=ay;z-=az;
   const h=(dx*x+dy*y+dz*z)/ll;
   const t=clip(h+rate*Math.hypot(x-h*dx,y-h*dy,z-h*dz)/Math.sqrt(ll));
   return Math.hypot(x-t*dx,y-t*dy,z-t*dz)-ar-t*d;
  };
 });
 return {cost:segments.length,field:(x,y,z)=>{
   let d=Infinity;
   if(normal)[x,y,z]=transform([x,y,z]);
   for(const s of segments)d=Math.min(d,s(x,y,z));
   return d*ratio;
 }};
}
function setup(plan:HeroSculptPlan) {
 const doc=obj(plan,'$'),space=obj(doc.bounds,'$.bounds');
 only(doc,'$',['name','id','bounds','material','palette','brushes','finish','finishMode','levels','maxTriangles','maxFieldEvaluations','decimate','relief']);
 only(space,'$.bounds',['min','max']);
 const min=xyz(space.min,'$.bounds.min'),max=xyz(space.max,'$.bounds.max'),dims=minus(max,min);
 if(dims.some(a=>a<.01))err('SCULPT_BOUNDS','$.bounds','Grid axes must grow by at least .01 m.');
 const brushes=new Set<string>();
 let work=0;
 const ops=list(doc.brushes,'$.brushes',1,64).map((v,i)=>{
  const p='$.brushes.'+i,o=obj(v,p),shape=o.shape,op=o.op??'add',name=id(o.id,p+'.id');
  if(brushes.has(name))err('SCULPT_DUPLICATE',p+'.id','Brush names must be unique.');
  brushes.add(name);
  if(op!=='add'&&op!=='carve')err('SCULPT_OP',p+'.op','Choose add or carve.');
  if(i===0&&(op==='carve'||o.mask!==undefined))err('SCULPT_BASE',p,'Start with an unmasked add brush.');
  if(shape!=='ellipsoid'&&shape!=='stroke'&&shape!=='box'&&shape!=='ring'&&shape!=='arch')err('SCULPT_SHAPE',p+'.shape','Choose ellipsoid, stroke, box, ring, or arch.');
  const shapeKeys=shape==='stroke'?['points','flatten']:shape==='ellipsoid'?['at','radii','rotate']:
    shape==='arch'?['at','rotate','size','rise']:['at','rotate','round',...(shape==='box'?['size']:['innerRadius','outerRadius','height'])];
  only(o,p,['id','op','shape','blend','mirror','mask',...shapeKeys]);
  const k=o.blend===undefined?0:n(o.blend,p+'.blend',0,100);
  const brush=shape==='stroke'?stroke(o.points,p+'.points',o.flatten):{field:shape==='ellipsoid'?ellipsoid(o,p):planePrimitive(o,p),cost:1};
  const atom=mirror(brush.field,o.mirror,p+'.mirror',k);
  const mask=o.mask===undefined?undefined:obj(o.mask,p+'.mask');
  if(mask)only(mask,p+'.mask',['at','radii','rotate','fade']);
  const protect=mask?ellipsoid(mask,p+'.mask'):undefined;
  const fade=mask?.fade===undefined?0.01:n(mask.fade,p+'.mask.fade',0,100);
  work+=brush.cost*(o.mirror===undefined?1:2)+(mask?1:0);
  return (x:number,y:number,z:number,d:number)=>{
   const q=atom(x,y,z);
   const changed=op==='carve'?-smin(-d,q,k):smin(d,q,k);
   if(!protect||!Number.isFinite(d))return changed;
   const m=protect(x,y,z);
   if(m>=0)return d;
   if(!fade||m<=-fade)return changed;
   const t=-m/fade;
   return d+(changed-d)*t*t*(3-2*t);
  };
 });
 const relief=doc.relief===undefined?undefined:obj(doc.relief,'$.relief');
 let reliefField:F|undefined;
 if(relief){
  only(relief,'$.relief',['amplitude','wavelength','seed']);
  const wavelength=n(relief.wavelength,'$.relief.wavelength',.012,20);
  const amplitude=n(relief.amplitude,'$.relief.amplitude',0,Math.min(2,wavelength*.25));
  const seed=n(relief.seed??0,'$.relief.seed',0,4294967295);
  if(!Number.isInteger(seed))err('SCULPT_NUMBER','$.relief.seed','Use a whole number.');
  if(amplitude>0){
   const phases=[1,2,3].map(i=>((Math.imul(seed+i,0x9e3779b1)>>>0)/4294967296)*2*Math.PI);
   const f=2*Math.PI/wavelength;
   // Three non-aligned bands avoid visibly stamped grid axes. Their total
   // weight is one, so the field perturbation is bounded by amplitude.
   reliefField=(x,y,z)=>amplitude*(
     .48*Math.sin(f*(.73*x+.39*y-.55*z)+phases[0])+
     .34*Math.sin(f*(-.40*x+.86*y+.31*z)+phases[1])+
     .18*Math.sin(f*1.61*(.57*x-.63*y+.51*z)+phases[2]));
   work+=3;
  }
 }
 const field:F=(x,y,z)=>{
  let d=Infinity;
  for(const op of ops)d=op(x,y,z,d);
  return reliefField?d+reliefField(x,y,z):d;
 };
 const palette=obj(doc.palette,'$.palette'),base=id(doc.material,'$.material');
 const materialNames=Object.keys(palette);
 if(!materialNames.length||materialNames.length>16)err('SCULPT_PALETTE','$.palette','Provide between 1 and 16 untextured palette entries.');
 for(const k of materialNames){
   id(k,'$.palette.'+k);
   if(typeof palette[k]!=='string')only(obj(palette[k],'$.palette.'+k),'$.palette.'+k,['color','roughness','metallic','emissive']);
 }
 const finishMode=doc.finishMode??'slots';
 if(finishMode!=='slots'&&finishMode!=='tint')err('SCULPT_FINISH','$.finishMode','Choose slots or tint.');
 const tint=finishMode==='tint';
 const finishIds=new Set<string>();
 const finishes=list(doc.finish??[],'$.finish',0,32).map((v,i)=>{
  const p='$.finish.'+i,o=obj(v,p),name=id(o.id,p+'.id'),material=id(o.material,p+'.material');
  only(o,p,['id','at','radii','rotate','material','mirror',...(tint?['feather']:[])]);
  if(finishIds.has(name))err('SCULPT_DUPLICATE',p+'.id','Finish names must be unique.');
  finishIds.add(name);
  if(!Object.hasOwn(palette,material))err('SCULPT_MATERIAL',p+'.material','Unknown palette key '+material+'.');
  return {field:mirror(ellipsoid(o,p),o.mirror,p+'.mirror'),material,
   feather:o.feather===undefined?.035:n(o.feather,p+'.feather',0,100)};
 });
 if(!Object.hasOwn(palette,base))err('SCULPT_MATERIAL','$.material','Unknown base palette key '+base+'.');
 const levels=list(doc.levels??[42],'$.levels',1,5).map((v,i)=>{
  const p='$.levels.'+i,a=n(v,p,12,96);
  if(!Number.isInteger(a))err('SCULPT_LEVEL',p,'Use a whole number.');
  return a;
 });
 if(levels.some((a,i)=>i>0&&a>=levels[i-1]))err('SCULPT_LEVEL','$.levels','Use unique levels in strictly decreasing order.');
 const maxTriangles=doc.maxTriangles===undefined?160000:n(doc.maxTriangles,'$.maxTriangles',4,160000);
 if(!Number.isInteger(maxTriangles))err('SCULPT_BUDGET','$.maxTriangles','Use an integer triangle budget.');
 const workLimit=doc.maxFieldEvaluations===undefined?30_000_000:n(doc.maxFieldEvaluations,'$.maxFieldEvaluations',1000,240_000_000);
 if(!Number.isInteger(workLimit))err('SCULPT_WORK','$.maxFieldEvaluations','Use a whole number.');
 const settings=doc.decimate===undefined?undefined:obj(doc.decimate,'$.decimate');
 if(settings)only(settings,'$.decimate',['maxError','protect']);
 const decimateError=settings===undefined?undefined:n(settings.maxError,'$.decimate.maxError',.00001,.1);
 const protect=settings?.protect===undefined?[]:list(settings.protect,'$.decimate.protect',1,16).map((v,i)=>{
  const p='$.decimate.protect.'+i,r=obj(v,p);only(r,p,['min','max']);
  const min=xyz(r.min,p+'.min'),max=xyz(r.max,p+'.max');
  if(min.some((x,k)=>x>=max[k]))err('SCULPT_SIMPLIFY',p,'Use positive world-space box extents.');
  return {min,max};
 });
 const meshId=doc.id===undefined?'sculpt':id(doc.id,'$.id');
 if(typeof doc.name!=='string'||!doc.name.trim()||doc.name.length>100)err('SCULPT_NAME','$.name','Provide a name, 1 through 100 characters.');
 return {min,max,dims,field,ops,brushNames:[...brushes],reliefField,levels,maxTriangles,meshId,base,finishes,materialNames,work,tint,workLimit,decimateError,protect};
}
// The same body diagonal and face diagonals are used in every cell. Edge IDs are global
// lattice endpoints, including interior tetrahedral edges. This avoids cracks and unwelded normals.
const tets=[[0,1,3,7],[0,3,2,7],[0,2,6,7],[0,6,4,7],[0,4,5,7],[0,5,1,7]];
function gridCells(s:ReturnType<typeof setup>,level:number):[number,number,number]{
 const long=Math.max(...s.dims),cells=(a:number)=>Math.max(3,Math.ceil(level*a/long));return [cells(s.dims[0]),cells(s.dims[1]),cells(s.dims[2])];
}
function fieldEvaluations(s:ReturnType<typeof setup>,level:number){
 const [nx,ny,nz]=gridCells(s,level);return (nx+1)*(ny+1)*(nz+1)*s.work;
}
function workLimitError(s:ReturnType<typeof setup>,level:number):never{
 return err('SCULPT_WORK','$.levels',`Level ${level} needs ${fieldEvaluations(s,level)} field evaluations and exceeds ${s.workLimit===30_000_000?'30 million':s.workLimit} allowed; simplify brushes, lower the level or raise maxFieldEvaluations within its hard limit.`);
}
function extract(s:ReturnType<typeof setup>,level:number){
 const {min,dims,ops,reliefField}=s,[nx,ny,nz]=gridCells(s,level),sx=nx+1,sy=ny+1,sz=nz+1,xy=sx*sy,count=ops.length;
 // (sample, brush) pairs where a later brush flips the running inside/outside state; see brushEffects().
 const flips:number[]=[];
 if(fieldEvaluations(s,level)>s.workLimit)workLimitError(s,level);
 const [dx,dy,dz]=[dims[0]/nx,dims[1]/ny,dims[2]/nz],step=Math.min(dx,dy,dz),epsilon=step*1e-6;
 const samples=new Float64Array(xy*sz);
 for(let z=0,j=0;z<=nz;z++)for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++,j++){
   // Same arithmetic as setup().field, unrolled to record sign flips without a second pass.
   const px=min[0]+dx*x,py=min[1]+dy*y,pz=min[2]+dz*z,r=reliefField?reliefField(px,py,pz):0;
   let fold=Infinity;
   for(let i=0;i<count;i++){
    const next=ops[i](px,py,pz,fold);
    if(i&&next!==fold&&(fold+r<0)!==(next+r<0))flips.push(j,i);
    fold=next;
   }
   const d=reliefField?fold+r:fold;
   // Break exact-on-sample ties consistently (outside). Don't quantize the whole field.
   samples[j]=d===0?epsilon:d;
   if((x===0||x===nx||y===0||y===ny||z===0||z===nz)&&d<=0)
    err('SCULPT_CLIPPED','$.bounds',`Surface touches the working box at grid sample [${x}, ${y}, ${z}]. Leave a margin around the sculpture.`);
 }
 const coordinate=(i:number):V3=>[min[0]+i%sx*dx,min[1]+Math.floor(i%safeXY/sx)*dy,min[2]+Math.floor(i/safeXY)*dz],safeXY=xy;
 const pts:V3[]=[],indices:number[]=[],edges=new Map<number,number>();
 const edge=(a:number,b:number)=>{
  const key=Math.min(a,b)*samples.length+Math.max(a,b);
  const old=edges.get(key);
  if(old!==undefined)return old;
  // The tiny cap stops coordinates from rounding into a repeated float32 endpoint.
  const t=Math.max(.0006,Math.min(.9994,samples[a]/(samples[a]-samples[b])));
  const out=plus(coordinate(a),times(minus(coordinate(b),coordinate(a)),t)).map(Math.fround) as unknown as V3;
  const index=pts.push(out)-1;edges.set(key,index);return index;
 };
 const push=(a:number,b:number,c:number,dir:V3)=>{
  if(dot(cross(minus(pts[b],pts[a]),minus(pts[c],pts[a])),dir)>0)indices.push(a,b,c);
  else indices.push(a,c,b);
 };
 for(let z=0;z<nz;z++)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
  const i=z*xy+y*sx+x;
  const ids=[i,i+1,i+sx,i+sx+1,i+xy,i+xy+1,i+xy+sx,i+xy+sx+1];
  const inside=ids.map(a=>samples[a]<0);
  if(inside.every(a=>a)||inside.every(a=>!a))continue;
  for(const tet of tets){
   const neg:number[]=[],pos:number[]=[];
   for(const k of tet)(inside[k]?neg:pos).push(ids[k]);
   if(!neg.length||!pos.length)continue;
   const dir=minus(coordinate(pos[0]),coordinate(neg[0]));
   if(neg.length===1){
    push(edge(neg[0],pos[0]),edge(neg[0],pos[1]),edge(neg[0],pos[2]),dir);
   }else if(pos.length===1){
    push(edge(neg[0],pos[0]),edge(neg[1],pos[0]),edge(neg[2],pos[0]),dir);
   }else {
    const [a,b,c,d]=[edge(neg[0],pos[0]),edge(neg[0],pos[1]),edge(neg[1],pos[1]),edge(neg[1],pos[0])];
    if(dot(minus(pts[a],pts[c]),minus(pts[a],pts[c]))<=dot(minus(pts[b],pts[d]),minus(pts[b],pts[d]))){
     push(a,b,c,dir);push(a,c,d,dir);
    }else{push(a,b,d,dir);push(b,c,d,dir);}
   }
  }
 }
 return {pts,indices,grid:[nx,ny,nz] as V3,step,samples,flips};
}
export type HeroSculptReport= {
 name:string; id:string; level:number; grid:V3; positions:number; triangles:number; bounds:Bounds;
 primitives:number; materials:Record<string,number>; tries:{level:number;triangles:number;extractedTriangles?:number;estimatedError?:number;retainedTopology?:boolean;protectionPasses?:number;lockedVertices?:number;skipped?:'invalid-extraction'|'work-limit';fieldEvaluations?:number}[];
 finishMode?:'tint'; blendedVertices?:number;
 topology:{components:number;boundaryEdges:number;nonManifoldEdges:number;degenerateTriangles:number};
 /** Per-brush contribution to the sampled grid of the chosen level, before any decimation. */
 brushes:SculptBrushEffect[];
 /** SCULPT_NO_EFFECT for every brush that leaves the extracted surface unchanged. */
 warnings:({code:'SCULPT_NO_EFFECT'|'SCULPT_SHALLOW';path:string;brush:string;message:string}|{code:'SCULPT_LEVEL_FALLBACK';path:string;message:string})[];
 ok:boolean; checked:string[]; unchecked:Unchecked[];
};
/** Compile a bounded procedural sculpt directly to a deterministic indexed, untextured glTF mesh. */
export function buildHeroSculpt(plan:HeroSculptPlan){
 const s=setup(plan);
 if(s.decimateError!==undefined)return err('SCULPT_SIMPLIFY','$.decimate','Use buildHeroSculptAsync (or the hero-sculpt CLI) to load the geometry simplifier.');
 return exported(buildSculpt(plan,s));
}
/** Use the same deterministic field extraction, with optional mesh simplifier. */
export async function buildHeroSculptAsync(plan:HeroSculptPlan){
 const s=setup(plan);
 return exported(buildSculpt(plan,s,s.decimateError===undefined?undefined:await simplifyKernel()));
}
/** Internal placement for compound authored forms that export as one static sculpt. */
export async function buildPlacedSculptAsync(plan:HeroSculptPlan,placement:Transform&{ground?:boolean}){
 const s=setup(plan);
 return exported(buildSculpt(plan,s,s.decimateError===undefined?undefined:await simplifyKernel(),placement));
}
/** Internal: the compiled scene and grid spacing as well, for texture baking between two levels of one plan. */
export async function buildHeroSculptScene(plan:HeroSculptPlan){
 const s=setup(plan);
 return buildSculpt(plan,s,s.decimateError===undefined?undefined:await simplifyKernel());
}
const exported=({scene:_scene,step:_step,...r}:ReturnType<typeof buildSculpt>)=>r;
function meshTopology(ix:ArrayLike<number>,pts:readonly V3[]){
 const size=pts.length;
 const used=new Set<number>(),bad=new Set<number>(),edges=new Map<number,number>(),parents=Uint32Array.from({length:size},(_,i)=>i);
 const find=(i:number):number=>{while(i!==parents[i]){parents[i]=parents[parents[i]];i=parents[i];}return i;};
 for(let i=0;i<ix.length;i+=3){
  const a=ix[i],b=ix[i+1],c=ix[i+2];used.add(a);used.add(b);used.add(c);
  const u=minus(pts[b],pts[a]),v=minus(pts[c],pts[a]),n=cross(u,v);
  if(a===b||a===c||b===c||(n[0]===0&&n[1]===0&&n[2]===0)){bad.add(a);bad.add(b);bad.add(c);}
  parents[find(a)]=find(b);parents[find(b)]=find(c);
  for(let j=0;j<3;j++){
   const v=ix[i+j],w=ix[i+(j+1)%3],key=Math.min(v,w)*size+Math.max(v,w);
   // Pack index count and signed winding, with 64 as a non-overlapping base for closed manifold inputs.
   edges.set(key,(edges.get(key)??0)+64+(v<w?1:-1));
  }
 }
 for(const [k,v] of edges)if(v!==128){bad.add(Math.floor(k/size));bad.add(k%size);}
 return {bad,euler:used.size-edges.size+ix.length/3,components:new Set([...used].map(find)).size};
}
function compactCandidate(mesh:ReturnType<typeof extract>,kernel:SculptSimplifier,cap:number,error:number,topology:ReturnType<typeof meshTopology>,protect:readonly Pick<Bounds,'min'|'max'>[]){
 const coords=Float32Array.from(mesh.pts.flat()),lock=new Uint8Array(mesh.pts.length);
 for(let d=0;d<3;d++){
  let low=0,high=0;
  for(let i=1;i<mesh.pts.length;i++){
   if(mesh.pts[i][d]<mesh.pts[low][d])low=i;
   if(mesh.pts[i][d]>mesh.pts[high][d])high=i;
  }
  lock[low]=lock[high]=1;
 }
 const before=Uint32Array.from(mesh.indices);
 if(protect.length){
  const forced=new Uint8Array(mesh.pts.length);
  const blocks=(a:V3,b:V3,c:V3)=>protect.some(({min,max})=>[0,1,2].every(k=>Math.max(a[k],b[k],c[k])>=min[k]&&Math.min(a[k],b[k],c[k])<=max[k]));
  for(let i=0;i<before.length;i+=3){
   const [a,b,c]=[before[i],before[i+1],before[i+2]];
   if(blocks(mesh.pts[a],mesh.pts[b],mesh.pts[c]))forced[a]=forced[b]=forced[c]=1;
  }
  // Add one triangle ring so collapse just beyond a zone cannot retriangulate its seam.
  for(let i=0;i<before.length;i+=3){
   const [a,b,c]=[before[i],before[i+1],before[i+2]];
   if(forced[a]||forced[b]||forced[c])lock[a]=lock[b]=lock[c]=1;
  }
 }
 const lockedVertices=lock.reduce((s,x)=>s+Number(x!==0),0);
 let result:Uint32Array=before,estimatedError=0,retainedTopology=false,protectionPasses=0;
 for(let pass=0;pass<4;pass++){
  [result,estimatedError]=kernel.simplifyWithAttributes(before,coords,3,new Float32Array(),0,[],lock,cap*3,error,['LockBorder','ErrorAbsolute']);
  const t=meshTopology(result,mesh.pts);
  retainedTopology=t.bad.size===0&&t.euler===topology.euler&&t.components===topology.components;
  if(retainedTopology||t.bad.size===0||pass===3)break;
  // Keep bad edge endpoints and their incident one-ring from collapsing on the next try.
  for(let i=0;i<before.length;i+=3)if(t.bad.has(before[i])||t.bad.has(before[i+1])||t.bad.has(before[i+2])){
   lock[before[i]]=lock[before[i+1]]=lock[before[i+2]]=1;
  }
  protectionPasses++;
 }
 const used=new Map<number,number>(),pts:V3[]=[],indices:number[]=[];
 for(const ix of result){
  if(!used.has(ix)){used.set(ix,pts.length);pts.push(mesh.pts[ix]);}
  indices.push(used.get(ix)!);
 }
 return {...mesh,pts,indices,estimatedError,retainedTopology,protectionPasses,lockedVertices};
}
// Lattice offsets joined by an edge of the fixed tetrahedral split used in extract().
const tetNeighbors:V3[]=([[1,0,0],[0,1,0],[0,0,1],[1,1,0],[0,1,1],[1,0,1],[1,1,1]] as V3[]).flatMap(([a,b,c]):V3[]=>[[a,b,c],[-a,-b,-c]]);
export type SculptBrushEffect={id:string;affectedSamples:number;flippedSamples:number;status:'visible'|'no-effect';
 /**
  * Carve strokes only: how deep the groove is along the stroke, in meters, measured from the surface without
  * this brush straight in along its normal. requested is what the brush asks for (exact field); achieved is the
  * exported mesh. A coarse grid can report a carve as visible while it is far shallower than asked (SCULPT_SHALLOW).
  */
 depth?:{samples:number;requested:{min:number;median:number};achieved:{min:number;median:number;max:number}}};
type F3=(x:number,y:number,z:number)=>number;
const median=(v:number[])=>{const a=[...v].sort((x,y)=>x-y),m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2;};
/** Depth of each carve stroke along its path: requested (the exact field) against achieved (the extracted mesh). */
function carveDepths(plan:HeroSculptPlan,s:ReturnType<typeof setup>,pts:readonly V3[],indices:readonly number[],step:number){
 const out=new Map<number,NonNullable<SculptBrushEffect['depth']>>();
 const tri=indices.length/3;
 // Nearest hit of a ray with the mesh (Moller-Trumbore), or undefined.
 const cast=(o:V3,d:V3)=>{
  let best=Infinity;
  for(let t=0;t<tri;t++){
   const a=pts[indices[3*t]],b=pts[indices[3*t+1]],c=pts[indices[3*t+2]];
   const e1=minus(b,a),e2=minus(c,a),p=cross(d,e2),det=dot(e1,p);
   if(Math.abs(det)<1e-14)continue;
   const q=minus(o,a),u=dot(q,p)/det;if(u<0||u>1)continue;
   const r=cross(q,e1),v=dot(d,r)/det;if(v<0||u+v>1)continue;
   const h=dot(e2,r)/det;if(h>0&&h<best)best=h;
  }
  return best<Infinity?best:undefined;
 };
 const grad=(f:F3,p:V3,h:number):V3=>[f(p[0]+h,p[1],p[2])-f(p[0]-h,p[1],p[2]),f(p[0],p[1]+h,p[2])-f(p[0],p[1]-h,p[2]),f(p[0],p[1],p[2]+h)-f(p[0],p[1],p[2]-h)];
 // First t in (0,range] where f(o+t*d) changes sign from its value at t=0, refined by bisection.
 const cross0=(f:F3,o:V3,d:V3,range:number,steps:number)=>{
  const at=(t:number)=>f(o[0]+d[0]*t,o[1]+d[1]*t,o[2]+d[2]*t),s0=at(0)<=0;
  let lo=0;
  for(let i=1;i<=steps;i++){
   const hi=range*i/steps;
   if((at(hi)<=0)!==s0){let a=lo,b=hi;for(let k=0;k<30;k++){const m=(a+b)/2;if((at(m)<=0)!==s0)b=m;else a=m;}return (a+b)/2;}
   lo=hi;
  }
  return undefined;
 };
 plan.brushes.forEach((b,i)=>{
  if(b.shape!=='stroke'||b.op!=='carve')return;
  const without:F3=(x,y,z)=>{let d=Infinity;for(let k=0;k<s.ops.length;k++)if(k!==i)d=s.ops[k](x,y,z,d);return s.reliefField?d+s.reliefField(x,y,z):d;};
  const P=b.points,lengths=P.slice(1).map((p,k)=>Math.hypot(p[0]-P[k][0],p[1]-P[k][1],p[2]-P[k][2])),total=lengths.reduce((a,c)=>a+c,0);
  const requested:number[]=[],achieved:number[]=[],N=16;
  for(let j=0;j<N;j++){
   // Sample the stroke at equal arc length, away from its rounded ends.
   let at=total*(j+.5)/N,k=0;while(k<lengths.length-1&&at>lengths[k]){at-=lengths[k];k++;}
   const f=lengths[k]?at/lengths[k]:0,A=P[k],B=P[k+1],r=A[3]+(B[3]-A[3])*f;
   const c:V3=[A[0]+(B[0]-A[0])*f,A[1]+(B[1]-A[1])*f,A[2]+(B[2]-A[2])*f];
   const g=grad(without,c,Math.max(r,step)*.05);if(Math.hypot(...g)<1e-12)continue;
   const n0=unit(g),reach=2*r+2*step;
   // The designed surface (without this brush) nearest the stroke, searched both ways along its normal.
   const up=cross0(without,c,n0,reach,48),down=cross0(without,c,times(n0,-1),reach,48);
   const t=up===undefined?(down===undefined?undefined:-down):down===undefined||up<=down?up:-down;
   if(t===undefined)continue;
   const s0=plus(c,times(n0,t)),gn=grad(without,s0,Math.max(r,step)*.05);if(Math.hypot(...gn)<1e-12)continue;
   const n=unit(gn),inward=times(n,-1),eps=Math.min(r,step)*1e-3;
   const start=plus(s0,times(inward,eps));
   const want=s.field(...start)<=0?0:eps+(cross0(s.field,start,inward,3*r+2*step,96)??3*r+2*step);
   const lift=r+2*step,hit=cast(plus(s0,times(n,lift)),inward);
   if(hit===undefined)continue;
   requested.push(want);achieved.push(Math.max(0,hit-lift));
  }
  if(!requested.length)return;
  const r4=(v:number)=>Math.round(v*1e4)/1e4;
  out.set(i,{samples:requested.length,requested:{min:r4(Math.min(...requested)),median:r4(median(requested))},
   achieved:{min:r4(Math.min(...achieved)),median:r4(median(achieved)),max:r4(Math.max(...achieved))}});
 });
 return out;
}
/**
 * Measure what each brush contributes to the sampled grid that produced the mesh.
 * A brush is visible when removing it would flip a sample's inside/outside state
 * or move a sample that lies on a surface-crossing edge. Otherwise the extracted
 * surface is identical with or without it: it is buried, carved away by a later
 * brush, masked out, or smaller than the grid spacing.
 */
function brushEffects(s:ReturnType<typeof setup>,level:number,samples:Float64Array,flips:readonly number[]):SculptBrushEffect[]{
 const [nx,ny,nz]=gridCells(s,level),sx=nx+1,xy=sx*(ny+1),{min,dims,ops,reliefField}=s;
 const [dx,dy,dz]=[dims[0]/nx,dims[1]/ny,dims[2]/nz],epsilon=Math.min(dx,dy,dz)*1e-6,n=ops.length;
 const surface=new Uint8Array(samples.length);
 for(let z=0,j=0;z<=nz;z++)for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++,j++){
  for(const [ox,oy,oz] of tetNeighbors){
   const a=x+ox,b=y+oy,c=z+oz;
   if(a<0||b<0||c<0||a>nx||b>ny||c>nz)continue;
   if((samples[j]<0)!==(samples[c*xy+b*sx+a]<0)){surface[j]=1;break;}
  }
 }
 const affected=new Array<number>(n).fill(0),flipped=new Array<number>(n).fill(0),pre=new Float64Array(n+1);
 // Re-evaluate sample j without brush i and compare with the extracted value.
 const probe=(j:number,only?:number)=>{
  const px=min[0]+dx*(j%sx),py=min[1]+dy*Math.floor(j%xy/sx),pz=min[2]+dz*Math.floor(j/xy),r=reliefField?reliefField(px,py,pz):0,final=samples[j];
  pre[0]=Infinity;
  for(let i=0;i<n;i++)pre[i+1]=ops[i](px,py,pz,pre[i]);
  for(let i=only??0;i<(only===undefined?n:only+1);i++){
   if(pre[i+1]===pre[i])continue;
   let w=pre[i];
   for(let k=i+1;k<n;k++)w=ops[k](px,py,pz,w);
   w=reliefField?w+r:w;
   if(w===0)w=epsilon;
   if((w<0)!==(final<0)){flipped[i]++;affected[i]++;}
   else if(surface[j]&&w!==final)affected[i]++;
  }
 };
 // Surface samples: any brush that changes their value moves the mesh. Elsewhere
 // only a sign change matters, and removing brush i can only change a sign where
 // brush i itself flipped it while sampling (recorded in flips).
 for(let j=0;j<samples.length;j++)if(surface[j])probe(j);
 for(let f=0;f<flips.length;f+=2)if(!surface[flips[f]])probe(flips[f],flips[f+1]);
 return s.brushNames.map((id,i)=>({id,affectedSamples:affected[i],flippedSamples:flipped[i],status:affected[i]?'visible':'no-effect'}));
}
function buildSculpt(plan:HeroSculptPlan,s:ReturnType<typeof setup>,kernel?:SculptSimplifier,placement?:Transform&{ground?:boolean}):{glb:Uint8Array;report:HeroSculptReport;preview:(view?:View,width?:number)=>string;scene:Compiled;step:number}{
 const tries:HeroSculptReport['tries']=[];
 let mesh:ReturnType<typeof extract>|undefined,level=0;
 for(const q of s.levels){
   // A tier over the work limit is skipped like any other unusable tier, so a
   // finer first level can fall back to the coarser levels listed after it.
   const evaluations=fieldEvaluations(s,q);
   if(evaluations>s.workLimit){tries.push({level:q,triangles:0,skipped:'work-limit',fieldEvaluations:evaluations});continue;}
   const raw=extract(s,q),extractedTriangles=raw.indices.length/3;
   const topology=meshTopology(raw.indices,raw.pts);
   if(topology.bad.size){
    tries.push({level:q,triangles:extractedTriangles,skipped:'invalid-extraction'});
    continue;
   }
   const reduced=kernel&&extractedTriangles>s.maxTriangles?compactCandidate(raw,kernel,s.maxTriangles,s.decimateError!,topology,s.protect):undefined;
   const candidate=reduced??raw,triangles=candidate.indices.length/3;
   tries.push({level:q,triangles,...(reduced?{extractedTriangles,estimatedError:reduced.estimatedError,retainedTopology:reduced.retainedTopology,protectionPasses:reduced.protectionPasses,...(s.protect.length?{lockedVertices:reduced.lockedVertices}:{})}:{})});
   if(triangles&&triangles<=s.maxTriangles&&(!reduced||reduced.retainedTopology)){level=q;mesh=candidate;break;}
 }
 if(!mesh&&tries.every(t=>t.skipped==='work-limit'))return workLimitError(s,s.levels[s.levels.length-1]);
 if(!mesh)return err('SCULPT_BUDGET','$.levels',`No nonempty level meets ${s.maxTriangles} triangles. Tried ${tries.map(t=>t.level+':'+t.triangles+(t.skipped?' ('+t.skipped+')':t.retainedTopology===false?' (topology changed)':'')).join(', ')}. Add an appropriate level or adjust the sculpt.`);
 const {pts,indices,grid,step}=mesh;
 const depths=carveDepths(plan,s,mesh.pts,mesh.indices,step);
 const brushes=brushEffects(s,level,mesh.samples,mesh.flips).map((b,i)=>depths.has(i)&&b.status==='visible'?{...b,depth:depths.get(i)}:b);
 const warnings=brushes.flatMap((b,i)=>b.status==='no-effect'?[{code:'SCULPT_NO_EFFECT' as const,path:'$.brushes.'+i,brush:b.id,
  message:`Brush ${b.id} does not change the extracted surface at level ${level} (grid spacing ${+step.toFixed(4)} m). It is buried inside other volumes, removed by a later brush or mask, or smaller than the grid; enlarge or move it, or list a finer level first.`}]:[]) as HeroSculptReport['warnings'];
 // A visible carve can still be far shallower than asked when the grid is coarse next to its width.
 brushes.forEach((b,i)=>{
  const d=b.depth;if(!d||d.requested.median<=0)return;
  const want=d.requested.median,short=d.achieved.median<.6*want||d.achieved.min<.25*want;
  if(!short)return;
  const finer=Math.ceil(level*step/(want/2));
  warnings.push({code:'SCULPT_SHALLOW',path:'$.brushes.'+i,brush:b.id,
   message:`Carve ${b.id} asks for about ${+want.toFixed(4)} m of depth but the exported surface is ${+d.achieved.min.toFixed(4)}–${+d.achieved.max.toFixed(4)} m deep along it (median ${+d.achieved.median.toFixed(4)} m) at level ${level} (grid spacing ${+step.toFixed(4)} m). `+
    `List a finer level first (about ${finer} or more, grid spacing at most ${+(want/2).toFixed(4)} m), with maxTriangles and decimate to stay in budget, or widen the stroke.`});
 });
 // A coarser level than the first listed is a quiet loss of detail unless it is said.
 if(level!==s.levels[0]){
  const why=tries.filter(t=>t.level!==level).map(t=>t.level+(t.skipped?' ('+t.skipped+')':t.retainedTopology===false?' (lost topology)':' ('+t.triangles+' triangles)')).join(', ');
  warnings.push({code:'SCULPT_LEVEL_FALLBACK',path:'$.levels',message:`Built at level ${level}, not ${s.levels[0]}: finer levels failed (${why}). Raise maxTriangles, maxError or maxFieldEvaluations for more detail.`});
 }
 const areaNormals=pts.map(()=>[0,0,0]);
 const joined=Uint32Array.from(pts,(_,i)=>i);
 const find=(i:number):number=>{while(i!==joined[i]){joined[i]=joined[joined[i]];i=joined[i];}return i;};
 const seen=new Map<number,number>(), edge=(a:number,b:number)=>{
  const key=Math.min(a,b)*pts.length+Math.max(a,b);
  seen.set(key,(seen.get(key)??0)+1);joined[find(a)]=find(b);
 };
 let degenerateTriangles=0;
 const names:string[]=[],materialCounts:Record<string,number>=Object.create(null);
 for(let j=0;j<indices.length;j+=3){
   const [a,b,c]=[indices[j],indices[j+1],indices[j+2]],A=pts[a],B=pts[b],C=pts[c];
   const normal=cross(minus(B,A),minus(C,A));
   if(!Math.hypot(...normal))degenerateTriangles++;
   edge(a,b);edge(b,c);edge(c,a);
   for(const row of [a,b,c])for(let k=0;k<3;k++)areaNormals[row][k]+=normal[k];
   const [x,y,z]=times(plus(plus(A,B),C),1/3);
   let material=s.base;
   for(const f of s.finishes)if(f.field(x,y,z)<=0)material=f.material;
   names.push(material);materialCounts[material]=(materialCounts[material]??0)+1;
 }
 let boundaryEdges=0,nonManifoldEdges=0;
 for(const v of seen.values())if(v===1)boundaryEdges++;else if(v!==2)nonManifoldEdges++;
 const components=new Set(pts.map((_,i)=>find(i))).size;
 if(degenerateTriangles||boundaryEdges||nonManifoldEdges)return err('SCULPT_TOPOLOGY','$.bounds',`Invalid extraction: ${boundaryEdges} boundary edges, ${nonManifoldEdges} nonmanifold edges and ${degenerateTriangles} degenerate triangles. Change grid level or expand the bounds around the sculpt.`);
 const normals=new Float32Array(3*pts.length),h=step*.14;
 for(let i=0;i<pts.length;i++){
   const [x,y,z]=pts[i],f=s.field;
   const grad:V3=[f(x+h,y,z)-f(x-h,y,z),f(x,y+h,z)-f(x,y-h,z),f(x,y,z+h)-f(x,y,z-h)];
   const a=areaNormals[i] as unknown as V3;
   const nn=Math.hypot(...grad)>1e-12?unit(grad):Math.hypot(...a)>1e-12?unit(a):[0,1,0];
   normals.set(nn,3*i);
 }
 // Reuse the normal MeshMint material validation and GLB exporter, but do not
 // round-trip through the editable per-face mesh type (which caps 2048 faces).
 const finish=s.tint?paintSculptTint(pts,plan.palette,s.base,s.finishes):undefined;
 const active=s.tint?[s.base]:s.materialNames.filter(k=>Object.hasOwn(materialCounts,k));
 const base=plan.palette[s.base];
 const palette=s.tint?{...plan.palette,[s.base]:typeof base==='string'?'#ffffff':{...base,color:'#ffffff'}}:plan.palette;
 const source=compile({name:plan.name,palette,parts:active.map((material,i)=>({id:'temp-'+i,material,shape:'box',size:[1,1,1]}))});
 const indexFor=new Map(source.materials.map((v,i)=>[v.name,i]));
 const m:Mesh={positions:Float32Array.from(pts.flat()),normals,
  indices:pts.length>65535?Uint32Array.from(indices):Uint16Array.from(indices),
  material:0, name:s.meshId,smooth:true,
  ...(finish?{colors:finish.colors}:{}),
  ...(active.length>1?{triangleMaterials:Uint16Array.from(names.map(k=>indexFor.get(k)!))}:{})};
 let translation:V3=placement?.at??[0,0,0];
 const rotation=placement?.rotate?quat(placement.rotate):[0,0,0,1] as const,scale:V3=placement?.scale??[1,1,1];
 const world=placement?(p:V3)=>plus(translation,rotate(mul(p,scale),rotation)):(p:V3)=>p;
 let box=bounds(placement?pts.map(world):pts);
 if(placement?.ground){
  translation=plus(translation,[-(box.min[0]+box.max[0])/2,-box.min[1],-(box.min[2]+box.max[2])/2]);
  box=bounds(pts.map(world));
 }
 const compiled={...source, meshes:[m], nodes:[{name:s.meshId,translation,rotation,scale,mesh:0,children:[]}],
  roots:[0], instances:[{id:s.meshId,mesh:0,world}], report:{...source.report,bounds:box}};
 const report={name:plan.name,id:s.meshId,level,grid,positions:pts.length,triangles:indices.length/3,bounds:box,
  primitives:active.length,materials:finish?{[s.base]:indices.length/3}:materialCounts,
  ...(finish?{finishMode:'tint' as const,blendedVertices:finish.blendedVertices}:{}),tries,topology:{components,boundaryEdges,nonManifoldEdges,degenerateTriangles},brushes,ok:true,checked:['triangle-budget','topology','brush-effects',...(depths.size?['carve-depth']:[])],unchecked:[],warnings};
 return {report,glb:makeGLB(compiled),preview:(view,width)=>render(compiled,view,width),scene:compiled,step};
}
