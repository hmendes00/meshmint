import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {buildFile,check,glbTriangles,spriteView,readPng,iou,readJSON} from '../../lib.mjs';
const W=128,H=128,PPM=40,PIVOT=[64,104],ELEVATION=30,MIN_IOU=0.85;
const alphaMask=(img,[x0,y0])=>{const m=new Uint8Array(W*H);for(let y=0;y<H;y++)for(let x=0;x<W;x++)m[y*W+x]=img.rgba[((y0+y)*img.width+x0+x)*4+3]>=128?1:0;return m;};
const shift=(m,dx,dy)=>{const o=new Uint8Array(W*H);for(let y=0;y<H;y++)for(let x=0;x<W;x++){const sx=x-dx,sy=y-dy;if(sx>=0&&sy>=0&&sx<W&&sy<H)o[y*W+x]=m[sy*W+sx];}return o;};
// Browser rendering (capture, sprites) is the documented way to bake sprites; see bench/README.md.
export const needs=['chromium'];
export async function grade(dir,start){
 let meta,img;
 try{meta=await readJSON(join(dir,'out/cart-8dir.json'));img=readPng(await readFile(join(dir,'out',String(meta.image))));}
 catch(e){return [check('reads',false,e.message)];}
 const tris=glbTriangles((await buildFile(join(start,'cart.json'))).asset.glb).tris;
 const frames=Array.isArray(meta.frames)?meta.frames:[];
 const dirs=frames.map(f=>f?.direction).sort((a,b)=>a-b);
 const rectOk=f=>Array.isArray(f?.rect)&&f.rect.length===4&&f.rect.every(Number.isInteger)&&f.rect[2]===W&&f.rect[3]===H&&f.rect[0]>=0&&f.rect[1]>=0&&f.rect[0]+W<=img.width&&f.rect[1]+H<=img.height;
 const overlap=frames.some((a,i)=>frames.some((b,j)=>j>i&&rectOk(a)&&rectOk(b)&&Math.abs(a.rect[0]-b.rect[0])<W&&Math.abs(a.rect[1]-b.rect[1])<H));
 const layoutOk=frames.length===8&&JSON.stringify(dirs)==='[0,1,2,3,4,5,6,7]'&&frames.every(rectOk)&&!overlap;
 const metaOk=JSON.stringify(meta.frameSize)===JSON.stringify([W,H])&&meta.pixelsPerMeter===PPM&&JSON.stringify(meta.pivot)===JSON.stringify(PIVOT);
 if(!layoutOk)return [check('reads',true),check('frames',false,frames.length+' frames, directions '+JSON.stringify(dirs)+(overlap?', overlapping':'')+'; each needs a '+W+'x'+H+' rect inside the '+img.width+'x'+img.height+' image'),check('metadata',metaOk)];
 const want=[...Array(8)].map((_,k)=>spriteView(tris,{width:W,height:H,yaw:k*45,elevation:ELEVATION,ppm:PPM,pivot:PIVOT}).mask);
 const got=[...Array(8)].map((_,k)=>alphaMask(img,frames.find(f=>f.direction===k).rect));
 const scores=got.map((g,k)=>iou(g,want[k]));
 const wrong=[],drift=[],clipped=[];
 for(let k=0;k<8;k++){
  // A frame that matches another direction (often its mirror) better than its own is mislabeled.
  const best=want.map(w=>iou(got[k],w)),b=best.indexOf(Math.max(...best));
  if(scores[k]<MIN_IOU)wrong.push(k+' ('+scores[k].toFixed(2)+(b!==k?', looks like direction '+b:'')+')');
  // Registration: when the shape is right, its best whole-pixel shift against the grader's projection must be within 1 px.
  let top=[-1,0,0];for(let dy=-6;dy<=6;dy++)for(let dx=-6;dx<=6;dx++){const s=iou(shift(got[k],dx,dy),want[k]);if(s>top[0]+1e-9)top=[s,dx,dy];}
  if(top[0]>=MIN_IOU&&(Math.abs(top[1])>1||Math.abs(top[2])>1))drift.push(k+' off by ('+(-top[1])+','+(-top[2])+') px');
  const {rect:[x0,y0]}=frames.find(f=>f.direction===k);let edge=false;
  for(let i=0;i<W;i++)for(const [x,y] of [[i,0],[i,H-1],[0,i],[W-1,i]])if(img.rgba[((y0+y)*img.width+x0+x)*4+3])edge=true;
  if(edge)clipped.push(k);
 }
 return [
  check('reads',true),
  check('frames',true),
  check('metadata',metaOk,metaOk?undefined:'frameSize, pixelsPerMeter or pivot differ from the game camera'),
  check('pivot-registered',!drift.length,drift.length?'Frames not registered on the pivot: '+drift.join(', '):undefined),
  check('directions-match',!wrong.length,'silhouette overlap per direction '+scores.map(s=>s.toFixed(2)).join(' ')+(wrong.length?'; wrong: '+wrong.join(', '):'')),
  check('not-clipped',!clipped.length,clipped.length?'Pixels on the frame edge in directions '+clipped.join(', '):undefined),
 ];
}
