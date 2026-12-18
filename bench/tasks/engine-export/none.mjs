// No-MeshMint variant: the barrel as a GLB. The reference writes one GLB with three level roots
// and a collision-only box, and a Godot .import whose _subresources set the visibility ranges.
import {join} from 'node:path';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {writeJSON,glbTriangles,boundsOf} from '../../lib.mjs';
import {startGlb,glbFrom,lathe,profileOf,box} from '../../none.mjs';
export const start=(dir,from)=>startGlb(join(from,'barrel.json'),join(dir,'barrel.glb'));
const BODY=['body','hoop-low','hoop-mid','hoop-high','lid','lid-handle'];
const IMPORT='[remap]\n\nimporter="scene"\ntype="PackedScene"\n\n[params]\n\n';
export async function reference(dir,[near,far]=[8,20]){
 const {json,tris}=glbTriangles(await readFile(join(dir,'barrel.glb'))),names=[...new Set(tris.map(t=>t.node))];
 const part=(n,suffix='')=>({name:n+suffix,material:tris.find(t=>t.node===n).material,tris:tris.filter(t=>t.node===n).map(t=>t.v)});
 const levels=[
  {name:'barrel_lod0',range:[0,near],children:names.map(n=>part(n))},
  {name:'barrel_lod1',range:[near,far],children:names.filter(n=>!['rope-loop','tap-handle','lid-handle'].includes(n)).map(n=>part(n,'_lod1'))},
  // Far: the body's own profile at eight sides, plus the tap (120 triangles).
  {name:'barrel_lod2',range:[far,0],children:[{...part('body','_lod2'),tris:lathe(profileOf(tris.filter(t=>t.node==='body')),8)},part('tap','_lod2')]}];
 const b=boundsOf(tris.filter(t=>BODY.includes(t.node)));
 const collider={name:'barrel-colonly',tris:box(b.size,b.min.map((m,k)=>m+b.size[k]/2))};
 const nodes={};
 for(const l of levels)for(const c of l.children)nodes['PATH:'+l.name+'/'+c.name]={'mesh_instance/visibility_range_begin':l.range[0],'mesh_instance/visibility_range_end':l.range[1]};
 await mkdir(join(dir,'out/godot'),{recursive:true});
 await writeFile(join(dir,'out/godot/barrel.glb'),glbFrom([...levels.map(({range,...l})=>l),collider],json.materials,'barrel'));
 await writeFile(join(dir,'out/godot/barrel.glb.import'),IMPORT+'_subresources='+JSON.stringify({nodes},null,1)+'\n');
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
// Plausible miss: everything right except the switch distances, so the far level shows from a few steps away.
export const broken=dir=>reference(dir,[2,4]);
export async function unchanged(dir){
 await mkdir(join(dir,'out/godot'),{recursive:true});
 await copyFile(join(dir,'barrel.glb'),join(dir,'out/godot/barrel.glb'));await writeFile(join(dir,'out/godot/barrel.glb.import'),IMPORT);
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
