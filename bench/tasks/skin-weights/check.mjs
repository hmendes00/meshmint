// skin-weights: weights by joint name per rest-pose vertex, against the rig as intended; everything else against the start.
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {check,glbParse,glbAnimations} from '../../lib.mjs';
import {tail,intended,JOINTS} from './model.mjs';
const key=(P,i)=>[0,1,2].map(k=>P[i*3+k].toFixed(4)).join(',');
function skin(bytes){
 const {json,read}=glbParse(bytes),out={verts:new Map(),ibm:{},nodes:{}};
 for(const n of json.nodes)out.nodes[n.name]=JSON.stringify([n.translation??[0,0,0],n.rotation??[0,0,0,1],n.scale??[1,1,1],n.matrix??null]);
 const skinned=json.nodes.filter(n=>n.skin!==undefined&&n.mesh!==undefined);out.skinned=skinned.length;
 for(const n of skinned){
  const s=json.skins[n.skin],names=s.joints.map(j=>json.nodes[j].name),M=s.inverseBindMatrices===undefined?[]:read(s.inverseBindMatrices);
  names.forEach((nm,i)=>out.ibm[nm]=M.slice(i*16,i*16+16));
  for(const p of json.meshes[n.mesh].primitives){
   const P=read(p.attributes.POSITION),N=p.attributes.NORMAL===undefined?[]:read(p.attributes.NORMAL),sets=[0,1].filter(k=>p.attributes['WEIGHTS_'+k]!==undefined);
   const J=sets.map(k=>read(p.attributes['JOINTS_'+k])),W=sets.map(k=>read(p.attributes['WEIGHTS_'+k]));
   for(let i=0;i<P.length/3;i++){const w={};sets.forEach((_,s)=>{for(let k=0;k<4;k++){const v=W[s][i*4+k];if(v)w[names[J[s][i*4+k]]]=(w[names[J[s][i*4+k]]]??0)+v;}});
    out.verts.set(key(P,i),{w,n:N.slice(i*3,i*3+3),y:P[i*3+1]});}
  }
 }
 return out;
}
export async function grade(dir){
 let got;try{got=skin(await readFile(join(dir,'out/tail.glb')));}catch(e){return [check('reads',false,e.message)];}
 const ref=tail(true),want=skin(ref);
 const sums=[...got.verts.values()].map(v=>Object.values(v.w).reduce((a,b)=>a+b,0));
 const off=sums.filter(s=>Math.abs(s-1)>0.001).length,zero=sums.filter(s=>s<=1e-6).length;
 const wrong=[];for(const [k,v] of got.verts){const t=intended(v.y);if(JOINTS.some(j=>Math.abs((v.w[j]??0)-(t[j]??0))>0.01))wrong.push(k);}
 const lost=[...want.verts.keys()].filter(k=>!got.verts.has(k)).length,moved=[...want.verts].filter(([k,v])=>got.verts.has(k)&&v.n.some((x,i)=>Math.abs(x-got.verts.get(k).n[i])>1e-3)).length;
 const rig=JOINTS.filter(j=>!got.ibm[j]||want.ibm[j].some((x,i)=>Math.abs(x-got.ibm[j][i])>1e-5)||got.nodes[j]!==want.nodes[j]);
 let anim;try{const a=glbAnimations(await readFile(join(dir,'out/tail.glb'))).Sway,b=glbAnimations(ref).Sway;
  anim=a&&Object.keys(b).every(c=>a[c]&&['times','values'].every(f=>a[c][f].length===b[c][f].length&&a[c][f].every((x,i)=>Math.abs(x-b[c][f][i])<1e-5)));}catch{anim=false;}
 return [
  check('reads',got.skinned===1,got.skinned===1?undefined:got.skinned+' skinned mesh nodes'),
  check('weights-sum-to-1',!off,off+' of '+sums.length+' vertices do not sum to 1'),
  check('no-unweighted',!zero,zero+' vertices without weight'),
  check('weights-right',!wrong.length,wrong.length?wrong.length+' vertices off the rig (proportions kept, unweighted ones from the nearest weighted vertex), e.g. at '+wrong[0]:undefined),
  check('rest-pose-kept',!lost&&!moved&&got.verts.size===want.verts.size,lost+' vertices moved, '+moved+' normals changed, '+got.verts.size+' vertices (was '+want.verts.size+')'),
  check('rig-kept',!rig.length,rig.length?'joints changed (transform or bind matrix): '+rig.join(', '):undefined),
  check('clip-kept',!!anim,anim?undefined:'Sway clip missing or changed'),
 ];
}
