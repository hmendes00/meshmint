import {readFile,writeFile,mkdir,realpath,stat,lstat} from 'node:fs/promises';
import {dirname,join,relative,resolve,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {buildAsync,RecipeError} from '../dist/index.js';
import {MAX_SPRITE_CLIP_FRAMES} from '../sprites/player.mjs';
import {spriteAssetMetadata,spritePlan} from '../sprites/command.mjs';

const fail=(path,message)=>{throw new RecipeError([{code:'NPC_PROFILE',path,message,severity:'error'}]);};
const check=(valid,path,message)=>{if(!valid)fail(path,message);};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k);
const text=(x,limit)=>typeof x==='string'&&x.trim().length>0&&x.length<=limit;
const id=x=>typeof x==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(x);
const swatch=x=>typeof x==='string'&&/^#[a-f\d]{6}$/i.test(x);
const hash=b=>createHash('sha256').update(b).digest('hex');
const canonical=x=>Array.isArray(x)?x.map(canonical):object(x)
 ?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const fields=(x,path,keys)=>{
 check(object(x),path,'Expected an object.');
 for(const k of Object.keys(x))check(keys.includes(k),path+'.'+k,'Unknown field.');
 return x;
};
const list=(x,p,max,item)=>{
 check(Array.isArray(x)&&x.length<=max,p,'Expected an array of at most '+max+' items.');
 x.forEach((v,i)=>check(item(v),p+'.'+i,'Invalid value.'));
 return x;
};
const safeInt=x=>Number.isSafeInteger(x)&&x>0;
const budget=(x,p,keys)=>{
 fields(x,p,keys);
 for(const [k,v] of Object.entries(x))check(safeInt(v),p+'.'+k,'Expected a positive whole-number limit.');
 return x;
};
const spriteKeys=['width','height','orthoHeight','target','origin','fps','padding','margin','maxSheet','lighting','direction','position','ink','trim'];
const recipeBudgetKeys=['triangles','materials','bytes','textures','primitives'];
const spriteBudgetKeys=['maxPngBytes','maxDecodedRGBABytes','maxSheetSide'];
const shipBudgetKeys=['maxBytes','maxDecodedRGBABytes','maxSheetSide'];
const root='$profile';
async function readJson(file,path,max){
 let b;
 try{
  const s=await stat(file);
  check(s.isFile()&&s.size<=max,path,'Expected a regular JSON file up to '+max+' bytes.');
  b=await readFile(file,'utf8');
 }catch(e){if(e instanceof RecipeError)throw e;fail(path,'Cannot read JSON file ('+(e.code??'read error')+').');}
 try{return JSON.parse(b);}catch{fail(path,'Invalid JSON.');}
}

