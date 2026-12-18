/**
 * Composable recipe operators: scatter, fracture, attach and branch tips. The compiler
 * expands each operator node into ordinary parts (or component uses) while it
 * walks the recipe, so knobs, revise, inspect, preview, LOD and engine presets
 * see plain nodes. Everything here is deterministic: seeded draws, fixed
 * iteration order and the same solid kernel calls for the same input.
 */
import {GeometryError,bounds,cross,dot,minus,plus,quat,rotate,times,triangles,unit,type Triangle} from './geometry.js';
import {buildEditable,supportsFaceTopology} from './editing.js';
import {makeNearest} from './weight-nearest.js';
import type {SolidKernel} from './solid.js';
import type {Bounds,Diagnostic,OperatorReport,Part,Q,V2,V3} from './types.js';
import type {Mesh,Instance} from './compile.js';
import type {BranchTip} from './branch.js';

type Dict=Record<string,unknown>;
type Fail=(code:string,path:string,message:string)=>never;
export const operatorKinds=['scatter','fracture','attach'] as const;
export type OperatorKind=typeof operatorKinds[number];
export const operatorOf=(x:Dict):OperatorKind|undefined=>operatorKinds.find(k=>x[k]!==undefined);

// ---------------------------------------------------------------- affine frames
/** Row-major 3×3 linear part and a translation. */
export type Affine={m:readonly number[];t:V3};
const identity:Affine={m:[1,0,0,0,1,0,0,0,1],t:[0,0,0]};
const apply=(a:Affine,v:V3):V3=>[a.m[0]*v[0]+a.m[1]*v[1]+a.m[2]*v[2]+a.t[0],a.m[3]*v[0]+a.m[4]*v[1]+a.m[5]*v[2]+a.t[1],a.m[6]*v[0]+a.m[7]*v[1]+a.m[8]*v[2]+a.t[2]];
const linear=(m:readonly number[],v:V3):V3=>[m[0]*v[0]+m[1]*v[1]+m[2]*v[2],m[3]*v[0]+m[4]*v[1]+m[5]*v[2],m[6]*v[0]+m[7]*v[1]+m[8]*v[2]];
function compose(a:Affine,b:Affine):Affine{
 const m:number[]=[];
 for(let i=0;i<3;i++)for(let j=0;j<3;j++)m.push(a.m[3*i]*b.m[j]+a.m[3*i+1]*b.m[3+j]+a.m[3*i+2]*b.m[6+j]);
 return {m,t:apply(a,b.t)};
}
function invert(a:Affine):Affine{
 const [a0,a1,a2,a3,a4,a5,a6,a7,a8]=a.m;
 const c0=a4*a8-a5*a7,c1=a5*a6-a3*a8,c2=a3*a7-a4*a6,det=a0*c0+a1*c1+a2*c2;
 const m=[c0/det,(a2*a7-a1*a8)/det,(a1*a5-a2*a4)/det,c1/det,(a0*a8-a2*a6)/det,(a2*a3-a0*a5)/det,c2/det,(a1*a6-a0*a7)/det,(a0*a4-a1*a3)/det];
 return {m,t:times(linear(m,a.t),-1)};
}
const normalOf=(a:Affine,n:V3):V3=>{const i=invert(a).m;return unit([i[0]*n[0]+i[3]*n[1]+i[6]*n[2],i[1]*n[0]+i[4]*n[1]+i[7]*n[2],i[2]*n[0]+i[5]*n[1]+i[8]*n[2]]);};
const fromQuat=(q:Q):number[]=>{const c=[[1,0,0],[0,1,0],[0,0,1]].map(v=>rotate(v as unknown as V3,q));return [c[0][0],c[1][0],c[2][0],c[0][1],c[1][1],c[2][1],c[0][2],c[1][2],c[2][2]];};
function trs(at:V3,q:Q,s:V3):Affine{const r=fromQuat(q);return {m:[r[0]*s[0],r[1]*s[1],r[2]*s[2],r[3]*s[0],r[4]*s[1],r[5]*s[2],r[6]*s[0],r[7]*s[1],r[8]*s[2]],t:at};}
const v3=(x:unknown,fallback:V3):V3=>Array.isArray(x)&&x.length===3&&x.every(n=>typeof n==='number'&&Number.isFinite(n))?[x[0],x[1],x[2]]:fallback;
/** The local frame a node gives its children (group pivots included). */
function localFrame(x:Dict):Affine{
 const at=v3(x.at,[0,0,0]),scale=v3(x.scale,[1,1,1]),q=quat(v3(x.rotate,[0,0,0]));
 const pivot=Array.isArray(x.parts)?v3(x.pivot,[0,0,0]):[0,0,0] as V3;
 const base=trs(plus(at,pivot),q,scale);
 return pivot.some(v=>v!==0)?compose(base,{m:identity.m,t:times(pivot,-1)}):base;
}

// ---------------------------------------------------------------- frame index
/** Authored nodes of one tree (recipe parts or one component) by id, with their frames relative to that tree's root. */
export type FrameEntry={node:Dict;frame:Affine;parent:Affine;path:string};
export type FrameIndex=Map<string,Map<string,FrameEntry>>;
export const PARTS_TREE='$parts';
export function indexFrames(parts:unknown,components:Record<string,unknown>):FrameIndex{
 const trees:FrameIndex=new Map();
 const walk=(list:unknown,parent:Affine,path:string,into:Map<string,FrameEntry>)=>{
  if(!Array.isArray(list))return;
  list.forEach((raw,i)=>{
   if(!raw||typeof raw!=='object'||Array.isArray(raw))return;
   const x=raw as Dict,p=path+'.'+i;
   const frame=x.attach!==undefined?parent:compose(parent,localFrame(x));
   if(typeof x.id==='string'&&!into.has(x.id))into.set(x.id,{node:x,frame,parent,path:p});
   if(Array.isArray(x.parts))walk(x.parts,frame,p+'.parts',into);
  });
 };
 const main=new Map<string,FrameEntry>();walk(parts,identity,'$.parts',main);trees.set(PARTS_TREE,main);
 for(const [name,list] of Object.entries(components)){const m=new Map<string,FrameEntry>();walk(list,identity,'$.components.'+name,m);trees.set(name,m);}
 return trees;
}

