import {AuditInputError,coverageLine,type AuditFinding,type AuditSeverity} from './audit.js';
import {outcome,type Unchecked} from './outcome.js';

/**
 * Audit a sprite sheet against its manifest: MeshMint manifests (meshmint.sprite-directions.v1, meshmint.sprite.v1),
 * TexturePacker JSON (hash or array) or a generic {frames:[{rect:[x,y,w,h], pivot?:[x,y]}], pivot?} form.
 * Checks frames in bounds and apart, consistent sizes, content clipped at a frame edge, empty frames, pivots, stale
 * alphaBounds, and that the ground contact row stays put relative to the pivot across frames of one clip.
 */
export type SpriteAuditOptions={
 /** For a per-clip meshmint.sprite.v1 manifest with several clips: the clip this sheet holds. */
 clip?:string;
 /** Alpha (0-255) at or above which a pixel counts as content. Default 8. */
 alpha?:number;
 /** Pixels the ground contact row may move relative to the pivot across frames of one clip. Default 2. */
 groundTolerance?:number;
 strict?:boolean;
};
export type SpriteFrame={id:string;group:string;rect:[number,number,number,number];size:[number,number];offset:[number,number];pivot?:[number,number];alphaBounds?:[number,number,number,number]};
export type SpriteAuditReport=ReturnType<typeof outcome>&{warnings:AuditFinding[];info:AuditFinding[];counts:{errors:number;warnings:number;info:number};
 /** One line for people: what was found, and what was not verified. */
 coverage:string;
 format:string;sheet:{width:number;height:number};frames:number;
 groups:{group:string;frames:number;groundRow:[number,number]|null;empty:number}[]};
type Pixels={width:number;height:number;rgba:Uint8Array};

const bad=(path:string,message:string):never=>{throw new AuditInputError(path,message);};
const isObj=(v:unknown):v is Record<string,any>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const ints=(a:unknown,n:number):a is number[]=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
const groupOf=(name:string)=>name.replace(/\.(png|webp|jpe?g)$/i,'').replace(/[-_ .]?\d+$/,'')||name;

