import {RecipeError} from './compile.js';
import {buildEditable,supportsFaceTopology} from './editing.js';
import type {Material,NodeRecipe,Part,Recipe,UVOptions,V2} from './types.js';

export type AtlasPixels={width:number;height:number;rgba:Uint8Array};
export type AtlasTarget={part:string;component?:string;map:Readonly<Record<string,string>>};
export type AtlasOptions={targets:readonly AtlasTarget[];padding?:number;maxSize?:number;materialId?:string;
 material?:Pick<Exclude<Material,string>,'roughness'|'metallic'|'alphaMode'|'alphaCutoff'|'doubleSided'>};
type Rect={x:number;y:number;width:number;height:number};
type Region=NonNullable<UVOptions['region']>;
type Slot={tile:string;pixels:Rect;padded:Rect;uv:Region};
type Rendered={bitmap:AtlasPixels;slots:Slot[];contentOccupancy:number;paddedOccupancy:number};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'ATLAS',path,message,severity:'error'}])};
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
const pathKey=(path:string,key:string)=>path+'['+JSON.stringify(key)+']';
const overlap=(a:Rect,b:Rect)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
const contains=(a:Rect,b:Rect)=>a.x<=b.x&&a.y<=b.y&&a.x+a.width>=b.x+b.width&&a.y+a.height>=b.y+b.height;
function split(a:Rect,b:Rect):Rect[]{
 if(!overlap(a,b))return [a];
 const right=a.x+a.width,bottom=a.y+a.height,xx=b.x+b.width,yy=b.y+b.height;
 return [
  {x:a.x,y:a.y,width:b.x-a.x,height:a.height},
  {x:xx,y:a.y,width:right-xx,height:a.height},
  {x:a.x,y:a.y,width:a.width,height:b.y-a.y},
  {x:a.x,y:yy,width:a.width,height:bottom-yy},
 ].filter(r=>r.width>0&&r.height>0);
}
const obj=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(v);
const num=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max;

function pack(tiles:Map<string,AtlasPixels>,padding:number,maxSize:number):Rendered{
 const order=[...tiles].sort(([a,x],[b,y])=>Math.max(y.width,y.height)-Math.max(x.width,x.height)||y.width*y.height-x.width*x.height||cmp(a,b));
 const pad=padding*2,contentArea=order.reduce((n,[,t])=>n+t.width*t.height,0),paddedArea=order.reduce((n,[,t])=>n+(t.width+pad)*(t.height+pad),0);
 for(const [key,t] of order)if(Math.max(t.width,t.height)+pad>maxSize)fail(pathKey('$atlas.tiles',key),'Tile and padding exceed '+maxSize+' px. Resize it or increase maxSize.');
 const fit=(size:number):Slot[]|undefined=>{
  let free:Rect[]=[{x:0,y:0,width:size,height:size}];
  const slots:Slot[]=[];
  for(const [tile,p] of order){
   const width=p.width+pad,height=p.height+pad;
   const sorted=free.filter(r=>r.width>=width&&r.height>=height).sort((a,b)=>
    Math.min(a.width-width,a.height-height)-Math.min(b.width-width,b.height-height)||
    Math.max(a.width-width,a.height-height)-Math.max(b.width-width,b.height-height)||a.y-b.y||a.x-b.x);
   if(!sorted.length)return;
   const {x,y}=sorted[0],padded={x,y,width,height},left=x+padding,top=y+padding;
   const pixels={x:left,y:top,width:p.width,height:p.height};
   // At least a two-pixel tile is required; UV endpoints sample first/last texel centers.
   slots.push({tile,pixels,padded,uv:[(left+.5)/size,(top+.5)/size,(left+p.width-.5)/size,(top+p.height-.5)/size]});
   const next=free.flatMap(r=>split(r,padded));
   free=next.filter((r,i)=>!next.some((q,j)=>i!==j&&contains(q,r)&&(!contains(r,q)||j<i)));
  }
  return slots;
 };
 for(let size=4;size<=maxSize;size*=2){
  if(size*size<paddedArea)continue;
  const slots=fit(size);if(!slots)continue;
  const rgba=new Uint8Array(size*size*4);
  for(const {tile,padded,pixels} of slots){
   const src=tiles.get(tile)!;
   for(let y=padded.y;y<padded.y+padded.height;y++){
    const sy=Math.max(0,Math.min(src.height-1,y-pixels.y));
    for(let x=padded.x;x<padded.x+padded.width;x++){
     const sx=Math.max(0,Math.min(src.width-1,x-pixels.x)),from=(sy*src.width+sx)*4,to=(y*size+x)*4;
     rgba[to]=src.rgba[from];rgba[to+1]=src.rgba[from+1];rgba[to+2]=src.rgba[from+2];rgba[to+3]=src.rgba[from+3];
    }
   }
  }
  if(slots.some((r,i)=>slots.slice(0,i).some(q=>overlap(r.padded,q.padded))))throw Error('Internal atlas packing overlap.');
  return {bitmap:{width:size,height:size,rgba},slots:slots.sort((a,b)=>cmp(a.tile,b.tile)),contentOccupancy:contentArea/(size*size),paddedOccupancy:paddedArea/(size*size)};
 }
 return fail('$atlas.maxSize','Tiles do not fit into one '+maxSize+' px page. Resize tiles or increase maxSize.');
}

