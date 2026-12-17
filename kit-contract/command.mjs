import {createHash} from 'node:crypto';
import {readFile,mkdir,mkdtemp,rename,rm,rmdir,writeFile,realpath,lstat,stat} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {auditMeshClearance,inspectStaticGeometry} from '../dist/mesh-clearance.js';

const format='meshmint.kit-contract.v1';
const hex=/^[0-9a-f]{64}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const keys=(x,k,p)=>{
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(y=>!k.includes(y)))throw Error(p+' supports '+k.join(', ')+'.');
 return x;
};
const finite=x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e6;
const vec=(x,p)=>{
 if(!Array.isArray(x)||x.length!==3||!x.every(finite))throw Error(p+' requires three finite coordinates.');
 return x;
};
const range=(x,p)=>{
 if(!Array.isArray(x)||x.length!==2||!x.every(finite)||x[0]>x[1])throw Error(p+' requires an ordered [min,max].');
 return x;
};
const tolerance=(x,p)=>{
 if(!finite(x)||x<0)throw Error(p+' requires a nonnegative tolerance.');
 return x;
};
const id=(x,p)=>{
 if(typeof x!=='string'||!/^[-_a-zA-Z0-9]{1,64}$/.test(x))throw Error(p+' requires a portable ID.');
 return x;
};
const within=(x,a)=>x>=a[0]&&x<=a[1];
const basis=[1,0,0,0,0,1,0,0,0,0,1,0];
const delta=(a,b)=>a.reduce((m,x,i)=>Math.max(m,Math.abs(x-b[i])),0);
async function local(root,rel){
 if(typeof rel!=='string'||isAbsolute(rel)||rel.split(/[\/]/).some(x=>!x||x==='.'||x==='..')||!rel.endsWith('.glb'))throw Error('Use a relative .glb path under the manifest directory.');
 const file=await realpath(join(root,rel)),diff=relative(root,file);
 if(isAbsolute(diff)||diff.startsWith('..'+sep)||diff==='..')throw Error('Asset escapes the manifest directory.');
 const info=await stat(file);
 if(!info.isFile()||info.size>48000000)throw Error('Asset must be a regular .glb file of at most 48 MB.');
 return readFile(file);
}
function parse(doc){
 keys(doc,['profile','assets'],'$kit');
 const p=keys(doc.profile,['triangles','width','height','depth','floor','centerX','maxDegenerate','markers','zones','keepTriangleCount','boundsTolerance','openingFit'],'$kit.profile');
 const limits={};
 for(const k of ['triangles','width','height','depth','floor','centerX'])if(p[k]!==undefined)limits[k]=range(p[k],k);
 if(!limits.triangles||!limits.triangles.every(Number.isSafeInteger)||limits.triangles[0]<1||limits.triangles[1]>300000)throw Error('Profile requires a valid triangle band within 1–300,000.');
 const maxDegenerate=p.maxDegenerate??0,bd=p.boundsTolerance;
 if(!Number.isSafeInteger(maxDegenerate)||maxDegenerate<0||p.keepTriangleCount!==undefined&&typeof p.keepTriangleCount!=='boolean')throw Error('Invalid topology tolerance.');
 if(bd!==undefined)tolerance(bd,'boundsTolerance');
 const names=new Set(),markers=(p.markers??[]).map((m,i)=>{
  const name='markers.'+i;keys(m,['id','at','tolerance','identityBasis'],name);
  id(m.id,name+'.id');vec(m.at,name+'.at');const tol=tolerance(m.tolerance??.001,name+'.tolerance');
  if(names.has(m.id)||m.identityBasis!==undefined&&typeof m.identityBasis!=='boolean')throw Error('Invalid or duplicate marker ID '+m.id+'.');
  names.add(m.id);return {...m,tolerance:tol};
 });
 if(!Array.isArray(p.zones)||p.zones.length===0)throw Error('Profile must declare the playable clearance zones.');
 let geometryFit,sourceZone;
 if(p.openingFit!==undefined){
  const f=keys(p.openingFit,['zone','axis','from','anchors','margin','taper'],'openingFit');
  const axis=['x','y','z'].indexOf(f.axis??'x');
  const [x0,x1]=range(f.from,'openingFit.from'),[a0,a1]=range(f.anchors,'openingFit.anchors');
  const margin=tolerance(f.margin??.015,'openingFit.margin');
  const zone=p.zones.find(z=>z?.id===f.zone);
  if(axis<0||!zone)throw Error('Opening fit needs a named target zone and an x/y/z axis.');
  const min=vec(zone.min,'openingFit target min'),max=vec(zone.max,'openingFit target max');
  const y0=min[axis]-margin,y1=max[axis]+margin;
  if(!(a0<x0&&x0<x1&&x1<a1&&a0<y0&&y0<y1&&y1<a1))throw Error('Old and new opening edges must lie strictly between the fixed anchors.');
  geometryFit={axis:f.axis??'x',map:[[a0,a0],[x0,y0],[x1,y1],[a1,a1]],...(f.taper!==undefined?{taper:f.taper}:{})};
  sourceZone={id:zone.id,min:min.map((v,k)=>k===axis?x0:v),max:max.map((v,k)=>k===axis?x1:v)};
 }
 if(!Array.isArray(doc.assets)||doc.assets.length<1||doc.assets.length>24)throw Error('Use 1–24 kit members.');
 const all=new Set();
 const assets=doc.assets.map((a,i)=>{
  const path='assets.'+i;keys(a,['id','file','baseline','expectedSha256','fit'],path);id(a.id,path+'.id');
  if(all.has(a.id))throw Error('Duplicate kit member '+a.id+'.');all.add(a.id);
  if(a.expectedSha256!==undefined&&!hex.test(a.expectedSha256))throw Error('Invalid pinned source hash for '+a.id+'.');
  if(geometryFit&&a.fit!==undefined)throw Error('Use either profile.openingFit or a member fit, not both.');
  if((geometryFit||a.fit!==undefined)&&a.baseline!==undefined)throw Error('A fit uses its own source as baseline; do not supply both.');
  if((p.keepTriangleCount||bd!==undefined)&&!geometryFit&&a.fit===undefined&&a.baseline===undefined)
   throw Error('A preserve profile needs a baseline for each externally authored member.');
  return a;
 });
 return {p,limits,maxDegenerate,bd,markers,assets,geometryFit,sourceZone};
}

