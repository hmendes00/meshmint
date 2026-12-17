import type {XAtlasModule,Mesh as AtlasMesh} from 'xatlas-wasm';
import {compileAsync} from './compile-async.js';
import {RecipeError,type Compiled,type Mesh} from './compile.js';
import {makeGLB} from './glb.js';
import {cross,minus} from './geometry.js';
import {auditUV,uvArea,type UVTriangle} from './uv-audit.js';
import type {Recipe,V2,V3} from './types.js';

export type UnwrapOptions={parts?:readonly string[];resolution?:number;padding?:number;hardEdges?:boolean;maxStretch?:number};
let loading:Promise<XAtlasModule>|undefined;
const load=()=>loading??=(async()=>{
 const url=new URL('./vendor/xatlas/index.mjs',import.meta.url).href;
 const mod=await import(url) as typeof import('xatlas-wasm');
 return mod.default({print:()=>{},printErr:()=>{}});
})();
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'UNWRAP',path,message,severity:'error'}]);};
function remap(source:Mesh,m:AtlasMesh,size:number,metrics:UVTriangle[]){
 const position=(i:number):V3=>[source.positions[3*i],source.positions[3*i+1],source.positions[3*i+2]];
 if(source.indices.length!==m.indexCount)return fail('$unwrap','UV kernel returned a different triangle count.');
 const channel=new Float32Array(m.vertexCount*2),density:number[]=[];
 for(const [i,v] of m.vertices.entries()){
  if(v.atlasIndex!==0||v.chartIndex<0||v.xref>=source.positions.length/3)return fail('$unwrap','An input face could not be charted. Check for tiny or duplicate triangles.');
  channel.set([v.uv[0]/size,v.uv[1]/size],i*2);
 }
 let maxStretch=0;
 for(let j=0;j<m.indexCount;j+=3){
  const refs=[m.indices[j],m.indices[j+1],m.indices[j+2]];
  for(let k=0;k<3;k++)if(m.vertices[refs[k]].xref!==source.indices[j+k])return fail('$unwrap','UV kernel changed triangle identity or winding.');
  const [a,b,c]=refs.map(i=>position(m.vertices[i].xref));
  const uv=refs.map(i=>[channel[i*2],channel[i*2+1]] as V2) as unknown as UVTriangle;
  metrics.push(uv);const ab=minus(b,a),ac=minus(c,a),n=cross(ab,ac),area3=Math.hypot(...n)*.5,area2=uvArea(uv);
  if(area3>0&&area2>0){
   density.push(size*Math.sqrt(area2/area3));
   const ab2=minus(b,c),dist2=[Math.hypot(...ab),Math.hypot(...ac),Math.hypot(...ab2)];
   const distUV=[[0,1],[0,2],[1,2]].map(([i,k])=>Math.hypot(uv[i][0]-uv[k][0],uv[i][1]-uv[k][1]));
   const ratios=dist2.map((d,i)=>distUV[i]/d),stretch=Math.max(...ratios)/Math.min(...ratios);
   maxStretch=Math.max(maxStretch,stretch);
  }
 }
 const copy=(a:Float32Array,num:number)=>{
  const b=new Float32Array(m.vertexCount*num);
  for(const [i,v] of m.vertices.entries())b.set(a.subarray(v.xref*num,v.xref*num+num),i*num);
  return b;
 };
 const mesh:Mesh={...source,positions:copy(source.positions,3),normals:copy(source.normals,3),
  uvs:source.uvs?copy(source.uvs,2):channel,uvs2:channel,
  ...(source.tangents?{tangents:copy(source.tangents,4)}:{}),...(source.colors?{colors:copy(source.colors,3)}:{}),
  indices:m.vertexCount>65535?m.indices:Uint16Array.from(m.indices)};
 density.sort((a,b)=>a-b);
 return {mesh,charts:m.charts.length,uvVertices:m.vertexCount,maxStretch,chartIds:m.vertices.map(v=>v.chartIndex),
  localTexelsPerMeter:{min:density[0],median:density[density.length>>1],max:density.at(-1)}};
}
function unwrapOptions(opts:UnwrapOptions){
 if(!opts||typeof opts!=='object'||Array.isArray(opts)||Object.keys(opts).some(k=>!['parts','resolution','padding','hardEdges','maxStretch'].includes(k)))
  return fail('$unwrap','Expected {parts?,resolution?,padding?,hardEdges?,maxStretch?}.');
 const {resolution=512,padding=4,hardEdges=true,maxStretch}=opts;
 if(![64,128,256,512,1024,2048].includes(resolution))return fail('$unwrap.resolution','Choose a power of two from 64 to 2048.');
 if(!Number.isInteger(padding)||padding<1||padding>24||padding*3>=resolution)return fail('$unwrap.padding','Use 1–24 px, less than a third of the page size.');
 if(typeof hardEdges!=='boolean')return fail('$unwrap.hardEdges','Use true or false.');
 if(maxStretch!==undefined&&(typeof maxStretch!=='number'||!Number.isFinite(maxStretch)||maxStretch<1))return fail('$unwrap.maxStretch','Use a finite maximum edge-stretch ratio of at least 1.');
 return {parts:opts.parts,resolution,padding,hardEdges,maxStretch};
}
/** Add an independently audited bake-ready TEXCOORD_1 set without changing existing material UVs. */
export async function prepareUnwrap(input:Recipe,opts:UnwrapOptions={}){
 const o=unwrapOptions(opts);
 return chartScene(await compileAsync(input),o);
}
/** The same charting for an already compiled static scene, such as a sculpt extraction. */
export async function prepareUnwrapScene(scene:Compiled,opts:UnwrapOptions={},kernel:ChartKernel={}){
 return chartScene(scene,unwrapOptions(opts),kernel);
}
/**
 * scale only enlarges the copy the UV kernel sees: it drops faces under its fixed area epsilon and merges vertices
 * closer than its fixed distance epsilon, both of which a fine field extraction can produce. bruteForce:false trades
 * a little packing density for much faster packing of few large charts.
 */