export async function npcProfile(file){
 const p=fields(await readJson(file,root,128*1024),root,['schemaVersion','id','version','guidance','references','sprite','review','rules']);
 check(p.schemaVersion===1,root+'.schemaVersion','Use schemaVersion: 1.');
 check(id(p.id),root+'.id','Use a lowercase identifier.');
 check(typeof p.version==='string'&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(p.version)&&p.version.length<=32,root+'.version','Use a numeric semantic version (e.g. 1.0.0).');
 const guidance=list(p.guidance??[],root+'.guidance',12,x=>text(x,240));
 const sprite=fields(p.sprite??{},root+'.sprite',spriteKeys);
 // Validate supplied camera fields independently, without inventing missing scene geometry.
 // npc-prepare makes the authoritative combined framing and sprite-cap checks.
 const style={...sprite}, cameraKeys=['target','origin','direction','position'];
 for(const k of cameraKeys)if(own(sprite,k)){
  const v=sprite[k];
  check(Array.isArray(v)&&v.length===3&&v.every(n=>typeof n==='number'&&Math.abs(n)<=10000),root+'.sprite.'+k,'Use finite [x,y,z] coordinates between -10000 and 10000.');
  delete style[k];
 }
 check(!own(sprite,'direction')||(!own(sprite,'position')&&sprite.direction.some(x=>x!==0)),root+'.sprite.direction','Use one nonzero direction or a camera position.');
 // Only aggregate layout fields can collide with a made-up frame; check their independent ranges.
 for(const [k,min,max] of [['width',64,512],['height',64,512],['maxSheet',128,2048],['padding',2,12]]){
  if(!own(sprite,k))continue;
  check(Number.isInteger(sprite[k])&&sprite[k]>=min&&sprite[k]<=max,root+'.sprite.'+k,'Use a whole number from '+min+' to '+max+'.');
  delete style[k];
 }
 spritePlan({orthoHeight:1,target:[0,0,0],...style,clips:[{clip:'check',fps:1}]},new Map([['check',{duration:0.1,loop:false}]]));
 const review=fields(p.review??{},root+'.review',['height','matte','scale','pixelsPerMeter','filter']);
 if(own(review,'height'))check(Number.isInteger(review.height)&&review.height>=16&&review.height<=512,root+'.review.height','Use a whole number from 16 to 512.');
 if(own(review,'matte'))check(swatch(review.matte),root+'.review.matte','Use an opaque #RRGGBB review color.');
 const sizing=['height','scale','pixelsPerMeter'].filter(k=>own(review,k));
 check(sizing.length<=1,root+'.review','Use one of height, scale, or pixelsPerMeter, not multiple.');
 for(const k of ['scale','pixelsPerMeter'])if(own(review,k))check(Number.isFinite(review[k])&&review[k]>0,root+'.review.'+k,'Expected a positive number.');
 if(own(review,'filter'))check(['smooth','nearest'].includes(review.filter),root+'.review.filter','Use smooth or nearest.');
 const raw=fields(p.rules??{},root+'.rules',['baseColors','recipeBudget','spriteBudget','shipBudget','ground','requiredClips']);
 const ground=own(raw,'ground')?fields(raw.ground,root+'.rules.ground',['clips','y','x','tolerance','minAlpha','minPixels']):undefined;
 const rules={
  baseColors:list(raw.baseColors??[],root+'.rules.baseColors',64,swatch).map(x=>x.toLowerCase()),
  recipeBudget:budget(raw.recipeBudget??{},root+'.rules.recipeBudget',recipeBudgetKeys),
  spriteBudget:budget(raw.spriteBudget??{},root+'.rules.spriteBudget',spriteBudgetKeys),
  ...(own(raw,'shipBudget')?{shipBudget:budget(raw.shipBudget,root+'.rules.shipBudget',shipBudgetKeys)}:{}),
  ...(ground?{ground}:{}),
  requiredClips:list(raw.requiredClips??[],root+'.rules.requiredClips',24,x=>text(x,32)),
 };
 for(const k of ['baseColors','requiredClips'])check(new Set(rules[k]).size===rules[k].length,root+'.rules.'+k,'Duplicate item.');
 const entries=list(p.references??[],root+'.references',8,object);
 const base=await realpath(dirname(file)),ids=new Set();
 const references=await Promise.all(entries.map(async (r,i)=>{
  const at=root+'.references.'+i;
  fields(r,at,['id','file','note']);
  check(id(r.id)&&!ids.has(r.id),at+'.id','Use a unique lowercase identifier.');
  ids.add(r.id);
  check(text(r.note,240),at+'.note','Describe what to look for (up to 240 characters).');
  check(typeof r.file==='string'&&/^[\w./ -]+\.png$/i.test(r.file)&&!isAbsolute(r.file)&&!r.file.split('/').some(k=>k==='..'||k===''),at+'.file','Use a relative PNG path inside the profile folder.');
  let path;
  try{path=await realpath(resolve(base,r.file));}catch{fail(at+'.file','Reference not found: '+r.file);}
  const rel=relative(base,path);
  check(rel!=='..'&&!rel.startsWith('../')&&!rel.startsWith('..\\')&&!isAbsolute(rel),at+'.file','Reference must remain inside the profile folder.');
  const s=await stat(path);
  check(s.isFile()&&s.size>=24&&s.size<=16*1024*1024,at+'.file','Expected a regular PNG file up to 16 MiB.');
  const b=await readFile(path);
  check(b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&b.toString('ascii',12,16)==='IHDR',at+'.file','Invalid PNG header.');
  return {...r,size:[b.readUInt32BE(16),b.readUInt32BE(20)],sha256:hash(b)};
 }));
 const key=p.id+'@'+p.version;
 const core={schemaVersion:1,profile:key,guidance,references,sprite,review,rules};
 const digest=hash(JSON.stringify(canonical(core)));
 return {ok:true,...core,digest};
}

