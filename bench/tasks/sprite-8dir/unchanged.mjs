import {join} from 'node:path';
import {writeJSON} from '../../lib.mjs';
export async function solve(dir){await writeJSON(join(dir,'result.json'),{status:'done'});}