// ---------------------------------------------------------------- shared helpers
export type OperatorContext={
 fail:Fail;
 /** Validate a part-like object (shape fields, material, shade, uv, ...) and return it as a Part. */
 parse:(raw:Dict,path:string,id:string)=>Part;
 kernel?:SolidKernel;
 frames:FrameIndex;
 components:Record<string,unknown>;
 /** Shape-specific keys per shape kind. */
 shapeKeys:Record<string,string[]>;
};
/** A generated node plus the exact rotation to give it (applied instead of Euler degrees). */
export type Placed={node:Dict;rotation:Q};
const isDict=(x:unknown):x is Dict=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
export function random(seed:number){
 let s=seed|0;
 return ()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
}
function allowKeys(x:Dict,allowed:readonly string[],path:string,fail:Fail){
 for(const k of Object.keys(x))if(!allowed.includes(k))fail('UNKNOWN_KEY',path+'.'+k,'Unknown key. Allowed: '+allowed.join(', ')+'.');
}
const num=(v:unknown,p:string,fail:Fail,min=-10000,max=10000)=>finite(v)&&v>=min&&v<=max?v:fail('NUMBER',p,'Expected a finite number from '+min+' to '+max+'.');
const int=(v:unknown,p:string,fail:Fail,min:number,max:number)=>{const n=num(v,p,fail,min,max);return Number.isInteger(n)?n:fail('INTEGER',p,'Expected a whole number.');};
const vec=(v:unknown,p:string,fail:Fail,min=-10000,max=10000):V3=>Array.isArray(v)&&v.length===3?[num(v[0],p+'.0',fail,min,max),num(v[1],p+'.1',fail,min,max),num(v[2],p+'.2',fail,min,max)]:fail('ARRAY',p,'Expected an array with 3–3 items.');
function range(v:unknown,p:string,fail:Fail,min:number,max:number,fallback:readonly [number,number]):[number,number]{
 if(v===undefined)return [fallback[0],fallback[1]];
 if(!Array.isArray(v)||v.length!==2)return fail('RANGE',p,'Use [min, max].');
 const a=num(v[0],p+'.0',fail,min,max),b=num(v[1],p+'.1',fail,min,max);
 return a<=b?[a,b]:fail('RANGE',p,'Use [min, max] with min no larger than max.');
}
const direction=(v:unknown,p:string,fail:Fail):V3=>{const d=vec(v,p,fail);return Math.hypot(...d)>1e-9?unit(d):fail('DIRECTION',p,'Use a nonzero direction.');};
function box(v:unknown,p:string,fail:Fail):Bounds{
 if(!isDict(v))return fail('OBJECT',p,'Expected {min:[x,y,z], max:[x,y,z]}.');
 allowKeys(v,['min','max'],p,fail);
 const min=vec(v.min,p+'.min',fail),max=vec(v.max,p+'.max',fail);
 if(min.some((x,i)=>x>max[i]))fail('BOX',p,'Each min coordinate must be at most the matching max.');
 return {min,max,size:minus(max,min)};
}
const inside=(b:Bounds,p:V3)=>p.every((x,i)=>x>=b.min[i]-1e-12&&x<=b.max[i]+1e-12);
/** A part or a component use: the operator gives it an id and a transform. */
function item(raw:unknown,path:string,ctx:OperatorContext,code:string):Dict{
 if(!isDict(raw))return ctx.fail(code,path,'Use one part without id ({shape, material, ...}) or one component use ({use:"name"}).');
 if(raw.use!==undefined){
  allowKeys(raw,['use'],path,ctx.fail);
  if(typeof raw.use!=='string'||!Object.hasOwn(ctx.components,raw.use))ctx.fail('COMPONENT',path+'.use','Unknown component '+String(raw.use)+'.');
  return raw;
 }
 if(typeof raw.shape!=='string'||!Object.hasOwn(ctx.shapeKeys,raw.shape))return ctx.fail(code,path+'.shape','Use one part ({shape, material, ...}) or one component use ({use:"name"}). Groups go inside a component.');
 for(const k of ['id','at','rotate','scale','skin'])if(raw[k]!==undefined)ctx.fail(code,path+'.'+k,k==='id'?'The operator names its outputs; remove id from the item.':k==='skin'?'Operator items cannot be skinned in this release.':'The operator sets the transform. Put fixed offsets inside a component and use it.');
 allowKeys(raw,['shape','material','shade','crease','uv','surfaces',...ctx.shapeKeys[raw.shape]],path,ctx.fail);
 return raw;
}
/** Local vertices of an item (a part, or a component's parts in its frame). */
function itemPoints(it:Dict,path:string,ctx:OperatorContext):V3[]{
 if(it.use===undefined)return triangles(ctx.parse(it,path,'item'),ctx.kernel).flat();
 const out:V3[]=[];
 for(const e of ctx.frames.get(it.use as string)?.values()??[])
  if(typeof e.node.shape==='string')try{out.push(...triangles(ctx.parse(e.node,e.path,'item'),ctx.kernel).flat().map(v=>apply(e.frame,v)));}catch{/* the component reports its own errors */}
 return out;
}
const tree=(stack:readonly string[])=>stack.length?stack[stack.length-1]:PARTS_TREE;
/** A part in the same tree, its triangles carried into the given frame. */
function target(id:unknown,path:string,stack:readonly string[],into:Affine,ctx:OperatorContext,code:string){
 const where=tree(stack),entries=ctx.frames.get(where)!;
 if(typeof id!=='string'||!id)return ctx.fail(code,path,'Name a part id.');
 const hit=entries.get(id);
 if(!hit)return ctx.fail(code,path,`No part ${JSON.stringify(id)} in ${where===PARTS_TREE?'the recipe parts':'component '+where}. Operators find targets in the same parts list or component.`);
 if(typeof hit.node.shape!=='string')return ctx.fail(code,path,`${JSON.stringify(id)} is not a part with a shape. Target an authored part; groups, uses and operator outputs are not targets.`);
 const part=ctx.parse(hit.node,hit.path,id),local=compose(invert(into),hit.frame);
 let tris:Triangle[];
 try{tris=triangles(part,ctx.kernel);}catch(e){return ctx.fail(code,path,`Cannot read the surface of ${JSON.stringify(id)}: ${e instanceof Error?e.message:'invalid geometry'}.`);}
 return {part,local,triangles:tris.map(t=>t.map(v=>apply(local,v)) as unknown as Triangle)};
}
const yAxis:V3=[0,1,0];
/** Shortest rotation taking +Y to n. */
function alignY(n:V3):Q{
 const d=dot(yAxis,n);
 if(d<-.999999)return [1,0,0,0];
 const c=cross(yAxis,n),w=1+d,l=Math.hypot(c[0],c[1],c[2],w);
 return [c[0]/l,c[1]/l,c[2]/l,w/l];
}
const axisAngle=(axis:V3,deg:number):Q=>{const h=deg*Math.PI/360,s=Math.sin(h);return [axis[0]*s,axis[1]*s,axis[2]*s,Math.cos(h)];};
const qmul=(a:Q,b:Q):Q=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
const round=(v:number,k=1e9)=>Math.round(v*k)/k+0;
const roundV=(v:V3):V3=>[round(v[0]),round(v[1]),round(v[2])];
function triArea(t:Triangle){return Math.hypot(...cross(minus(t[1],t[0]),minus(t[2],t[0])))/2;}
/** Signed volume of a closed triangle soup (divergence theorem). */
export function volumeOf(tris:readonly Triangle[]){let v=0;for(const [a,b,c] of tris)v+=dot(a,cross(b,c));return v/6;}
function centroidOf(tris:readonly Triangle[]):V3{
 let v=0,c:V3=[0,0,0];
 for(const [a,b,cc] of tris){const w=dot(a,cross(b,cc));v+=w;c=plus(c,times(plus(plus(a,b),cc),w));}
 return Math.abs(v)>1e-18?times(c,1/(4*v)):bounds(tris.flat()).min;
}