export async function npcPrepare(file,actorFile,out){
 const p=await npcProfile(file), a=fields(await readJson(actorFile,'$actor',32*1024*1024),'$actor',['profile','digest','recipe','clips','spriteOverrides']);
 check(a.profile===p.profile,'$actor.profile','Pin exactly '+p.profile+'.');
 if(a.digest!==undefined)check(a.digest===p.digest,'$actor.digest','Profile or references changed since this digest was pinned.');
 const r=a.recipe;
 check(object(r)&&object(r.palette),'$actor.recipe','Expected a MeshMint recipe with a palette.');
 const rules=p.rules;
 const overrides=fields(a.spriteOverrides??{},'$actor.spriteOverrides',spriteKeys);
 for(const k of Object.keys(overrides))check(!own(p.sprite,k)&&!(['direction','position'].includes(k)&&(own(p.sprite,'direction')||own(p.sprite,'position'))),'$actor.spriteOverrides.'+k,'Locked by '+p.profile+'. Change the profile version, not this actor.');
 if(rules.baseColors.length)for(const [k,m] of Object.entries(r.palette)){
  const color=typeof m==='string'?m:m?.color;
  check(swatch(color)&&rules.baseColors.includes(color.toLowerCase()),'$actor.recipe.palette.'+k,'Authored base color must be one of: '+rules.baseColors.join(', ')+'.');
 }
 if(r.budget!==undefined)check(object(r.budget),'$actor.recipe.budget','Expected an object.');
 const limits={...r.budget};
 for(const [k,v] of Object.entries(rules.recipeBudget)){
  check(!own(limits,k)||safeInt(limits[k]),'$actor.recipe.budget.'+k,'Expected a positive whole-number limit.');
  limits[k]=Math.min(limits[k]??v,v);
 }
 const recipe={...r,...(Object.keys(limits).length?{budget:limits}:{})};
 const clips=a.clips??(Array.isArray(r.clips)?r.clips.map(c=>({clip:c?.name})):[]);
 list(clips,'$actor.clips',24,object);
 for(const c of rules.requiredClips)check(clips.some(x=>(x.id??x.clip)===c),'$actor.clips','Missing required exported clip: '+c+'.');
 const sprites={...p.sprite,...overrides,clips};
 const {glb,report}=await buildAsync(recipe,{strict:true});
 // Check actual GLB metadata, including time quantization, per-clip settings and packing limits.
 spritePlan(sprites,spriteAssetMetadata(Buffer.from(glb)));
 const result={ok:true,profile:p.profile,digest:p.digest,rendered:false,clips:clips.map(c=>c.id??c.clip),
  files:['model.glb','recipe.json','sprites.json','budget.json','review.json','report.json']};
 const dump=x=>JSON.stringify(x,null,2)+'\n';
 await mkdir(out);
 await Promise.all([glb,dump(recipe),dump(sprites),dump(preflightBudget(rules)),dump(p.review),dump({...result,build:report})].map((x,i)=>writeFile(join(out,result.files[i]),x,{flag:'wx'})));
 return result;
}


function preflightBudget(rules){return {...rules.spriteBudget,...(rules.ground?{ground:rules.ground}:{})};}

async function neutralManifest(dir){
 const path=join(dir,'npc-atlas.json'),here='$atlas';
 // Prefer the native manifest if present; never silently fall back after a malformed native manifest.
 try{await lstat(join(dir,'sprite-sheet.json'));return;}catch(e){if(e.code!=='ENOENT')throw e;}
 const src=fields(await readJson(path,here,512*1024),here,
  ['format','frameSize','pivot','padding','packing','pixelsPerMeter','clips']);
 check(!own(src,'format')||src.format==='meshmint.npc-atlas.v1',here+'.format','Use meshmint.npc-atlas.v1.');
 if(own(src,'pixelsPerMeter'))check(Number.isFinite(src.pixelsPerMeter)&&src.pixelsPerMeter>0,here+'.pixelsPerMeter','Expected a positive pixels-per-meter scale.');
 check(object(src.clips)&&Object.keys(src.clips).length>=1&&Object.keys(src.clips).length<=24,here+'.clips','Expected 1–24 clips.');
 const clips=Object.create(null);
 for(const [name,c] of Object.entries(src.clips)){
  const p=here+'.clips.'+name;
  fields(c,p,['duration','loop','sheetSize','frames','events']);
  list(c.frames,p+'.frames',MAX_SPRITE_CLIP_FRAMES,object);
  c.frames.forEach((f,i)=>fields(f,p+'.frames.'+i,['time','rect','offset']));
  clips[name]={...c,image:name+'.png'};
 }
 return {...src,format:'meshmint.sprite.v1',clips};
}

export async function npcCheck(file,dir,{ship,compare}={}){
 const p=await npcProfile(file), {spritePreflight}=await import('../sprites/preflight.mjs');
 const manifest=await neutralManifest(dir);
 check(!own(p.rules,'shipBudget')||ship,'$ship','This profile has a shipBudget; provide --ship <package.json>.');
 let actual;
 const atlas=await spritePreflight(dir,undefined,{manifest:m=>{actual=m;}},{manifest,budget:preflightBudget(p.rules)});
 for(const c of p.rules.requiredClips)check(own(actual.clips,c),'$atlas.clips','Missing required exported clip: '+c+'.');
 const shipReport=ship?await (await import('../sprites/shipped.mjs')).checkShippedAtlas(ship,p.rules.shipBudget):undefined;
 let contact;
 if(compare){
  const refs=await Promise.all(p.references.map(async r=>({...r,file:await realpath(resolve(dirname(file),r.file))})));
  contact=await (await import('../sprites/contact.mjs')).spriteContact(dir,undefined,compare,
   {settings:p.review,references:refs,manifest});
 }
 return {ok:true,profile:p.profile,digest:p.digest,source:manifest?'npc-atlas':'sprite-sheet',atlas,
  ...(shipReport?{ship:shipReport}:{}),...(contact?{comparison:{output:compare,...contact}}:{})};
}
