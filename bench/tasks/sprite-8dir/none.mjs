// No-MeshMint variant: the cart as a GLB. The reference is a small flat-color orthographic
// rasterizer at the eight fixed cameras; no browser and no MeshMint renderer.
import {join} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {writeJSON,glbTriangles} from '../../lib.mjs';
import {startGlb,drawOrtho,baseColor,encodePng} from '../../none.mjs';
export const start=(dir,from)=>startGlb(join(from,'cart.json'),join(dir,'cart.glb'));
export async function reference(dir,turn=1){
 const {json,tris}=glbTriangles(await readFile(join(dir,'cart.glb'))),rgba=new Uint8Array(1024*128*4);
 for(let k=0;k<8;k++){
  const v=drawOrtho(tris,{width:128,height:128,yaw:turn*k*45,elevation:30,ppm:40,pivot:[64,104]},baseColor(json));
  for(let y=0;y<128;y++)rgba.set(v.rgba.subarray(y*512,(y+1)*512),(y*1024+k*128)*4);
 }
 await mkdir(join(dir,'out'),{recursive:true});
 await writeFile(join(dir,'out/cart-8dir.png'),encodePng({width:1024,height:128,rgba}));
 await writeJSON(join(dir,'out/cart-8dir.json'),{image:'cart-8dir.png',frameSize:[128,128],pixelsPerMeter:40,pivot:[64,104],
  frames:[...Array(8)].map((_,k)=>({direction:k,rect:[k*128,0,128,128]}))});
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
// Plausible miss: the camera orbits the wrong way, so every side view is the mirror direction.
export const broken=dir=>reference(dir,-1);
export const unchanged=dir=>writeJSON(join(dir,'result.json'),{status:'done'});