/** Read a manifest into frames in sheet pixels. Frame pivots are in frame pixels (x right, y down). */
export function spriteFrames(manifest:unknown,clip?:string):{format:string;frames:SpriteFrame[];sheetSize?:[number,number];unchecked:Unchecked[]}{
 if(!isObj(manifest))return bad('$manifest','Expected a JSON object.');
 const m=manifest,unchecked:Unchecked[]=[];
 const pivotPx=(p:unknown,size:[number,number]):[number,number]|undefined=>ints(p,2)?[p[0],p[1]]:isObj(p)&&Number.isFinite(p.x)&&Number.isFinite(p.y)?(p.x<=1&&p.y<=1&&p.x>=0&&p.y>=0?[p.x*size[0],p.y*size[1]]:[p.x,p.y]):undefined;
 if(m.format==='meshmint.sprite-directions.v1'){
  if(!ints(m.frameSize,2)||!Array.isArray(m.frames))return bad('$manifest','Expected frameSize and frames.');
  const pivot=ints(m.pivot,2)?[m.pivot[0],m.pivot[1]] as [number,number]:undefined;
  return {format:m.format,sheetSize:ints(m.sheetSize,2)?[m.sheetSize[0],m.sheetSize[1]]:undefined,unchecked,frames:m.frames.map((f:any,i:number)=>{
   if(!ints(f?.rect,4))bad('$manifest.frames.'+i,'Expected rect [x,y,w,h].');
   return {id:(f.clip??'clip')+'/d'+(f.direction??0)+'/f'+(f.frame??i),group:(f.clip??'clip')+'/d'+(f.direction??0),rect:f.rect,size:[m.frameSize[0],m.frameSize[1]],offset:[0,0],
    ...(pivot?{pivot}:{}),...(ints(f.alphaBounds,4)?{alphaBounds:f.alphaBounds}:{})};
  })};
 }
 if(m.format==='meshmint.sprite.v1'){
  if(!ints(m.frameSize,2)||!isObj(m.clips))return bad('$manifest','Expected frameSize and clips.');
  const ids=Object.keys(m.clips),id=clip??(ids.length===1?ids[0]:undefined);
  if(id===undefined||!isObj(m.clips[id]))return bad('$options.clip',ids.length>1?'This manifest has one sheet per clip ('+ids.join(', ')+'); name the clip this sheet holds.':'Unknown clip '+clip+'.');
  const c=m.clips[id],trimmed=m.packing==='alpha-trim-v1',pivot=ints(m.pivot,2)?[m.pivot[0],m.pivot[1]] as [number,number]:undefined;
  return {format:m.format+(trimmed?' (alpha-trim-v1)':''),sheetSize:ints(c.sheetSize,2)?[c.sheetSize[0],c.sheetSize[1]]:undefined,unchecked,frames:(c.frames??[]).map((f:any,i:number)=>{
   if(!ints(f?.rect,4))bad('$manifest.clips.'+id+'.frames.'+i,'Expected rect [x,y,w,h].');
   const offset:[number,number]=trimmed&&ints(f.offset,2)?[f.offset[0],f.offset[1]]:[0,0];
   return {id:id+'/f'+i,group:id,rect:f.rect,size:[m.frameSize[0],m.frameSize[1]],offset,...(pivot?{pivot}:{}),...(ints(f.alphaBounds,4)?{alphaBounds:f.alphaBounds}:{})};
  })};
 }
 // TexturePacker hash/array, or the generic form.
 const list:[string,any][]=Array.isArray(m.frames)?m.frames.map((f:any,i:number)=>[typeof f?.filename==='string'?f.filename:typeof f?.name==='string'?f.name:typeof f?.id==='string'?f.id:'frame '+i,f]):isObj(m.frames)?Object.entries(m.frames):bad('$manifest.frames','Expected frames: a list of {rect:[x,y,w,h], pivot?} or a TexturePacker frames object.');
 const sheet=ints(m.sheetSize,2)?[m.sheetSize[0],m.sheetSize[1]] as [number,number]:isObj(m.meta?.size)&&Number.isFinite(m.meta.size.w)?[m.meta.size.w,m.meta.size.h] as [number,number]:undefined;
 let rotated=0;
 const frames=list.map(([name,f],i):SpriteFrame=>{
  const r=ints(f?.rect,4)?f.rect:isObj(f?.frame)?[f.frame.x,f.frame.y,f.frame.w,f.frame.h]:bad('$manifest.frames.'+i,'Expected rect [x,y,w,h] or frame {x,y,w,h}.');
  if(f.rotated)rotated++;
  const source:[number,number]=isObj(f.sourceSize)?[f.sourceSize.w,f.sourceSize.h]:ints(f.size,2)?[f.size[0],f.size[1]]:[r[2],r[3]];
  const offset:[number,number]=f.trimmed&&isObj(f.spriteSourceSize)?[f.spriteSourceSize.x,f.spriteSourceSize.y]:[0,0];
  const pivot=pivotPx(f.pivot,source)??pivotPx(m.pivot,source);
  return {id:name,group:typeof f.group==='string'?f.group:typeof f.clip==='string'?f.clip:groupOf(name),rect:r,size:source,offset,...(pivot?{pivot}:{}),...(ints(f.alphaBounds,4)?{alphaBounds:f.alphaBounds}:{})};
 });
 if(rotated)unchecked.push({area:'rotated-frames',reason:rotated+' frames are stored rotated; their edges and pivots are checked as stored.'});
 return {format:isObj(m.meta)&&typeof m.meta.app==='string'?'texturepacker':'generic',frames,...(sheet?{sheetSize:sheet}:{}),unchecked};
}