// ---------------------------------------------------------------- scatter
export type ScatterResult={copies:Placed[];report:Extract<OperatorReport,{kind:'scatter'}>;warning?:Omit<Diagnostic,'severity'>};
export function scatter(raw:unknown,path:string,self:Dict,stack:readonly string[],ctx:OperatorContext):ScatterResult{
 const {fail}=ctx;
 if(!isDict(raw))return fail('SCATTER',path,'Expected {item, on|region, count|density, spacing?, seed?, ...}.');
 allowKeys(raw,['item','on','region','count','density','spacing','seed','align','yaw','scale','tilt','offset','mask'],path,fail);
 const it=item(raw.item,path+'.item',ctx,'SCATTER_ITEM');
 if((raw.on===undefined)===(raw.region===undefined))fail('SCATTER_WHERE',path,'Give exactly one of on (a part id) or region ({min, max}).');
 if((raw.count===undefined)===(raw.density===undefined))fail('SCATTER_COUNT',path,'Give exactly one of count or density.');
 const spacing=raw.spacing===undefined?0:num(raw.spacing,path+'.spacing',fail,0,1000);
 const seed=raw.seed===undefined?1:int(raw.seed,path+'.seed',fail,0,4294967295);
 if(raw.align!==undefined&&typeof raw.align!=='boolean')fail('BOOLEAN',path+'.align','Expected true or false.');
 const align=raw.align!==false;
 const yaw=range(raw.yaw,path+'.yaw',fail,-3600,3600,[0,360]),scale=range(raw.scale,path+'.scale',fail,.01,100,[1,1]),tilt=range(raw.tilt,path+'.tilt',fail,0,180,[0,0]);
 const offset=raw.offset===undefined?0:num(raw.offset,path+'.offset',fail);
 let maskBox:Bounds|undefined,facing:{direction:V3;cos:number}|undefined;
 if(raw.mask!==undefined){
  const m=isDict(raw.mask)?raw.mask:fail('OBJECT',path+'.mask','Expected {box?, facing?}.');
  allowKeys(m,['box','facing'],path+'.mask',fail);
  if(m.box!==undefined)maskBox=box(m.box,path+'.mask.box',fail);
  if(m.facing!==undefined){
   const f=isDict(m.facing)?m.facing:fail('OBJECT',path+'.mask.facing','Expected {direction:[x,y,z], maxAngle}.');
   allowKeys(f,['direction','maxAngle'],path+'.mask.facing',fail);
   facing={direction:direction(f.direction,path+'.mask.facing.direction',fail),cos:Math.cos(num(f.maxAngle,path+'.mask.facing.maxAngle',fail,0,180)*Math.PI/180)-1e-12};
  }
 }
 // Candidate surface, in this node's frame.
 type Face={t:Triangle;n:V3;area:number};
 let faces:Face[]=[],region:Bounds|undefined,area:number;
 if(raw.on!==undefined){
  const self$=ctx.frames.get(tree(stack))!.get(self.id as string),frame=self$?.frame??identity;
  const tgt=target(raw.on,path+'.on',stack,frame,ctx,'SCATTER_TARGET');
  for(const t of tgt.triangles){
   const c=cross(minus(t[1],t[0]),minus(t[2],t[0])),a=Math.hypot(...c)/2;
   if(a<1e-14)continue;
   const n=unit(c);
   if(facing&&dot(n,facing.direction)<facing.cos)continue;
   faces.push({t,n,area:a});
  }
  if(maskBox)faces=faces.filter(f=>inside(maskBox!,times(plus(plus(f.t[0],f.t[1]),f.t[2]),1/3))||f.t.some(v=>inside(maskBox!,v)));
  area=faces.reduce((s,f)=>s+f.area,0);
  if(!faces.length||area<1e-12)fail('SCATTER_EMPTY',path+(raw.mask!==undefined?'.mask':'.on'),'No surface is left to scatter on. Widen the mask or choose another part.');
 }else{
  region=box(raw.region,path+'.region',fail);
  if(facing&&dot(yAxis,facing.direction)<facing.cos)fail('SCATTER_EMPTY',path+'.mask.facing','Region copies stand on +Y, which this facing mask excludes.');
  area=Math.max(region.size[0]*region.size[2],1e-12);
 }
 const cap=512;
 let requested:number;
 if(raw.count!==undefined)requested=int(raw.count,path+'.count',fail,1,cap);
 else{
  const density=num(raw.density,path+'.density',fail,.0001,100000);
  requested=Math.round(density*area);
  if(requested<1)fail('SCATTER_COUNT',path+'.density',`Density ${density} over ${round(area,1e4)} m² rounds to no copies. Raise density or use count.`);
  if(requested>cap)fail('SCATTER_COUNT',path+'.density',`Density ${density} over ${round(area,1e4)} m² asks for ${requested} copies; the limit is ${cap}.`);
 }
 const cumulative:number[]=[];let sum=0;for(const f of faces){sum+=f.area;cumulative.push(sum);}
 const pick=(u:number)=>{let lo=0,hi=cumulative.length-1;const x=u*sum;while(lo<hi){const mid=(lo+hi)>>1;if(cumulative[mid]<x)lo=mid+1;else hi=mid;}return faces[lo];};
 const rng=random(seed),cell=spacing>0?spacing:1,grid=new Map<string,V3[]>(),placed:Placed[]=[];
 const key=(p:V3)=>p.map(v=>Math.floor(v/cell)).join(',');
 const crowded=(p:V3)=>{
  if(spacing<=0)return false;
  const [x,y,z]=p.map(v=>Math.floor(v/cell));
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)
   for(const q of grid.get((x+i)+','+(y+j)+','+(z+k))??[])if(Math.hypot(...minus(p,q))<spacing)return true;
  return false;
 };
 const limit=Math.max(200,requested*40);let candidates=0;
 while(placed.length<requested&&candidates<limit){
  candidates++;
  // Every candidate draws the same seven numbers, so raising count keeps earlier copies in place.
  const r=[rng(),rng(),rng(),rng(),rng(),rng(),rng()];
  let point:V3,n:V3;
  if(region){point=[region.min[0]+r[0]*region.size[0],region.min[1]+r[1]*region.size[1],region.min[2]+r[2]*region.size[2]];n=yAxis;}
  else{
   const f=pick(r[0]);let a=Math.sqrt(r[1]),b=r[2];
   point=plus(plus(times(f.t[0],1-a),times(f.t[1],a*(1-b))),times(f.t[2],a*b));n=f.n;
  }
  if(maskBox&&!inside(maskBox,point))continue;
  if(crowded(point))continue;
  const k=key(point);grid.set(k,[...grid.get(k)??[],point]);
  const turn=yaw[0]+(yaw[1]-yaw[0])*r[3],s=scale[0]+(scale[1]-scale[0])*r[4],lean=tilt[0]+(tilt[1]-tilt[0])*r[5],heading=r[6]*Math.PI*2;
  const up=align?n:yAxis;
  let q=axisAngle(yAxis,turn);
  if(lean>0)q=qmul(axisAngle([Math.cos(heading),0,Math.sin(heading)],lean),q);
  if(align)q=qmul(alignY(n),q);
  const at=roundV(plus(point,times(up,offset)));
  placed.push({node:{...it,id:self.id+'.'+placed.length,at,...(s!==1?{scale:[round(s),round(s),round(s)]}:{})},rotation:q});
 }
 const report={id:'',kind:'scatter' as const,requested,placed:placed.length,spacing,candidates,area:round(area,1e6)};
 const warning=placed.length<requested?{code:'SCATTER_SHORT',path,message:`Placed ${placed.length} of ${requested} copies after ${candidates} candidates: spacing ${spacing} m${raw.mask!==undefined?' and the mask':''} leave too little room on ${round(area,1e4)} m². Lower spacing or count, or widen the ${raw.region!==undefined?'region':'mask'}.`}:undefined;
 if(!placed.length)fail('SCATTER_EMPTY',path,'No copy fits. '+warning!.message);
 return {copies:placed,report,...(warning?{warning}:{})};
}

