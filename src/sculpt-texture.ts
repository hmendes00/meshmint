import type {AtlasPixels} from './atlas.js';
import {encodeMap,interp,interp3,normalBasis,type BakeCodec} from './bake.js';
import {RecipeError,type Compiled,type Mesh} from './compile.js';
import {bounds,cross,dot,minus,plus,times,unit} from './geometry.js';
import {makeGLB} from './glb.js';
import {buildHeroSculptScene,type HeroSculptPlan,type HeroSculptReport} from './hero-sculpt.js';
import {outcome,type OutcomeWarning} from './outcome.js';
import {projectSceneNormals} from './project.js';
import type {Bounds,V3} from './types.js';

/** Bake one sculpt plan to a UV-mapped, normal-mapped low mesh: the low level carries the shape, a finer level the detail. */
export type SculptTextureRequest={
 /** Defaults to the plan's own result: its levels, maxTriangles and decimate. */
 low?:{level?:number;triangles?:number};
 /** The detail source: a finer long-axis grid level, extracted without decimation. */
 high:{level:number};
 resolution?:number;padding?:number;hardEdges?:boolean;maxStretch?:number;
 /** Projection search distance in meters; defaults to the low grid spacing plus the decimation error. */
 maxDistance?:number;maxAngle?:number;
 /** Share of texels allowed to find no high surface before PROJECTION_MISS; defaults to 1. */
 maxMissPercent?:number;
};
export type SculptTextureDiagnostic=OutcomeWarning&{severity:'error'};
const fail=(path:string,message:string,code='SCULPT_TEXTURE'):never=>{throw new RecipeError([{code,path,message,severity:'error'}]);};
const rec=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const only=(v:Record<string,unknown>,path:string,keys:string[])=>{for(const k of Object.keys(v))if(!keys.includes(k))fail(path+'.'+k,'Unknown field. Use '+keys.join(', ')+'.');};
const whole=(v:unknown,path:string,low:number,high:number)=>Number.isInteger(v)&&(v as number)>=low&&(v as number)<=high?v as number:fail(path,`Use a whole number from ${low} through ${high}.`);
// One source group per projection is capped at this many triangles (see project.ts).
const highLimit=50000,tiltDegrees=2;
const sculptFields=({ok:_o,checked:_c,unchecked:_u,warnings:_w,...r}:HeroSculptReport)=>r;
// Warnings that --strict turns into errors: the bake missed a target, not an authoring note.
const strictCodes=new Set(['PROJECTION_MISS','BAKE_SKIPPED_TRIANGLES','SCULPT_TEXTURE_FLAT','SCULPT_TEXTURE_NO_DETAIL']);

/**
 * Collapse needle triangles before charting. Marching tetrahedra puts several surface crossings within a hair of a
 * lattice sample whose field value is near zero; the UV kernel drops or folds such faces. Each collapse keeps one
 * endpoint (its position and field normal are exact), passes the link condition and flips no surviving triangle,
 * so a closed manifold stays closed and manifold.
 */
