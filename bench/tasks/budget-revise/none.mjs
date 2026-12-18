// No-MeshMint variant: the bridge as a GLB. The reference finds the longest deck the budget allows
// by counting triangles, stretches the long parts, clones post and support nodes and moves the sockets.
import {join} from 'node:path';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {writeJSON,glbTriangles,boundsOf} from '../../lib.mjs';
import {startGlb,readGlb,writeGlb} from '../../none.mjs';
export const start=(dir,from)=>startGlb(join(from,'bridge.json'),join(dir,'bridge.glb'));
// Columns needed for a run of `len` meters at most `pitch` apart, both ends included.
const count=(len,pitch)=>Math.ceil(len/pitch-1e-9)+1;
export async function reference(dir,{addSupports=true}={}){
 const bytes=await readFile(join(dir,'bridge.glb')),{tris}=glbTriangles(bytes),g=readGlb(bytes),N=g.json.nodes,node=n=>N.find(x=>x.name===n);
 const per=p=>tris.filter(t=>t.node.startsWith(p)).length,pair=per('posts/0/'),sup=per('supports/0/');
 const L0=boundsOf(tris.filter(t=>t.node==='deck')).size[0],posts=node('posts').children.length,sups=node('supports').children.length;
 const cost=L=>tris.length+(count(L-0.14,1)-posts)*pair+(count(L-0.3,1.5)-sups)*sup;
 let L=L0;while(cost(L+0.01)<=2500)L=+(L+0.01).toFixed(2);
 const clone=(i,k)=>{const n=structuredClone(N[i]);n.name=n.name.replace(/^(posts|supports)\/0/,'$1/'+k);if(n.children)n.children=n.children.map(c=>clone(c,k));return N.push(n)-1;};
 const spread=(parent,inset,n)=>{const p=node(parent);while(p.children.length<n)p.children.push(clone(p.children[0],p.children.length));
  p.translation[0]=-L/2+inset;p.children.forEach((c,k)=>N[c].translation[0]=k*(L-2*inset)/(n-1));};
 for(const p of ['posts','posts~railings-z'])spread(p,0.07,count(L-0.14,1));
 spread('supports',0.15,addSupports?count(L-0.3,1.5):sups);
 for(const n of ['deck','stringer','stringer~stringers-z','rail','rail~railings-z'])node(n).scale=[L/L0,1,1];
 node('end-west').translation[0]=-L/2;node('end-east').translation[0]=L/2;
 await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/bridge.glb'),writeGlb(g));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
// Plausible miss: the right length, but the five supports are only spread out, leaving gaps of almost 2 m.
export const broken=dir=>reference(dir,{addSupports:false});
export async function unchanged(dir){
 await mkdir(join(dir,'out'),{recursive:true});await copyFile(join(dir,'bridge.glb'),join(dir,'out/bridge.glb'));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
