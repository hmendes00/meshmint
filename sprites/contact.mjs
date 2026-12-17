// Render gameplay-scale contact sheets directly from validated atlas pixels.
import {mkdir,writeFile,lstat,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {RecipeError} from '../dist/index.js';
import {encodePng,decodePng} from '../atlas/png.mjs';
import {spritePreflight} from './preflight.mjs';
import {sampleSpriteFrame} from './player.mjs';

const fail=(path,message)=>{throw new RecipeError([{code:'SPRITE_CONTACT',path,message,severity:'error'}]);};
const check=(ok,path,message)=>{if(!ok)fail(path,message);};
const clean=(o,keys,path)=>check(o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k)),path,
 'Expected an object with only: '+keys.join(', ')+'.');
const integer=(v,min,max,p)=>{check(Number.isInteger(v)&&v>=min&&v<=max,p,'Use a whole number from '+min+' to '+max+'.');return v;};
const PAD=8,FOOTER=32,MAX_TILES=48;

function selects(c,inputs,p){
 if(inputs===undefined){
  const n=c.frames.length-1;
  return [...new Set([0,Math.round(n/3),Math.round(2*n/3),n])].map(frame=>({frame}));
 }
 check(Array.isArray(inputs)&&inputs.length>0&&inputs.length<=MAX_TILES,p,'Select 1–48 poses.');
 return inputs;
}
function sample(m,id,c,v,p){
 clean(v,['frame','time','cue','occurrence'],p);
 check(['frame','time','cue'].filter(k=>Object.hasOwn(v,k)).length===1&&(v.occurrence===undefined||Object.hasOwn(v,'cue')),p,
  'Select exactly one of frame, time, or cue; occurrence is only for a cue.');
 if(Object.hasOwn(v,'frame')){
  const index=integer(v.frame,0,c.frames.length-1,p+'.frame');
  return {index,at:c.frames[index].time};
 }
 let at=v.time,info={};
 if(Object.hasOwn(v,'cue')){
  check(c.events===undefined||Array.isArray(c.events),p+'.cue','Clip cues are not an array.');
  const matching=(c.events??[]).filter(e=>e?.name===v.cue);
  check(typeof v.cue==='string'&&matching.length>0,p+'.cue','No such cue in '+id+'.');
  check(matching.length===1||v.occurrence!==undefined,p+'.occurrence','Cue repeats; select its zero-based occurrence.');
  const occurrence=integer(v.occurrence??0,0,matching.length-1,p+'.occurrence');
  at=matching[occurrence].time; info={cue:v.cue,occurrence};
 }
 // Accept only the rounded two-decimal display value, not arbitrary overruns.
 if(Object.hasOwn(v,'time')&&at>c.duration&&at===Number(c.duration.toFixed(2))){
  return {index:c.frames.length-1,at:c.duration,requestedAt:at};
 }
 check(Number.isFinite(at)&&at>=0&&at<=c.duration,p+'.time','Expected seconds from 0 to '+c.duration+'.');
 const f=sampleSpriteFrame(m,id,at);
 return {index:c.frames.indexOf(f),at,...info};
}
async function settings(path){
 let b;
 try{const s=await lstat(path);check(s.isFile()&&s.size<=64*1024,'$review','Use a regular review JSON file under 64 KiB.');b=await readFile(path);}
 catch(e){if(e.diagnostics)throw e;fail('$review','Could not read review JSON ('+e.code+').');}
 try{return JSON.parse(b);}catch{fail('$review','Invalid review JSON.');}
}

