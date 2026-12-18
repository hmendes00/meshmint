// godot-collision: Godot's import rules applied to the delivered file, against the grader's own build of the kiosk.
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {check,glbTriangles,glbNodes,boundsOf} from '../../lib.mjs';
import {linear} from '../../none.mjs';
import {startVisible,COLORS} from './model.mjs';
// Godot's importer reads a hint after '-', '_' or '$', in any case, ignoring trailing digits and '_'.
const COLLIDER=/[-_$](conv)?colonly[\d_]*$/i,HINT=/[-_$](col|convcol|rigid|navmesh|noimp|vehicle|wheel)[\d_]*$/i;
const key=v=>v.map(p=>p.map(x=>x.toFixed(4)).join(',')).sort().join(';');
export async function grade(dir){
 let bytes,json,tris,nodes;
 try{bytes=await readFile(join(dir,'out/kiosk.glb'));({json,tris}=glbTriangles(bytes));nodes=glbNodes(bytes);}catch(e){return [check('reads',false,e.message)];}
 const want=startVisible(),vis={},col={};
 for(const t of tris){const g=COLLIDER.test(t.node)?col:vis;(g[t.node]??=[]).push(t);}
 // Visible: exactly the four parts, with the same world triangles and materials.
 const bad=[];
 for(const n of Object.keys(vis))if(!want[n])bad.push(n+' is drawn but is not a kiosk part');
 for(const [n,[m,w]] of Object.entries(want)){
  const got=vis[n];if(!got){bad.push(n+' missing');continue;}
  if(got.map(t=>key(t.v)).sort().join('|')!==w.map(key).sort().join('|'))bad.push(n+' geometry changed');
  const mats=new Set(got.map(t=>json.materials?.[t.material]));
  if(mats.size!==1||[...mats][0]?.name!==m||linear(COLORS[m]).some((x,k)=>Math.abs(x-([...mats][0]?.pbrMetallicRoughness?.baseColorFactor?.[k]??1))>0.002))bad.push(n+' material changed');
 }
 const odd=nodes.map(n=>n.name??'').filter(n=>/[.:@/"%]/.test(n)||HINT.test(n));
 // Colliders: axis-aligned boxes (every vertex on a bounding-box corner).
 const boxes=Object.entries(col).map(([n,t])=>({n,...boundsOf(t)})),notBox=[];
 for(const b of boxes)if(col[b.n].some(t=>t.v.some(p=>p.some((x,k)=>Math.abs(x-b.min[k])>1e-4&&Math.abs(x-b.max[k])>1e-4)))||b.size.some(s=>s<1e-3))notBox.push(b.n);
 const inside=p=>boxes.some(b=>p.every((x,k)=>x>=b.min[k]-0.01&&x<=b.max[k]+0.01));
 const outside=[];for(const [n,[,w]] of Object.entries(want)){const c=new Set(w.flat().filter(p=>!inside(p)).map(p=>p.join())).size;if(c)outside.push(n+' ('+c+' vertices)');}
 const vol=boxes.reduce((s,b)=>s+b.size[0]*b.size[1]*b.size[2],0),parts=Object.values(want).reduce((s,[,w])=>{const b=boundsOf(w.map(v=>({v})));return s+b.size[0]*b.size[1]*b.size[2];},0);
 const low=Math.min(...boxes.map(b=>b.min[1]));
 return [
  check('reads',true),
  check('visible-unchanged',!bad.length,bad.join('; ')||undefined),
  check('godot-names',!odd.length,odd.length?'names Godot rewrites or reads as import hints: '+odd.join(', '):undefined),
  check('box-colliders',boxes.length>0&&!notBox.length,boxes.length?notBox.length?'not axis-aligned boxes: '+notBox.join(', '):boxes.length+' -colonly boxes':'no -colonly node'),
  check('coverage',boxes.length>0&&!outside.length,outside.length?'outside every collider: '+outside.join(', '):undefined),
  check('above-floor',boxes.length>0&&low>=-0.01,'lowest collider point '+(boxes.length?low.toFixed(3):'none')),
  check('tight',boxes.length>0&&vol<=1.3*parts,'collider volume '+vol.toFixed(3)+' m³, parts '+parts.toFixed(3)+' m³ (max 130%)'),
 ];
}
