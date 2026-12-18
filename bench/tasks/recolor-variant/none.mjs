// No-MeshMint variant: the shipped sheet and the cauldron as a GLB. The reference renders the GLB's
// node IDs at the camera the metadata describes and recolors only the pixels that show the brew.
import {join} from 'node:path';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {readJSON,writeJSON,readPng,glbTriangles} from '../../lib.mjs';
import {startGlb,drawOrtho,baseColor,encodePng} from '../../none.mjs';
export async function start(dir,from){
 await startGlb(join(from,'cauldron.json'),join(dir,'cauldron.glb'));
 const meta=await readJSON(join(from,'sprites/cauldron-8dir.json'));
 await writeJSON(join(dir,'sprites/cauldron-8dir.json'),{...meta,source:'../cauldron.glb'});
 await copyFile(join(from,'sprites',meta.image),join(dir,'sprites',meta.image));
}
const BREW=new Set(['brew','bubble-a','bubble-b','bubble-c']),POISON=[0x6f,0xd2,0x3c];
async function recolor(dir,pick){
 const meta=await readJSON(join(dir,'sprites/cauldron-8dir.json')),img=readPng(await readFile(join(dir,'sprites',meta.image)));
 const {json,tris}=glbTriangles(await readFile(join(dir,'cauldron.glb'))),[W,H]=meta.frameSize;
 for(const f of meta.frames){
  const v=drawOrtho(tris,{width:W,height:H,yaw:f.direction*45,elevation:meta.camera.elevation,ppm:meta.pixelsPerMeter,pivot:meta.pivot},baseColor(json));
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=((f.rect[1]+y)*img.width+f.rect[0]+x)*4;if(img.rgba[i+3]&&pick(v.node[y*W+x],img.rgba.subarray(i,i+3),json,tris))img.rgba.set(POISON,i);}
 }
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/cauldron-8dir-poison.png'),encodePng(img));
 await writeJSON(join(dir,'out/cauldron-8dir-poison.json'),{...meta,image:'cauldron-8dir-poison.png'});
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
export const reference=dir=>recolor(dir,node=>BREW.has(node));
// Plausible miss: key on the brew's color, which the banner's emblem shares, so it turns green too.
export const broken=dir=>recolor(dir,(node,rgb,json,tris)=>{const c=baseColor(json)(tris.find(t=>t.node==='brew'));return Math.abs(rgb[0]-c[0])+Math.abs(rgb[1]-c[1])+Math.abs(rgb[2]-c[2])<=24;});
export async function unchanged(dir){
 const meta=await readJSON(join(dir,'sprites/cauldron-8dir.json'));
 await mkdir(join(dir,'out'),{recursive:true});await copyFile(join(dir,'sprites',meta.image),join(dir,'out/cauldron-8dir-poison.png'));
 await writeJSON(join(dir,'out/cauldron-8dir-poison.json'),{...meta,image:'cauldron-8dir-poison.png'});
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