// ---------------------------------------------------------------- branch tips
/** Items at a branch's free ends, in the branch part's frame. Each copy draws the same five numbers. */
export function branchTips(raw:unknown,path:string,self:Dict,tips:readonly BranchTip[],ctx:OperatorContext):{copies:Placed[]}{
 const {fail}=ctx;
 if(!isDict(raw))return fail('BRANCH_TIPS',path,'Expected {item, count?, spread?, scale?, yaw?, offset?, align?, seed?, minDepth?}.');
 allowKeys(raw,['item','count','spread','scale','yaw','offset','align','seed','minDepth'],path,fail);
 const it=item(raw.item,path+'.item',ctx,'BRANCH_TIPS');
 const count=raw.count===undefined?1:int(raw.count,path+'.count',fail,1,16);
 const spread=raw.spread===undefined?0:num(raw.spread,path+'.spread',fail,0,100);
 const scale=range(raw.scale,path+'.scale',fail,.01,100,[1,1]),yaw=range(raw.yaw,path+'.yaw',fail,-3600,3600,[0,360]);
 const offset=raw.offset===undefined?0:num(raw.offset,path+'.offset',fail,-100,100);
 if(raw.align!==undefined&&typeof raw.align!=='boolean')fail('BOOLEAN',path+'.align','Expected true or false.');
 const seed=raw.seed===undefined?1:int(raw.seed,path+'.seed',fail,0,4294967295);
 const minDepth=raw.minDepth===undefined?0:int(raw.minDepth,path+'.minDepth',fail,0,16);
 const chosen=tips.filter(t=>t.depth>=minDepth);
 if(!chosen.length)fail('BRANCH_TIPS',path+'.minDepth',`No tip is ${minDepth} forks deep; the deepest is ${Math.max(...tips.map(t=>t.depth))}. Lower minDepth.`);
 if(chosen.length*count>512)fail('BRANCH_TIPS',path+'.count',`${chosen.length} tips × ${count} copies is ${chosen.length*count}; the limit is 512. Lower count or raise minDepth.`);
 const rng=random(seed),copies:Placed[]=[];
 for(const t of chosen)for(let k=0;k<count;k++){
  const r=[rng(),rng(),rng(),rng(),rng()];
  // A random direction (uniform in height and heading) and a distance up to spread.
  const z=r[0]*2-1,h=Math.sqrt(Math.max(0,1-z*z)),a=r[1]*Math.PI*2,away:V3=[h*Math.cos(a),z,h*Math.sin(a)];
  const at=plus(plus(t.at,times(t.direction,offset)),times(away,spread*r[2]));
  const s=scale[0]+(scale[1]-scale[0])*r[4];
  let q=axisAngle(yAxis,yaw[0]+(yaw[1]-yaw[0])*r[3]);
  if(raw.align===true)q=qmul(alignY(t.direction),q);
  copies.push({node:{...it,id:self.id+'.tip-'+copies.length,at:roundV(at),...(s!==1?{scale:[round(s),round(s),round(s)]}:{})},rotation:q});
 }
 return {copies};
}

