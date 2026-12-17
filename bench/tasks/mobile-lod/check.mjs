import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {buildFile,check,glbTriangles,boundsOf,silhouette,iou} from '../../lib.mjs';
const views=[0,22.5,45,67.5,90,112.5,135,157.5];
export async function grade(dir,start){
 let lod;
 try{lod=glbTriangles(await readFile(join(dir,'out/lantern-lod.glb'))).tris;}catch(e){return [check('reads',false,e.message)];}
 const base=glbTriangles((await buildFile(join(start,'lantern.json'))).asset.glb).tris;
 const a=boundsOf(base),b=boundsOf(lod),R=Math.max(...a.size)/2+0.1,cy=(a.min[1]+a.max[1])/2,frame=[-R,cy-R,R,cy+R];
 // Same height and ground contact, same center, never larger. Narrower is judged by the silhouette.
 const center=k=>(b.min[k]+b.max[k])/2-(a.min[k]+a.max[k])/2;
 const off=[
  ...(Math.abs(b.min[1]-a.min[1])>0.02*a.size[1]||Math.abs(b.max[1]-a.max[1])>0.02*a.size[1]?['height']:[]),
  ...[0,2].filter(k=>Math.abs(center(k))>0.02).map(k=>'XYZ'[k]+' center'),
  ...[0,2].filter(k=>b.size[k]>a.size[k]*1.02).map(k=>'XYZ'[k]+' larger')];
 const scores=views.map(v=>iou(silhouette(base,'z',frame,96,v),silhouette(lod,'z',frame,96,v)));
 const worst=Math.min(...scores),at=views[scores.indexOf(worst)];
 return [
  check('reads',true),
  check('triangle-budget',lod.length<=300,lod.length+' triangles'),
  check('size-and-placement',!off.length,off.length?'Placement differs: '+off.join(', '):undefined),
  check('silhouette-all-sides',worst>=0.88,'worst overlap '+worst.toFixed(3)+' at '+at+' degrees'),
 ];
}
