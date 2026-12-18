import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {SDK,writeJSON} from '../../lib.mjs';
export async function solve(dir){
 // The recipe exported as is: one level, no collision, no import settings.
 await mkdir(join(dir,'out'),{recursive:true});
 const p=spawnSync(process.execPath,[join(SDK,'cli.mjs'),join(dir,'barrel.json'),join(dir,'out/godot')],{encoding:'utf8'});
 if(p.status)throw Error(p.stderr);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