// ---------------------------------------------------------------- fracture
/** Degrees X, Y, Z (applied in that order) for a rotation matrix with these columns. */
function eulerOf(x:V3,y:V3,z:V3):V3{
 const r20=x[2],r21=y[2],r22=z[2],r10=x[1],r00=x[0],r12=z[1],r11=y[1];
 const b=Math.asin(Math.max(-1,Math.min(1,-r20))),deg=180/Math.PI;
 if(Math.abs(Math.cos(b))>1e-9)return [Math.atan2(r21,r22)*deg,b*deg,Math.atan2(r10,r00)*deg];
 return [Math.atan2(-r12,r11)*deg,b*deg,0];
}
type Plane={at:V3;normal:V3};
export type FractureResult={pieces:Placed[];colliders:Dict[];report:Extract<OperatorReport,{kind:'fracture'}>};
export function fracture(raw:unknown,path:string,self:Dict,ctx:OperatorContext):FractureResult{
 const {fail}=ctx;
 if(!isDict(raw))return fail('FRACTURE',path,'Expected {source, cuts|planes, seed?, gap?, explode?, remove?, colliders?}.');
 allowKeys(raw,['source','cuts','planes','seed','spread','orient','gap','explode','remove','colliders'],path,fail);
 if(!ctx.kernel)fail('FRACTURE_KERNEL',path,'Fracture needs the solid kernel: use buildAsync() or pass a kernel from initSolidKernel().');
 const src=item(raw.source,path+'.source',ctx,'FRACTURE_SOURCE');
 if(src.use!==undefined)fail('FRACTURE_SOURCE',path+'.source','Fracture one part with a closed shape, not a component.');
 if(src.surfaces!==undefined)fail('FRACTURE_SOURCE',path+'.source.surfaces','Face finishes do not survive cuts. Remove surfaces.');
 if(src.shape==='mesh'&&src.surface==='open')fail('FRACTURE_SOURCE',path+'.source.surface','Open sheets have no inside to cut.');
 const source=ctx.parse(src,path+'.source',self.id as string);
 const seed=raw.seed===undefined?1:int(raw.seed,path+'.seed',fail,0,4294967295);
 const spread=raw.spread===undefined?.6:num(raw.spread,path+'.spread',fail,0,1);
 const gap=raw.gap===undefined?0:num(raw.gap,path+'.gap',fail,0,100);
 const explode=raw.explode===undefined?0:num(raw.explode,path+'.explode',fail,0,100);
 if(raw.colliders!==undefined&&typeof raw.colliders!=='boolean')fail('BOOLEAN',path+'.colliders','Expected true or false.');
 const planes:Plane[]=[];
 if(raw.planes!==undefined){
  if(!Array.isArray(raw.planes)||raw.planes.length<1||raw.planes.length>12)fail('ARRAY',path+'.planes','Expected an array with 1–12 items.');
  (raw.planes as unknown[]).forEach((v,i)=>{
   const q=path+'.planes.'+i,p=isDict(v)?v:fail('OBJECT',q,'Expected {at:[x,y,z], normal:[x,y,z]}.');
   allowKeys(p,['at','normal'],q,fail);
   planes.push({at:vec(p.at,q+'.at',fail),normal:direction(p.normal,q+'.normal',fail)});
  });
 }
 const cuts=raw.cuts===undefined?0:int(raw.cuts,path+'.cuts',fail,1,12);
 if(!planes.length&&!cuts)fail('FRACTURE_CUTS',path,'Give cuts (a count of seeded planes), planes, or both.');
 if(planes.length+cuts>12)fail('FRACTURE_CUTS',path+'.cuts','Use at most 12 cut planes in total.');
 const {shape:_s,material,shade,crease,uv,...shapeFields}=src;
 const operand={shape:src.shape,...shapeFields} as Dict;
 let whole:Triangle[];
 try{whole=triangles(source,ctx.kernel);}catch(e){return fail('FRACTURE_SOURCE',path+'.source',e instanceof Error?e.message:'Invalid source.');}
 const sourceVolume=volumeOf(whole);
 if(!(sourceVolume>1e-12))fail('FRACTURE_SOURCE',path+'.source','The source must be a closed solid with positive volume.');
 const b=bounds(whole.flat()),center=times(plus(b.min,b.max),.5),diag=Math.hypot(...b.size);
let cone={axis:yAxis,cos:-1};
 if(raw.orient!==undefined){
  const o=isDict(raw.orient)?raw.orient:fail('OBJECT',path+'.orient','Expected {direction:[x,y,z], maxAngle}.');
  allowKeys(o,['direction','maxAngle'],path+'.orient',fail);
  cone={axis:direction(o.direction,path+'.orient.direction',fail),cos:Math.cos(num(o.maxAngle,path+'.orient.maxAngle',fail,0,180)*Math.PI/180)};
 }
 const coneU=unit(cross(cone.axis,Math.abs(cone.axis[0])<.9?[1,0,0]:[0,0,1])),coneV=cross(cone.axis,coneU);
 const rng=random(seed);
 for(let i=0;i<cuts;i++){
  const r=[rng(),rng(),rng(),rng(),rng()];
  // Normals are uniform over the cone around orient.direction (the whole sphere by default).
  const c=1-r[3]*(1-cone.cos),phi=r[4]*Math.PI*2,h=Math.sqrt(Math.max(0,1-c*c));
  planes.push({at:[0,1,2].map(k=>center[k]+(r[k]*2-1)*b.size[k]/2*spread) as unknown as V3,normal:unit(plus(times(cone.axis,c),plus(times(coneU,h*Math.cos(phi)),times(coneV,h*Math.sin(phi)))))});
 }
 // Each kept side of a cut is a large box whose face lies on the plane (moved back by half the gap).
 const far=Math.max(0,...planes.map(p=>Math.hypot(...minus(p.at,center)))),L=4*(diag+far)+1;
 const half=(p:Plane,side:1|-1):Dict=>{
  const n=times(p.normal,side),ref:V3=Math.abs(n[0])<.9?[1,0,0]:[0,0,1],x=unit(cross(n,ref)),z=cross(x,n);
  const anchor=plus(center,times(p.normal,dot(minus(p.at,center),p.normal)));
  return {shape:'box',size:[round(L),round(L),round(L)],at:plus(anchor,times(n,gap/2+L/2)),rotate:eulerOf(x,n,z)};
 };
 const solid=(halves:Dict[]):Part=>({id:self.id as string,material:source.material,shape:'solid',operation:'intersection',operands:[operand,...halves]} as unknown as Part);
 const cut=(halves:Dict[]):Triangle[]=>{
  const part=ctx.parse(solid(halves) as unknown as Dict,path,self.id as string);
  try{return triangles(part,ctx.kernel);}
  catch(e){if(e instanceof GeometryError&&/empty/i.test(e.message))return [];throw e;}
 };
 type Cell={halves:Dict[];tris:Triangle[]};
 let cells:Cell[]=[{halves:[],tris:whole}];
 try{
  for(const p of planes){
   const next:Cell[]=[];
   for(const c of cells){
    const sides=([1,-1] as const).map(s=>{const halves=[...c.halves,half(p,s)];return {halves,tris:cut(halves)};});
    const kept=sides.filter(s=>volumeOf(s.tris)>sourceVolume*1e-6);
    // A plane that misses this cell (no gap to carve) leaves it as it was.
    if(kept.length===1&&gap===0)next.push(c);else next.push(...kept);
   }
   cells=next;
   if(cells.length>64)fail('FRACTURE_LIMIT',path,'These cuts make more than 64 pieces. Use fewer cuts.');
  }
 }catch(e){
  if(e instanceof GeometryError)return fail('FRACTURE_KERNEL',path,'A cut failed: '+e.message);
  throw e;
 }
 const removeRule=raw.remove===undefined?undefined:isDict(raw.remove)?raw.remove:fail('OBJECT',path+'.remove','Expected {above?, below?, inside?}.');
 if(removeRule)allowKeys(removeRule,['above','below','inside'],path+'.remove',fail);
 const above=removeRule?.above===undefined?undefined:num(removeRule.above,path+'.remove.above',fail);
 const below=removeRule?.below===undefined?undefined:num(removeRule.below,path+'.remove.below',fail);
 const region=removeRule?.inside===undefined?undefined:box(removeRule.inside,path+'.remove.inside',fail);
 const measured=cells.map(c=>({...c,volume:volumeOf(c.tris),center:centroidOf(c.tris),box:bounds(c.tris.flat())}))
  .sort((a,b)=>a.center[1]-b.center[1]||a.center[0]-b.center[0]||a.center[2]-b.center[2]||a.volume-b.volume);
 const removed:Extract<OperatorReport,{kind:'fracture'}>['removed']=[],kept:typeof measured=[];
 for(const m of measured){
  const reason=m.volume<sourceVolume*.005?'sliver':above!==undefined&&m.center[1]>above?'above':below!==undefined&&m.center[1]<below?'below':region&&inside(region,m.center)?'inside':undefined;
  if(reason)removed.push({volume:round(m.volume),center:roundV(m.center),reason});else kept.push(m);
 }
 if(!kept.length)fail('FRACTURE_EMPTY',path+(removeRule?'.remove':''),'Every piece was removed. Loosen remove or change the cuts.');
 const extras={...(shade!==undefined?{shade}:{}),...(crease!==undefined?{crease}:{}),...(uv!==undefined?{uv}:{})};
 const pieces:Placed[]=[],colliders:Dict[]=[],centers:V3[]=[];
 kept.forEach((m,i)=>{
  const id=self.id+'.piece-'+i,away=minus(m.center,center),d=Math.hypot(...away);
  const move=explode>0&&d>1e-9?roundV(times(away,explode/d)):undefined;
  centers.push(roundV(plus(m.center,move??[0,0,0])));
  pieces.push({node:{id,material,...extras,shape:'solid',operation:'intersection',operands:[operand,...m.halves],...(move?{at:move}:{})},rotation:[0,0,0,1]});
  if(raw.colliders===true)colliders.push({id:id+'.collider',at:roundV(plus(times(plus(m.box.min,m.box.max),.5),move??[0,0,0])),collider:{box:m.box.size.map(v=>Math.max(round(v),.0001))}});
 });
 return {pieces,colliders,report:{id:'',kind:'fracture',cuts:planes.length,sourceVolume:round(sourceVolume),keptVolume:round(kept.reduce((s,m)=>s+m.volume,0)),
  pieces:kept.map((m,i)=>({id:self.id+'.piece-'+i,volume:round(m.volume),center:centers[i]})),removed}};
}