export async function kitContract(settings,out){
 const config=resolve(settings),root=await realpath(dirname(config));
 const {p,limits,maxDegenerate,bd,markers,assets,geometryFit,sourceZone}=parse(JSON.parse(await readFile(config,'utf8')));
 const summaries=[],outputs=[];
 let stagedBytes=0;
 for(const a of assets){
  const issues=[];
  let record={id:a.id,issues};
  const issue=(code,path,detail)=>issues.push({code,path,detail});
  try{
   const source=await local(root,a.file),hash=sha(source);
   record.sourceSha256=hash;
   if(a.expectedSha256!==undefined&&hash!==a.expectedSha256)throw Error('Source bytes differ from the pinned SHA-256.');
   if(sourceZone){
    const checking=auditMeshClearance(source,{zones:[sourceZone]});
    if(!checking.ok){
     record.sourceClearance=checking;
     throw Error('The pinned base does not clear its declared source opening.');
    }
   }
   const fitPlan=geometryFit??a.fit;
   const before=fitPlan!==undefined?source:a.baseline!==undefined?await local(root,a.baseline):undefined;
   const {glb,report:fit}=fitPlan!==undefined?(await import('../dist/asset-fit.js')).fitStaticAsset(source,fitPlan):{glb:source};
   const actual=inspectStaticGeometry(glb),prior=before?inspectStaticGeometry(before):undefined;
   const {bounds,triangles,degenerateTriangles}=actual;
   record={...record,bounds,triangles,degenerateTriangles,sha256:sha(glb),...(fit?{fit}:{}),...(prior?{baselineSha256:sha(before)}:{})};
   const metrics={triangles,width:bounds.size[0],height:bounds.size[1],depth:bounds.size[2],floor:bounds.min[1],centerX:(bounds.min[0]+bounds.max[0])/2};
   for(const [k,r] of Object.entries(limits))if(!within(metrics[k],r))issue('LIMIT',k,metrics[k]+' not inside '+r.join('–')+'.');
   if(degenerateTriangles>maxDegenerate)issue('DEGENERATE','triangles',degenerateTriangles+' zero-area triangles.');
   if(prior&&p.keepTriangleCount&&prior.triangles!==triangles)issue('TOPOLOGY_COUNT','triangles','Triangle count changed from '+prior.triangles+'.');
   if(prior&&bd!==undefined&&Math.max(delta(prior.bounds.min,bounds.min),delta(prior.bounds.max,bounds.max))>bd)
    issue('FOOTPRINT','bounds','World bounds changed beyond '+bd+' m.');
   record.markers=markers.map(m=>{
    const f=actual.frames.filter(n=>n.name===m.id),old=prior?.frames.filter(n=>n.name===m.id);
    if(f.length!==1||old&&old.length!==1){issue('MARKER','markers.'+m.id,'Expected exactly one named node in every snapshot.');return {id:m.id,count:f.length};}
    const frame=f[0].world,at=frame.slice(12,15);
    if(delta(m.at,at)>m.tolerance)issue('MARKER_POSITION','markers.'+m.id,'Expected '+m.at.join(',')+' in world meters.');
    if(m.identityBasis&&delta(basis,frame.slice(0,12))>1e-5)issue('MARKER_ORIENTATION','markers.'+m.id,'Expected identity world basis.');
    if(old&&(delta(frame.slice(0,12),old[0].world.slice(0,12))>1e-5||delta(at,old[0].world.slice(12,15))>m.tolerance))
     issue('MARKER_MOVED','markers.'+m.id,'Compared to baseline, this connection node changed.');
    return {id:m.id,at};
   });
   record.clearance=auditMeshClearance(glb,{zones:p.zones});
   for(const z of record.clearance.zones)if(z.hitTriangles)issue('CLEARANCE','zones.'+z.id,z.hitTriangles+' visual triangles intersect.');
   if(issues.length===0&&out!==undefined){
    stagedBytes+=glb.byteLength;if(stagedBytes>192000000)throw Error('Limit staged output to 192 MB per kit release.');
    outputs.push({id:a.id,glb});
   }
  }catch(e){issue('ASSET','file',e instanceof Error?e.message:String(e));}
  summaries.push(record);
 }
 const ok=summaries.every(a=>a.issues.length===0),report={ok,format,...(geometryFit?{openingFit:geometryFit}:{}),assets:summaries};
 if(out===undefined||!ok)return report;
 const dest=resolve(out);
 try {await lstat(dest);throw Error('Use a new output directory.');}catch(e){if(e?.code!=='ENOENT')throw e;}
 const temp=await mkdtemp(join(dirname(dest),'.'+basename(dest)+'-'));
 try{
  for(const a of outputs)await writeFile(join(temp,a.id+'.glb'),a.glb,{flag:'wx'});
  await writeFile(join(temp,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  await mkdir(dest); // reserve the final name without replacing anyone else's directory
  try {await rename(temp,dest);}catch(e){await rmdir(dest).catch(()=>{});throw e;}
 }finally{await rm(temp,{recursive:true,force:true});}
 return {...report,output:out};
}