function collapseNeedles(m:Mesh,limit:number){
 const P=(i:number):V3=>[m.positions[3*i],m.positions[3*i+1],m.positions[3*i+2]],count=m.positions.length/3;
 const tris=Array.from({length:m.indices.length/3},(_,j)=>[m.indices[3*j],m.indices[3*j+1],m.indices[3*j+2]]);
 const alive=new Uint8Array(tris.length).fill(1),gone=new Uint8Array(count),around=Array.from({length:count},()=>new Set<number>());
 tris.forEach((t,j)=>t.forEach(v=>around[v].add(j)));
 const ring=(v:number)=>{const r=new Set<number>();for(const j of around[v])for(const w of tris[j])if(w!==v)r.add(w);return r;};
 const normal=(t:readonly V3[])=>cross(minus(t[1],t[0]),minus(t[2],t[0]));
 let collapsed=0;
 for(let pass=0;pass<8;pass++){
  const edges:[number,number,number][]=[];
  tris.forEach((t,j)=>{if(alive[j])for(let k=0;k<3;k++){
   const a=t[k],b=t[(k+1)%3],d=Math.hypot(...minus(P(a),P(b)));if(a<b&&d<limit)edges.push([d,a,b]);
  }});
  if(!edges.length)break;
  edges.sort((x,y)=>x[0]-y[0]||x[1]-y[1]||x[2]-y[2]);
  let changed=0;
  for(const [,a,b] of edges){
   if(gone[a]||gone[b])continue;
   const shared=[...around[a]].filter(j=>tris[j].includes(b)),rb=ring(b);
   if(shared.length!==2||[...ring(a)].filter(v=>rb.has(v)).length!==2)continue;
   const pa=P(a),moved=[...around[b]].filter(j=>!shared.includes(j));
   if(!moved.every(j=>{
    const before=normal(tris[j].map(P)),after=normal(tris[j].map(v=>v===b?pa:P(v)));
    return dot(before,after)>0&&Math.hypot(...after)>0;
   }))continue;
   for(const j of shared){alive[j]=0;for(const v of tris[j])around[v].delete(j);}
   for(const j of moved){tris[j]=tris[j].map(v=>v===b?a:v);around[a].add(j);}
   around[b].clear();gone[b]=1;changed++;
  }
  collapsed+=changed;if(!changed)break;
 }
 if(!collapsed)return {mesh:m,collapsed};
 const keep=new Int32Array(count).fill(-1);let n=0;
 tris.forEach((t,j)=>{if(alive[j])for(const v of t)if(keep[v]<0)keep[v]=n++;});
 const pick=(a:Float32Array,stride:number)=>{const o=new Float32Array(n*stride);for(let v=0;v<count;v++)if(keep[v]>=0)o.set(a.subarray(v*stride,v*stride+stride),keep[v]*stride);return o;};
 const flat=tris.flatMap((t,j)=>alive[j]?t.map(v=>keep[v]):[]);
 return {collapsed,mesh:{...m,positions:pick(m.positions,3),normals:pick(m.normals,3),...(m.colors?{colors:pick(m.colors,3)}:{}),
  indices:n>65535?Uint32Array.from(flat):Uint16Array.from(flat),
  ...(m.triangleMaterials?{triangleMaterials:m.triangleMaterials.filter((_,j)=>alive[j])}:{})}};
}

/** Re-audit the mesh that ships, since collapsing changes the extraction's counts. */
function audit(m:Mesh,materials:readonly {name:string}[]){
 const ix=m.indices,count=m.positions.length/3,edges=new Map<number,number>(),root=Int32Array.from({length:count},(_,i)=>i);
 const find=(i:number):number=>{while(i!==root[i]){root[i]=root[root[i]];i=root[i];}return i;};
 const used=new Set<number>(),names:Record<string,number>={};let degenerateTriangles=0;
 for(let j=0;j<ix.length;j+=3){
  const t=[ix[j],ix[j+1],ix[j+2]],P=(i:number):V3=>[m.positions[3*i],m.positions[3*i+1],m.positions[3*i+2]];
  if(!Math.hypot(...cross(minus(P(t[1]),P(t[0])),minus(P(t[2]),P(t[0])))))degenerateTriangles++;
  for(let k=0;k<3;k++){
   const a=t[k],b=t[(k+1)%3],key=Math.min(a,b)*count+Math.max(a,b);
   edges.set(key,(edges.get(key)??0)+1);used.add(a);root[find(a)]=find(b);
  }
  const name=materials[m.triangleMaterials?.[j/3]??m.material].name;names[name]=(names[name]??0)+1;
 }
 let boundaryEdges=0,nonManifoldEdges=0;
 for(const n of edges.values())if(n===1)boundaryEdges++;else if(n!==2)nonManifoldEdges++;
 return {materials:names,primitives:Object.keys(names).length,topology:{components:new Set([...used].map(find)).size,boundaryEdges,nonManifoldEdges,degenerateTriangles}};
}
const linear=(x:number)=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const srgbByte=(x:number)=>Math.round(255*(x<=.0031308?x*12.92:1.055*Math.min(1,x)**(1/2.4)-.055));
/** Front-view panels (+Z toward the viewer), lit per pixel; a panel with a map perturbs its normals by it. */
function previewPanels(panels:{scene:Compiled;map?:AtlasPixels}[],box:Bounds,size:number):AtlasPixels{
 const width=size*panels.length,rgba=new Uint8Array(width*size*4),light=unit([-.45,.55,.7]);
 for(let i=0;i<rgba.length;i+=4)rgba.set([38,42,50,255],i);
 const span=Math.max(box.size[0],box.size[1])*1.12,cx=(box.min[0]+box.max[0])/2,cy=(box.min[1]+box.max[1])/2;
 panels.forEach(({scene,map},k)=>{
  const m=scene.meshes[0],depth=new Float32Array(size*size).fill(-Infinity),P=m.positions;
  const albedo=scene.materials.map(x=>[1,3,5].map(i=>linear(parseInt(x.color.slice(i,i+2),16)/255)) as unknown as V3);
  const screen=(i:number)=>[(P[3*i]-cx)/span*size+size/2,size/2-(P[3*i+1]-cy)/span*size,P[3*i+2]];
  for(let j=0;j<m.indices.length;j+=3){
   const ids=[m.indices[j],m.indices[j+1],m.indices[j+2]],[a,b,c]=ids.map(screen);
   const det=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);if(!det)continue;
   const base=albedo[m.triangleMaterials?.[j/3]??m.material];
   for(let y=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1])-.5));y<=Math.min(size-1,Math.floor(Math.max(a[1],b[1],c[1])-.5));y++)
    for(let x=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0])-.5));x<=Math.min(size-1,Math.floor(Math.max(a[0],b[0],c[0])-.5));x++){
     const px=x+.5,py=y+.5,wa=((b[0]-px)*(c[1]-py)-(b[1]-py)*(c[0]-px))/det,wb=((c[0]-px)*(a[1]-py)-(c[1]-py)*(a[0]-px))/det,w:V3=[wa,wb,1-wa-wb];
     if(Math.min(...w)<-1e-9)continue;
     const z=a[2]*w[0]+b[2]*w[1]+c[2]*w[2];if(z<=depth[y*size+x])continue;depth[y*size+x]=z;
     let n=unit(interp3(m.normals,ids,w,3));
     if(map&&m.tangents&&m.uvs){
      const tx=Math.min(map.width-1,Math.floor(interp(m.uvs,ids,w,0,2)*map.width)),ty=Math.min(map.height-1,Math.floor(interp(m.uvs,ids,w,1,2)*map.height));
      const t=[0,1,2].map(q=>map.rgba[4*(ty*map.width+tx)+q]/127.5-1),f=normalBasis(n,interp3(m.tangents,ids,w,4),interp(m.tangents,ids,w,3,4));
      n=unit(plus(plus(times(f[0],t[0]),times(f[1],t[1])),times(n,t[2])));
     }
     const lum=.16+.84*Math.max(0,dot(n,light)),tint=m.colors?interp3(m.colors,ids,w,3):[1,1,1];
     rgba.set([0,1,2].map(q=>srgbByte(base[q]*tint[q]*lum)),4*(y*width+k*size+x));
    }
  }
 });
 return {width,height:size,rgba};
}

