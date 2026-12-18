import {join} from 'node:path';
import {buildFile,delivered,check,glbTriangles,glbNodes,boundsOf,boxBounds,cast} from '../../lib.mjs';
const zone={min:[-0.65,0.02,-0.5],max:[0.65,2.0,0.5]};
const inside=(p,b,pad=0)=>p.every((x,k)=>x>=b.min[k]-pad&&x<=b.max[k]+pad);
export async function grade(dir,start,{via}={}){
 const r=await delivered(dir,via,'out/wall.json','out/wall.glb');
 if(r.error)return [check('builds',false,r.error)];
 const base=await buildFile(join(start,'wall.json'));
 const {tris}=glbTriangles(r.glb),b=boundsOf(tris);
 // Colliders and sockets: the build report, or in a GLB delivered without MeshMint the empty nodes whose
 // extras describe them, as the start GLB has them.
 const nodes=via==='none'?glbNodes(r.glb):[],rep=via==='none'?{
  colliders:nodes.filter(n=>n.extras?.kind==='collider'&&n.extras.shape==='box').map(n=>({id:n.name,bounds:boxBounds(n.matrix,n.extras.size)})),
  sockets:nodes.filter(n=>n.extras?.kind==='socket').map(n=>({id:n.name,tag:n.extras.tag,position:n.position}))}:r.asset.report;
 // Art: no triangle inside the walk-through box; a box fully enclosed by art fails too.
 const blocked=[];
 for(let x=zone.min[0];x<=zone.max[0]+1e-9;x+=0.05)for(let y=zone.min[1];y<=zone.max[1]+1e-9;y+=0.05){
  const h=cast(tris,[x,y,2],[0,0,-1]);if(h.dist<4)blocked.push(h.node);
 }
 const solid=[];
 for(let x=-1.175;x<=1.175;x+=0.05)for(let y=0.025;y<=2.6;y+=0.05){
  if(inside([x,y,0],zone))continue;
  if(cast(tris,[x,y,2],[0,0,-1]).dist<4)solid.push([x,y,0]);
 }
 const cols=rep.colliders.map(c=>c.bounds),covered=solid.filter(p=>cols.some(c=>inside(p,c,0.01)));
 const intruding=rep.colliders.filter(c=>c.bounds.min[0]<zone.max[0]&&c.bounds.max[0]>zone.min[0]&&c.bounds.min[1]<zone.max[1]&&c.bounds.max[1]>zone.min[1]).map(c=>c.id);
 const sock=s=>JSON.stringify(s.map(x=>[x.id,x.tag,...x.position.map(v=>+v.toFixed(4))]).sort());
 return [
  check('builds',true),
  check('opening-clear',!blocked.length,blocked.length?'Art crosses the 1.3 m x 2.0 m opening: '+[...new Set(blocked)].join(', '):undefined),
  check('module-size',Math.abs(b.size[0]-2.4)<0.005&&Math.abs(b.size[1]-2.6)<0.005,'size '+b.size.map(v=>v.toFixed(3)).join(' x ')),
  check('sockets-unchanged',sock(rep.sockets)===sock(base.asset.report.sockets)),
  check('colliders-leave-opening',!intruding.length,intruding.length?'Colliders in the opening: '+intruding.join(', '):undefined),
  check('colliders-cover-wall',solid.length&&covered.length/solid.length>=0.9,'covered '+(covered.length/Math.max(1,solid.length)).toFixed(3)+' of wall samples'),
 ];
}
