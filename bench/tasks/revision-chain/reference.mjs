// The recipe is the source of truth: round 1 translates the brief into recipes, and every later round is an
// edit of the round before (palette swap, two numbers per table, fewer sides, a part dropped or cut, a socket).
// Options make the plausible drift mistakes that broken.mjs and the tests grade.
import {join} from 'node:path';
import {readJSON,writeJSON,buildFile,glbTriangles,boundsOf} from '../../lib.mjs';
import {PROPS,VARIANTS,PALETTES,TABLES,TABLE_HEIGHT} from './check.mjs';

const shape=(p,sides)=>p.shape==='box'?{shape:'box',size:p.size,at:p.center}:p.shape==='cylinder'?
 {shape:'cylinder',radius:p.radius,height:p.height,sides,at:p.center}:{shape:'lathe',profile:p.profile,sides,at:p.base};
const part=(r,id)=>r.parts.find(p=>p.id===id);
const DAMAGE={
 'table-broken':r=>{r.parts=r.parts.filter(p=>p.id!=='leg-back-left');},
 'bench-broken':r=>{Object.assign(part(r,'seat'),{size:[0.8,...part(r,'seat').size.slice(1)],at:[-0.2,...part(r,'seat').at.slice(1)]});},
 'stall-broken':r=>{const p=part(r,'pole-front-left');p.height=1.0;p.at=[p.at[0],0.5,p.at[2]];},
 'barrel-broken':r=>{part(r,'body').profile=[[0,0],[0.24,0],[0.28,0.4],[0.27,0.5],[0,0.5]];r.parts=r.parts.filter(p=>p.id!=='hoop-high');},
};
/**
 * `cutSides`: round parts' sides in round 3 (10 keeps the outline; 6 loses it).
 * `variantsFrom`: the round whose recipes the damaged variants start from (3; 2 skips the budget cut).
 * `stale5`: round 5 recolors the eight props but not the variants.
 */
export async function solve(dir,{cutSides=10,variantsFrom=3,stale5=false}={}){
 const brief=await readJSON(join(dir,'brief.json')),path=(n,id)=>join(dir,'out/round-'+n,id+'.json');
 const write=(n,id,r)=>writeJSON(path(n,id),r),read=(n,id)=>readJSON(path(n,id));
 for(const id of PROPS){const prop=brief.props[id];
  await write(1,id,{name:prop.name,palette:brief.palette,parts:prop.parts.map(p=>({id:p.id,...shape(p,brief.roundSides),material:p.material}))});}
 for(const id of PROPS){const r=await read(1,id);r.palette=PALETTES[2];
  for(const p of r.parts)if(p.material==='wood')p.material='dark-wood';
  if(TABLES.includes(id)){const top=part(r,'tabletop'),lift=TABLE_HEIGHT-top.at[1]-(top.height??top.size[1])/2;
   top.at=[top.at[0],top.at[1]+lift,top.at[2]];
   for(const p of r.parts.filter(p=>/^(leg|post)/.test(p.id))){p.height+=lift;p.at=[p.at[0],p.at[1]+lift/2,p.at[2]];}}
  await write(2,id,r);}
 for(const id of PROPS){const r=await read(2,id);for(const p of r.parts)if(p.sides)p.sides=cutSides;await write(3,id,r);}
 for(const id of PROPS)await write(4,id,await read(3,id));
 for(const [id,[base,name]] of Object.entries(VARIANTS)){const r=await read(variantsFrom,base);r.name=name;DAMAGE[id](r);await write(4,id,r);}
 for(const id of [...PROPS,...Object.keys(VARIANTS)]){const r=await read(4,id);
  if(!(stale5&&VARIANTS[id]))r.palette=PALETTES[5];
  const b=boundsOf(glbTriangles((await buildFile(path(4,id))).asset.glb).tris);
  r.parts.push({id:'top',socket:'stack',at:[(b.min[0]+b.max[0])/2,b.max[1],(b.min[2]+b.max[2])/2]});
  await write(5,id,r);}
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
