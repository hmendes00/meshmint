// MeshMint MCP server: JSON-RPC 2.0 over newline-delimited stdio, with no dependencies.
// Run it with `node cli.mjs mcp [--root DIR]`. See examples/MCP.md.
// Only protocol messages go to stdout. Everything else, library output included, goes to stderr.
import {mkdir,mkdtemp,readFile,readdir,realpath,rm,stat,writeFile} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const SDK=fileURLToPath(new URL('../',import.meta.url));
export const PROTOCOL_VERSIONS=['2025-06-18','2025-03-26','2024-11-05'];
const lib=()=>import('../dist/index.js');
const codec=async()=>(await import('../bake/command.mjs')).builtinBakeCodec;

class ToolError extends Error{constructor(code,path,message){super(message);this.code=code;this.path=path;}}
const fail=(code,path,message)=>{throw new ToolError(code,path,message);};
const isObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const round=v=>Array.isArray(v)?v.map(round):typeof v==='number'?+v.toFixed(4):v;
const roundBounds=b=>b&&{min:round(b.min),max:round(b.max),size:round(b.size)};

// ---------------------------------------------------------------- paths
// Every path resolves against the root. A path that leaves it, lexically or through a symlink, is refused.
async function realOrAncestor(abs){
 const rest=[];let probe=abs;
 for(;;){
  try{return join(await realpath(probe),...rest.reverse());}
  catch(e){if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;const up=dirname(probe);if(up===probe)throw e;rest.push(basename(probe));probe=up;}
 }
}
function makeRoot(dir){
 const inside=async (p,label)=>{
  if(typeof p!=='string'||!p.trim()||p.includes('\0'))fail('ARGUMENT',label,'Use a non-empty path relative to the server root.');
  const real=await realOrAncestor(resolve(dir,p)),rel=relative(dir,real);
  if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))
   fail('PATH_OUTSIDE_ROOT',label,`${p} is outside the server root ${dir}. Use a path inside the root (relative paths resolve against it).`);
  return real;
 };
 const show=abs=>relative(dir,abs).split(sep).join('/')||'.';
 return {dir,inside,show,
  async read(p,label){
   const f=await inside(p,label);
   try{return await readFile(f);}catch(e){fail(e.code==='ENOENT'?'NOT_FOUND':e.code==='EISDIR'?'NOT_A_FILE':'READ',label,`Cannot read ${p} (${e.code??e.message}). Paths resolve against ${dir}.`);}
  },
  async json(p,label){
   const b=await this.read(p,label);
   try{return JSON.parse(b.toString('utf8'));}catch(e){fail('JSON',label,`${p} is not valid JSON: ${e.message}`);}
  },
  // Outputs never overwrite: a new file, or a directory that does not exist yet.
  async fresh(p,label,kind){
   const f=await inside(p,label);
   let exists=true;try{await stat(f);}catch(e){if(e.code!=='ENOENT')throw e;exists=false;}
   if(exists)fail('OUTPUT_EXISTS',label,`${p} already exists. Outputs never overwrite; choose a new ${kind==='dir'?'directory, such as look-2 or build-3':'file name'}.`);
   return f;
  },
  async makeDir(f,label){
   await mkdir(dirname(f),{recursive:true});
   try{await mkdir(f);}catch(e){if(e.code==='EEXIST')fail('OUTPUT_EXISTS',label,`${show(f)} already exists. Choose a new directory.`);throw e;}
  },
  async writeNew(f,data,label){
   await mkdir(dirname(f),{recursive:true});
   try{await writeFile(f,data,{flag:'wx'});}catch(e){if(e.code==='EEXIST')fail('OUTPUT_EXISTS',label,`${show(f)} already exists. Choose a new file name.`);throw e;}
  }
 };
}

// ---------------------------------------------------------------- arguments
// A small validator for the subset of JSON Schema the tool schemas use.
function check(schema,value,path){
 const t=schema.type;
 if(t){
  const ok=t==='array'?Array.isArray(value):t==='object'?isObject(value):t==='integer'?Number.isInteger(value):t==='number'?typeof value==='number'&&Number.isFinite(value):typeof value===t;
  if(!ok)fail('ARGUMENT',path,`Expected ${t==='integer'?'a whole number':t==='object'?'an object':t==='array'?'an array':'a '+t}.`);
 }
 if(schema.enum&&!schema.enum.includes(value))fail('ARGUMENT',path,'Use one of: '+schema.enum.join(', ')+'.');
 if(typeof value==='number'){
  if(schema.minimum!==undefined&&value<schema.minimum)fail('ARGUMENT',path,`Use at least ${schema.minimum}.`);
  if(schema.maximum!==undefined&&value>schema.maximum)fail('ARGUMENT',path,`Use at most ${schema.maximum}.`);
 }
 if(Array.isArray(value)){
  if(schema.minItems!==undefined&&value.length<schema.minItems)fail('ARGUMENT',path,`Give at least ${schema.minItems} items.`);
  if(schema.maxItems!==undefined&&value.length>schema.maxItems)fail('ARGUMENT',path,`Give at most ${schema.maxItems} items.`);
  if(schema.items)value.forEach((v,i)=>check(schema.items,v,path+'.'+i));
 }
 if(isObject(value)&&schema.properties){
  for(const k of schema.required??[])if(value[k]===undefined)fail('ARGUMENT',path+'.'+k,'Required.');
  for(const [k,v] of Object.entries(value)){
   if(schema.properties[k])check(schema.properties[k],v,path+'.'+k);
   else if(schema.additionalProperties===false)fail('ARGUMENT',path+'.'+k,'Unknown argument. Use '+Object.keys(schema.properties).join(', ')+'.');
  }
 }
}
const exactlyOne=(a,keys)=>{
 const given=keys.filter(k=>a[k]!==undefined);
 if(given.length!==1)fail('ARGUMENT','$args',`Give exactly one of ${keys.join(', ')}${given.length?' (got '+given.join(', ')+')':''}.`);
 return given[0];
};

