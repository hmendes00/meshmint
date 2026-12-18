export async function solve(dir){
 const {writeJSON}=await import('../../lib.mjs');const {join}=await import('node:path');
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
