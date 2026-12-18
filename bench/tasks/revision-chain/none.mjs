// No-MeshMint variant: the same brief and grader. The reference keeps its own part lists as the source of truth
// (as a careful agent would keep a generator script), edits them round by round and writes every round's GLBs.
import {join} from 'node:path';
import {copyFile,mkdir,writeFile} from 'node:fs/promises';
import {readJSON,writeJSON,boundsOf} from '../../lib.mjs';
import {glbFrom,box,lathe,linear,readGlb,writeGlb} from '../../none.mjs';
import {PROPS,VARIANTS,PALETTES,TABLES,TABLE_HEIGHT} from './check.mjs';

export const start=(dir,from)=>copyFile(join(from,'brief.json'),join(dir,'brief.json'));
const tris=p=>p.shape==='box'?box(p.size,p.center):p.shape==='lathe'?lathe(p.profile,p.sides,p.base):
 lathe([[0,-p.height/2],[p.radius,-p.height/2],[p.radius,p.height/2],[0,p.height/2]],p.sides,p.center);
const part=(m,id)=>m.parts.find(p=>p.id===id);
const DAMAGE={
 'table-broken':m=>{m.parts=m.parts.filter(p=>p.id!=='leg-back-left');},
 'bench-broken':m=>{const s=part(m,'seat');s.size=[0.8,s.size[1],s.size[2]];s.center=[-0.2,s.center[1],s.center[2]];},
 'stall-broken':m=>{const p=part(m,'pole-front-left');p.height=1.0;p.center=[p.center[0],0.5,p.center[2]];},
 'barrel-broken':m=>{part(m,'body').profile=[[0,0],[0.24,0],[0.28,0.4],[0.27,0.5],[0,0.5]];m.parts=m.parts.filter(p=>p.id!=='hoop-high');},
};
// One GLB per model: a root node named after the prop, one child per part, materials only for the palette entries used.
async function save(dir,n,id,m,socket){
 const names=[...new Set(m.parts.map(p=>p.material))],materials=names.map(name=>({name,pbrMetallicRoughness:{baseColorFactor:[...linear(m.palette[name]),1],metallicFactor:0,roughnessFactor:0.8}}));
 let glb=glbFrom([{name:id,children:m.parts.map(p=>({name:p.id,material:names.indexOf(p.material),tris:tris(p)}))}],materials,m.name);
 if(socket){const b=boundsOf(m.parts.flatMap(p=>tris(p).map(v=>({v})))),g=readGlb(glb);
  g.json.scenes[0].nodes.push(g.json.nodes.push({name:'top',translation:[(b.min[0]+b.max[0])/2,b.max[1],(b.min[2]+b.max[2])/2],extras:{kind:'socket',tag:'stack'}})-1);glb=writeGlb(g);}
 await mkdir(join(dir,'out/round-'+n),{recursive:true});await writeFile(join(dir,'out/round-'+n,id+'.glb'),glb);
}
/** The same options as the MeshMint reference: `cutSides`, `variantsFrom`, `stale5`. */
export async function reference(dir,{cutSides=10,variantsFrom=3,stale5=false}={}){
 const brief=await readJSON(join(dir,'brief.json')),R={1:{}};
 for(const id of PROPS)R[1][id]={name:brief.props[id].name,palette:brief.palette,parts:brief.props[id].parts.map(p=>({...p,sides:brief.roundSides}))};
 R[2]=structuredClone(R[1]);
 for(const id of PROPS){const m=R[2][id];m.palette=PALETTES[2];for(const p of m.parts)if(p.material==='wood')p.material='dark-wood';
  if(TABLES.includes(id)){const top=part(m,'tabletop'),lift=TABLE_HEIGHT-top.center[1]-(top.height??top.size[1])/2;top.center[1]+=lift;
   for(const p of m.parts.filter(p=>/^(leg|post)/.test(p.id))){p.height+=lift;p.center[1]+=lift/2;}}}
 R[3]=structuredClone(R[2]);for(const m of Object.values(R[3]))for(const p of m.parts)if(p.shape!=='box')p.sides=cutSides;
 R[4]=structuredClone(R[3]);
 for(const [id,[base,name]] of Object.entries(VARIANTS)){R[4][id]={...structuredClone(R[variantsFrom][base]),name};DAMAGE[id](R[4][id]);}
 R[5]=structuredClone(R[4]);for(const [id,m] of Object.entries(R[5]))if(!(stale5&&VARIANTS[id]))m.palette=PALETTES[5];
 for(const n of [1,2,3,4,5])for(const [id,m] of Object.entries(R[n]))await save(dir,n,id,m,n===5);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
// Plausible drift: the damaged variants are cut from the round-2 models, before the budget cut, so they are over it.
export const broken=dir=>reference(dir,{variantsFrom:2});
export const unchanged=dir=>writeJSON(join(dir,'result.json'),{status:'done'});