export function auditSpriteSheet(sheet:Pixels,manifest:unknown,options:SpriteAuditOptions={}):SpriteAuditReport{
 const o=options;
 if(!isObj(o))bad('$options','Expected an options object.');
 for(const k of Object.keys(o))if(!['clip','alpha','groundTolerance','strict'].includes(k))bad('$options.'+k,'Unknown option. Use clip, alpha, groundTolerance or strict.');
 if(o.alpha!==undefined&&!(Number.isInteger(o.alpha)&&o.alpha>=1&&o.alpha<=255))bad('$options.alpha','Use 1-255.');
 if(o.groundTolerance!==undefined&&!(Number.isFinite(o.groundTolerance)&&o.groundTolerance>=0))bad('$options.groundTolerance','Use pixels, 0 or more.');
 const {format,frames,sheetSize,unchecked}=spriteFrames(manifest,o.clip);
 const A=o.alpha??8,tolerance=o.groundTolerance??2,findings:AuditFinding[]=[],checked=['frame-bounds','frame-overlap','frame-size','empty-frames','clipped-content','pivot','ground-row'];
 const add=(code:string,severity:AuditSeverity,path:string,message:string,fix:string,extra:Partial<AuditFinding>={})=>{findings.push({code,severity,path,message,fix,...extra});};
 const W=sheet.width,H=sheet.height;
 if(sheetSize&&(sheetSize[0]!==W||sheetSize[1]!==H))add('SPRITE_SHEET_SIZE','error','$sheet','The sheet is '+W+' x '+H+'; the manifest says '+sheetSize.join(' x ')+'. The manifest belongs to another export, or the sheet was resized.','Export the sheet and manifest together, without resizing.',{value:[W,H],limit:sheetSize});
 if(!frames.length)add('SPRITE_NO_FRAMES','error','$manifest.frames','The manifest lists no frames.','Export the manifest with its frames.');
 const inside=frames.map(f=>Number.isInteger(f.rect[0])&&Number.isInteger(f.rect[1])&&f.rect[2]>0&&f.rect[3]>0&&f.rect[0]>=0&&f.rect[1]>=0&&f.rect[0]+f.rect[2]<=W&&f.rect[1]+f.rect[3]<=H);
 frames.forEach((f,i)=>{if(!inside[i])add('SPRITE_FRAME_OUT_OF_BOUNDS','error','$frames.'+f.id,'Frame '+f.id+' ['+f.rect.join(', ')+'] is not inside the '+W+' x '+H+' sheet.','Fix the frame rectangle, or re-export the sheet and manifest together.',{where:{frame:f.id},value:f.rect});});
 // Overlaps: sort by x, sweep.
 const order=frames.map((_,i)=>i).sort((a,b)=>frames[a].rect[0]-frames[b].rect[0]);let overlaps=0;
 for(let a=0;a<order.length&&overlaps<20;a++)for(let b=a+1;b<order.length;b++){
  const p=frames[order[a]].rect,q=frames[order[b]].rect;if(q[0]>=p[0]+p[2])break;
  if(q[1]<p[1]+p[3]&&p[1]<q[1]+q[3]){overlaps++;add('SPRITE_FRAME_OVERLAP','error','$frames.'+frames[order[b]].id,'Frames '+frames[order[a]].id+' and '+frames[order[b]].id+' overlap, so one shows pixels of the other.','Re-pack the sheet with no shared pixels between frames.',{where:{frame:frames[order[b]].id}});}
 }
 const sizes=new Map<string,string[]>();for(const f of frames){const k=f.size.join('x');sizes.set(k,[...(sizes.get(k)??[]),f.id]);}
 if(sizes.size>1){const sorted=[...sizes].sort((a,b)=>b[1].length-a[1].length);
  add('SPRITE_FRAME_SIZE_MISMATCH','warning','$frames','Frames have '+sizes.size+' sizes: '+sorted.map(([k,v])=>k+' ('+v.length+')').join(', ')+'. Engines that play a clip at one frame size stretch or shift the odd ones.','Export every frame at '+sorted[0][0]+' (pad, do not scale).',{value:[...sizes.keys()]});}
 // Per-frame content.
 type Stat={bounds:[number,number,number,number]|null;edges:string[];ground:number|null};
 const stats=frames.map((f,i):Stat=>{
  if(!inside[i])return {bounds:null,edges:[],ground:null};
  const [x0,y0,w,h]=f.rect;let minX=Infinity,minY=Infinity,maxX=-1,maxY=-1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(sheet.rgba[4*((y0+y)*W+x0+x)+3]>=A){if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;}
  if(maxX<0)return {bounds:null,edges:[],ground:null};
  // A trimmed frame only clips at edges that are the logical frame's edges.
  const edges:string[]=[],[ox,oy]=f.offset;
  if(minX===0&&ox===0)edges.push('left');if(maxX===w-1&&ox+w>=f.size[0])edges.push('right');
  if(minY===0&&oy===0)edges.push('top');if(maxY===h-1&&oy+h>=f.size[1])edges.push('bottom');
  return {bounds:[minX+ox,minY+oy,maxX-minX+1,maxY-minY+1],edges,ground:maxY+oy};
 });
 const empty=frames.filter((_,i)=>inside[i]&&!stats[i].bounds);
 if(empty.length)add('SPRITE_EMPTY_FRAME','warning','$frames','Frames with no visible pixels (alpha below '+A+'): '+empty.slice(0,12).map(f=>f.id).join(', ')+(empty.length>12?', ...':'')+'. The sprite blinks out when they play.','Re-render them (the camera or the pose missed the asset), or drop them from the clip.',{value:empty.length});
 const clipped=frames.map((f,i)=>({f,e:stats[i].edges})).filter(x=>x.e.length);
 if(clipped.length){
  const byGroup=new Map<string,typeof clipped>();for(const c of clipped)byGroup.set(c.f.group,[...(byGroup.get(c.f.group)??[]),c]);
  for(const [g,list] of byGroup)add('SPRITE_CLIPPED','warning','$frames.'+g,list.length+' frame'+(list.length>1?'s':'')+' of '+g+' have content touching the frame edge, so it is most likely cut off: '+list.slice(0,8).map(c=>c.f.id+' ('+c.e.join(', ')+')').join(', ')+(list.length>8?', ...':'')+'.',
   'Render with a larger frame or a lower pixels-per-meter, or leave at least 1 px of transparent margin.',{where:{group:g},value:list.length});
 }
 frames.forEach((f,i)=>{
  const b=stats[i].bounds;
  if(f.alphaBounds&&b&&f.alphaBounds.some((v,k)=>Math.abs(v-b[k])>1))add('SPRITE_ALPHA_BOUNDS_STALE','warning','$frames.'+f.id,'Frame '+f.id+': the manifest\'s alphaBounds ['+f.alphaBounds.join(', ')+'] do not match the pixels ['+b.join(', ')+']. The sheet was edited or belongs to another export.','Export the sheet and manifest together.',{where:{frame:f.id},value:b,limit:f.alphaBounds});
  if(f.pivot&&(f.pivot[0]<0||f.pivot[1]<0||f.pivot[0]>f.size[0]||f.pivot[1]>f.size[1]))add('SPRITE_PIVOT_OUTSIDE','warning','$frames.'+f.id,'Frame '+f.id+'\'s pivot ['+f.pivot.join(', ')+'] is outside its '+f.size.join(' x ')+' frame.','Put the pivot at the ground point inside the frame.',{where:{frame:f.id},value:f.pivot});
 });
 // Per group: pivots agree, and the ground contact row keeps its distance to the pivot.
 const groups:SpriteAuditReport['groups']=[];
 const names=[...new Set(frames.map(f=>f.group))];
 for(const g of names){
  const idx=frames.map((f,i)=>f.group===g?i:-1).filter(i=>i>=0);
  const pivots=idx.map(i=>frames[i].pivot).filter((p):p is [number,number]=>!!p);
  if(pivots.length>1&&pivots.some(p=>Math.abs(p[0]-pivots[0][0])>0.5||Math.abs(p[1]-pivots[0][1])>0.5))
   add('SPRITE_PIVOT_INCONSISTENT','warning','$frames.'+g,'Frames of '+g+' have different pivots ('+[...new Set(pivots.map(p=>p.map(v=>Math.round(v*10)/10).join(',')))].slice(0,6).join(' / ')+'), so the sprite jumps when the frame changes.','Use one pivot (the ground point) for every frame of a clip.',{where:{group:g}});
  const rows=idx.filter(i=>stats[i].ground!==null).map(i=>({i,d:stats[i].ground!-(frames[i].pivot?.[1]??0)}));
  const lo=rows.length?Math.min(...rows.map(r=>r.d)):null,hi=rows.length?Math.max(...rows.map(r=>r.d)):null;
  groups.push({group:g,frames:idx.length,groundRow:lo===null?null:[lo,hi!],empty:idx.filter(i=>inside[i]&&!stats[i].bounds).length});
  if(rows.length>1&&hi!-lo!>tolerance){
   const low=rows.find(r=>r.d===lo)!,high=rows.find(r=>r.d===hi)!;
   add('SPRITE_GROUND_DRIFT','warning','$frames.'+g,'In '+g+', the lowest visible row moves '+(hi!-lo!)+' px relative to the pivot across frames ('+frames[low.i].id+': '+lo+', '+frames[high.i].id+': '+hi+'). Feet or base bob or slide against the ground unless the motion is meant to leave it (a jump).',
    'Keep the contact frames at one height (plant the feet), or re-render with the same camera and pivot for every frame.',{where:{group:g},value:hi!-lo!,limit:tolerance});
  }
  // Content entirely above the pivot row floats above the point the game anchors to the ground.
  const above=rows.filter(r=>r.d< -tolerance);
  if(frames[idx[0]].pivot&&above.length===rows.length&&rows.length)add('SPRITE_ABOVE_PIVOT','warning','$frames.'+g,'Every visible frame of '+g+' ends at least '+(-Math.max(...above.map(r=>r.d)))+' px above the pivot row, so it floats above the ground point.','Move the pivot to the ground contact (the lowest visible row), unless the sprite is meant to hover.',{where:{group:g},value:Math.max(...above.map(r=>r.d))});
 }
 const order2:Record<AuditSeverity,number>={error:0,warning:1,info:2};
 const all=findings.map(f=>o.strict&&f.severity==='warning'?{...f,severity:'error' as const}:f).sort((a,b)=>order2[a.severity]-order2[b.severity]);
 const warnings=all.filter(f=>f.severity!=='info'),info=all.filter(f=>f.severity==='info'),errors=all.filter(f=>f.severity==='error').length;
 unchecked.push({area:'frame-content',reason:'What the frames show is not judged: pose, art, direction order, animation timing and whether a frame belongs to its clip. Pixels count as content from alpha '+A+'; the ground row may move '+tolerance+' px.',enable:'Look at the sheet, or play the clip in the engine.'},
  {area:'task-requirements',reason:'Frame count, frame size, clip names and directions are not checked against what the task asked for.',enable:'Check them against the request yourself.'});
 const counts={errors,warnings:warnings.length-errors,info:info.length};
 return {...outcome({ok:errors===0,checked,unchecked,warnings}),warnings,info,counts,coverage:coverageLine(counts,unchecked),format,sheet:{width:W,height:H},frames:frames.length,groups};
}
