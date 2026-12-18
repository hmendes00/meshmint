import {join} from 'node:path';
import {buildFile,delivered,check,glbTriangles,boundsOf,cast} from '../../lib.mjs';
export async function grade(dir,start,{via}={}){
 const r=await delivered(dir,via,'out/cabinet.json','out/cabinet.glb');
 if(r.error)return [check('builds',false,r.error)];
 const tris=glbTriangles(r.glb).tris,base=glbTriangles((await buildFile(join(start,'cabinet.json'))).asset.glb).tris;
 // From behind, every ray inside the carcass outline must stop at the back, not inside the cabinet.
 const holes=[];
 for(let x=-0.34;x<=0.34+1e-9;x+=0.04)for(let y=0.06;y<=1.14+1e-9;y+=0.04){
  const h=cast(tris,[x,y,-2],[0,0,1]),z=-2+h.dist;
  if(!(z>=-0.27&&z<=-0.21))holes.push([+x.toFixed(2),+y.toFixed(2),Number.isFinite(z)?+z.toFixed(3):null]);
 }
 // From the front, every visible front surface must stay where it was. Rays that pass through
 // the slit between the doors may now reach a closed back, so only front-layer hits (Z >= 0.2) count.
 let changed=0,rays=0;
 const front=d=>Number.isFinite(d)&&2-d>=0.2;
 for(let x=-0.42;x<=0.42+1e-9;x+=0.02)for(let y=0.01;y<=1.24+1e-9;y+=0.02){
  rays++;const a=cast(base,[x,y,2],[0,0,-1]).dist,b=cast(tris,[x,y,2],[0,0,-1]).dist;
  if((front(a)||front(b))&&!(Math.abs(a-b)<1e-4))changed++;
 }
 const low=boundsOf(tris).min[1];
 return [
  check('builds',true),
  check('back-closed',!holes.length,holes.length?holes.length+' rays from behind miss the back, e.g. '+JSON.stringify(holes.slice(0,3)):undefined),
  check('front-unchanged',!changed,changed?changed+' of '+rays+' front rays changed':undefined),
  check('nothing-below-floor',low>=-0.001,'lowest point '+low.toFixed(3)),
 ];
}