/** Pack existing RGBA color tiles and apply the atlas to exact source face IDs; the caller supplies a PNG data URI encoder. */
export function createAtlas(recipe:Recipe,source:Readonly<Record<string,AtlasPixels>>,options:AtlasOptions,encode:(atlas:AtlasPixels)=>string){
 if(!obj(options))return fail('$atlas','Expected atlas options.');
 for(const k of Object.keys(options))if(!['targets','padding','maxSize','materialId','material'].includes(k))fail(pathKey('$atlas',k),'Unknown atlas option.');
 const {targets,padding=4,maxSize=1024,materialId='atlas',material={}}=options;
 if(!Array.isArray(targets)||targets.length<1||targets.length>128)fail('$atlas.targets','Specify 1–128 source part mappings.');
 if(!num(padding,1,32))fail('$atlas.padding','Use 1–32 pixels of edge padding.');
 if(!num(maxSize,4,4096)||(maxSize&(maxSize-1)))fail('$atlas.maxSize','Choose a power of two from 4 to 4096.');
 if(!id(materialId)||Object.hasOwn(recipe.palette,materialId)||Object.hasOwn(recipe.images??{},materialId))fail('$atlas.materialId','Choose an unused ID for the new material and image.');
 if(!obj(material)||Object.keys(material).some(k=>!['roughness','metallic','alphaMode','alphaCutoff','doubleSided'].includes(k)))fail('$atlas.material','Only roughness, metallic, alphaMode, alphaCutoff, and doubleSided can be set.');
 if(!obj(source)||Object.keys(source).length<1||Object.keys(source).length>128)fail('$atlas.tiles','Provide 1–128 tile images.');
 const tiles=new Map<string,AtlasPixels>(), mappings=new Map<Part,{name:string;maps:Map<string,string>;frames:ReturnType<typeof buildEditable>}>();
 let count=0;
 for(const [i,t] of (targets as readonly AtlasTarget[]).entries()){
  const p='$atlas.targets.'+i;
  if(!obj(t)||Object.keys(t).some(k=>!['part','component','map'].includes(k))||typeof t.part!=='string'||!t.part||!obj(t.map)||!Object.keys(t.map).length)
   fail(p,'Use {part, map:{faceId:tileId}, component?}.');
  if(t.component!==undefined&&typeof t.component!=='string')fail(p+'.component','Provide a component definition name.');
  const scope=t.component===undefined?recipe.parts:(Object.hasOwn(recipe.components??{},t.component)?recipe.components![t.component]:[]);
  const candidates:NodeRecipe[]=[];
  const scan=(nodes:readonly NodeRecipe[])=>{for(const n of nodes){if(n.id===t.part)candidates.push(n);if('parts' in n)scan(n.parts);}};scan(scope);
  const n=candidates[0];
  if(candidates.length!==1||!('shape' in n)||!supportsFaceTopology(n))return fail(p+'.part','Use one unambiguous named part with polygon faces (unbeveled box or mesh). Set component to edit a component definition.');
  let entry=mappings.get(n);
  if(!entry){entry={name:t.component===undefined?t.part:t.component+'/'+t.part,maps:new Map(),frames:buildEditable(n)};mappings.set(n,entry);}
  for(const [face,tile] of Object.entries(t.map)){
   const path=pathKey(p+'.map',face);
   if(++count>256)fail('$atlas.targets','Limit this page to 256 face assignments.');
   if(!entry.frames.topology.faces.some(f=>f.id===face))fail(path,'Unknown exact face. Run meshmint faces to list IDs.');
   if(entry.maps.has(face))fail(path,'Face is assigned twice.');
   if(!id(tile)||!Object.hasOwn(source,tile))fail(path,'Unknown tile ID.');
   const image=source[tile];
   if(!image||!num(image.width,2,4096)||!num(image.height,2,4096)||!(image.rgba instanceof Uint8Array)||image.rgba.length!==image.width*image.height*4)
    fail(pathKey('$atlas.tiles',tile),'Use a decoded RGBA tile with each side 2–4096 px.');
   tiles.set(tile,image);entry.maps.set(face,tile);
  }
 }
 for(const key of Object.keys(source))if(!tiles.has(key))fail(pathKey('$atlas.tiles',key),'Tile is unused. Map it to a face or remove it.');
 const {bitmap,slots,contentOccupancy,paddedOccupancy}=pack(tiles,padding,maxSize),byTile=new Map(slots.map(s=>[s.tile,s]));
 const assignments:{part:string;face:string;tile:string;localPixelsPerMeter:V2}[]=[];
 const walk=(nodes:readonly NodeRecipe[]):NodeRecipe[]=>nodes.map(n=>{
  if('parts' in n)return {...n,parts:walk(n.parts)};
  if(!('shape' in n))return n;
  const e=mappings.get(n);if(!e)return n;
  const surfaces=new Map(Object.entries(n.surfaces??{}));
  for(const [face,tile] of [...e.maps].sort(([a],[b])=>cmp(a,b))){
   const s=byTile.get(tile)!,idx=e.frames.topology.faces.findIndex(f=>f.id===face),f=e.frames.frames[idx];
   assignments.push({part:e.name,face,tile,localPixelsPerMeter:[(s.pixels.width-1)/(f.max[0]-f.min[0]),(s.pixels.height-1)/(f.max[1]-f.min[1])]});
   // Reset inherited UV options; other faces still keep the original rules.
   surfaces.set(face,{material:materialId,uv:{mode:'face',repeat:[1,1],offset:[0,0],rotate:0,region:s.uv}});
  }
  return {...n,surfaces:Object.fromEntries([...surfaces].sort(([a],[b])=>cmp(a,b)))};
 });
 const out:Recipe={...recipe,parts:walk(recipe.parts),
  ...(recipe.components?{components:Object.fromEntries(Object.entries(recipe.components).map(([k,v])=>[k,walk(v)]))}:{}),
  palette:{...recipe.palette,[materialId]:{...material,color:'#ffffff',texture:materialId}},
  images:{...recipe.images,[materialId]:encode(bitmap)},
 };
 return {recipe:out,bitmap,report:{width:bitmap.width,height:bitmap.height,padding,material:materialId,contentOccupancy,paddedOccupancy,overlaps:0,
  slots,assignments}};
}