const escapeXml=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
function footprint(first,last,invert,length){
 const axes=[];
 for(let d=first;d<last;d++){
  const u=invert(d),v=invert(d+1),lo=Math.min(u,v),hi=Math.max(u,v),taps=[];
  for(let q=Math.max(0,Math.floor(lo));q<Math.min(length,Math.ceil(hi));q++){
   const weight=(Math.min(hi,q+1)-Math.max(lo,q))/(hi-lo);
   if(weight>0)taps.push([q,weight]);
  }
  axes.push(taps);
 }
 return axes;
}
function resample(img,sx,sy,xs,ys,out,o){
 let a=0,r=0,g=0,b=0;
 for(const [j,wy] of ys)for(const [k,wx] of xs){
  const i=((sy+j)*img.width+sx+k)*4,weighted=img.rgba[i+3]*wx*wy;
  a+=weighted;r+=img.rgba[i]*weighted;g+=img.rgba[i+1]*weighted;b+=img.rgba[i+2]*weighted;
 }
 if(a<.5)return false;
 out[o]=Math.round(r/a);out[o+1]=Math.round(g/a);out[o+2]=Math.round(b/a);out[o+3]=Math.round(a);
 return true;
}
async function referencePanels(items,baseWidth,baseHeight,matte){
 check(Array.isArray(items)&&items.length<=8,'$review.references','Use up to eight pinned local reference PNGs.');
 const cols=Math.min(items.length,items.length>=5?3:2),
  cellW=cols?Math.min(420,Math.max(264,Math.floor((baseWidth-PAD)/cols))):0,cellH=278;
 let width=cols?Math.max(baseWidth,cols*cellW+PAD):baseWidth,
  height=baseHeight+(cols?Math.ceil(items.length/cols)*cellH:0),total=0,markup='';
 check(width<=4096&&height<=4096&&width*height-baseWidth*baseHeight<=4_194_304,
  '$review.references','Reference panel grid exceeds the sheet budget. Choose fewer references or fewer poses.');
 const refs=[],ids=new Set();
 for(const [i,r] of items.entries()){
  const p='$review.references.'+i;
  clean(r,['id','file','note','size','sha256'],p);
  check(typeof r.id==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(r.id)&&!ids.has(r.id),p+'.id','Use a unique reference ID.');
  ids.add(r.id);
  check(typeof r.file==='string'&&isAbsolute(r.file),p+'.file','Use an absolute validated reference PNG path.');
  check(r.note===undefined||(typeof r.note==='string'&&r.note.length<=300&&!/[\x00-\x08\x0b-\x1f]/.test(r.note)),p+'.note','Use a note of up to 300 printable characters.');
  let data,img;
  try{
   const stat=await lstat(r.file);
   check(stat.isFile()&&stat.size<=8_388_608&&(total+=stat.size)<=50_331_648,p+'.file','Reference files must be regular PNGs up to 8 MiB each and 48 MiB total.');
   data=await readFile(r.file);
   check(data.length===stat.size,p+'.file','Reference changed during review.');
   if(r.sha256!==undefined)check(createHash('sha256').update(data).digest('hex')===r.sha256,p+'.sha256','Reference bytes no longer match the pinned hash.');
   img=decodePng(data,{maxSide:4096,maxPixels:8_388_608});
  }catch(e){if(e.diagnostics)throw e;fail(p+'.file','Could not decode reference PNG.');}
  if(r.size!==undefined)check(Array.isArray(r.size)&&r.size.length===2&&r.size[0]===img.width&&r.size[1]===img.height,p+'.size','Reference dimensions do not match the pin.');
  const x=PAD+(i%cols)*cellW,top=baseHeight+Math.floor(i/cols)*cellH,y=top+39;
  const factor=Math.min(1,(cellW-2*PAD)/img.width,206/img.height);
  const w=Math.max(2,Math.floor(img.width*factor)),h=Math.max(2,Math.floor(img.height*factor));
  const rect=[x,y,w,h];
  let png;
  if(factor===1)png=encodePng(img).toString('base64');
  else {
   const xs=footprint(0,w,d=>d*img.width/w,img.width);
   const ys=footprint(0,h,d=>d*img.height/h,img.height);
   const rgba=new Uint8Array(w*h*4);
   for(let j=0;j<h;j++)for(let k=0;k<w;k++)resample(img,0,0,xs[k],ys[j],rgba,(j*w+k)*4);
   png=encodePng({width:w,height:h,rgba}).toString('base64');
  }
  const title=`Reference: ${r.id}`,detail=`${img.width}×${img.height} native px · scale not normalized`;
  const short=(txt,room)=>txt.length>room?txt.slice(0,room-1)+'…':txt, chars=Math.floor((cellW-2*PAD)/7);
  markup+=`<g font-family="monospace" font-size="10"><title>${title} (${detail})${r.note?': '+escapeXml(r.note):''}</title><text x="${x}" y="${top+14}" fill="#e8eaf5">${short(title,chars)}</text><text x="${x}" y="${top+28}" fill="#b8bfd8">${detail}</text><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${matte??'#202435'}"/><image x="${x}" y="${y}" width="${w}" height="${h}" xlink:href="data:image/png;base64,${png}"/>${r.note?`<text x="${x}" y="${y+h+14}" fill="#b8bfd8">${escapeXml(short(r.note,chars))}</text>`:''}</g>`;
  refs.push({id:r.id,size:[img.width,img.height],rect,...(r.note?{note:r.note}:{})});
 }
 return {width,height,markup,refs};
}
export async function spriteContact(dir,config,out,options={}){
 check(config===undefined||options.settings===undefined,'$review','Use a review JSON path or inline settings, not both.');
 const cfg=config===undefined?(options.settings===undefined?{}:options.settings):await settings(config);
 clean(cfg,['height','columns','mirror','clips','matte','scale','pixelsPerMeter','filter'],'$review');
 const filter=cfg.filter??'nearest';
 check(filter==='nearest'||filter==='smooth','$review.filter','Use nearest or smooth.');
 check(['height','scale','pixelsPerMeter'].filter(k=>Object.hasOwn(cfg,k)).length<=1,'$review','Use just one of height, scale, or pixelsPerMeter.');
 for(const k of ['scale','pixelsPerMeter'])if(Object.hasOwn(cfg,k))check(Number.isFinite(cfg[k])&&cfg[k]>0,'$review.'+k,'Use a positive number.');
 const matte=cfg.matte;
 check(matte===undefined||(typeof matte==='string'&&/^#[0-9a-fA-F]{6}$/.test(matte)),'$review.matte','Use an opaque #RRGGBB review color.');
 let scaleHeight=integer(cfg.height??72,16,512,'$review.height');
 const cols=integer(cfg.columns??6,1,12,'$review.columns');
 check(cfg.mirror===undefined||typeof cfg.mirror==='boolean','$review.mirror','Use true or false.');
 let width,height,rgba,scale,tiles,m;
 const byClip=new Map();
 await spritePreflight(dir,undefined,{
  manifest(manifest){
   m=manifest;const [fw,fh]=m.frameSize,[px,py]=m.pivot;
   if(cfg.pixelsPerMeter!==undefined)check(Number.isFinite(m.pixelsPerMeter)&&m.pixelsPerMeter>0,
    '$review.pixelsPerMeter','This atlas has no source pixelsPerMeter. Use explicit scale for external atlases.');
   scale=cfg.scale??(cfg.pixelsPerMeter===undefined?scaleHeight/fh:cfg.pixelsPerMeter/m.pixelsPerMeter);
   if(cfg.scale!==undefined||cfg.pixelsPerMeter!==undefined){
    scaleHeight=fh*scale;
    check(scaleHeight>=1&&scaleHeight<=512,'$review','Scale must produce a logical height of 1–512 px.');
   }
   const tileWidth=Math.max(160,2*(Math.ceil(Math.max(px,fw-px)*scale)+PAD));
   const y=Math.ceil(py*scale)+PAD,tileHeight=y+Math.ceil((fh-py)*scale)+PAD+FOOTER;
   const configClips=cfg.clips===undefined?Object.keys(m.clips).map(clip=>({clip})):cfg.clips;
   check(Array.isArray(configClips)&&configClips.length>=1&&configClips.length<=24,'$review.clips','Select 1–24 known clips.');
   const pending=[];
   for(const [ci,entry] of configClips.entries()){
    const p='$review.clips.'+ci;
    clean(entry,['clip','samples'],p);
    check(typeof entry.clip==='string'&&Object.hasOwn(m.clips,entry.clip),p+'.clip','Unknown clip. Available: '+Object.keys(m.clips).join(', ')+'.');
    const id=entry.clip,c=m.clips[id];
    for(const [j,sel] of selects(c,entry.samples,p+'.samples').entries()){
     const {index,at,...cue}=sample(m,id,c,sel,p+'.samples.'+j);
     for(const mirror of cfg.mirror?[false,true]:[false]){
      pending.push({clip:id,frame:index,at,frameTime:c.frames[index].time,...cue,mirror});
      check(pending.length<=MAX_TILES,p,'Limit is 48 tiles including mirrored poses; select fewer poses.');
     }
    }
   }
   const columns=Math.min(cols,pending.length);
   width=columns*tileWidth;height=Math.ceil(pending.length/columns)*tileHeight;
   check(width<=4096&&height<=4096&&width*height<=4_194_304,'$review','Sheet is too large; reduce height, samples, or columns.');
   rgba=new Uint8Array(width*height*4);
   tiles=pending.map((t,i)=>{
    const x=i%columns*tileWidth,top=Math.floor(i/columns)*tileHeight;
    const tile={...t,visiblePixels:0,rect:[x,top,tileWidth,tileHeight],pivot:[x+tileWidth/2,top+y]};
    const list=byClip.get(tile.clip)??[];list.push(tile);byClip.set(tile.clip,list);return tile;
   });
  },
  atlas(id,sheet){
   for(const tile of byClip.get(id)??[]){
    const f=m.clips[id].frames[tile.frame],[sx,sy,sw,sh]=f.rect,[ox,oy]=f.offset??[0,0];
    const [tileX,tileY,w,h]=tile.rect, [ax,ay]=tile.pivot,[px,py]=m.pivot;
    const flip=tile.mirror?-1:1;
    if(filter==='smooth'&&scale<1){
     const xs=footprint(tileX,tileX+w,x=>px+flip*(x-ax)/scale-ox,sw);
     const ys=footprint(tileY,tileY+h-FOOTER,y=>py+(y-ay)/scale-oy,sh);
     for(let y=0;y<ys.length;y++)if(ys[y].length)for(let x=0;x<xs.length;x++){
      const o=((tileY+y)*width+tileX+x)*4;
      if(resample(sheet,sx,sy,xs[x],ys[y],rgba,o))tile.visiblePixels++;
     }
     continue;
    }
    for(let y=tileY;y<tileY+h-FOOTER;y++){
     const v=Math.floor(py+(y+.5-ay)/scale)-oy;
     if(v<0||v>=sh)continue;
     for(let x=tileX;x<tileX+w;x++){
      const u=Math.floor(px+flip*(x+.5-ax)/scale)-ox;
      if(u<0||u>=sw)continue;
      const i=((sy+v)*sheet.width+sx+u)*4,o=(y*width+x)*4;
      if(sheet.rgba[i+3]!==0){rgba.set(sheet.rgba.subarray(i,i+4),o);tile.visiblePixels++;}
     }
    }
   }
  }
 },{manifest:options.manifest});
 const png=encodePng({width,height,rgba});
 let poses=png;
 if(matte){
  const rgb=[1,3,5].map(i=>parseInt(matte.slice(i,i+2),16));
  for(let i=0;i<rgba.length;i+=4){
   const a=rgba[i+3]/255;
   for(let j=0;j<3;j++)rgba[i+j]=Math.round(rgba[i+j]*a+rgb[j]*(1-a));
   rgba[i+3]=255;
  }
  poses=encodePng({width,height,rgba});
 }
 const files=['poses.png','review.svg','poses.json'];
 const panels=await referencePanels(options.references??[],width,height,matte);
 const receipt={ok:true,format:'meshmint.sprite-contact.v1',size:[width,height],frameHeight:scaleHeight,scale,filter,...(cfg.pixelsPerMeter===undefined?{}:{pixelsPerMeter:cfg.pixelsPerMeter}),...(panels.refs.length?{reviewSize:[panels.width,panels.height],references:panels.refs}:{}),...(matte?{matte}:{}),blankTiles:tiles.filter(t=>t.visiblePixels===0).length,files,tiles};
 const backgrounds=[],labels=[];
 for(const {rect:[x,y,w,h],pivot:[,ay],clip,frame,at,cue,mirror} of tiles){
  backgrounds.push(`<rect x="${x+1}" y="${y+1}" width="${w-2}" height="${h-2}" rx="4" fill="${matte??'#202435'}" stroke="#3b4056"/><path d="M ${x+6},${ay} H ${x+w-6}" stroke="#777d9b" stroke-width="1" opacity=".35"/>`);
  const label=clip.length>22?clip.slice(0,21)+'…':clip;
  const timestamp=(at===0?'0':at.toFixed(4).replace(/0+$/,'').replace(/\.$/,''))+'s';
  const event=cue?(cue.length>12?cue.slice(0,11)+'…':cue):'frame '+frame;
  if(matte)labels.push(`<rect x="${x+1}" y="${y+h-FOOTER}" width="${w-2}" height="${FOOTER-2}" rx="2" fill="#202435"/>`);
  labels.push(`<text x="${x+7}" y="${y+h-18}" fill="#e8eaf5">${label}${mirror?' ↔':''}</text><text x="${x+7}" y="${y+h-6}" fill="#b8bfd8">${event} · ${timestamp}</text>`);
 }
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${panels.width}" height="${panels.height}" viewBox="0 0 ${panels.width} ${panels.height}"><rect width="100%" height="100%" fill="#121421"/>${backgrounds.join('')}<image width="${width}" height="${height}" xlink:href="data:image/png;base64,${png.toString('base64')}"/><g font-family="monospace" font-size="10">${labels.join('')}</g>${panels.markup}</svg>\n`;
 try{await mkdir(out);}catch(e){if(e.code==='EEXIST')fail('$output','Choose a fresh output directory; existing files are untouched.');throw e;}
 await Promise.all([writeFile(join(out,files[0]),poses,{flag:'wx'}),writeFile(join(out,files[1]),svg,{flag:'wx'}),
  writeFile(join(out,files[2]),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'})]);
 return {...receipt,tiles:tiles.length};
}
