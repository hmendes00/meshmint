import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {SDK,readJSON,writeJSON} from '../../lib.mjs';
export const LEVELS=[
 {ratio:0.6,maxError:0.01,sides:12,distance:8},
 {ratio:0.12,maxError:0.03,sides:8,drop:['rope-loop','tap-handle','lid-handle','hoop-*','lid'],distance:20}];
export async function solve(dir,{levels=LEVELS,collider={id:'barrel-collider',collider:{box:[0.76,0.97,0.76]},at:[0,0.485,0]}}={}){
 const r=await readJSON(join(dir,'barrel.json'));r.parts.push(collider);
 await mkdir(join(dir,'work'),{recursive:true});await mkdir(join(dir,'out'),{recursive:true});
 await writeJSON(join(dir,'work/barrel.json'),r);await writeJSON(join(dir,'work/lod.json'),{levels});
 const p=spawnSync(process.execPath,[join(SDK,'cli.mjs'),'lod',join(dir,'work/barrel.json'),join(dir,'work/lod.json'),join(dir,'out/godot'),'--engine','godot'],{encoding:'utf8'});
 if(p.status)throw Error(p.stderr);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
