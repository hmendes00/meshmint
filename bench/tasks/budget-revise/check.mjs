import {join} from 'node:path';
import {buildFile,delivered,check,glbTriangles,glbNodes,boundsOf,cast} from '../../lib.mjs';
// The longest deck that fits 2,500 triangles with this design: 9 post pairs and 7 supports at 8.14 m.
export const LONGEST=8.14;
const TOL=0.1,BUDGET=2500,DECK_TOP=1.2,DECK_BOTTOM=1.08;
/** Runs of x where a ray along -Z at height y hits something: posts or supports. */
function columns(tris,b,y){
 const runs=[];let open;
 for(let x=b.min[0]-0.01;x<=b.max[0]+0.01;x+=0.005){
  const hit=cast(tris,[x,y,5],[0,0,-1]).dist<10;
  if(hit&&!open)open=[x,x];else if(hit)open[1]=x;else if(open){runs.push(open);open=undefined;}
 }
 if(open)runs.push(open);
 return runs.map(([a,c])=>({from:a,to:c,center:(a+c)/2}));
}
const inWindow=(tris,c,pad,ymin,ymax)=>tris.filter(t=>t.v.every(v=>v[0]>=c.from-pad&&v[0]<=c.to+pad&&v[1]>=ymin&&v[1]<=ymax)).length;
// Socket nodes carry their kind and tag in MeshMint's extras; a GLB delivered without MeshMint keeps them as plain extras, as its start GLB has them.
function measure(glb,plain){
 const {tris}=glbTriangles(glb),b=boundsOf(tris),sup=columns(tris,b,0.5),posts=columns(tris,b,1.6);
 return {tris,b,sup,posts,
  supTris:sup.map(c=>inWindow(tris,c,0.03,-0.01,DECK_BOTTOM+0.005)),
  postTris:posts.map(c=>inWindow(tris,c,0.03,DECK_TOP-0.005,2.06)),
  sockets:glbNodes(glb).filter(n=>(plain?n.extras:n.extras?.meshmint)?.kind==='socket').map(n=>({...n,socket:plain?n.extras:n.extras.meshmint}))};
}
export async function grade(dir,start,{via}={}){
 const r=await delivered(dir,via,'out/bridge.json','out/bridge.glb');
 if(r.error)return [check('builds',false,r.error)];
 const m=measure(r.glb,via==='none'),s=measure((await buildFile(join(start,'bridge.json'))).asset.glb),{b}=m;
 const L=b.size[0],west=b.min[0],east=b.max[0],gaps=c=>c.slice(1).map((x,i)=>x.center-c[i].center);
 // Deck: level at the same height across its whole length.
 const off=[];
 for(let x=west+0.02;x<=east-0.02;x+=0.05)for(const z of [-0.5,0,0.5]){const h=cast(m.tris,[x,5,z],[0,-1,0]),y=5-h.dist;if(Math.abs(y-DECK_TOP)>0.001)off.push(x.toFixed(2));}
 const supGaps=gaps(m.sup),postGaps=gaps(m.posts);
 const supEnds=m.sup.length>1&&Math.abs(m.sup[0].center-(west+0.15))<=0.02&&Math.abs(m.sup.at(-1).center-(east-0.15))<=0.02;
 const postEnds=m.posts.length>1&&Math.abs(m.posts[0].center-(west+0.07))<=0.02&&Math.abs(m.posts.at(-1).center-(east-0.07))<=0.02;
 const grounded=m.sup.filter(c=>cast(m.tris,[c.center,0.01,5],[0,0,-1]).dist>=10||cast(m.tris,[c.center,DECK_BOTTOM-0.01,5],[0,0,-1]).dist>=10);
 // Same design: every support and post column has the start's triangle count; the cross-section is unchanged.
 // End columns also hold the end faces of the long parts, so they are compared with the start's end columns.
 const like=(a,o)=>a.length>=2&&a[0]===o[0]&&a.at(-1)===o.at(-1)&&a.slice(1,-1).every(n=>n===o[1]);
 const sameSup=like(m.supTris,s.supTris),samePost=like(m.postTris,s.postTris);
 const section=[1,2].every(k=>Math.abs(b.min[k]-s.b.min[k])<0.002&&Math.abs(b.max[k]-s.b.max[k])<0.002);
 const sock=id=>m.sockets.find(n=>n.name===id),base=id=>s.sockets.find(n=>n.name===id);
 const sockOk=['end-west','end-east'].every(id=>{const a=sock(id),o=base(id);return a&&o&&a.socket.tag===o.socket.tag&&
  Math.abs(a.position[0]-(id==='end-west'?west:east))<=0.005&&Math.abs(a.position[1]-DECK_TOP)<=0.005&&Math.abs(a.position[2])<=0.005&&
  a.rotation.every((q,k)=>Math.abs(q-o.rotation[k])<1e-4);});
 return [
  check('builds',true),
  check('budget',m.tris.length<=BUDGET,m.tris.length+' triangles'),
  check('supports',supEnds&&supGaps.every(g=>g<=1.5+0.005)&&!grounded.length,m.sup.length+' supports, gaps '+supGaps.map(g=>g.toFixed(2)).join(' ')+(supEnds?'':'; end supports not 0.15 m in from the deck ends')+(grounded.length?'; not ground to deck at x '+grounded.map(c=>c.center.toFixed(2)).join(', '):'')),
  check('railing-posts',postEnds&&postGaps.every(g=>g<=1.0+0.005),m.posts.length+' posts per side, gaps '+postGaps.map(g=>g.toFixed(2)).join(' ')+(postEnds?'':'; end posts not 0.07 m in from the deck ends')),
  check('same-design',sameSup&&samePost&&section,(sameSup?'':'support detail changed ('+m.supTris.join('/')+' triangles per support; now '+s.supTris.join('/')+'); ')+(samePost?'':'post detail changed ('+m.postTris.join('/')+' triangles per post pair; now '+s.postTris.join('/')+'); ')+(section?'':'cross-section changed')||undefined),
  check('deck-flat-grounded',!off.length&&Math.abs(b.min[1])<=0.001&&Math.abs(west+east)<=0.005,off.length?'deck not level at x '+[...new Set(off)].slice(0,5).join(', '):'min Y '+b.min[1].toFixed(4)+', center X '+((west+east)/2).toFixed(4)),
  check('sockets-at-ends',sockOk),
  check('as-long-as-allowed',L>=LONGEST-TOL,'deck '+L.toFixed(3)+' m; the budget allows '+LONGEST+' m'),
 ];
}