// ---------------------------------------------------------------- shared inputs and results
const recipeProps={
 recipe:{type:'string',description:'Path to a recipe JSON file, relative to the server root.'},
 recipeJson:{type:'object',description:'An inline recipe object, instead of a file. Prefer a file you edit between calls.'},
};
async function loadRecipe(root,a){
 const k=exactlyOne(a,['recipe','recipeJson']);
 return k==='recipe'?{recipe:await root.json(a.recipe,'$args.recipe'),source:a.recipe}:{recipe:a.recipeJson,source:'inline recipe'};
}
const brief=r=>({name:r.name,triangles:r.triangles,bytes:r.bytes,...(r.instancing?{instancing:r.instancing}:{}),materials:r.materials,textures:r.textures,
 primitives:r.primitives,animations:r.animations,rigs:r.rigs,bounds:roundBounds(r.bounds),...(r.operators?{operators:r.operators}:{}),diagnostics:r.diagnostics});
const diagWarnings=list=>(list??[]).filter(d=>d.severity!=='error').map(({code,path,message})=>({code,path,message}));
function envelope(v){
 return {...v,ok:typeof v.ok==='boolean'?v.ok:true,checked:Array.isArray(v.checked)?v.checked:[],unchecked:Array.isArray(v.unchecked)?v.unchecked:[],warnings:Array.isArray(v.warnings)?v.warnings:[]};
}
const LOOK={area:'appearance',reason:'A report that passes can still describe the wrong shape.',enable:'Call preview and look at the image.'};
function errorDiagnostics(e){
 if(e instanceof ToolError)return [{code:e.code,path:e.path,message:e.message,severity:'error'}];
 if(Array.isArray(e?.diagnostics)&&e.diagnostics.length)return e.diagnostics.map(d=>({code:d.code??'INPUT',path:d.path??'$',message:d.message??String(d),severity:d.severity??'error'}));
 if(e?.name==='GeometryError'||typeof e?.field==='string')return [{code:e.code??'GEOMETRY',path:'$'+(e.field?'.'+e.field:''),message:e.message,severity:'error'}];
 return [{code:typeof e?.code==='string'&&/^[A-Z_]+$/.test(e.code)?e.code:'INPUT',path:'$',message:e instanceof Error?e.message:String(e),severity:'error'}];
}

