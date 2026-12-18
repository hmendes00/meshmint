import {join} from 'node:path';
import {copyFile,mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {SDK,readJSON,writeJSON} from '../../lib.mjs';
export async function solve(dir){
 await writeJSON(join(dir,'out/idol.json'),await readJSON(join(dir,'idol.json')));
 await mkdir(join(dir,'work'),{recursive:true});
 const p=spawnSync(process.execPath,[join(SDK,'cli.mjs'),'hero-sculpt',join(dir,'idol.json'),join(dir,'work/idol')],{encoding:'utf8'});
 if(p.status)throw Error(p.stderr||p.stdout);
 await copyFile(join(dir,'work/idol/model.glb'),join(dir,'out/idol.glb'));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
