// No-MeshMint variant: the wall as a GLB; the solutions edit node transforms and collider extras.
import {join} from 'node:path';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {writeJSON} from '../../lib.mjs';
import {startGlb,readGlb,writeGlb} from '../../none.mjs';
export const start=(dir,from)=>startGlb(join(from,'wall.json'),join(dir,'wall.glb'));
async function edit(dir,trim){
 const g=readGlb(await readFile(join(dir,'wall.glb'))),node=name=>g.json.nodes.find(n=>n.name===name);
 // Pillars and their colliders narrow from 0.75 m to 0.48 m and move out; lintel and its collider widen to 1.44 m.
 for(const [name,x] of [['pillar-left',-0.96],['pillar-right',0.96],['col-left',-0.96],['col-right',0.96]]){
  const n=node(name);n.translation[0]=x;if(n.mesh!==undefined)n.scale=[0.48/0.75,1,1];else n.extras.size[0]=0.48;}
 node('lintel').scale=[1.6,1,1];node('col-lintel').extras.size[0]=1.44;
 if(trim){node('jamb-left').translation[0]=-0.69;node('jamb-right').translation[0]=0.69;node('head').scale=[1.6,1,1];}
 await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/wall.glb'),writeGlb(g));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
export const reference=dir=>edit(dir,true);
// Plausible miss: the walls and colliders move, the door frame trim stays in the opening.
export const broken=dir=>edit(dir,false);
export async function unchanged(dir){
 await mkdir(join(dir,'out'),{recursive:true});await copyFile(join(dir,'wall.glb'),join(dir,'out/wall.glb'));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