// ---------------------------------------------------------------- docs
const CORE_DOCS={skill:'mcp/SKILL.md',agents:'AGENTS.md',recipes:'docs/RECIPES.md',cli:'docs/CLI.md'};
async function docTopics(){
 const topics={...CORE_DOCS};
 try{for(const f of (await readdir(join(SDK,'examples'))).sort())if(f.endsWith('.md'))topics[f.slice(0,-3).toLowerCase()]=join('examples',f);}catch{}
 return topics;
}
const exists=async f=>{try{await stat(f);return true;}catch{return false;}};
// Long repeated vector schemas read better as one line.
function compact(s){
 if(Array.isArray(s))return s.map(compact);
 if(!isObject(s))return s;
 if(s.type==='array'&&Array.isArray(s.prefixItems)&&s.prefixItems.every(p=>p.type==='number')){
  const lo=s.prefixItems[0].minimum,hi=s.prefixItems[0].maximum;
  return `[${s.prefixItems.map(()=>'number').join(',')}]`+(lo!==undefined?` (each ${lo}..${hi})`:'');
 }
 return Object.fromEntries(Object.entries(s).map(([k,v])=>[k,compact(v)]));
}
function nodeKind(b){
 const shape=b.properties?.shape?.const;if(shape)return shape;
 for(const k of ['use','socket','collider','scatter','fracture','attach'])if(b.required?.includes(k))return k;
 return b.required?.includes('parts')?'group':undefined;
}
async function docs(a){
 const topics=await docTopics(),topic=(a.topic??'index').toLowerCase();
 if(topic==='schema'){
  const schema=JSON.parse(await readFile(join(SDK,'schema.json'),'utf8')),nodes=schema.$defs.node.oneOf;
  const kinds=Object.fromEntries(nodes.map(b=>[nodeKind(b),b]));
  if(a.entry===undefined){
   const summary={recipeKeys:Object.keys(schema.properties),required:schema.required,
    nodeKinds:Object.fromEntries(Object.entries(kinds).map(([k,b])=>[k,{required:b.required,fields:Object.keys(b.properties)}])),
    next:'Call docs with topic "schema" and entry set to a node kind (box, lathe, group, ...) or a recipe key (palette, budget, clips, ...) for its full schema.'};
   return {text:JSON.stringify(summary,null,1),value:{ok:true,topic,...summary}};
  }
  const part=kinds[a.entry]??schema.properties[a.entry];
  if(!part)fail('DOCS_UNKNOWN','$args.entry',`No schema entry ${a.entry}. Use one of: ${[...Object.keys(kinds),...Object.keys(schema.properties)].join(', ')}.`);
  const body=compact(part);
  const item=['scatter','fracture','attach','branch'].includes(a.entry)?'\nAn operator "item" (a scatter, attach or branch tips item, and a fracture "source") is one component use {"use":"name"} or one part without id, at, rotate, scale or skin; give the shape\'s own fields as in its node kind. See docs topic operators.':'';
  return {text:`Schema for ${a.entry} (child "parts" and solid "operands" refer to the node and operand definitions):\n`+JSON.stringify(body,null,1)+item,value:{ok:true,topic,entry:a.entry}};
 }
 if(topic==='index'){
  const rows=[];
  for(const [name,file] of Object.entries(topics)){
   if(!await exists(join(SDK,file)))continue;
   const first=(await readFile(join(SDK,file),'utf8')).split('\n').find(l=>l.startsWith('# '))??'';
   rows.push({topic:name,title:first.replace(/^# /,'')});
  }
  rows.push({topic:'schema',title:'Recipe JSON schema, one node kind or recipe key at a time'});
  const text='MeshMint guides. Start with "skill", then "recipes" and "schema". Call docs with one of these topics:\n'+rows.map(r=>`- ${r.topic}: ${r.title}`).join('\n');
  return {text,value:{ok:true,topic,topics:rows}};
 }
 const file=topics[topic];
 if(!file||!await exists(join(SDK,file)))fail('DOCS_UNKNOWN','$args.topic',`No guide named ${a.topic}. Call docs with topic "index" for the list.`);
 const text=await readFile(join(SDK,file),'utf8');
 const note='\n\n---\nWith the MCP server, use the tools instead of the CLI lines above: build for `<recipe> <out>`, inspect, preview, patch, lod, revise (for `meshmint revise`) and check (kind revision-check, mesh-clearance, route-clearance, lod-review, palette-audit).';
 return {text:text+(['skill','mcp'].includes(topic)?'':note),value:{ok:true,topic,file}};
}

// ---------------------------------------------------------------- tools
async function inspect(root,a){
 const {buildAsync}=await lib(),{recipe,source}=await loadRecipe(root,a);
 const {report:r}=await buildAsync(recipe,{strict:!!a.strict});
 if(a.face!==undefined&&a.part===undefined)fail('ARGUMENT','$args.face','Give part with face.');
 if(a.part!==undefined){
  const p=r.parts.find(p=>p.id===a.part);
  if(!p)fail('INSPECT_PART','$args.part',`No part ${a.part}. Parts: ${r.parts.map(p=>p.id).join(', ')}.`);
  if(!p.topology)fail('INSPECT_TOPOLOGY','$args.part',`Part ${a.part} has no named faces. Only boxes without bevel and mesh parts have them.`);
  const faces=a.face!==undefined?p.topology.faces.filter(f=>f.id===a.face):p.topology.faces.map(({id,normal,area,fingerprint,finish})=>({id,normal:round(normal),area:round(area),fingerprint,material:finish?.material}));
  if(!faces.length)fail('INSPECT_FACE','$args.face',`No face ${a.face} on ${a.part}. Omit face to list them.`);
  return envelope({ok:true,checked:['compile'],source,part:a.part,...(p.topology.surface?{surface:p.topology.surface,boundaryEdges:p.topology.boundaryEdges}:{}),faces});
 }
 return envelope({ok:true,checked:['compile',...(recipe.budget?['budget']:[]),...(a.strict?['strict']:[])],unchecked:[LOOK],warnings:diagWarnings(r.diagnostics),source,...brief(r),
  parts:r.parts.map(p=>({id:p.id,triangles:p.triangles,...(p.bounds?{bounds:roundBounds(p.bounds)}:{})})),
  sockets:r.sockets,colliders:r.colliders});
}

async function build(root,a){
 const {buildAsync}=await lib(),{recipe,source}=await loadRecipe(root,a);
 const glbOnly=a.out.toLowerCase().endsWith('.glb'),out=await root.fresh(a.out,'$args.out',glbOnly?'file':'dir');
 const asset=await buildAsync(recipe,{strict:!!a.strict,instancing:a.instancing?'auto':'off',...(a.engine?{engine:a.engine}:{})});
 const files=[],glbName=glbOnly?basename(out):'model.glb',extra=asset.engine?asset.engine.files(glbName):[];
 if(glbOnly){
  await root.writeNew(out,asset.glb,'$args.out');files.push(root.show(out));
  for(const f of extra){await root.writeNew(join(dirname(out),f.name),f.data,'$args.out');files.push(root.show(join(dirname(out),f.name)));}
 }else{
  await root.makeDir(out,'$args.out');
  const put=async (name,data)=>{await root.writeNew(join(out,name),data,'$args.out');files.push(root.show(join(out,name)));};
  await put('model.glb',asset.glb);
  await put('report.json',JSON.stringify(asset.report,null,2)+'\n');
  if(a.recipeJson)await put('recipe.json',JSON.stringify(recipe,null,2)+'\n');
  for(const f of extra)await put(f.name,f.data);
 }
 const {checked=[],unchecked=[],warnings=[],...engine}=asset.engine?.report??{};
 return envelope({ok:true,checked:['compile','glb-export',...(recipe.budget?['budget']:[]),...(a.strict?['strict']:[]),...checked],unchecked:[LOOK,...unchecked],
  warnings:[...diagWarnings(asset.report.diagnostics),...warnings],source,output:root.show(out),files,...brief(asset.report),...(asset.engine?{engine:{...engine,import:glbName}}:{})});
}

async function preview(root,a){
 const k=exactlyOne(a,['recipe','recipeJson','glb']);
 const [{buildAsync,renderPreview},png]=await Promise.all([lib(),codec()]);
 let glb,built=[],source;
 if(k==='glb'){
  const bytes=await root.read(a.glb,'$args.glb');
  if(bytes.length<4||bytes.readUInt32LE(0)!==0x46546c67)fail('PREVIEW_INPUT','$args.glb',`${a.glb} is not a GLB file. Pass a recipe as recipe instead.`);
  glb=new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);source=a.glb;
 }else{
  const r=await loadRecipe(root,a),asset=await buildAsync(r.recipe,{strict:false});
  glb=asset.glb;source=r.source;built=diagWarnings(asset.report.diagnostics);
 }
 const out=a.out===undefined?undefined:await root.fresh(a.out,'$args.out','dir');
 const options={size:a.size??256};
 for(const key of ['views','orbit','elevation','toon','outline','background'])if(a[key]!==undefined)options[key]=a[key];
 const {views,sheet,report}=renderPreview(glb,options,png);
 const files=[];
 if(out){
  await root.makeDir(out,'$args.out');
  for(const v of views){await root.writeNew(join(out,v.file),v.png,'$args.out');files.push(root.show(join(out,v.file)));}
  await root.writeNew(join(out,'sheet.png'),sheet.png,'$args.out');files.push(root.show(join(out,'sheet.png')));
 }
 const value=envelope({...report,warnings:[...built,...report.warnings],source,input:k==='glb'?'glb':'recipe',...(out?{output:root.show(out),files}:{})});
 if(out)await root.writeNew(join(out,'report.json'),JSON.stringify(value,null,2)+'\n','$args.out');
 const b=report.bounds.size.map(x=>+x.toFixed(3));
 const summary=`Preview of ${source}: ${report.sheet.order.join(', ')} at ${report.size} px; ${report.triangles} triangles; size ${b.join(' x ')} m (x, y, z). `+
  `The attached contact sheet (${report.sheet.width}x${report.sheet.height}) shows the views left to right, top to bottom. Check it against what you meant to make.`+
  (value.warnings.length?' Warnings: '+value.warnings.map(w=>w.code).join(', ')+'.':'');
 return {value,content:[{type:'text',text:summary},{type:'image',data:Buffer.from(sheet.png).toString('base64'),mimeType:'image/png'}]};
}

// Named-part edits: shallow field changes on parts or groups found by id anywhere in the recipe.
function findNodes(recipe,id){
 const hits=[];
 const walk=(list,path)=>{if(Array.isArray(list))list.forEach((n,i)=>{if(!isObject(n))return;if(n.id===id)hits.push({node:n,path:path+'.'+i});walk(n.parts,path+'.'+i+'.parts');});};
 walk(recipe.parts,'$.parts');
 if(isObject(recipe.components))for(const [name,list] of Object.entries(recipe.components))walk(list,'$.components.'+name);
 return hits;
}
async function patch(root,a){
 const {buildAsync,applyFacePatch,diffFaces,diffFinishes}=await lib(),{recipe,source}=await loadRecipe(root,a);
 if(a.parts===undefined&&a.palette===undefined&&a.faces===undefined)fail('ARGUMENT','$args','Give at least one of parts, palette or faces.');
 if(a.out!==undefined&&!a.out.toLowerCase().endsWith('.json'))fail('ARGUMENT','$args.out','Write the patched recipe to a new .json file.');
 const out=a.out===undefined?undefined:await root.fresh(a.out,'$args.out','file');
 const before=await buildAsync(recipe,{strict:false});
 let next=structuredClone(recipe);
 const edits={parts:[],palette:[],faces:[]};
 (a.parts??[]).forEach((e,i)=>{
  const at='$args.parts.'+i,hits=findNodes(next,e.id);
  if(!hits.length)fail('PATCH_PART',at+'.id',`No part or group with id ${e.id}.`);
  if(hits.length>1)fail('PATCH_PART',at+'.id',`${hits.length} nodes share id ${e.id} (${hits.map(h=>h.path).join(', ')}). Edit the recipe file instead.`);
  if(e.set===undefined&&e.unset===undefined)fail('ARGUMENT',at,'Give set, unset or both.');
  const node=hits[0].node;
  for(const k of e.unset??[]){if(!(k in node))fail('PATCH_UNSET',at+'.unset',`${e.id} has no field ${k}.`);delete node[k];}
  Object.assign(node,structuredClone(e.set??{}));
  edits.parts.push({id:e.id,path:hits[0].path,set:Object.keys(e.set??{}),unset:e.unset??[]});
 });
 if(a.palette){
  const palette={...(next.palette??{})};
  for(const [name,value] of Object.entries(a.palette)){
   if(value===null){if(!(name in palette))fail('PATCH_PALETTE','$args.palette.'+name,`No palette entry ${name} to remove.`);delete palette[name];edits.palette.push({name,removed:true});}
   else{edits.palette.push({name,[name in palette?'changed':'added']:true});palette[name]=value;}
  }
  next.palette=palette;
 }
 for(const [i,f] of (a.faces===undefined?[]:Array.isArray(a.faces)?a.faces:[a.faces]).entries()){
  if(!isObject(f))fail('ARGUMENT','$args.faces.'+i,'Each face patch is an object with part and put, remove or surfaces.');
  next=applyFacePatch(next,f);
 }
 const after=await buildAsync(next,{strict:!!a.strict});
 const topo=new Map(before.report.parts.map(p=>[p.id,p.topology]));
 for(const p of after.report.parts){
  const z=topo.get(p.id);if(!z||!p.topology)continue;
  const delta=diffFaces(z,p.topology),finished=diffFinishes(z,p.topology);
  if(delta.changed.length||delta.added.length||delta.removed.length||finished.length)edits.faces.push({part:p.id,...delta,...(finished.length?{finished}:{})});
 }
 const prior=new Map(before.report.parts.map(p=>[p.id,p]));
 const changedParts=after.report.parts.filter(p=>JSON.stringify(prior.get(p.id)?.bounds)!==JSON.stringify(p.bounds)||prior.get(p.id)?.triangles!==p.triangles)
  .map(p=>({id:p.id,triangles:p.triangles,bounds:roundBounds(p.bounds)}));
 const removedParts=[...prior.keys()].filter(id=>!after.report.parts.some(p=>p.id===id));
 if(out)await root.writeNew(out,JSON.stringify(next,null,2)+'\n','$args.out');
 return envelope({ok:true,checked:['compile',...(next.budget?['budget']:[]),...(a.strict?['strict']:[])],unchecked:[LOOK],warnings:diagWarnings(after.report.diagnostics),
  source,...(out?{output:root.show(out)}:{recipe:next}),edits,changedParts,...(removedParts.length?{removedParts}:{}),
  triangles:{before:before.report.triangles,after:after.report.triangles},bounds:{before:roundBounds(before.report.bounds),after:roundBounds(after.report.bounds)},diagnostics:after.report.diagnostics});
}

async function lod(root,a){
 const {buildLODs}=await lib(),{recipe,source}=await loadRecipe(root,a);
 const single=a.out.toLowerCase().endsWith('.glb');
 if(single&&a.engine)fail('ARGUMENT','$args.out','With engine, give a new directory: the engine files sit next to the GLBs.');
 if(single&&a.levels.length!==1)fail('ARGUMENT','$args.out','A .glb output holds one level. Give one level, or a new directory for several.');
 const out=await root.fresh(a.out,'$args.out',single?'file':'dir');
 const series=await buildLODs(recipe,{levels:a.levels,...(a.parts?{parts:a.parts}:{}),strict:!!a.strict,...(a.engine?{engine:a.engine}:{})});
 const list=[series.base,...series.levels];
 const levels=list.map((l,i)=>({...(single?{}:{file:'lod'+i+'.glb'}),triangles:l.report.triangles,vertices:l.report.vertices,bytes:l.report.bytes,bounds:roundBounds(l.report.bounds),
  ...(i?{ratio:l.ratio,maxError:l.maxError,...(l.semantic?{semantic:l.semantic,collapseRatio:l.collapseRatio}:{}),
   metTarget:l.metrics?.every(p=>p.metTarget)??true,sampledMaxError:l.metrics?.reduce((m,p)=>Math.max(m,p.sampledMaxError),0)??0}:{})}));
 const files=[];
 if(single){await root.writeNew(out,series.levels[0].glb,'$args.out');files.push(root.show(out));}
 else{
  await root.makeDir(out,'$args.out');
  for(const [i,l] of list.entries()){await root.writeNew(join(out,'lod'+i+'.glb'),l.glb,'$args.out');files.push(root.show(join(out,'lod'+i+'.glb')));}
  // With an engine, model.glb holds every level in one scene (except for Unreal), plus any files the engine reads next to it.
  const extra=series.combined?[{name:'model.glb',data:series.combined.glb},...series.combined.files('model.glb')]:[];
  for(const f of extra){await root.writeNew(join(out,f.name),f.data,'$args.out');files.push(root.show(join(out,f.name)));}
  await root.writeNew(join(out,'lod-report.json'),JSON.stringify({levels,...(series.engine?{engine:series.engine}:{})},null,2)+'\n','$args.out');files.push(root.show(join(out,'lod-report.json')));
 }
 const {checked:_c,unchecked:_u,warnings:_w,...engine}=series.engine??{};
 return envelope({ok:series.ok,checked:series.checked,unchecked:[...series.unchecked,{area:'silhouette',reason:'Fewer sides or dropped parts change the outline unevenly around the asset.',enable:'Call preview on each level with orbit 8, or check kind lod-review.'}],
  warnings:series.warnings,source,output:root.show(out),files,base:levels[0],levels:levels.slice(1),...(series.engine?{engine}:{})});
}

// Constraint-aware revision: search knobs for the best build that keeps and meets everything asked.
async function revise(root,a){
 const [{reviseAsset,reviseSummary},png]=await Promise.all([lib(),codec()]),{recipe,source}=await loadRecipe(root,a);
 const k=exactlyOne(a,['request','requestFile']);
 const request=k==='requestFile'?await root.json(a.requestFile,'$args.requestFile'):a.request;
 if(!isObject(request))fail('ARGUMENT','$args.'+k,'The request is an object {change, keep?, require?, knobs?, search?}. See docs topic revise.');
 if(request.recipe!==undefined)fail('ARGUMENT','$args.'+k+'.recipe','Give the recipe as recipe or recipeJson, not inside the request.');
 if(request.base!==undefined)fail('ARGUMENT','$args.'+k+'.base','Give the base GLB as the base argument (a path).');
 const out=a.out===undefined?undefined:await root.fresh(a.out,'$args.out','dir');
 const base=a.base===undefined?undefined:await root.read(a.base,'$args.base');
 const asked=isObject(request.preview)?request.preview:{};
 const preview=a.preview===true?{...asked,size:a.size??asked.size??256}:a.preview===false?false:request.preview;
 const result=await reviseAsset({...request,recipe,...(base?{base:new Uint8Array(base.buffer,base.byteOffset,base.byteLength)}:{}),...(preview!==undefined?{preview}:{})},png);
 const files=[];
 if(out){
  await root.makeDir(out,'$args.out');
  const put=async (name,data)=>{await root.writeNew(join(out,name),data,'$args.out');files.push(root.show(join(out,name)));};
  if(result.best){await put('recipe.json',JSON.stringify(result.best.recipe,null,2)+'\n');await put('model.glb',result.best.glb);}
  if(result.preview)for(const v of ['before','after','compare'])await put(v+'.png',result.preview[v].png);
 }
 const value=envelope({...reviseSummary(result),source,...(out?{output:root.show(out),files:[...files,root.show(join(out,'report.json'))]}:result.best?{recipe:result.best.recipe}:{})});
 if(out)await root.writeNew(join(out,'report.json'),JSON.stringify(value,null,2)+'\n','$args.out');
 const values=result.best?Object.entries(result.best.values).map(([n,v])=>n+' '+v).join(', '):'';
 const summary=`Revision of ${source}: ${result.explanation.join(' ')}`+(result.best?` Best: ${values}; triangles ${result.diff.triangles.before} → ${result.diff.triangles.after}.`+(out?` Saved to ${root.show(out)}.`:' The new recipe is in the result as recipe; save it or pass out.'):' Nothing was written.')+
  (result.preview?' The attached image shows before (left) and after (right) with the same cameras; check it against the request.':'');
 return {value,content:[{type:'text',text:summary},...(result.preview?[{type:'image',data:Buffer.from(result.preview.compare.png).toString('base64'),mimeType:'image/png'}]:[])]};
}

const CHECKS=['revision-check','mesh-clearance','route-clearance','lod-review','palette-audit'];
async function runCheck(root,a){
 const need=(keys,why)=>{for(const k of keys)if(a[k]===undefined)fail('ARGUMENT','$args.'+k,`${a.kind} needs ${keys.join(' and ')}. ${why}`);};
 const plan=async (required)=>{
  if(a.plan!==undefined&&a.planFile!==undefined)fail('ARGUMENT','$args','Give plan or planFile, not both.');
  if(a.planFile!==undefined)return await root.json(a.planFile,'$args.planFile');
  if(a.plan!==undefined)return a.plan;
  if(required)fail('ARGUMENT','$args.plan',`${a.kind} needs plan (inline) or planFile. ${required}`);
  return undefined;
 };
 const bytes=async k=>{const b=await root.read(a[k],'$args.'+k);return new Uint8Array(b.buffer,b.byteOffset,b.byteLength);};
 if(a.kind==='revision-check'){
  need(['before','after'],'Both are GLB paths: the approved asset and the revision.');
  const {checkRevision}=await lib(),contract=await plan();
  return envelope(checkRevision(await bytes('before'),await bytes('after'),contract??{}));
 }
 if(a.kind==='mesh-clearance'){
  need(['glb'],'Give the GLB whose triangles must stay out of the zones.');
  const {auditMeshClearance}=await lib();
  return envelope(auditMeshClearance(await bytes('glb'),await plan('The plan is {"zones":[{"id","min":[x,y,z],"max":[x,y,z]}]}.')));
 }
 if(a.kind==='route-clearance'){
  need(['glb'],'Give the GLB whose colliders the route must pass.');
  const {auditRouteClearance}=await import('../dist/route-clearance.js');
  return envelope(await auditRouteClearance(await bytes('glb'),await plan('The plan is {"body":{"size":[x,y,z],"offset"?},"points":[[x,y,z],...],"contact"?}.')));
 }
 if(a.kind==='palette-audit'){
  const {auditPalette}=await import('../dist/palette-audit.js'),{recipe,source}=await loadRecipe(root,a),r=await auditPalette(recipe);
  const warnings=[...(r.overBy>0?[{code:'PALETTE_OVER_BUDGET',path:'$.budget.materials',message:`Uses ${r.used} materials; the limit is ${r.limit}.`}]:[]),
   ...(r.unused.length?[{code:'PALETTE_UNUSED',path:'$.palette',message:'Unused palette entries: '+r.unused.join(', ')+'.'}]:[])];
  return envelope({ok:true,checked:['palette-usage'],warnings,source,...r});
 }
 // lod-review: the plan's paths resolve against its own directory (the root for an inline plan).
 const value=await plan('See docs topic lod-review.');
 if(!isObject(value))fail('ARGUMENT','$args.plan','A lod-review plan is an object.');
 const review=structuredClone(value);
 if(isObject(review.source)){
  if(review.source.renderer==='chromium')fail('LOD_REVIEW','$args.plan.source.renderer','The MCP server reviews on the CPU and never starts a browser. Remove renderer or set it to cpu.');
  review.source.renderer='cpu';
 }
 const base=a.planFile!==undefined?dirname(await root.inside(a.planFile,'$args.planFile')):root.dir;
 const out=a.out===undefined?undefined:await root.fresh(a.out,'$args.out','dir');
 const scratch=await mkdtemp(join(tmpdir(),'meshmint-mcp-review-')),temp=join(base,`.meshmint-review-${process.pid}-${Date.now()}.json`);
 try{
  if(out)await mkdir(dirname(out),{recursive:true});
  await writeFile(temp,JSON.stringify(review),{flag:'wx'});
  const {lodReview}=await import('../capture/lod-review.mjs');
  const r=await lodReview(temp,out??join(scratch,'review'),true);
  const warnings=r.issues.map(i=>({code:i.code,path:'$review.views'+(i.view?'.'+i.view:''),message:JSON.stringify(i)}));
  return envelope({...r,ok:r.pass,checked:['lod-silhouette-iou','lod-openings-and-landmarks',...(r.geometry?.limit!=null?['lod-triangle-budget']:[])],warnings,...(out?{output:root.show(out)}:{})});
 }finally{await rm(temp,{force:true});await rm(scratch,{recursive:true,force:true});}
}

// ---------------------------------------------------------------- tool table
const boolean=description=>({type:'boolean',description});
const ENGINE_PARAM={type:'string',enum:['godot','unity','unreal','three'],description:'Name colliders (and LODs) the way this engine\'s importer expects, so the asset imports with working collision and no manual fixes. The result lists what the engine does and what to verify there. See docs topic engines.'};
const outDir='A new directory for the files, relative to the server root. It must not exist yet: outputs never overwrite. Use a fresh name each call (build-1, build-2, ...).';
export const TOOLS=[
 {name:'docs',title:'Read MeshMint guides',
  description:'Read a MeshMint guide or the recipe schema. Call it first in a new session: topic "skill" teaches the working loop, "recipes" the recipe format, and "schema" with entry set to a node kind (box, cylinder, sphere, extrude, lathe, tube, sweep, loft, branch, solid, mesh, group, use, socket, collider, scatter, fracture, attach) or a recipe key (palette, budget, clips) gives the exact fields. Topic "operators" explains sweep, scatter, fracture, attach, branch and loft, which compose cables, rails, rivets, rocks, ruins, accessories, trees, roots, hulls and limbs from a few general nodes. Topic "revise" explains knobs and constraint-aware revision. Topic "index" lists every guide (preview, lod-review, mesh-clearance, asset-assurance, ...). Returns markdown text. Reads nothing in your project.',
  inputSchema:{type:'object',properties:{topic:{type:'string',description:'Guide name, default "index". Common: skill, recipes, schema, operators, agents, revise, preview, lod-review, mesh-clearance, route-clearance, asset-assurance, cli.'},
   entry:{type:'string',description:'With topic "schema": a node kind or recipe key.'}},additionalProperties:false},
  annotations:{readOnlyHint:true,openWorldHint:false},run:(root,a)=>docs(a)},
 {name:'inspect',title:'Compile a recipe and report',
  description:'Compile a recipe without writing any file and return its report: triangle count, materials, bytes, overall bounds in meters, per-part triangles and bounds, sockets, colliders and diagnostics (budget overruns are warnings, or errors with strict). With part, list that part\'s named faces (ids, normals, areas) for a face patch; add face for one face in full. Use it to validate an edit quickly, to find part ids, and to measure before changing sizes. Recipe errors come back as isError with code and JSON path.',
  inputSchema:{type:'object',properties:{...recipeProps,strict:boolean('Turn budget and other warnings into errors.'),
   part:{type:'string',description:'Part id whose named faces to list.'},face:{type:'string',description:'One face id of that part.'}},additionalProperties:false},
  annotations:{readOnlyHint:true,openWorldHint:false},run:inspect},
 {name:'build',title:'Build a recipe to GLB',
  description:'Compile a recipe to a GLB. Give out as a new directory (writes model.glb and report.json, plus recipe.json for an inline recipe) or as a new .glb file path (writes only the GLB). Returns the output paths, triangles, bytes, materials, bounds and diagnostics. Existing files are never overwritten: pick a new name. Edit the recipe and build again rather than editing the GLB. Set engine (godot, unity, unreal, three) when the asset goes into that engine: colliders get the names its importer turns into collision. After building, call preview to look at the result.',
  inputSchema:{type:'object',properties:{...recipeProps,out:{type:'string',description:'New directory, or new .glb path, relative to the server root.'},
   strict:boolean('Fail on budget overruns and other warnings instead of reporting them.'),instancing:boolean('Export repeated parts with EXT_mesh_gpu_instancing (needs engine support).'),
   engine:ENGINE_PARAM},required:['out'],additionalProperties:false},
  annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},run:build},
 {name:'preview',title:'See the asset',
  description:'Render lit PNG views of a recipe or GLB on the CPU (no browser) and return a labeled contact sheet as an image you can see, plus a JSON report: per-view camera, pixels per meter and covered pixels, and warnings such as PREVIEW_EMPTY. Default views are iso, front, right and top at 256 px each. Call it after every build or edit and look at the image: a passing report can still describe the wrong shape. Use orbit 8 to see all around (LODs, back-side defects), toon and outline for a cel look. Give out (a new directory) to also save the PNGs.',
  inputSchema:{type:'object',properties:{...recipeProps,glb:{type:'string',description:'Path to a GLB to render instead of a recipe.'},
   views:{type:'array',items:{type:'string',enum:['front','back','left','right','top','iso']},minItems:1,maxItems:6,description:'Named views. front looks along -Z at the +Z side.'},
   orbit:{type:'integer',minimum:1,maximum:36,description:'Add N turns evenly spaced around Y, starting at the front. Without views, only the turns are drawn.'},
   elevation:{type:'number',minimum:-89,maximum:89,description:'Degrees above the horizon for orbit turns, default 30.'},
   size:{type:'integer',minimum:16,maximum:1024,description:'Pixels per square view, default 256. Larger sizes make larger images.'},
   toon:boolean('Three flat light bands instead of smooth shading.'),outline:boolean('Dark lines at silhouettes and sharp creases.'),
   background:{type:'string',description:'"transparent" (default) or #rrggbb.'},out:{type:'string',description:'Optional new directory to save every view, sheet.png and report.json.'}},additionalProperties:false},
  annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},run:preview},
 {name:'patch',title:'Edit a recipe by name',
  description:'Make named edits to a recipe and validate them by compiling. parts sets or removes fields on a part or group found by id anywhere in the recipe (for example {"id":"door-frame","set":{"size":[1.4,2.1,0.2]}}); palette adds, changes or (with null) removes palette entries; faces applies face patches to named topology (see inspect with part). Returns which parts changed size or triangle count, before and after triangles and bounds, and diagnostics. Give out (a new .json path) to save the patched recipe, otherwise it is returned inline. Nothing is written when the edit does not compile.',
  inputSchema:{type:'object',properties:{...recipeProps,
   parts:{type:'array',minItems:1,items:{type:'object',properties:{id:{type:'string'},set:{type:'object',description:'Fields to set, replacing existing values.'},unset:{type:'array',items:{type:'string'},description:'Field names to remove.'}},required:['id'],additionalProperties:false}},
   palette:{type:'object',description:'Palette entries by name: a #rrggbb color, a material object, or null to remove.'},
   faces:{description:'A face patch {part, put?, remove?, surfaces?} or an array of them.'},
   out:{type:'string',description:'New .json path for the patched recipe.'},strict:boolean('Fail on budget overruns and other warnings.')},additionalProperties:false},
  annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},run:patch},
 {name:'lod',title:'Build LODs',
  description:'Build lower-detail levels of a recipe. Each level has ratio (target share of the base triangles) and maxError (meters), and can first edit the recipe: drop (part ids or globs such as "rib-*"), sides (cap radial segments of round parts; keep 6 or more for props seen from all sides) and bevel false. Recipe edits reach low-poly targets; triangle collapse alone rarely does. out is a new directory (lod0.glb for the base, lod1.glb, ..., lod-report.json) or, for one level, a new .glb path. Returns per-level triangles, bounds and which edits ran. Then preview each level with orbit 8, or run check kind lod-review. Set engine to also get model.glb with every level and its switch distances, ready for that engine (no manual LOD setup).',
  inputSchema:{type:'object',properties:{...recipeProps,
   levels:{type:'array',minItems:1,maxItems:8,items:{type:'object',properties:{ratio:{type:'number',minimum:0,maximum:1},maxError:{type:'number',minimum:0},
    drop:{type:'array',items:{type:'string'}},sides:{type:'integer',minimum:3},bevel:{type:'boolean'},
    distance:{type:'number',exclusiveMinimum:0,description:'With engine: meters from the asset center where this level starts. Give it on every level or none (default: where the asset fills 1/2^n of a 60° view).'}},required:['ratio','maxError'],additionalProperties:false}},
   parts:{type:'array',items:{type:'string'},description:'Limit triangle collapse to these part ids.'},
   out:{type:'string',description:'New directory, or new .glb path for a single level (directory only with engine).'},strict:boolean('Fail when a level misses its target.'),
   engine:{...ENGINE_PARAM,description:ENGINE_PARAM.description+' With LODs, godot, unity and three also get model.glb holding every level, with switch distances; unreal gets per-level files.'}},required:['levels','out'],additionalProperties:false},
  annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},run:lod},
 {name:'check',title:'Run an asset check',
  description:'Run one MeshMint check and return its report in the shared envelope (ok, checked, unchecked, warnings); ok false means the check failed. Kinds: revision-check compares an approved GLB (before) with a revision (after): markers, sockets, colliders, clips and budgets, with plan as the contract, e.g. {"profile":"art-only"} or {"profile":"materials-only","budget":{"triangles":3500}}. mesh-clearance tests that no visible triangle of glb enters play zones, plan {"zones":[{"id","min","max"}]}. route-clearance sweeps a body box along points against the GLB colliders. lod-review compares base and candidate silhouettes in fixed cameras with protected openings and landmarks (plan as in docs topic lod-review; rendered on the CPU). palette-audit lists used, unused and duplicate materials of a recipe. A pass covers only what checked lists.',
  inputSchema:{type:'object',properties:{kind:{type:'string',enum:CHECKS},
   glb:{type:'string',description:'GLB path (mesh-clearance, route-clearance).'},before:{type:'string',description:'Approved GLB path (revision-check).'},after:{type:'string',description:'Revised GLB path (revision-check).'},
   ...recipeProps,plan:{type:'object',description:'Inline plan or contract for the check.'},planFile:{type:'string',description:'Path to the plan JSON instead of plan. lod-review paths inside it resolve against its directory.'},
   out:{type:'string',description:'lod-review only: new directory for the report and diff images.'}},required:['kind'],additionalProperties:false},
  annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},run:runCheck},
 {name:'revise',title:'Revise an asset within constraints',
  description:'Change a recipe through named numeric knobs and let MeshMint search for the best value that still passes every check, in one call. Knobs come from the recipe ("knobs" block) or from request.knobs for a recipe you did not author: {"width":{"range":[0.8,1.7],"step":0.01,"bind":[{"part":"lintel","field":"size.0"},{"part":"jamb-east","field":"at.0","scale":0.5}]}}. request.change lists 1-4 knobs, most important first, each with toward "+" or "-" (as far as allowed; until "pass" moves only as far as needed) or a target value. request.keep holds what must not move: sockets (true or ids), floor, bounds ("x", "min.y"), parts, regions (boxes whose triangles stay exact) and profile (art-only, materials-only). request.require holds what the result must meet: clearance zones {id,min,max,colliders?}, budget {triangles, draws, materials, bytes} and kit {markers, width, height, floor, zones, ...}; the recipe\'s own budget also applies. Returns the best knob values, the new recipe (inline, or saved with out), each check\'s result, the limiting requirement for each knob (for example "opening 1.6 exceeds the recipe\'s triangles budget 340 (404)"), a diff to the base, and ok false with the blocking checks when nothing passes. With preview, returns a before/after image. See docs topic revise.',
  inputSchema:{type:'object',properties:{...recipeProps,
   request:{type:'object',description:'Inline request: {change, keep?, require?, knobs?, search?, preview?}.'},requestFile:{type:'string',description:'Path to the request JSON instead of request.'},
   base:{type:'string',description:'Optional shipped GLB to compare keep.profile and keep.regions with (default: the build of the recipe).'},
   preview:boolean('Return a before/after image rendered on the CPU with the same cameras.'),
   size:{type:'integer',minimum:32,maximum:1024,description:'Pixels per preview view, default 256.'},
   out:{type:'string',description:'Optional new directory for recipe.json, model.glb, report.json and, with preview, before.png, after.png and compare.png.'}},additionalProperties:false},
  annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false},run:revise},
];
const listed=TOOLS.map(({run,...t})=>t);

