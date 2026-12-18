import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {check,readJSON,glbTriangles,spriteView,buildSculpt} from '../../lib.mjs';
const A=[0.18,-0.02],B=[0.33,-0.25],DEPTH=0.012,REACH=0.05,TOL=0.02,KEEP=0.97,BUDGET=20000;
// Front depth maps at 1 cm per pixel over the whole head.
const VIEW={width:120,height:140,yaw:0,elevation:0,ppm:100,pivot:[60,70]};
const pixel=(x,y)=>Math.floor(VIEW.pivot[1]-y*VIEW.ppm)*VIEW.width+Math.floor(x*VIEW.ppm+VIEW.pivot[0]);
const fromLine=(x,y)=>{const ab=[B[0]-A[0],B[1]-A[1]],s=Math.max(0,Math.min(1,((x-A[0])*ab[0]+(y-A[1])*ab[1])/(ab[0]**2+ab[1]**2)));return Math.hypot(x-A[0]-ab[0]*s,y-A[1]-ab[1]*s);};
export async function grade(dir,start){
 let plan,tris;
 try{plan=await readJSON(join(dir,'out/idol.json'));tris=glbTriangles(await readFile(join(dir,'out/idol.glb'))).tris;}
 catch(e){return [check('reads',false,e.message)];}
 const base=await readJSON(join(start,'idol.json'));
 const byId=new Map((plan.brushes??[]).map(b=>[b.id,JSON.stringify(b)]));
 const lost=base.brushes.filter(b=>byId.get(b.id)!==JSON.stringify(b)).map(b=>b.id);
 const finishKept=JSON.stringify(plan.finish)===JSON.stringify(base.finish);
 // The design: the start plan extracted on a fine grid in a tight box (about 1.1 cm cells).
 const design=spriteView(glbTriangles(await buildSculpt(base,{bounds:{min:[-0.6,-0.7,-0.45],max:[0.6,0.7,0.62]},levels:[96],maxTriangles:160000,decimate:undefined})).tris,VIEW);
 const got=spriteView(tris,VIEW);
 const depths=[];for(let i=1;i<20;i++){const s=i/20,k=pixel(A[0]+(B[0]-A[0])*s,A[1]+(B[1]-A[1])*s);depths.push(got.mask[k]?design.depth[k]-got.depth[k]:0);}
 const deep=depths.filter(d=>d>=DEPTH).length;
 let n=0,off=0;
 for(let py=0;py<VIEW.height;py++)for(let px=0;px<VIEW.width;px++){
  const x=(px+0.5-VIEW.pivot[0])/VIEW.ppm,y=(VIEW.pivot[1]-py-0.5)/VIEW.ppm,k=py*VIEW.width+px;
  // The face: pixels whose 3x3 neighbourhood is all covered by the design (outline edges excluded).
  let face=px>0&&py>0&&px<VIEW.width-1&&py<VIEW.height-1;
  for(let dy=-1;face&&dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(!design.mask[k+dy*VIEW.width+dx])face=false;
  if(!face||fromLine(x,y)<REACH)continue;
  n++;if(!(design.mask[k]&&got.mask[k]&&Math.abs(design.depth[k]-got.depth[k])<=TOL))off++;
 }
 return [
  check('reads',true),
  check('brushes-kept',!lost.length&&finishKept,lost.length?'Changed or missing brushes: '+lost.join(', '):finishKept?undefined:'finish changed'),
  check('budget',tris.length<=BUDGET,tris.length+' triangles'),
  check('scar-depth',deep>=depths.length-2,'depth along the scar (cm): '+depths.map(d=>(d*100).toFixed(1)).join(' ')),
  check('rest-as-designed',n&&(n-off)/n>=KEEP,((n-off)/Math.max(1,n)*100).toFixed(1)+'% of the face away from the scar within 2 cm of the design'),
 ];
}