// ---------------------------------------------------------------- attach
/** point and normal are in the attach node's parent frame; surface holds them in the target's own frame, for the world-space report. */
export type AttachResult={placed:Placed;to:string;point:V3;normal:V3;surface:{point:V3;normal:V3};embed?:number;offset:number;itemSize:number};
export function attach(raw:unknown,path:string,self:Dict,stack:readonly string[],ctx:OperatorContext):AttachResult{
 const {fail}=ctx;
 if(!isDict(raw))return fail('ATTACH',path,'Expected {to, item, face|direction, ...}.');
 allowKeys(raw,['to','item','face','uv','direction','through','align','spin','offset','embed','scale'],path,fail);
 const it=item(raw.item,path+'.item',ctx,'ATTACH_ITEM');
 if((raw.face===undefined)===(raw.direction===undefined))fail('ATTACH_WHERE',path,'Give exactly one of face (a named face, with uv) or direction (a ray toward the part).');
 if(raw.uv!==undefined&&raw.face===undefined)fail('ATTACH_WHERE',path+'.uv','uv picks a point on a named face; add face.');
 if(raw.through!==undefined&&raw.direction===undefined)fail('ATTACH_WHERE',path+'.through','through aims a direction ray; add direction.');
 if(raw.align!==undefined&&typeof raw.align!=='boolean')fail('BOOLEAN',path+'.align','Expected true or false.');
 const align=raw.align!==false,spin=raw.spin===undefined?0:num(raw.spin,path+'.spin',fail,-3600,3600);
 const offset=raw.offset===undefined?0:num(raw.offset,path+'.offset',fail,-100,100);
 const embed=raw.embed===undefined?undefined:num(raw.embed,path+'.embed',fail,0,100);
 const scale=raw.scale===undefined?1:num(raw.scale,path+'.scale',fail,.01,100);
 const self$=ctx.frames.get(tree(stack))!.get(self.id as string),frame=self$?.parent??identity;
 const tgt=target(raw.to,path+'.to',stack,frame,ctx,'ATTACH_TARGET');
 let point:V3,normal:V3,surface:{point:V3;normal:V3};
 if(raw.face!==undefined){
  if(typeof raw.face!=='string')return fail('ATTACH_FACE',path+'.face','Name a face.');
  if(!supportsFaceTopology(tgt.part))return fail('ATTACH_FACE',path+'.face',`${JSON.stringify(raw.to)} has no named faces (only un-beveled boxes and meshes do). Use direction instead.`);
  const ed=buildEditable(tgt.part),k=ed.topology.faces.findIndex(f=>f.id===raw.face);
  if(k<0)return fail('ATTACH_FACE',path+'.face',`No face ${JSON.stringify(raw.face)} on ${JSON.stringify(raw.to)}. Faces: ${ed.topology.faces.map(f=>f.id).join(', ')}.`);
  let uv:V2=[.5,.5];
  if(raw.uv!==undefined){
   if(!Array.isArray(raw.uv)||raw.uv.length!==2)fail('ARRAY',path+'.uv','Expected [u, v] from 0 to 1.');
   uv=[num((raw.uv as unknown[])[0],path+'.uv.0',fail,0,1),num((raw.uv as unknown[])[1],path+'.uv.1',fail,0,1)];
  }
  const info=ed.topology.faces[k],fr=ed.frames[k];
  const a=fr.min[0]+uv[0]*(fr.max[0]-fr.min[0]),s=fr.min[1]+(1-uv[1])*(fr.max[1]-fr.min[1]);
  const local=plus(plus(fr.origin,times(fr.axis,a)),times(fr.side,s));
  const faceTris=ed.triangles.slice(info.triangleStart,info.triangleStart+info.triangles);
  const on=faceTris.some(([p,q,r])=>{
   const n=cross(minus(q,p),minus(r,p)),d=dot(n,n);if(d<1e-24)return false;
   const w=minus(local,p),x=dot(cross(w,minus(r,p)),n)/d,y=dot(cross(minus(q,p),w),n)/d;
   return x>=-1e-9&&y>=-1e-9&&x+y<=1+1e-9;
  });
  if(!on)fail('ATTACH_POINT',path+'.uv',`uv [${uv.join(', ')}] falls outside face ${JSON.stringify(raw.face)} (its chart covers more than the polygon). Move it toward [0.5, 0.5].`);
  point=apply(tgt.local,local);normal=normalOf(tgt.local,info.normal);surface={point:local,normal:info.normal};
 }else{
  const d=direction(raw.direction,path+'.direction',fail),tb=bounds(tgt.triangles.flat());
  const aim=raw.through===undefined?times(plus(tb.min,tb.max),.5):vec(raw.through,path+'.through',fail);
  const origin=plus(aim,times(d,2*Math.hypot(...tb.size)+Math.hypot(...minus(aim,times(plus(tb.min,tb.max),.5)))+1)),ray=times(d,-1);
  const hits:{t:number;n:V3}[]=[];
  for(const [p,q,r] of tgt.triangles){
   const e1=minus(q,p),e2=minus(r,p),h=cross(ray,e2),det=dot(e1,h);
   if(Math.abs(det)<1e-14)continue;
   const s=minus(origin,p),u=dot(s,h)/det;if(u<-1e-9||u>1+1e-9)continue;
   const qv=cross(s,e1),v=dot(ray,qv)/det;if(v<-1e-9||u+v>1+1e-9)continue;
   const t=dot(e2,qv)/det;
   if(t>1e-9)hits.push({t,n:unit(cross(e1,e2))});
  }
  const first=Math.min(...hits.map(h=>h.t));
  // A ray through a shared edge or vertex hits several faces at once: average their normals.
  const touching=hits.filter(h=>h.t<=first+1e-9),sum=touching.reduce((a,h)=>plus(a,h.n),[0,0,0] as V3);
  const best=touching.length?{t:first,n:Math.hypot(...sum)>1e-9?unit(sum):touching[0].n}:undefined;
  if(!best)return fail('ATTACH_MISS',path+'.direction',`A ray from direction [${d.map(v=>round(v,1e4)).join(', ')}] toward ${raw.through===undefined?'the center of':'through'} ${JSON.stringify(raw.to)} misses it. Aim through a point on the part.`);
  point=plus(origin,times(ray,best.t));normal=dot(best.n,d)<0?times(best.n,-1):best.n;
  const l=tgt.local.m;surface={point:apply(invert(tgt.local),point),normal:unit([l[0]*normal[0]+l[3]*normal[1]+l[6]*normal[2],l[1]*normal[0]+l[4]*normal[1]+l[7]*normal[2],l[2]*normal[0]+l[5]*normal[1]+l[8]*normal[2]])};
 }
 let q=axisAngle(yAxis,spin);if(align)q=qmul(alignY(normal),q);
 const pts=itemPoints(it,path+'.item',ctx).map(v=>rotate(times(v,scale),q));
 let lift=offset;
 if(embed!==undefined&&pts.length)lift+=-embed-Math.min(...pts.map(v=>dot(v,normal)));
 const size=pts.length?Math.hypot(...bounds(pts).size):0;
 const at=roundV(plus(point,times(normal,lift)));
 return {placed:{node:{...it,id:self.id,at,...(scale!==1?{scale:[scale,scale,scale]}:{})},rotation:q},to:raw.to as string,point:roundV(point),normal:roundV(normal),surface,...(embed!==undefined?{embed}:{}),offset,itemSize:size};
}
/** id is the expanded node id; a component item's leaves are named stem/…suffix. */
export type AttachRecord=AttachResult&{id:string;stem:string;suffix:string;target:string;fallback:string;path:string};
/** Measure attached items against their targets after the walk: contact gap and interpenetration depth. */
export function measureAttach(records:readonly AttachRecord[],meshes:readonly Mesh[],instances:readonly Instance[],signOf:(id:string)=>V3){
 const reports:OperatorReport[]=[],warnings:Diagnostic[]=[];
 const pointsOf=(o:Instance)=>{const m=meshes[o.mesh],a:V3[]=[];for(let i=0;i<m.positions.length;i+=3)a.push(o.world([m.positions[i],m.positions[i+1],m.positions[i+2]]));return a;};
 for(const r of records){
  // A mirrored attach may target a part outside its mirror group: fall back to the unsuffixed target.
  const target=instances.find(o=>o.id===r.target)??instances.find(o=>o.id===r.fallback),items=instances.filter(o=>o.id===r.id||o.id.startsWith(r.stem+'/')&&o.id.endsWith(r.suffix));
  if(!target||!items.length)continue;
  const m=meshes[target.mesh],tp=pointsOf(target);
  const faces=Array.from({length:m.indices.length/3},(_,t)=>({index:t,xyz:[0,1,2].map(k=>tp[m.indices[t*3+k]]) as unknown as Triangle}));
  const nearest=makeNearest([...faces]);// it sorts its input
  let gap=Infinity,depth=0;
  for(const v of items.flatMap(pointsOf)){
   const hit=nearest(v),f=faces[hit.index].xyz,c=plus(plus(times(f[0],hit.blend[0]),times(f[1],hit.blend[1])),times(f[2],hit.blend[2]));
   const n=cross(minus(f[1],f[0]),minus(f[2],f[0])),dist=Math.sqrt(hit.distance2);
   if(dot(minus(v,c),n)<0&&dist>1e-9)depth=Math.max(depth,dist);else gap=Math.min(gap,dist);
  }
  if(depth>0)gap=0;
  if(!Number.isFinite(gap))gap=0;
  const tol=.002+.01*r.itemSize,sink=r.embed??0;
  // Report the contact in world space, through the target instance (mirrored and component copies included).
  const w0=target.world([0,0,0]),cols=([[1,0,0],[0,1,0],[0,0,1]] as V3[]).map(e=>minus(target.world(e),w0));
  const world:Affine={m:[cols[0][0],cols[1][0],cols[2][0],cols[0][1],cols[1][1],cols[2][1],cols[0][2],cols[1][2],cols[2][2]],t:w0};
  // Mirrored meshes store flipped vertices; flip the target-frame contact the same way.
  const sg=signOf(target.id),flip=(v:V3):V3=>[v[0]*sg[0],v[1]*sg[1],v[2]*sg[2]];
  reports.push({id:r.id,kind:'attach',to:target.id,point:roundV(apply(world,flip(r.surface.point))),normal:roundV(normalOf(world,flip(r.surface.normal))),gap:round(gap,1e6),penetration:round(depth,1e6)});
  if(gap>Math.max(0,r.offset-sink)+tol)warnings.push({code:'ATTACH_DETACHED',path:r.path,severity:'warning',message:`${r.id} floats ${round(gap,1e4)} m off ${r.target} at its closest point. Lower offset, or set embed to seat it.`});
  if(depth>Math.max(0,sink-r.offset)+tol)warnings.push({code:'ATTACH_INTERPENETRATING',path:r.path,severity:'warning',message:`${r.id} sinks ${round(depth,1e4)} m into ${r.target}, deeper than ${r.embed===undefined?'requested (no embed is set)':'embed '+r.embed}. Set embed to the depth you want (the item's lowest point goes that deep), or raise offset.`});
 }
 return {reports,warnings};
}
/** Apply a mirror handedness to a rotation, as Euler angles are mirrored in the compiler. */
export const mirrorRotation=(q:Q,sign:V3):Q=>{const d=sign[0]*sign[1]*sign[2];return [q[0]*d*sign[0],q[1]*d*sign[1],q[2]*d*sign[2],q[3]];};
