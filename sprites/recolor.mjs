// Part-ID mask sheets and CPU recoloring of named parts in an existing sprite sheet. No browser.
import {readFile,writeFile,lstat,mkdir} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {RecipeError} from '../dist/index.js';
import {srgbByteToLinear} from '../dist/srgb.js';
import {decodePng,encodePng} from '../atlas/png.mjs';

export const PART_ID_ENCODING='meshmint.part-id.v1';
export const PART_ID_NOTE='One part per pixel: RGB is that part\'s color in parts[].color, alpha is how much of the pixel it covers (0-255). A pixel two parts share goes to the part covering more of it. RGBA 0,0,0,0 is no listed part.';
// Eight fully saturated colors, one per mask slot (sprites allow at most eight part masks).
export const PART_COLORS=['#ff0000','#00ff00','#0000ff','#ffff00','#ff00ff','#00ffff','#ff8000','#8000ff'];
const PART_RGB=PART_COLORS.map(h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)));

const fail=(code,path,message)=>{throw new RecipeError([{code,path,message,severity:'error'}]);};
const hex=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);

/** One RGBA part-ID cell from per-part coverage images (capture masks: coverage in alpha), all of one size. */
export function partIdPixels(width,height,masks){
 const out=new Uint8Array(width*height*4);
 for(const m of masks)if(m.width!==width||m.height!==height)fail('SPRITES','$sprites.masks','A part mask does not match the frame size.');
 for(let p=0;p<width*height;p++){
  let best=-1,a=0;
  for(let k=0;k<masks.length;k++){const v=masks[k].rgba[p*4+3];if(v>a){a=v;best=k;}}
  if(best>=0){out.set(PART_RGB[best],p*4);out[p*4+3]=a;}
 }
 return out;
}

// Linear light through the fixed sRGB table, and back by nearest table entry, so results do not depend on Math.pow.
const LIN=Float64Array.from({length:256},(_,i)=>srgbByteToLinear(i));
const MID=Float64Array.from({length:255},(_,i)=>(LIN[i]+LIN[i+1])/2);
const toByte=x=>{let lo=0,hi=255;while(lo<hi){const m=(lo+hi)>>1;if(MID[m]<x)lo=m+1;else hi=m;}return lo;};
const luma=(r,g,b)=>.2126*LIN[r]+.7152*LIN[g]+.0722*LIN[b];

/**
 * Recolor named parts of a sheet in place of a copy, using a pixel-aligned part-ID sheet. Alpha is never changed and a pixel
 * with no selected part keeps its exact bytes. `targets` maps part ids to #rrggbb. mode "replace" paints the flat color;
 * "shade" keeps each pixel's lightness relative to the part's median, so lit sheets keep their shading.
 */
export function recolorPixels(sheet,mask,parts,targets,{mode='replace'}={}){
 if(!['replace','shade'].includes(mode))fail('RECOLOR','$recolor.mode','Use replace or shade.');
 if(sheet.width!==mask.width||sheet.height!==mask.height)
  fail('MASK_SIZE','$recolor.mask',`The mask sheet is ${mask.width}x${mask.height} but the sheet is ${sheet.width}x${sheet.height}. Bake the mask with the same frame size, padding and columns as the sheet.`);
 if(!Array.isArray(parts)||!parts.length||parts.length>PART_COLORS.length)fail('RECOLOR','$recolor.masks.parts','Expected the manifest\'s 1–8 mask parts.');
 const ids=Object.keys(targets??{});
 if(!ids.length)fail('RECOLOR','$recolor.parts','Name at least one part and its #rrggbb color, such as brew=#6fd23c.');
 const slot=new Map(parts.map((p,i)=>[p.id,i]));
 const target=new Array(parts.length);
 for(const id of ids){
  if(!slot.has(id))fail('RECOLOR','$recolor.parts.'+id,'Unknown part. The mask has: '+parts.map(p=>p.id).join(', ')+'.');
  if(!hex(targets[id]))fail('RECOLOR','$recolor.parts.'+id,'Use a hex color like #6fd23c.');
  target[slot.get(id)]=[1,3,5].map(i=>LIN[parseInt(targets[id].slice(i,i+2),16)]);
 }
 const key=new Map(PART_RGB.slice(0,parts.length).map((c,i)=>[c.join(','),i]));
 const n=sheet.width*sheet.height,which=new Int8Array(n).fill(-1);
 for(let p=0;p<n;p++){
  const q=p*4;if(!mask.rgba[q+3])continue;
  const k=key.get(mask.rgba[q]+','+mask.rgba[q+1]+','+mask.rgba[q+2]);
  if(k===undefined)fail('MASK_ENCODING','$recolor.mask',`Pixel ${p%sheet.width},${Math.floor(p/sheet.width)} of the mask is not a part color. Use the mask sheet sprites wrote, unedited.`);
  which[p]=k;
 }
 // shade: each part's reference lightness is the median over its pixels that it fully covers.
 const reference=new Array(parts.length);
 if(mode==='shade')for(const [k,t] of target.entries()){
  if(!t)continue;
  const full=[],any=[];
  for(let p=0;p<n;p++)if(which[p]===k&&sheet.rgba[p*4+3]){
   const l=luma(sheet.rgba[p*4],sheet.rgba[p*4+1],sheet.rgba[p*4+2]);any.push(l);
   if(mask.rgba[p*4+3]===255&&sheet.rgba[p*4+3]===255)full.push(l);
  }
  const list=(full.length?full:any).sort((a,b)=>a-b);
  reference[k]=list.length?list[list.length>>1]:0;
 }
 const out=new Uint8Array(sheet.rgba),stats=parts.map(()=>({pixels:0,edgePixels:0})),warnings=[];
 let misaligned=0;
 for(let p=0;p<n;p++){
  const k=which[p];if(k<0)continue;
  const q=p*4,a=sheet.rgba[q+3],c=mask.rgba[q+3];
  if(!a){misaligned++;continue;}
  const t=target[k];if(!t)continue;
  const w=Math.min(1,c/a);
  let f=1;
  if(mode==='shade'){const ref=reference[k];f=ref>0?luma(out[q],out[q+1],out[q+2])/ref:1;}
  for(let ch=0;ch<3;ch++){const old=LIN[out[q+ch]];out[q+ch]=toByte(old*(1-w)+Math.min(1,t[ch]*f)*w);}
  stats[k].pixels++;if(w<1)stats[k].edgePixels++;
 }
 for(let i=3;i<out.length;i+=4)if(out[i]!==sheet.rgba[i])throw Error('Recolor changed alpha.');
 for(const [k,t] of target.entries())if(t&&!stats[k].pixels)
  warnings.push({code:'PART_NOT_VISIBLE',path:'$recolor.parts.'+parts[k].id,message:`Part ${parts[k].id} covers no visible pixel of the sheet; nothing was recolored for it.`});
 if(misaligned)warnings.push({code:'MASK_MISALIGNED',path:'$recolor.mask',
  message:`${misaligned} mask pixels fall on transparent sheet pixels. The mask may come from another camera, layout or asset version; re-bake it with the sheet's camera.`});
 return {image:{width:sheet.width,height:sheet.height,rgba:out},
  report:{mode,parts:Object.fromEntries(ids.map(id=>[id,{color:targets[id].toLowerCase(),...stats[slot.get(id)]}])),maskMisalignedPixels:misaligned,warnings}};
}

