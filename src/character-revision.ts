import {compileAsync} from './compile-async.js';
import type {Compiled} from './compile.js';
import type {NodeRecipe,Recipe,Shape,V3} from './types.js';

export type CharacterEdit={
 /** Exact authored part ID, or slash-separated group/part path. */
 part:string;
 scaleBy?:V3;
 material?:string;
 /** Replacement shape in the same local frame. Indexed weight bindings cannot be replaced. */
 shape?:Shape;
 /** Moves authored mesh vertices by index without changing their topology or weight rows. */
 vertexOffsets?:Readonly<Record<string,V3>>;
};
const vec=(v:unknown):v is V3=>Array.isArray(v)&&v.length===3&&v.every(x=>typeof x==='number'&&Number.isFinite(x));
const eq=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const clipSignature=(c:Compiled)=>c.clips.map(clip=>[clip.name,clip.duration,clip.loop,clip.channels.map(ch=>[c.nodes[ch.node].name,ch.path,ch.interpolation,[...ch.times],[...ch.values]])]);

/** Revise authored mesh parts transactionally; no generic retargeting is attempted. */
export async function reviseCharacter(recipe:Recipe,edits:readonly CharacterEdit[]){
 const before=await compileAsync(recipe), selected=new Map<string,CharacterEdit>();
 if(!Array.isArray(edits)||edits.length===0)throw Error('Supply at least one character edit.');
 const paths=new Map<string,string[]>();
 function index(parts:readonly NodeRecipe[], prefix:string){
  for(const item of parts){
   const path=prefix+item.id;
   if('parts' in item)index(item.parts,path+'/');
   else if('shape' in item){const hits=paths.get(item.id)??[];hits.push(path);paths.set(item.id,hits);}
  }
 }
 index(recipe.parts,'');
 const all=[...paths.values()].flat();
 for(const edit of edits){
  if(!edit||typeof edit.part!=='string'||Object.keys(edit).some(k=>!['part','scaleBy','material','shape','vertexOffsets'].includes(k)))throw Error('Invalid character edit.');
  const hits=edit.part.includes('/')?all.filter(path=>path===edit.part):paths.get(edit.part)??[];
  if(hits.length!==1)throw Error('Select one authored mesh part: '+edit.part+(hits.length?' (ambiguous)':' (not found; component instances are not editable)'));
  if(selected.has(hits[0]))throw Error('Duplicate edit for '+hits[0]+'. Combine its fields.');
  if(edit.scaleBy!==undefined&&(!vec(edit.scaleBy)||edit.scaleBy.some((x:number)=>x<=0)))throw Error('Expected positive scaleBy for '+hits[0]);
  if(edit.material!==undefined&&!Object.hasOwn(recipe.palette,edit.material))throw Error('Unknown material '+edit.material+' for '+hits[0]);
  if(edit.shape!==undefined&&(!edit.shape||typeof edit.shape!=='object'||typeof edit.shape.shape!=='string'))throw Error('Expected an authored replacement shape for '+hits[0]);
  if(edit.vertexOffsets!==undefined&&(!edit.vertexOffsets||typeof edit.vertexOffsets!=='object'||Array.isArray(edit.vertexOffsets)))throw Error('Expected indexed vertexOffsets for '+hits[0]);
  if(edit.shape!==undefined&&edit.vertexOffsets!==undefined)throw Error('Use either shape or vertexOffsets for '+hits[0]);
  if(edit.shape===undefined&&edit.vertexOffsets===undefined&&edit.scaleBy===undefined&&edit.material===undefined)throw Error('Empty character edit for '+hits[0]);
  selected.set(hits[0],edit);
 }
 function revise(parts:readonly NodeRecipe[],prefix:string):NodeRecipe[]{
  return parts.map(item=>{
   const path=prefix+item.id;
   if('parts' in item)return {...item,parts:revise(item.parts,path+'/')};
   const edit=selected.get(path);
   if(!edit||!('shape' in item))return item;
   let next=item;
   if(edit.shape){
    if(Object.keys(edit.shape).some(k=>['id','material','at','rotate','scale','skin','surfaces','shade','crease','uv'].includes(k)))throw Error(path+' replacement must contain only shape fields.');
    if(item.skin&&'weights' in item.skin)throw Error(path+' uses indexed weights; use vertexOffsets or scaleBy to preserve vertex identity.');
    if(item.surfaces)throw Error(path+' has face-specific finishes; replacement may invalidate face IDs. Use vertexOffsets or scaleBy.');
    const {id,material,at,rotate,scale,shade,crease,uv,skin}=item;
    next={...edit.shape,id,material,at,rotate,scale,shade,crease,uv,skin};
   }
   if(edit.vertexOffsets){
    if(item.shape!=='mesh')throw Error(path+' requires an authored mesh for vertexOffsets.');
    const vertices=[...item.vertices];
    for(const [key,d] of Object.entries(edit.vertexOffsets)){
     const i=Number(key);
     if(!Number.isSafeInteger(i)||String(i)!==key||i<0||i>=vertices.length||!vec(d))throw Error('Invalid vertex offset '+key+' for '+path);
     const [x,y,z]=vertices[i];vertices[i]=[x+d[0],y+d[1],z+d[2]];
    }
    next={...item,vertices};
   }
   if(edit.material!==undefined)next={...next,material:edit.material};
   if(edit.scaleBy){const [x,y,z]=next.scale??[1,1,1], [a,b,c]=edit.scaleBy;next={...next,scale:[x*a,y*b,z*c]};}
   return next;
  });
 }
 const revised={...recipe,parts:revise(recipe.parts,'')}, after=await compileAsync(revised);
 if(!eq(before.report.sockets,after.report.sockets)||!eq(before.report.colliders,after.report.colliders))
  throw Error('Character edit moved a socket or collider. Disable automatic grounding before establishing your revision baseline, or use a silhouette edit that preserves the grounded footprint.');
 if(!eq(clipSignature(before),clipSignature(after)))throw Error('Character edit changed compiled animation keys. Use vertexOffsets or replace geometry instead of scaling an animated stretch target.');
 const rigs=(c:Compiled)=>c.skins.map(s=>[s.name,s.parts,s.joints.map(i=>c.nodes[i].name),[...s.inverse]]);
 if(!eq(rigs(before),rigs(after)))throw Error('Character edit changed the rig bind pose or part mapping.');
 return {recipe:revised,report:{edits:[...selected.keys()],before:before.report,after:after.report}};
}
