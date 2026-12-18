// lod-chain: three delivered files against the grader's own build of the hero.
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {check,glbTriangles,boundsOf,silhouette,iou} from '../../lib.mjs';
import {linear} from '../../none.mjs';
import {jug,HERO,COLORS} from './model.mjs';
const FRAME=[-0.2,-0.02,0.2,0.32],YAWS=[0,45,90,135,180,225,270,315],BUDGET=[Infinity,340,170],MIN_IOU=[0.995,0.9,0.85],PX=[96,64,48];
// Front-view pixels right of the body's widest point (X > 0.13 m) are the handle.
const handlePixels=(tris,px)=>{const m=silhouette(tris,'z',FRAME,px);let n=0;for(let y=0;y<px;y++)for(let x=0;x<px;x++)if(m[y*px+x]&&FRAME[0]+(x+.5)/px*(FRAME[2]-FRAME[0])>0.13)n++;return n;};
export async function grade(dir){
 const hero=glbTriangles(jug(...HERO)).tris,levels=[];
 for(const n of [0,1,2]){try{levels.push(glbTriangles(await readFile(join(dir,'out/jug_LOD'+n+'.glb'))));}catch(e){return [check('files',false,'out/jug_LOD'+n+'.glb: '+e.message)];}}
 const counts=levels.map(l=>l.tris.length),hb=boundsOf(hero),out=[check('files',true)];
 out.push(check('lod0-unchanged',counts[0]===hero.length&&YAWS.every(t=>iou(silhouette(hero,'z',FRAME,96,t),silhouette(levels[0].tris,'z',FRAME,96,t))>=MIN_IOU[0]),
  'LOD0 has '+counts[0]+' triangles (hero '+hero.length+')'));
 out.push(check('budgets',counts[1]<counts[0]&&counts[2]<counts[1]&&counts.every((c,i)=>c<=BUDGET[i]),'triangles '+counts.join(' > ')+' (budgets 340, 170)'));
 const worst=[1,2].map(n=>Math.min(...YAWS.map(t=>iou(silhouette(hero,'z',FRAME,PX[n],t),silhouette(levels[n].tris,'z',FRAME,PX[n],t)))));
 out.push(check('silhouettes',worst.every((w,i)=>w>=MIN_IOU[i+1]),'worst IoU LOD1 '+worst[0].toFixed(3)+' (min 0.9), LOD2 '+worst[1].toFixed(3)+' (min 0.85)'));
 const h0=handlePixels(hero,96),hs=[1,2].map(n=>handlePixels(levels[n].tris,96)/h0);
 out.push(check('handle',hs.every(h=>h>=0.6),'handle pixels kept: LOD1 '+(100*hs[0]).toFixed(0)+'%, LOD2 '+(100*hs[1]).toFixed(0)+'% (min 60%)'));
 const off=levels.map(l=>{const b=boundsOf(l.tris);return Math.max(...[0,1,2].flatMap(k=>[Math.abs(b.min[k]-hb.min[k]),Math.abs(b.max[k]-hb.max[k])]));});
 out.push(check('placement',off.every(x=>x<=0.01),'largest bounds offset per level: '+off.map(x=>x.toFixed(3)).join(', ')+' m'));
 const bad=[];
 levels.forEach((l,n)=>{
  const used=new Set(l.tris.map(t=>t.material)),names=[...used].map(i=>l.json.materials?.[i]);
  for(const [name,hex] of Object.entries(COLORS)){const m=names.find(x=>x?.name===name),c=m?.pbrMetallicRoughness?.baseColorFactor;
   if(!m)bad.push('LOD'+n+' does not use '+name);else if(linear(hex).some((x,k)=>Math.abs(x-(c?.[k]??1))>0.002))bad.push('LOD'+n+' '+name+' colour changed');}
  if(names.some(x=>!COLORS[x?.name]))bad.push('LOD'+n+' uses other materials');
 });
 out.push(check('materials',!bad.length,bad.join('; ')||undefined));
 return out;
}
