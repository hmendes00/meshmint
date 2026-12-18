import {join} from 'node:path';
import {buildFile,delivered,check,glbTriangles,glbAnimations,nodeGeometry,sameGeometry} from '../../lib.mjs';
const linear=hex=>[1,3,5].map(i=>{const c=parseInt(hex.slice(i,i+2),16)/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;});
const close=(a,b,t=0.002)=>a&&b&&a.length>=3&&[0,1,2].every(k=>Math.abs(a[k]-b[k])<=t);
export async function grade(dir,start,{via}={}){
 const r=await delivered(dir,via,'out/guide-arm.json','out/guide-arm.glb');
 if(r.error)return [check('builds',false,r.error)];
 const base=await buildFile(join(start,'guide-arm.json'));
 const before=glbTriangles(base.asset.glb),after=glbTriangles(r.glb);
 const color=(g,node)=>{const ms=new Set(g.tris.filter(t=>t.node===node).map(t=>t.material));
  return ms.size===1?g.json.materials[[...ms][0]]?.pbrMetallicRoughness?.baseColorFactor:undefined;};
 const nodes=[...new Set(before.tris.map(t=>t.node))],ga=nodeGeometry(before.tris),gb=nodeGeometry(after.tris);
 const moved=nodes.filter(n=>!sameGeometry(ga.get(n),gb.get(n)));
 const extra=[...gb.keys()].filter(n=>!ga.has(n));
 const recolored=nodes.filter(n=>n!=='pad'&&!close(color(before,n),color(after,n),1e-6));
 const names=g=>JSON.stringify(g.json.nodes.map(n=>n.name).sort());
 const anim=JSON.stringify(glbAnimations(base.asset.glb))===JSON.stringify(glbAnimations(r.glb));
 return [
  check('builds',true),
  check('pad-is-copper',close(color(after,'pad'),linear('#b87333')),'pad base color '+JSON.stringify(color(after,'pad')?.slice(0,3).map(x=>+x.toFixed(4)))),
  check('other-colors-unchanged',!recolored.length,recolored.length?'Changed color: '+recolored.join(', '):undefined),
  check('geometry-unchanged',!moved.length&&!extra.length,moved.length||extra.length?'Changed: '+[...moved,...extra].join(', '):undefined),
  check('names-unchanged',names(before)===names(after)),
  check('animation-unchanged',anim),
 ];
}
