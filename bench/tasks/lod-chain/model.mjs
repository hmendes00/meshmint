// The jug: a lathed body and a handle of straight segments along an arc. The hero, the artist's two bad
// levels and the reference levels are this model at different detail. Never shown to the agent.
import {lathe,box,gltfDoc} from '../../none.mjs';
export const COLORS={Glaze:'#2f6f8f',Clay:'#b8875a'};
export const PROFILE=[[0,0],[0.09,0],[0.11,0.03],[0.12,0.1],[0.115,0.16],[0.09,0.21],[0.06,0.24],[0.06,0.27],[0.07,0.28],[0,0.28]];
/** The handle: `segments` square beams 2 cm thick along an arc around (0.10, 0.15), from -70° to 70°. */
export function handle(segments){
 const tris=[],at=a=>[0.10+0.075*Math.cos(a*Math.PI/180),0.15+0.075*Math.sin(a*Math.PI/180)];
 for(let i=0;i<segments;i++){
  const [p,q]=[at(-70+140*i/segments),at(-70+140*(i+1)/segments)],len=Math.hypot(q[0]-p[0],q[1]-p[1])+0.02,t=Math.atan2(q[1]-p[1],q[0]-p[0]);
  const c=Math.cos(t),s=Math.sin(t),m=[(p[0]+q[0])/2,(p[1]+q[1])/2];
  for(const tri of box([len,0.02,0.02]))tris.push(tri.map(([x,y,z])=>[m[0]+c*x-s*y,m[1]+s*x+c*y,z]));
 }
 return tris;
}
/** A jug GLB: root `Jug` with `Body` (Glaze) and, when `segments` is given, `Handle` (Clay). */
export function jug(sides,segments){
 const d=gltfDoc(),glaze=d.material('Glaze',COLORS.Glaze),clay=d.material('Clay',COLORS.Clay);
 const kids=[d.node({name:'Body',mesh:d.mesh('Body',[d.trisPrim(lathe(PROFILE,sides),glaze,{normals:'flat'})])})];
 if(segments)kids.push(d.node({name:'Handle',mesh:d.mesh('Handle',[d.trisPrim(handle(segments),clay,{normals:'flat'})])}));
 return d.roots(d.node({name:'Jug',children:kids})).glb();
}
export const HERO=[32,12];