export type ChartKernel={scale?:number;bruteForce?:boolean};
async function chartScene(s:Compiled,opts:ReturnType<typeof unwrapOptions>,{scale:chartScale=1,bruteForce=true}:ChartKernel={}){
 const {resolution,padding,hardEdges,maxStretch}=opts;
 if(s.skins.length)return fail('$unwrap','Skinned UV remapping needs weight transfer and is not supported yet.');
 const ids=s.instances.map(i=>i.id);
 if(opts.parts!==undefined&&(!Array.isArray(opts.parts)||!opts.parts.length||new Set(opts.parts).size!==opts.parts.length||opts.parts.some(x=>!ids.includes(x))))
  return fail('$unwrap.parts','Provide distinct existing part IDs from the build report.');
 const chosen=new Set(opts.parts??ids),meshIDs=[...new Set(s.instances.filter(i=>chosen.has(i.id)).map(i=>i.mesh))];
 if(s.instances.some(i=>meshIDs.includes(i.mesh)&&!chosen.has(i.id)))return fail('$unwrap.parts','Select all instances of the same source mesh.');
 if(meshIDs.reduce((n,i)=>n+s.meshes[i].indices.length/3,0)>20000)return fail('$unwrap.parts','Limit this page to 20,000 unique triangles.');
 const kernel=await load(), atlas=kernel.createAtlas();
 try{
  for(const i of meshIDs){
   const m=s.meshes[i];
   const e=atlas.addMesh({positions:chartScale===1?m.positions:m.positions.map(v=>v*chartScale),normals:m.normals,indices:m.indices,meshCountHint:meshIDs.length,
    ...(m.triangleMaterials?{faceMaterialData:Uint32Array.from(m.triangleMaterials)}:{})});
   if(e)return fail('$unwrap.parts','Could not chart '+m.name+': '+kernel.addMeshErrorString(e));
  }
  atlas.computeCharts({maxIterations:2,normalSeamWeight:hardEdges?1001:4,fixWinding:true});
  const packOpts={padding,resolution,bilinear:true,bruteForce};
  atlas.packCharts(packOpts);
  let density=atlas.texelsPerUnit;
  for(let retry=0;(atlas.atlasCount!==1||atlas.width>resolution||atlas.height>resolution)&&retry<9;retry++){
   density*=.8;atlas.packCharts({...packOpts,texelsPerUnit:density});
  }
  if(atlas.atlasCount!==1||!atlas.width||!atlas.height||atlas.width>resolution||atlas.height>resolution)
   return fail('$unwrap.resolution','Cannot fit valid charts in one page. Increase resolution or select fewer parts.');
  const meshes=s.meshes.slice(), triangles:UVTriangle[]=[], groups:number[]=[];let chartBase=0;
  const meshInfo=meshIDs.map((id,idx)=>{
   const {mesh,chartIds,...info}=remap(s.meshes[id],atlas.getMesh(idx),resolution,triangles);meshes[id]=mesh;
   for(let j=0;j<mesh.indices.length;j+=3)groups.push(chartBase+chartIds[mesh.indices[j]]);
   chartBase+=info.charts;
   const parts=s.instances.filter(o=>o.mesh===id).map(o=>o.id);
   if(maxStretch!==undefined&&info.maxStretch>maxStretch)return fail('$unwrap.parts','Edge-stretch '+info.maxStretch.toFixed(3)+' exceeds '+maxStretch+' on '+parts.join(', ')+'.');
   return {parts,meshId:id,...info};
  });
  const audit=auditUV(triangles);
  if(audit.overlaps||audit.degenerate||audit.outOfBounds)return fail('$unwrap','Invalid chart QA: '+JSON.stringify(audit)+'. Split the job or increase atlas resolution.');
  return {scene:{...s,meshes},meshIDs,triangles,groups,report:{resolution,padding,atlasCount:atlas.atlasCount,chartCount:atlas.chartCount,occupiedUV:audit.area,
   ...audit,parts:meshInfo}};
 }finally{atlas.destroy();}
}

export async function unwrap(input:Recipe,opts:UnwrapOptions={}){
 const {scene,triangles,groups,report}=await prepareUnwrap(input,opts),glb=makeGLB(scene);
 return {glb,triangles,groups,report:{...report,glbBytes:glb.byteLength}};
}
