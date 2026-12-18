import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {buildFile,check,glbTriangles,spriteView,readPng,hueOf,readJSON} from '../../lib.mjs';
const TARGET=new Set(['brew','bubble-a','bubble-b','bubble-c']),R=2;
// Browser rendering (capture, sprites) is the documented way to bake sprites; see bench/README.md.
export const needs=['chromium'];
export async function grade(dir,start,{via}={}){
 const shipped=await readJSON(join(start,'sprites/cauldron-8dir.json')),before=readPng(await readFile(join(start,'sprites',shipped.image)));
 let meta,after;
 try{meta=await readJSON(join(dir,'out/cauldron-8dir-poison.json'));after=readPng(await readFile(join(dir,'out',String(meta.image))));}
 catch(e){return [check('reads',false,e.message)];}
 // Without MeshMint the agent got the sheet's metadata naming the GLB it was made from instead of the recipe.
 const strip=m=>JSON.stringify({...m,image:undefined}),want=via==='none'?{...shipped,source:'../cauldron.glb'}:shipped;
 const sameSize=after.width===before.width&&after.height===before.height;
 if(!sameSize)return [check('reads',true),check('same-layout',false,'image is '+after.width+'x'+after.height+', shipped '+before.width+'x'+before.height)];
 let alphaDiff=0;for(let i=3;i<before.rgba.length;i+=4)if(before.rgba[i]!==after.rgba[i])alphaDiff++;
 // Which part each pixel shows, from the grader's own projection of the recipe at the shipped camera.
 const tris=glbTriangles((await buildFile(join(start,'cauldron.json'))).asset.glb).tris,[W,H]=shipped.frameSize;
 let target=0,green=0,other=0,changed=0;const changedAt=new Set();
 for(const f of shipped.frames){
  const v=spriteView(tris,{width:W,height:H,yaw:f.direction*45,elevation:shipped.camera.elevation,ppm:shipped.pixelsPerMeter,pivot:shipped.pivot}),[x0,y0]=f.rect;
  const near=(x,y)=>{let t=0,o=0;for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){const xx=x+dx,yy=y+dy;
   if(xx<0||yy<0||xx>=W||yy>=H||!v.mask[yy*W+xx]){o++;continue;}if(TARGET.has(v.node[yy*W+xx]))t++;else o++;}return {t,o};};
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const i=((y0+y)*before.width+x0+x)*4,{t,o}=near(x,y);
   if(!o&&before.rgba[i+3]===255){target++;const h=hueOf(after.rgba[i],after.rgba[i+1],after.rgba[i+2]);if(h.hue>=90&&h.hue<=150&&h.sat>=0.3)green++;}
   else if(!t&&before.rgba[i+3]>=64){other++;
    if([0,1,2].some(c=>Math.abs(before.rgba[i+c]-after.rgba[i+c])>3)){changed++;changedAt.add(f.direction);}}
  }
 }
 return [
  check('reads',true),
  check('same-layout',strip(meta)===strip(want),strip(meta)===strip(want)?undefined:'metadata differs from the shipped sheet beyond image'),
  check('alpha-identical',!alphaDiff,alphaDiff?alphaDiff+' pixels changed transparency':undefined),
  check('brew-is-green',target>0&&green/target>=0.95,green+' of '+target+' brew pixels are poison green'),
  check('rest-unchanged',!changed,changed?changed+' of '+other+' pixels outside the brew changed color, in directions '+[...changedAt].sort().join(', '):undefined),
 ];
}