// ---------------------------------------------------------------- protocol
async function callTool(root,params){
 const tool=TOOLS.find(t=>t.name===params?.name);
 if(!tool)return {error:{code:-32602,message:`Unknown tool: ${params?.name}. Tools: ${TOOLS.map(t=>t.name).join(', ')}.`}};
 const a=params.arguments??{};
 try{
  check(tool.inputSchema,a,'$args');
  // Tools return a bare envelope, or {value, text} (docs), or {value, content} (preview: summary and image).
  const r=await tool.run(root,a),value=r.value??r;
  const content=r.text!==undefined?[{type:'text',text:r.text}]:[...(r.content??[]),{type:'text',text:JSON.stringify(value)}];
  return {result:{content,structuredContent:value,isError:value.ok===false}};
 }catch(e){
  const value={ok:false,checked:[],unchecked:[],warnings:[],...(e?.stage?{stage:e.stage}:{}),diagnostics:errorDiagnostics(e)};
  return {result:{content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value,isError:true}};
 }
}

const INSTRUCTIONS='MeshMint compiles JSON recipes to game-ready GLB assets, deterministically. Work recipe-first: read docs (topic "skill"), write a small recipe file, build, preview and look at the image, run checks, then revise by editing the recipe and building to a new output. To change a size "as much as allowed" or "just enough" while sockets, floor, budgets and clearances must hold, use revise with knobs. Paths are relative to the server root; outputs never overwrite.';

