/**
 * Named numeric knobs: a recipe parameter with a range that writes into one or
 * more fields of parts found by id. The compiler validates knobs but never reads
 * them for geometry, so a recipe builds the same bytes with or without them.
 * reviseAsset searches knob values; applyKnobs writes chosen values.
 */
export type KnobBinding={
 /** Part or group id, anywhere in parts or components. */ part:string;
 /** Dot path to a number on that node, such as "size.0", "at.1", "collider.box.0" or "repeat.count". */ field:string;
 /** field = offset + scale × value (defaults 1 and 0). */ scale?:number;offset?:number;
 /** Round the written value to a whole number (counts, sides). */ round?:boolean;
};
export type Knob={range:readonly [number,number];step?:number;bind:readonly KnobBinding[];description?:string};
export type Knobs=Readonly<Record<string,Knob>>;
export type KnobFail=(code:string,path:string,message:string)=>never;
export type ResolvedBinding={part:string;field:string;scale:number;offset:number;round:boolean;node:string;at:string;current:number};
export type ResolvedKnob={name:string;range:[number,number];step?:number;description?:string;bind:ResolvedBinding[];path:string};
/** The knob value the recipe holds now, read back through the bindings. */
export type KnobBase={value:number;mismatches:{at:string;holds:number;expected:number}[]};

type Dict=Record<string,unknown>;
const isDict=(x:unknown):x is Dict=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const finite=(x:unknown,limit=1e6):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=limit;
export const knobName=/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const fieldPath=/^[A-Za-z][A-Za-z0-9]*(?:\.(?:[A-Za-z][A-Za-z0-9]*|\d{1,4}))*$/;
/** Snap to a billionth so written fields read 0.3, not 0.30000000000000004. */
export const clean=(v:number)=>Math.round(v*1e9)/1e9+0;

/** Nodes with this id in parts (through groups) and components, with their JSON paths. */
export function findById(recipe:unknown,id:string){
 const hits:{node:Dict;path:string}[]=[];
 const walk=(list:unknown,path:string)=>{
  if(!Array.isArray(list))return;
  list.forEach((n,i)=>{if(!isDict(n))return;if(n.id===id)hits.push({node:n,path:path+'.'+i});walk(n.parts,path+'.'+i+'.parts');});
 };
 if(!isDict(recipe))return hits;
 walk(recipe.parts,'$.parts');
 if(isDict(recipe.components))for(const [name,list] of Object.entries(recipe.components))walk(list,'$.components.'+name);
 return hits;
}
function locate(node:Dict,field:string,nodePath:string,where:string,fail:KnobFail){
 const steps=field.split('.');let holder:unknown=node,at=nodePath;
 for(let i=0;i<steps.length;i++){
  const k=steps[i],last=i===steps.length-1;
  const has=Array.isArray(holder)?/^\d+$/.test(k)&&+k<holder.length:isDict(holder)&&Object.hasOwn(holder,k);
  if(!has)return fail('KNOB_FIELD',where+'.field',`Part ${JSON.stringify(node.id)} has no field ${steps.slice(0,i+1).join('.')} (at ${at}). Bind an existing number; add the field to the part first if it is optional.`);
  at+='.'+k;
  if(last){
   const v=(holder as Dict)[k];
   if(typeof v!=='number'||!Number.isFinite(v))return fail('KNOB_FIELD_TYPE',where+'.field',`${at} holds ${JSON.stringify(v)}, not a number. Bind a numeric field such as size.0 or at.1.`);
   return {holder:holder as Dict,key:k,at,current:v};
  }
  holder=(holder as Dict)[k];
 }
 return fail('KNOB_FIELD',where+'.field','Empty field path.');
}

