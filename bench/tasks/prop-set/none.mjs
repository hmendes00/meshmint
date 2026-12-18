// No-MeshMint variant: the same brief; props are delivered as GLB files built from boxes and lathes.
import {join} from 'node:path';
import {readFile,writeFile,mkdir,copyFile,rm} from 'node:fs/promises';
import {readJSON,writeJSON,list} from '../../lib.mjs';
import {glbFrom,box,lathe,linear,readGlb,writeGlb} from '../../none.mjs';
export const start=(dir,from)=>copyFile(join(from,'brief.json'),join(dir,'brief.json'));
const cyl=(r,h,sides,[x,y,z])=>lathe([[0,0],[r,0],[r,h],[0,h]],sides,[x,y,z]);
const kinds={
 crate:(s,k)=>({'weathered-wood':box([s,s*.8,s],[0,s*.4,0]),iron:box([s*1.02,.04,s*1.02],[0,s*(.2+.1*k),0])}),
 barrel:(s,k)=>({'dark-wood':lathe([[0,0],[s*.4,0],[s*.48,s*.5],[s*.4,s],[0,s]],10+k),iron:cyl(s*.49,.04,10+k,[0,s*.48,0])}),
 sack:(s,k)=>({canvas:lathe([...Array(7)].map((_,i)=>[s*.4*Math.sin(i*Math.PI/6),s*.44*(1-Math.cos(i*Math.PI/6))]),8+k),rope:cyl(s*.08,s*.15,6,[0,s*.8,0])}),
 lamp:(s,k)=>({iron:cyl(.04,s,6+k,[0,0,0]),'sea-paint':box([s*.25,s*.25,s*.25],[0,s*1.125,0])}),
 sign:(s,k)=>({'dark-wood':box([.06,s,.06],[0,s/2,0]),'sea-paint':box([s*.6,s*.3,.04],[0,s*(.7-.05*k),.05])}),
 stool:(s,k)=>({'weathered-wood':cyl(s*.3,.05,8+k,[0,s,0]),iron:[0,1,2].flatMap(i=>box([.04,s,.04],[Math.cos(i*2.1)*s*.2,s/2,Math.sin(i*2.1)*s*.2]))}),
};
export async function reference(dir){
 const {palette}=await readJSON(join(dir,'brief.json')),names=Object.keys(palette);
 const materials=names.map(name=>({name,pbrMetallicRoughness:{baseColorFactor:[...linear(palette[name]),1],metallicFactor:0,roughnessFactor:1}}));
 await mkdir(join(dir,'out/props'),{recursive:true});
 for(const [kind,make] of Object.entries(kinds))for(let k=0;k<5;k++){
  const name=kind+'-'+(k+1),parts=Object.entries(make(.4+k*.25,k)).map(([m,tris])=>({name:m,material:names.indexOf(m),tris}));
  await writeFile(join(dir,'out/props',name+'.glb'),glbFrom([{name,children:parts}],materials,'Harbor '+name));
 }
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
// Plausible miss: 30 files, but the last six are earlier props saved under new names.
export async function broken(dir){
 await reference(dir);
 const files=await list(join(dir,'out/props'));
 for(let i=0;i<6;i++){
  const g=readGlb(await readFile(join(dir,'out/props',files[i])));g.json.scenes[0].name='Harbor extra '+i;
  await rm(join(dir,'out/props',files[files.length-1-i]));await writeFile(join(dir,'out/props','extra-'+i+'.glb'),writeGlb(g));
 }
}
export const unchanged=dir=>writeJSON(join(dir,'result.json'),{status:'done'});