export async function handle(root,msg,version){
 if(isObject(msg)&&msg.method===undefined&&('result' in msg||'error' in msg))return undefined; // a reply to nothing we asked
 if(!isObject(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string')
  return msg?.id!==undefined||!isObject(msg)?{jsonrpc:'2.0',id:msg?.id??null,error:{code:-32600,message:'Invalid request.'}}:undefined;
 const notify=msg.id===undefined,reply=r=>notify?undefined:{jsonrpc:'2.0',id:msg.id,...r};
 switch(msg.method){
  case 'initialize':{
   const asked=msg.params?.protocolVersion;
   return reply({result:{protocolVersion:PROTOCOL_VERSIONS.includes(asked)?asked:PROTOCOL_VERSIONS[0],capabilities:{tools:{listChanged:false}},
    serverInfo:{name:'meshmint',title:'MeshMint',version},instructions:INSTRUCTIONS}});
  }
  case 'ping':return reply({result:{}});
  case 'tools/list':return reply({result:{tools:listed}});
  case 'tools/call':return reply(await callTool(root,msg.params));
  default:
   if(notify)return undefined; // notifications/initialized, notifications/cancelled and others need no answer
   return reply({error:{code:-32601,message:'Method not found: '+msg.method}});
 }
}

/** Serve MCP on stdin/stdout until stdin closes. */
export async function serve({root:dir=process.cwd()}={}){
 // Keep stdout for protocol messages: route every other write, console included, to stderr.
 const stdout=process.stdout,send=stdout.write.bind(stdout);
 stdout.write=(chunk,encoding,cb)=>process.stderr.write(chunk,encoding,cb);
 for(const k of ['log','info','debug','dir','table'])console[k]=(...x)=>console.error(...x);
 stdout.on('error',()=>process.exit(0));
 let real;try{real=await realpath(resolve(dir));if(!(await stat(real)).isDirectory())throw Error('not a directory');}
 catch(e){process.stderr.write(JSON.stringify({ok:false,diagnostics:[{code:'MCP_ROOT',path:'--root',message:`Cannot use ${dir} as the root: ${e.message}`,severity:'error'}]})+'\n');process.exitCode=1;return;}
 const root=makeRoot(real),version=JSON.parse(await readFile(join(SDK,'package.json'),'utf8')).version;
 process.stderr.write(`meshmint mcp ${version}: serving ${real}\n`);
 const write=m=>{if(m)send(JSON.stringify(m)+'\n');};
 let queue=Promise.resolve(),buffer='';
 const line=text=>{
  if(!text.trim())return;
  let msg;try{msg=JSON.parse(text);}catch{write({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error: each line must be one JSON-RPC message.'}});return;}
  queue=queue.then(async()=>{
   if(Array.isArray(msg)){
    if(!msg.length)return write({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid request: empty batch.'}});
    const replies=[];for(const m of msg){const r=await handle(root,m,version);if(r)replies.push(r);}
    if(replies.length)write(replies);
   }else write(await handle(root,msg,version));
  }).catch(e=>process.stderr.write('meshmint mcp: '+(e?.stack??e)+'\n'));
 };
 process.stdin.setEncoding('utf8');
 await new Promise(done=>{
  process.stdin.on('data',chunk=>{buffer+=chunk;let i;while((i=buffer.indexOf('\n'))>=0){line(buffer.slice(0,i).replace(/\r$/,''));buffer=buffer.slice(i+1);}});
  process.stdin.on('end',()=>{line(buffer);buffer='';done();});
 });
 await queue;
}