const DIRECTIONS_FORMAT='meshmint.sprite-directions.v1';
/** Find the mask image and part legend of a sprites manifest (a directions sheet, or one clip of a per-clip sheet). */
export function maskOf(manifest,clip){
 const legend=manifest?.masks;
 if(!legend||legend.encoding!==PART_ID_ENCODING||!Array.isArray(legend.parts))
  fail('NO_MASKS','$recolor.manifest','This manifest has no part masks. Bake the sheet again with sprites "masks": [{"id":"brew","nodes":["brew"]}].');
 let image;
 if(manifest.format===DIRECTIONS_FORMAT){
  if(clip!==undefined)fail('RECOLOR','$recolor.clip','A directions sheet is one image; omit clip.');
  image=legend.image;
 }else{
  const clips=Object.entries(manifest.clips??{}).filter(([,c])=>c?.masks?.image);
  const hit=clip===undefined?(clips.length===1?clips[0]:undefined):clips.find(([id])=>id===clip);
  if(!hit)fail('RECOLOR','$recolor.clip',(clip===undefined?'Name the clip whose sheet you recolor: ':'Unknown clip. Use one of: ')+clips.map(([id])=>id).join(', ')+'.');
  image=hit[1].masks.image;
 }
 if(typeof image!=='string'||basename(image)!==image||!image.endsWith('.png'))fail('RECOLOR','$recolor.manifest','The manifest names an invalid mask image.');
 return {image,parts:legend.parts};
}

/** Recolor `sheetPath` with the part masks of `manifestPath` into a new PNG at `out`. */
export async function recolorSheet(sheetPath,manifestPath,out,{parts,mode,clip}={}){
 if(typeof out!=='string'||!out.toLowerCase().endsWith('.png'))fail('RECOLOR','$recolor.output','Write the recolored sheet to a new .png path.');
 try{await lstat(out);fail('OUTPUT_EXISTS','$recolor.output',out+' already exists. Outputs never overwrite; choose a new file name.');}
 catch(e){if(e.code!=='ENOENT')throw e;}
 let manifest;
 try{manifest=JSON.parse(await readFile(manifestPath,'utf8'));}catch(e){fail('RECOLOR','$recolor.manifest','Cannot read the sprites manifest: '+e.message);}
 const legend=maskOf(manifest,clip),decode=async(p,path)=>{try{return decodePng(await readFile(p));}catch(e){return fail('RECOLOR',path,'Cannot read '+p+': '+e.message);}};
 const sheet=await decode(sheetPath,'$recolor.sheet'),mask=await decode(join(dirname(manifestPath),legend.image),'$recolor.mask');
 const {image,report}=recolorPixels(sheet,mask,legend.parts,parts,{mode});
 const png=encodePng(image);
 await mkdir(dirname(out),{recursive:true});
 await writeFile(out,png,{flag:'wx'});
 const {warnings,...rest}=report;
 return {ok:true,checked:['mask-size','alpha-identical','unselected-pixels-identical'],
  unchecked:[{area:'appearance',reason:'Pixel bookkeeping cannot tell whether the new color reads well.',enable:'Look at the output sheet.'}],
  warnings,...rest,mask:legend.image,size:[image.width,image.height],output:out,bytes:png.length};
}