/**
 * Build the plan at a coarse and a fine level, UV-unwrap the coarse mesh and ray-project the fine normals into a
 * tangent-space normal map. Materials stay the sculpt's palette slots (or tint COLOR_0), each with the normal map.
 */
export async function textureHeroSculpt(plan:HeroSculptPlan,request:SculptTextureRequest,codec:BakeCodec,options:{strict?:boolean}={}){
 if(!rec(request))return fail('$texture','Expected {high:{level}, low?, resolution?, padding?, hardEdges?, maxStretch?, maxDistance?, maxAngle?, maxMissPercent?}.');
 only(request,'$texture',['low','high','resolution','padding','hardEdges','maxStretch','maxDistance','maxAngle','maxMissPercent']);
 const low=request.low??{};
 if(!rec(low))return fail('$texture.low','Expected {level?, triangles?}.');
 only(low,'$texture.low',['level','triangles']);
 if(!rec(request.high))return fail('$texture.high','Expected {level}: a grid level finer than the low mesh, e.g. twice its level.');
 only(request.high,'$texture.high',['level']);
 const highLevel=whole(request.high.level,'$texture.high.level',12,96);
 const lowPlan:HeroSculptPlan={...plan,...(low.level!==undefined?{levels:[whole(low.level,'$texture.low.level',12,96)]}:{}),
  ...(low.triangles!==undefined?{maxTriangles:whole(low.triangles,'$texture.low.triangles',4,160000)}:{})};
 const coarse=await buildHeroSculptScene(lowPlan),lowReport=coarse.report;
 const chosen=lowReport.tries.find(t=>t.level===lowReport.level)!,decimated=chosen.extractedTriangles!==undefined;
 if(highLevel<lowReport.level||(highLevel===lowReport.level&&!decimated))
  return fail('$texture.high.level',`High level ${highLevel} ${highLevel===lowReport.level?'equals':'is coarser than'} the low level ${lowReport.level}`+
   (highLevel===lowReport.level?' and the low mesh is not decimated, so both meshes are identical and the normal map would be flat':'')+`. Use a level above ${lowReport.level}.`);
 const {decimate:_d,levels:_l,maxTriangles:_m,...rest}=plan;
 const fine=await buildHeroSculptScene({...rest,levels:[highLevel],maxTriangles:160000}),highReport=fine.report;
 if(highReport.triangles>highLimit)
  return fail('$texture.high.level',`High level ${highLevel} extracts ${highReport.triangles} triangles; projection reads at most ${highLimit}. Lower the high level.`);
 // Edges this short carry no shape at the low grid spacing.
 const {mesh:lowMesh,collapsed}=collapseNeedles(coarse.scene.meshes[0],coarse.step*.02),lowScene={...coarse.scene,meshes:[lowMesh]};
 const shipped=audit(lowMesh,coarse.scene.materials),{topology}=shipped;
 if(topology.boundaryEdges||topology.nonManifoldEdges||topology.degenerateTriangles||topology.components!==lowReport.topology.components)
  return fail('$texture.low','Needle cleanup changed the low topology: '+JSON.stringify(topology)+'. Choose another low level.');
 const maxDistance=request.maxDistance??+(coarse.step+(decimated?plan.decimate!.maxError:0)).toPrecision(4);
 const id=lowReport.id;
 const {prepared,texels,maskPixels,mask,report:projection}=await projectSceneNormals(fine.scene,lowScene,
  {pairs:[{target:id,sources:[id]}],maxDistance:maxDistance as number,
   ...(request.maxAngle!==undefined?{maxAngle:request.maxAngle}:{}),maxMissPercent:request.maxMissPercent??1,
   ...(request.resolution!==undefined?{resolution:request.resolution}:{}),...(request.padding!==undefined?{padding:request.padding}:{})},
  codec,{hardEdges:request.hardEdges,maxStretch:request.maxStretch},{scale:10/coarse.step,bruteForce:false});
 const pair=projection.pairs[0];
 if(!pair.hits)return fail('$texture.maxDistance',`Projection hit nothing within ${projection.maxDistance} m of the low surface, so the normal map would be flat. Raise maxDistance or maxAngle.`,'PROJECTION_MISS');
 // Measure the delivered detail on the encoded bytes of every hit texel.
 const normal=texels.maps.normal.rgba,cosTilt=Math.cos(tiltDegrees*Math.PI/180);
 let tilted=0,sum=0,max=0;
 for(let p=0;p<texels.owner.length;p++){
  if(texels.owner[p]!==1||maskPixels.rgba[p*4]!==70)continue;
  const v=[0,1,2].map(k=>normal[p*4+k]/127.5-1),z=v[2]/Math.hypot(...v),angle=Math.acos(Math.min(1,z))*180/Math.PI;
  if(z<cosTilt)tilted++;
  sum+=angle;max=Math.max(max,angle);
 }
 const png=encodeMap(codec,'normal',texels.maps.normal);
 const {scene}=prepared,image=scene.images.length;
 const meshes=texels.meshes.map((m,i)=>{
  const t=scene.meshes[i].triangleMaterials;
  return {...m,material:scene.meshes[i].material,...(t?{triangleMaterials:t}:{})};
 });
 const glb=makeGLB({...scene,meshes,materials:scene.materials.map(m=>({...m,normal:image})),images:[...scene.images,{name:'sculpt-normal',bytes:png}]});
 const box=bounds(Array.from({length:lowMesh.positions.length/3},(_,i):V3=>[lowMesh.positions[3*i],lowMesh.positions[3*i+1],lowMesh.positions[3*i+2]]));
 const uv=prepared.report,part=uv.parts[0],warnings:OutcomeWarning[]=[];
 const lowOnly=new Set(lowReport.brushes.filter(b=>b.status==='no-effect').map(b=>b.id));
 const normalOnlyBrushes=highReport.brushes.filter(b=>b.status==='visible'&&lowOnly.has(b.id)).map(b=>b.id);
 // A brush the fine level cannot see either reaches neither the mesh nor the map.
 warnings.push(...highReport.warnings.filter(w=>w.code==='SCULPT_NO_EFFECT').map(({code,path,message})=>({code,path,message})));
 warnings.push(...lowReport.warnings.filter(w=>w.code==='SCULPT_LEVEL_FALLBACK').map(({code,path,message})=>({code,path:'$plan.levels',message})));
 const metProjectionBudget=pair.missPercent<=projection.maxMissPercent;
 if(!metProjectionBudget)
  warnings.push({code:'PROJECTION_MISS',path:'$texture.maxDistance',message:`${+pair.missPercent.toFixed(2)}% of texels found no high surface within ${projection.maxDistance} m (limit ${projection.maxMissPercent}%). Missed texels stay flat. Raise maxDistance, or check the hit mask.`});
 // A sub-texel triangle inside a chart samples its neighbours' texels, which is right at that scale. Only one whose
 // nearest texel is not written at all (not even by gutter dilation) would render the flat default.
 const uvs=texels.meshes[0].uvs!,ix=texels.meshes[0].indices,size=uv.resolution;let unbaked=0;
 for(let j=0;j<ix.length;j+=3){
  const at=(k:number)=>Math.min(size-1,Math.max(0,Math.floor(size*(uvs[2*ix[j]+k]+uvs[2*ix[j+1]+k]+uvs[2*ix[j+2]+k])/3)));
  if(!texels.owner[at(1)*size+at(0)])unbaked++;
 }
 if(unbaked)
  warnings.push({code:'BAKE_SKIPPED_TRIANGLES',path:'$texture.resolution',message:unbaked+' triangles have no baked texel at or around them and render the flat default. Raise the resolution or the padding.'});
 const lowTriangles=lowMesh.indices.length/3;
 if(highReport.triangles<=lowTriangles)
  warnings.push({code:'SCULPT_TEXTURE_NO_DETAIL',path:'$texture.high.level',message:`The high mesh has ${highReport.triangles} triangles, no more than the low mesh's ${lowTriangles}. Raise high.level.`});
 if(tilted===0)
  warnings.push({code:'SCULPT_TEXTURE_FLAT',path:'$texture.high.level',message:`No hit texel tilts more than ${tiltDegrees}° from the low surface normal, so the map adds no visible detail. Raise high.level, lower the low level, or add finer brushes or relief.`});
 const errors:SculptTextureDiagnostic[]=options.strict?warnings.filter(w=>strictCodes.has(w.code)).map(w=>({...w,severity:'error' as const})):[];
 const report={...outcome({ok:!errors.length,checked:[...lowReport.checked,'uv-charts','texel-coverage','projection-coverage','normal-detail'],
   unchecked:[{area:'silhouette',reason:'A normal map changes shading only; the outline stays that of the low mesh.',enable:'Raise low.level or low.triangles for a finer outline.'}],
   warnings:warnings.filter(w=>!errors.some(e=>e.code===w.code&&e.path===w.path))}),
  ...(errors.length?{diagnostics:errors}:{}),
  name:lowReport.name,id,bounds:box,
  low:{...sculptFields(lowReport),bounds:box,positions:lowMesh.positions.length/3,triangles:lowTriangles,...shipped,collapsedNeedles:collapsed,decimated},
  high:{level:highReport.level,grid:highReport.grid,positions:highReport.positions,triangles:highReport.triangles},
  normalOnlyBrushes,
  uv:{resolution:uv.resolution,padding:uv.padding,charts:uv.chartCount,uvVertices:part.uvVertices,occupiedUV:uv.occupiedUV,maxStretch:part.maxStretch,texelsPerMeter:part.localTexelsPerMeter},
  projection:{maxDistance:projection.maxDistance,maxDistanceSource:request.maxDistance===undefined?'low-grid-spacing' as const:'request' as const,
   maxAngle:projection.maxAngle,maxMissPercent:projection.maxMissPercent,metProjectionBudget,
   hits:pair.hits,misses:pair.misses,missPercent:pair.missPercent,meanAbsDistance:pair.meanAbsDistance,maxAbsDistance:pair.maxAbsDistance},
  normalMap:{resolution:uv.resolution,interiorPixels:texels.coverage.interiorPixels,gutterPixels:texels.coverage.gutterPixels,subTexelTriangles:texels.skippedTriangles,unbakedTriangles:unbaked,
   tiltThresholdDegrees:tiltDegrees,tiltedPercent:100*tilted/pair.hits,meanTiltDegrees:sum/pair.hits,maxTiltDegrees:max,bytes:png.length},
  glbBytes:glb.length};
 const finalScene={...scene,meshes};
 const preview=codec.encode(previewPanels([{scene:fine.scene},{scene:finalScene},{scene:finalScene,map:texels.maps.normal}],box,320));
 return {glb,normal:png,mask,preview,report};
}
