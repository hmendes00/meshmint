// The mailbox as it should ship (meters, Y up, origin at the footprint centre on the floor), and the
// broken export the agent starts from. Shared by the start file and the grader; never shown to the agent.
import {box,gltfDoc} from '../../none.mjs';
export const COLORS={Concrete:'#8a8a86',Wood:'#7a5230',Metal:'#4a6070',Red:'#c0392b'};
// [node, material, [[size, centre], ...]] in the authored frame: the post at X = Z = 0.
const PARTS=[
 ['Base','Concrete',[[[0.30,0.02,0.30],[0,0.01,0]]]],
 ['Post','Wood',[[[0.09,1.0,0.09],[0,0.52,0]]]],
 ['Box','Metal',[[[0.24,0.22,0.46],[0,1.13,0.05]]]],
 ['Flag','Red',[[[0.02,0.24,0.02],[0.13,1.13,0.2]],[[0.015,0.08,0.12],[0.13,1.21,0.14]]]],
];
// The footprint spans X -0.15..0.15 and Z -0.18..0.28, so its centre is (0, 0.05), not the post.
const CENTRE=[0,0,0.05];
/** World triangles of the shipped mailbox, each with its node and material name. */
export const shipped=()=>PARTS.flatMap(([node,material,boxes])=>boxes.flatMap(([s,c])=>box(s,c.map((x,k)=>x-CENTRE[k])).map(v=>({node,material,v}))));
/**
 * The artist's export: centimetres, the origin at a footprint corner, 4 cm above the floor, a run of
 * zero-area triangles left in the Box mesh, and no normals.
 */
export function brokenExport(){
 const d=gltfDoc(),mat=Object.fromEntries(Object.entries(COLORS).map(([n,c])=>[n,d.material(n,c)]));
 const corner=[-0.15,-0.04,-0.18],cm=p=>p.map((x,k)=>+((x-corner[k])*100).toFixed(4));
 const kids=PARTS.map(([name,material,boxes])=>{
  const at=cm(boxes[0][1]),tris=boxes.flatMap(([s,c])=>box(s.map(x=>x*100),cm(c).map((x,k)=>x-at[k])));
  if(name==='Box')for(let i=0;i<12;i++){const p=t=>[-11+2*t,10,-22];tris.push([p(i),p(i+0.5),p(i+1)]);}
  return d.node({name,mesh:d.mesh(name,[d.trisPrim(tris,mat[material])]),translation:at});
 });
 return d.roots(d.node({name:'Mailbox',children:kids})).glb();
}
