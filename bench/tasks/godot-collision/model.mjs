// The kiosk: four visible parts and the artist's two colliders (one right, one short and misnamed).
// Shared by the start file and the grader; never shown to the agent.
import {box,gltfDoc} from '../../none.mjs';
export const PARTS={Body:['Paint',[1.0,1.8,0.6],[0,0.9,0]],Counter:['Wood',[1.2,0.06,0.25],[0,1.0,0.425]],Roof:['Metal',[1.2,0.1,0.8],[0,1.85,0]],Sign:['Sign',[0.8,0.3,0.05],[0,2.05,0]]};
export const COLORS={Paint:'#3d7a4a',Wood:'#8b5a2b',Metal:'#5a6470',Sign:'#e8c547'};
/** A kiosk GLB with world-space visible parts {name: [material, tris]} and colliders {name: tris}, under root `Kiosk`. */
export function kiosk(visible,colliders){
 const d=gltfDoc(),mat=Object.fromEntries(Object.entries(COLORS).map(([n,c])=>[n,d.material(n,c)]));
 const kids=[...Object.entries(visible).map(([name,[m,tris]])=>d.node({name,mesh:d.mesh(name,[d.trisPrim(tris,mat[m],{normals:'flat'})])})),
  ...Object.entries(colliders).map(([name,tris])=>d.node({name,mesh:d.mesh(name,[d.trisPrim(tris,undefined,{normals:'flat'})])}))];
 return d.roots(d.node({name:'Kiosk',children:kids})).glb();
}
export const startVisible=()=>Object.fromEntries(Object.entries(PARTS).map(([n,[m,s,c]])=>[n,[m,box(s,c)]]));
// The roof collider is the body's width and depth, so the overhang and the counter and sign have none; `_colonly` is not a Godot suffix.
export const startKiosk=()=>kiosk(startVisible(),{'Body-colonly':box([1.0,1.8,0.6],[0,0.9,0]),'Roof_colonly':box([1.0,0.1,0.6],[0,1.85,0])});
