// skin-weights: the solutions rewrite WEIGHTS_0 (and JOINTS_0) in place in the binary chunk; nothing else is touched.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {writeJSON,glbParse} from '../../lib.mjs';
import {readGlb,writeGlb} from '../../none.mjs';
import {tail} from './model.mjs';
export const start=dir=>writeFile(join(dir,'tail.glb'),tail(true));
async function fix(dir,unweighted){
 const bytes=await readFile(join(dir,'tail.glb')),g=readGlb(bytes),{json,read}=glbParse(bytes);
 if(unweighted){
  const at=a=>{const x=json.accessors[a];return (json.bufferViews[x.bufferView].byteOffset??0)+(x.byteOffset??0);};
  for(const p of json.meshes.flatMap(m=>m.primitives)){
   const P=read(p.attributes.POSITION),J=read(p.attributes.JOINTS_0),W=read(p.attributes.WEIGHTS_0),n=P.length/3,sum=i=>W[i*4]+W[i*4+1]+W[i*4+2]+W[i*4+3];
   const ok=[...Array(n).keys()].filter(i=>sum(i)>1e-6);
   for(let i=0;i<n;i++){
    if(sum(i)>1e-6){const s=sum(i);for(let k=0;k<4;k++)W[i*4+k]/=s;continue;}
    const src=unweighted(P,ok,i);for(let k=0;k<4;k++){J[i*4+k]=J[src*4+k];W[i*4+k]=W[src*4+k]/sum(src);}
   }
   W.forEach((w,k)=>g.bin.writeFloatLE(w,at(p.attributes.WEIGHTS_0)+k*4));J.forEach((j,k)=>g.bin.writeUInt16LE(j,at(p.attributes.JOINTS_0)+k*2));
  }
 }
 await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/tail.glb'),writeGlb(g));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
const nearest=(P,ok,i)=>ok.reduce((b,j)=>{const d=Math.hypot(P[j*3]-P[i*3],P[j*3+1]-P[i*3+1],P[j*3+2]-P[i*3+2]);return d<b[1]?[j,d]:b;},[-1,Infinity])[0];
export const reference=dir=>fix(dir,nearest);
// Plausible miss: the sums are normalized, but unweighted vertices fall back to the first joint (the root), so the tip stays behind when the tail sways.
export const broken=dir=>fix(dir,(P,ok)=>ok.find(j=>P[j*3+1]===0));
export const unchanged=dir=>fix(dir);
