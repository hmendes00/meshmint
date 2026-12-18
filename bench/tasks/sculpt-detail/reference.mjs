// The scar is a thin carve stroke laid on the cheek surface. At the shipped grid (about 6 cm
// cells) it barely registers, so the plan also lists finer levels and decimates to the budget.
import {join} from 'node:path';
import {copyFile,mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {SDK,readJSON,writeJSON} from '../../lib.mjs';
export const SCAR={id:'scar',shape:'stroke',op:'carve',points:[[0.18,-0.02,0.319,0.018],[0.33,-0.25,0.223,0.018]],blend:0.004};
export async function solve(dir,fine={levels:[96,80,64],maxTriangles:20000,decimate:{maxError:0.003}}){
 const plan=await readJSON(join(dir,'idol.json'));
 plan.brushes.push(SCAR);Object.assign(plan,fine);
 await writeJSON(join(dir,'out/idol.json'),plan);
 await mkdir(join(dir,'work'),{recursive:true});
 const p=spawnSync(process.execPath,[join(SDK,'cli.mjs'),'hero-sculpt',join(dir,'out/idol.json'),join(dir,'work/idol')],{encoding:'utf8'});
 if(p.status)throw Error(p.stderr||p.stdout);
 await copyFile(join(dir,'work/idol/model.glb'),join(dir,'out/idol.glb'));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
