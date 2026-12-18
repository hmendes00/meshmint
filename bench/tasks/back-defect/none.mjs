// No-MeshMint variant: the cabinet as a GLB; the solutions move the back panel's node.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {writeJSON} from '../../lib.mjs';
import {startGlb,readGlb,writeGlb} from '../../none.mjs';
export const start=(dir,from)=>startGlb(join(from,'cabinet.json'),join(dir,'cabinet.glb'));
async function move(dir,at){
 const g=readGlb(await readFile(join(dir,'cabinet.glb')));
 if(at)g.json.nodes.find(n=>n.name==='back-panel').translation=at;
 await mkdir(join(dir,'out'),{recursive:true});await writeFile(join(dir,'out/cabinet.glb'),writeGlb(g));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
export const reference=dir=>move(dir,[0,0.6,-0.24]);
// Plausible miss: the panel is raised to the right height but pushed inside the cabinet.
export const broken=dir=>move(dir,[0,0.6,-0.1]);
export const unchanged=dir=>move(dir);