/** Validate a knobs block against a recipe and resolve every binding. */
export function resolveKnobs(knobs:unknown,recipe:unknown,path:string,fail:KnobFail):ResolvedKnob[]{
 if(!isDict(knobs))return fail('KNOB',path,'Expected an object of named knobs.');
 const names=Object.keys(knobs);
 if(names.length<1||names.length>32)fail('KNOB',path,'Declare 1–32 knobs.');
 const written=new Map<string,string>();
 return names.map(name=>{
  const p=path+'.'+name,k=knobs[name];
  if(!knobName.test(name))fail('KNOB_NAME',p,'Use a knob name of letters, digits, dots, dashes or underscores, starting with a letter (at most 64).');
  if(!isDict(k))return fail('KNOB',p,'Expected {range:[min,max], step?, bind:[...], description?}.');
  for(const key of Object.keys(k))if(!['range','step','bind','description'].includes(key))fail('UNKNOWN_KEY',p+'.'+key,'Unknown knob key. Allowed: range, step, bind, description.');
  const r=k.range;
  if(!Array.isArray(r)||r.length!==2||!r.every(x=>finite(x))||r[0]>=r[1])fail('KNOB_RANGE',p+'.range','Use an increasing [min,max] of finite numbers.');
  const range=[r[0],r[1]] as [number,number];
  if(k.step!==undefined&&(!finite(k.step)||k.step<1e-6||k.step>range[1]-range[0]))fail('KNOB_STEP',p+'.step','Use a step of at least 0.000001 and no larger than the range.');
  if(k.description!==undefined&&(typeof k.description!=='string'||k.description.length>200))fail('KNOB',p+'.description','Use a string of at most 200 characters.');
  if(!Array.isArray(k.bind)||k.bind.length<1||k.bind.length>32)fail('KNOB_BINDING',p+'.bind','Give 1–32 bindings {part, field, scale?, offset?, round?}.');
  const bind=(k.bind as unknown[]).map((b,i):ResolvedBinding=>{
   const q=p+'.bind.'+i;
   if(!isDict(b))return fail('KNOB_BINDING',q,'Expected {part, field, scale?, offset?, round?}.');
   for(const key of Object.keys(b))if(!['part','field','scale','offset','round'].includes(key))fail('UNKNOWN_KEY',q+'.'+key,'Unknown binding key. Allowed: part, field, scale, offset, round.');
   if(typeof b.part!=='string'||!b.part)fail('KNOB_PART',q+'.part','Name the part or group id to write.');
   if(typeof b.field!=='string'||!fieldPath.test(b.field))fail('KNOB_FIELD',q+'.field','Use a dot path such as size.0, at.1, radius or collider.box.0.');
   if(b.scale!==undefined&&(!finite(b.scale)||b.scale===0))fail('KNOB_BINDING',q+'.scale','Use a finite, nonzero scale.');
   if(b.offset!==undefined&&!finite(b.offset))fail('KNOB_BINDING',q+'.offset','Use a finite offset.');
   if(b.round!==undefined&&typeof b.round!=='boolean')fail('KNOB_BINDING',q+'.round','Use true or false.');
   if(b.field==='id'||(b.field as string).startsWith('id.'))fail('KNOB_FIELD',q+'.field','Knobs cannot write ids.');
   const hits=findById(recipe,b.part as string);
   if(!hits.length)fail('KNOB_PART',q+'.part',`No part or group with id ${JSON.stringify(b.part)}. Knobs bind by id, so renaming a part breaks its knob; update the binding.`);
   if(hits.length>1)fail('KNOB_PART',q+'.part',`${hits.length} nodes share id ${JSON.stringify(b.part)} (${hits.map(h=>h.path).join(', ')}). Bind a unique id.`);
   const {node,path:nodePath}=hits[0],loc=locate(node,b.field as string,nodePath,q,fail);
   const prior=written.get(loc.at);
   if(prior!==undefined)fail('KNOB_CONFLICT',q,`${loc.at} is already written by ${prior}. Give each field one binding.`);
   written.set(loc.at,q);
   return {part:b.part as string,field:b.field as string,scale:(b.scale as number|undefined)??1,offset:(b.offset as number|undefined)??0,round:b.round===true,node:nodePath,at:loc.at,current:loc.current};
  });
  return {name,range,...(k.step!==undefined?{step:k.step as number}:{}),...(k.description!==undefined?{description:k.description as string}:{}),bind,path:p};
 });
}

export const bindingValue=(b:Pick<ResolvedBinding,'scale'|'offset'|'round'>,v:number)=>{const x=b.offset+b.scale*v;return b.round?Math.round(x):clean(x);};

/** Read a knob's current value back from the recipe through its first exact binding, and list bindings that disagree. */
export function knobBase(k:ResolvedKnob):KnobBase{
 const lead=k.bind.find(b=>!b.round)??k.bind[0];
 const value=clean((lead.current-lead.offset)/lead.scale);
 const mismatches=k.bind.flatMap(b=>{const expected=bindingValue(b,value);return Math.abs(expected-b.current)>1e-6?[{at:b.at,holds:b.current,expected}]:[];});
 return {value,mismatches};
}

/** Write knob values into a copy of the recipe. Values must lie inside each knob's range. */
export function writeKnobs(recipe:unknown,knobs:readonly ResolvedKnob[],values:Readonly<Record<string,number>>,path:string,fail:KnobFail){
 const next=structuredClone(recipe) as Dict,fields:{knob:string;part:string;field:string;at:string;before:number;after:number}[]=[];
 for(const [name,v] of Object.entries(values)){
  const k=knobs.find(x=>x.name===name);
  if(!k)fail('KNOB_UNKNOWN',path+'.'+name,`No knob ${JSON.stringify(name)}. Knobs: ${knobs.map(x=>x.name).join(', ')||'none'}.`);
  if(!finite(v)||v<k!.range[0]-1e-9||v>k!.range[1]+1e-9)fail('KNOB_RANGE',path+'.'+name,`${name} ${v} is outside its range ${k!.range[0]}–${k!.range[1]}.`);
  for(const b of k!.bind){
   const hit=findById(next,b.part)[0],loc=locate(hit.node,b.field,hit.path,k!.path,fail),after=bindingValue(b,v);
   fields.push({knob:name,part:b.part,field:b.field,at:loc.at,before:loc.current,after});
   loc.holder[loc.key]=after;
  }
 }
 return {recipe:next,fields};
}
