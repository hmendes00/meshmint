#!/usr/bin/env node
import {readFile,mkdir,writeFile,stat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {decodePng,encodePng} from './atlas/png.mjs';
import {applyFacePatch,buildAsync,buildLODs,unwrap,transferWeights,plantFeet,retargetMotion,batchMeshes,adorn,adornWithReport,buildBeatClip,reviewMotion,directGaze,followGrips,bridgePoses,diffFaces,diffFinishes,views} from './dist/index.js';
const args=process.argv.slice(2), flag=args.includes('--strict'), instancing=args.includes('--instancing')?'auto':'off';
// --engine <name> names colliders and LODs for one engine's importer (build and lod only). See examples/ENGINES.md.
const engineAt=args.indexOf('--engine'),engine=engineAt<0?undefined:args[engineAt+1];
const rest=args.filter((a,i)=>a!=='--strict'&&a!=='--instancing'&&(engineAt<0||(i!==engineAt&&i!==engineAt+1)));
const usage='Usage: meshmint --version\n       meshmint audit <asset.glb|.gltf> [lod1.glb ...] [--profile mobile|desktop] [--max-triangles N] [--max-draw-calls N] [--max-materials N] [--max-textures N] [--max-texture-size PX] [--max-joints N] [--max-influences N] [--expect-size X,Y,Z] [--height MIN..MAX] [--scale-range MIN..MAX] [--ground floor|none] [--pivot footprint|center|any] [--expect-collider] [--engine godot|unity|unreal|three] [--no-silhouettes] [--options audit.json] [--strict]\n       meshmint audit-diff <before.glb> <after.glb> [--allow node:NAME,materials,...] [--tolerance M] [--no-silhouettes]\n       meshmint audit-sprites <sheet.png> <manifest.json> [--clip ID] [--alpha N] [--ground-tolerance PX] [--strict]\n       meshmint <recipe.json> <output-directory> [--strict] [--instancing] [--engine godot|unity|unreal|three]\n       meshmint optimize <recipe.json>\n       meshmint ship-check <recipe.json> <ship.json>\n       meshmint ship <recipe.json> <ship.json> <output-directory>\n       meshmint inspect <recipe.json> [--strict]\n       meshmint character-revise <recipe.json> <revision.json> <new-output-directory>\n       meshmint character-review <review.json> <new-output-directory> [--strict]\n       meshmint character-motion <recipe.json> <review.json>\n       meshmint character-style <recipe.json> <styles.json> <new-output-directory>\n       meshmint character-ink <input.png> <regions.json> <new-output-directory>\n       meshmint character-silhouette <before.png> <after.png> <review.json>\n       meshmint character-wardrobe <recipe.json> <plan.json> <new-output-directory>\n       meshmint palette-audit <recipe.json>\n       meshmint faces <recipe.json> <part-id> [face-id] [--strict]\n       meshmint patch <recipe.json> <patch.json> <next-recipe.json> [--strict]\n       meshmint atlas <recipe.json> <atlas.json> <new-output-directory> [--strict]\n       meshmint atlas-bleed <audit.json>\n       meshmint outline-doctor <recipe.json> <selector> <fresh-output-dir>\n       meshmint lod <recipe.json> <lod.json> <new-output-directory> [--strict] [--engine godot|unity|unreal|three]\n       meshmint lod-review <review.json> <fresh-output-dir> [--strict]\n       meshmint revision-check <before.glb> <after.glb> <contract.json>\n       meshmint route-check <route.json> [--strict]\n       meshmint route-clearance <asset.glb> <route.json>\n       meshmint mesh-clearance <asset.glb> <zones.json>\n       meshmint collider-coverage <asset.glb> [options.json]\n       meshmint asset-fit <asset.glb> <fit.json> <new-output-directory>\n       meshmint kit-check <manifest.json>\n       meshmint kit-release <manifest.json> <new-output-directory>\n       meshmint sculpt-revise <plan.json> <patch.json> <new-output-directory>\n       meshmint revise <recipe.json> <revise.json> <new-output-directory> [--preview]\n       meshmint paint <scene.json> <new-output-directory>\n       meshmint ink <input.png> <ink.json> <new-output-directory>\n       meshmint capture-parts <asset.glb>\n       meshmint preview <recipe.json|asset.glb> <new-output-directory> [--views front,iso,...] [--orbit N] [--elevation DEG] [--size PX] [--width PX] [--height PX] [--toon] [--outline] [--background transparent|#rrggbb] [--ppm N [--yaw DEG,...] [--pivot X,Y] [--origin X,Y,Z]]\n       meshmint capture <asset.glb> <shots.json> <new-output-directory> [--strict]\n       meshmint bridge <recipe.json> <bridges.json> <new-output-directory>\n       meshmint npc-profile <profile.json>\n       meshmint npc-check <profile.json> <atlas-directory> [--ship <package.json>] [--compare <new-output-directory>]\n       meshmint npc-prepare <profile.json> <actor.json> <new-output-directory>\n       meshmint sprite-preflight <atlas-directory> [budget.json]\n       meshmint sprite-equivalence <atlas-directory> <packed-manifest.json>\n       meshmint sprite-contact <atlas-directory> [review.json] <new-output-directory>\n       meshmint sprite-place <atlas-directory> <placement.json> <new-output-directory>\n       meshmint stage-pan <scene.json> <new-output-directory>\n       meshmint room <room.json> <new-output-directory> [--strict]\n       meshmint room-runtime <room.json> <new-output-directory> [--strict]\n       meshmint stage-read <scene.json> <new-output-directory> [--strict]\n       meshmint sprite-batch <batch.json> <new-output-directory> [--reuse <previous-batch-directory>]\n       meshmint sprites <asset.glb> <sprites.json> <new-output-directory> [--incremental] [--reuse <previous-directory>]\n       meshmint recolor-sheet <sheet.png> <sprite-sheet.json> <new-output.png> --part <id>=#rrggbb [--part ...] [--mode replace|shade] [--clip <id>]\n       meshmint compare <base.glb> <revision.glb> <shots.json> <new-output-directory> [--strict]\n       meshmint unwrap <recipe.json> <unwrap.json> <new-output-directory>\n       meshmint bake <recipe.json> <bake.json> <new-output-directory> [--strict]\n       meshmint project <high.json> <low.json> <projection.json> <new-output-directory> [--strict]\n       meshmint weight-transfer <source.json> <target.json> <weights.json> <new-output-directory>\n       meshmint foot-plant <character.json> <ik.json> <new-output-directory>\n       meshmint walk-author <recipe.json> <plan.json> <new-output-directory>\n       meshmint hero-sculpt <plan.json> <new-output-directory>\n       meshmint sculpt-texture <plan.json> <texture.json> <new-output-directory> [--strict]\n       meshmint form-build <plan.json> <new-output-directory>\n       meshmint coral-fuse <plan.json> <fusion.json> <new-output-directory>\n       meshmint form-revise <before.json> <next.json> <lock.json> <new-output-directory>\n       meshmint complex-rig <recipe.json> <plan.json> <new-output-directory>\n       meshmint retarget <source.json> <target.json> <retarget.json> <new-output-directory>\n       meshmint adorn <recipe.json> <details.json> <new-recipe.json>\n       meshmint batch <recipe.json> <batch.json> <new-output-directory>\n       meshmint grip <recipe.json> <grip.json> <new-output-directory> [--strict]\n       meshmint gaze <recipe.json> <gaze.json> <new-output-directory> [--strict]\n       meshmint beats <recipe.json> <beats.json> <new-output-directory> [--strict]\n       meshmint polish-preview <control.glb> <revised.glb> <polish.json> <new-output-directory> [--strict]\n       meshmint motion-preview <asset.glb> [comparison.glb] <preview.json> <new-output-directory>\n       meshmint motion-review <recipe.json> <review.json> [--strict]\n       meshmint poses <recipe.json> <output-directory> <clip> <time,time,...> [--strict]\n       meshmint mcp [--root DIR]';
const brief=r=>({name:r.name,triangles:r.triangles,bytes:r.bytes,...(r.instancing?{instancing:r.instancing}:{}),materials:r.materials,textures:r.textures,primitives:r.primitives,animations:r.animations,rigs:r.rigs,...(r.operators?{operators:r.operators}:{}),diagnostics:r.diagnostics});
const json=async file=>JSON.parse(await readFile(file,'utf8'));
// Print a result envelope: warnings as JSON lines on stderr, the report on stdout, exit 1 when ok is false.
const emit=report=>{
 for(const w of report.warnings??[])if(w&&typeof w.code==='string')console.error(JSON.stringify({...w,severity:'warning'}));
 console.log(JSON.stringify(report));if(report.ok===false)process.exitCode=1;
};
const read=async file=>buildAsync(await json(file),{strict:flag});
const auditing=['audit','audit-diff','audit-sprites'].includes(args[0]);
try{
 if(engineAt>=0&&!auditing){
  const {ENGINES}=await import('./dist/index.js');
  if(!ENGINES.includes(engine)||args.lastIndexOf('--engine')!==engineAt)throw Error('Use --engine once, with one of '+ENGINES.join(', ')+'.');
  const commands=new Set([...usage.matchAll(/meshmint ([a-z][a-z-]*)/g)].map(m=>m[1]));
  if(!(rest[0]==='lod'&&rest.length===4)&&!(rest.length===2&&!commands.has(rest[0])&&!rest.some(a=>a.startsWith('--'))))throw Error('--engine applies to <recipe.json> <output-directory> builds and to lod.');
 }
 if(auditing){
  // Check any GLB or sprite sheet, however it was made; these commands parse their own options. See examples/AUDIT.md.
  const {auditCommand}=await import('./audit/command.mjs');
  const report=await auditCommand(args[0],args.slice(1));
  for(const w of report.warnings??[])console.error(JSON.stringify({code:w.code,severity:w.severity??'warning',path:w.path,message:w.message}));
  // The last stderr line, for people: what was found and what was not verified.
  if(report.coverage)console.error(report.coverage);
  console.log(JSON.stringify(report));if(!report.ok)process.exitCode=1;
 }
 else if(!rest.length||rest[0]==='--help'||rest[0]==='-h'){console.log(usage+'\n\nFor ink sprites, start with examples/INK-NPC.md; for sprites in every direction at a game camera, examples/SPRITE-DIRECTIONS.md. For character revisions, start with examples/CHARACTER-WORKFLOW.md.\nCommand errors: JSON diagnostics on stderr. Completed checks: reports on stdout.');if(!rest.length)process.exitCode=2}
 else if((rest[0]==='--version'||rest[0]==='-v')&&rest.length===1){console.log((await json(new URL('./package.json',import.meta.url))).version)}
 else if(rest[0]==='mcp'&&!flag&&instancing==='off'&&(rest.length===1||rest.length===3&&rest[1]==='--root')){
  // stdio MCP server; stdout carries protocol messages only. See examples/MCP.md.
  const {serve}=await import('./mcp/server.mjs');
  await serve({root:rest[2]??process.cwd()});
 }
 else if(rest[0]==='outline-doctor'&&rest.length===4){
  const {outlineDoctor}=await import('./dist/outline-doctor.js');
  const {report,svg}=await outlineDoctor(await json(rest[1]),rest[2]);
  await mkdir(rest[3]);
  await writeFile(join(rest[3],'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  await writeFile(join(rest[3],'outline.svg'),svg,{flag:'wx'});
  emit(report);
 }
 else if(rest[0]==='asset-fit'&&rest.length===4){
  const {fitStaticAsset}=await import('./dist/asset-fit.js');
  const {glb,report}=fitStaticAsset(await readFile(rest[1]),await json(rest[2]));
  await mkdir(rest[3]);
  await Promise.all([
   writeFile(join(rest[3],'model.glb'),glb,{flag:'wx'}),
   writeFile(join(rest[3],'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  ]);
  console.log(JSON.stringify({...report,ok:true,output:rest[3]}));
 }
 else if((rest[0]==='kit-check'&&rest.length===2)||(rest[0]==='kit-release'&&rest.length===3)){
  const {kitContract}=await import('./kit-contract/command.mjs');
  const report=await kitContract(rest[1],rest[2]);
  console.log(JSON.stringify(report));if(!report.ok)process.exitCode=1;
 }
 else if(rest[0]==='collider-coverage'&&(rest.length===2||rest.length===3)){
  // Do the GLB's colliders cover its visible parts, stay above the floor and near the body? See examples/ENGINES.md.
  const {auditColliderCoverage}=await import('./dist/collider-coverage.js');
  emit(auditColliderCoverage(await readFile(rest[1]),rest[2]?await json(rest[2]):{}));
 }
 else if(rest[0]==='mesh-clearance'&&rest.length===3){
  const {auditMeshClearance}=await import('./dist/mesh-clearance.js');
  const report=auditMeshClearance(await readFile(rest[1]),await json(rest[2]));
  emit(report);
 }
 else if(rest[0]==='revise'&&(rest.length===4||rest.length===5&&rest[4]==='--preview')){
  // Search the recipe's knobs (or the request's) for the best passing revision. See examples/REVISE.md.
  const [,file,plan,out]=rest,request=await json(plan);
  if(request===null||typeof request!=='object'||Array.isArray(request))throw Error('revise.json must be an object with change, keep and require.');
  if(request.recipe!==undefined)throw Error('Give the recipe as the first argument, not inside revise.json.');
  try{await stat(out);throw Error(out+' already exists. Use a new output directory.');}catch(e){if(e.code!=='ENOENT')throw e;}
  const [{reviseAsset,reviseSummary},{builtinBakeCodec}]=await Promise.all([import('./dist/index.js'),import('./bake/command.mjs')]);
  if(request.base!==undefined&&typeof request.base!=='string')throw Error('base in revise.json is a GLB path, relative to revise.json.');
  const base=request.base===undefined?undefined:new Uint8Array(await readFile(join(dirname(plan),request.base)));
  const preview=rest[4]==='--preview'?(request.preview&&typeof request.preview==='object'?request.preview:true):request.preview;
  const result=await reviseAsset({...request,recipe:await json(file),...(base?{base}:{}),...(preview!==undefined?{preview}:{})},builtinBakeCodec);
  const files=['report.json'];
  if(result.best)files.unshift('recipe.json','model.glb');
  if(result.preview)files.push('before.png','after.png','compare.png');
  const report={...reviseSummary(result),output:out,files};
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
   ...(result.best?[writeFile(join(out,'recipe.json'),JSON.stringify(result.best.recipe,null,2)+'\n',{flag:'wx'}),writeFile(join(out,'model.glb'),result.best.glb,{flag:'wx'})]:[]),
   ...(result.preview?['before','after','compare'].map(k=>writeFile(join(out,k+'.png'),result.preview[k].png,{flag:'wx'})):[])
  ]);
  emit(report);
 }
 else if(rest[0]==='sculpt-revise'&&rest.length===4){
  const {reviseSculpt}=await import('./dist/sculpt-revision.js');
  const [,base,patch,out]=rest;
  const result=await reviseSculpt(await json(base),await json(patch));
  if(!result.report.ok)throw Error('Protected sculpt revision was not accepted.');
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'plan.json'),JSON.stringify(result.plan,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),result.glb,{flag:'wx'}),
   writeFile(join(out,'report.json'),JSON.stringify(result.report,null,2)+'\n',{flag:'wx'})
  ]);
  console.log(JSON.stringify({...result.report,output:out}));
 }
 else if(rest[0]==='route-clearance'&&rest.length===3){
  const {auditRouteClearance}=await import('./dist/route-clearance.js');
  const report=await auditRouteClearance(await readFile(rest[1]),await json(rest[2]));
  emit(report);
 }
 else if(rest[0]==='preview'&&rest.length>=3&&!rest[1].startsWith('--')&&!rest[2].startsWith('--')){
  const [,input,out,...opts]=rest,options={},hint='Use preview <recipe.json|asset.glb> <new-output-directory> [--views front,iso,...] [--orbit N] [--elevation DEG] [--size PX] [--width PX] [--height PX] [--toon] [--outline] [--background transparent|#rrggbb] [--ppm N [--yaw DEG,DEG,...] [--pivot X,Y] [--origin X,Y,Z]].';
  const list=(k,v,n)=>{const a=v.split(',');if((n&&a.length!==n)||a.some(x=>!/^-?\d+(?:\.\d+)?$/.test(x)))throw Error(k+' takes '+(n?n+' comma-separated numbers':'comma-separated numbers')+'. '+hint);return a.map(Number);};
  const fixed={};
  for(let i=0;i<opts.length;i++){
   const k=opts[i],v=opts[i+1],key=k.slice(2);
   if(Object.hasOwn(options,key)||Object.hasOwn(fixed,key))throw Error(hint);
   if(k==='--toon'||k==='--outline'){options[key]=true;continue;}
   if(!['--views','--orbit','--elevation','--size','--width','--height','--background','--ppm','--yaw','--pivot','--origin'].includes(k)||v===undefined||(v.startsWith('--')&&!['--elevation','--yaw'].includes(k)))throw Error(hint);
   i++;
   if(k==='--views')options.views=v.split(',');
   else if(k==='--background')options.background=v;
   else if(k==='--yaw')fixed.yaws=list(k,v);
   else if(k==='--pivot')fixed.pivot=list(k,v,2);
   else if(k==='--origin')fixed.origin=list(k,v,3);
   else{if(!/^-?\d+(?:\.\d+)?$/.test(v))throw Error(k+' takes a number. '+hint);if(k==='--ppm')fixed.pixelsPerMeter=Number(v);else options[key]=Number(v);}
  }
  // A fixed game camera: --ppm turns it on; --elevation then sets its pitch instead of the orbit's.
  if(Object.keys(fixed).length){
   if(fixed.pixelsPerMeter===undefined)throw Error('--yaw, --pivot and --origin aim a fixed camera; add --ppm <pixels per meter>. '+hint);
   if(options.orbit===undefined&&options.elevation!==undefined){fixed.elevation=options.elevation;delete options.elevation;}
   options.fixed=fixed;
  }
  const [{renderPreview},{builtinBakeCodec}]=await Promise.all([import('./dist/raster.js'),import('./bake/command.mjs')]);
  const bytes=await readFile(input),glb=bytes.length>=4&&bytes.readUInt32LE(0)===0x46546c67;
  const asset=glb?undefined:await buildAsync(JSON.parse(bytes.toString('utf8')),{strict:false});
  const {views:images,sheet,report}=renderPreview(glb?new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength):asset.glb,options,builtinBakeCodec);
  const built=(asset?.report.diagnostics??[]).map(({code,path,message})=>({code,path,message}));
  const result={...report,warnings:[...built,...report.warnings],input:glb?'glb':'recipe'};
  await mkdir(out);
  await Promise.all([...images.map(v=>writeFile(join(out,v.file),v.png,{flag:'wx'})),writeFile(join(out,'sheet.png'),sheet.png,{flag:'wx'}),
   writeFile(join(out,'report.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'})]);
  emit({...result,output:out});
 }
 else if(rest[0]==='lod-review'&&rest.length===3){
  const {lodReview}=await import('./capture/lod-review.mjs');
  const report=await lodReview(rest[1],rest[2],flag);
  console.log(JSON.stringify(report));if(flag&&!report.pass)process.exitCode=1;
 }
 else if(rest[0]==='atlas-bleed'&&rest.length===2){
  const {auditAtlasBleed}=await import('./atlas/bleed.mjs');
  const report=await auditAtlasBleed(rest[1]);
  console.log(JSON.stringify(report));if(!report.ok)process.exitCode=1;
 }
 else if(rest[0]==='sprite-equivalence'&&rest.length===3){
  const {checkSpriteEquivalence}=await import('./sprites/equivalence.mjs');
  console.log(JSON.stringify(await checkSpriteEquivalence(rest[1],rest[2])));
 }
 else if(rest[0]==='npc-check'&&rest.length>=3){
  const {npcCheck}=await import('./profiles/npc.mjs');
  const [,profile,atlas,...options]=rest, settings={};
  for(let i=0;i<options.length;i+=2){
   const k=options[i],v=options[i+1];
   if(!['--ship','--compare'].includes(k)||!v||v.startsWith('--')||Object.hasOwn(settings,k.slice(2)))throw Error('Use npc-check <profile.json> <atlas-directory> [--ship <package.json>] [--compare <new-output-directory>].');
   settings[k.slice(2)]=v;
  }
  console.log(JSON.stringify(await npcCheck(profile,atlas,settings)));
 }
 else if((rest[0]==='npc-profile'&&rest.length===2)||(rest[0]==='npc-prepare'&&rest.length===4)){
  const {npcProfile,npcPrepare}=await import('./profiles/npc.mjs');
  console.log(JSON.stringify(await (rest[0]==='npc-profile'?npcProfile(rest[1]):npcPrepare(...rest.slice(1)))));
 }
 else if((rest[0]==='ship'&&rest.length===4)||(rest[0]==='ship-check'&&rest.length===3)){
  const {shipCommand}=await import('./ship/command.mjs');
  const [command,recipe,settings,out]=rest;
  console.log(JSON.stringify(await shipCommand(recipe,settings,out,command==='ship-check')));
 }
 else if(['character-revise','character-style'].includes(rest[0])&&rest.length===4){
  const {reviseCharacter,styleCharacterMaterials}=await import('./dist/index.js');
  const [,source,settings,out]=rest,base=await json(source),plan=await json(settings);
  let result={recipe:base};
  if(rest[0]==='character-style')result={recipe:styleCharacterMaterials(base,plan)};
  else if(Array.isArray(plan))result=await reviseCharacter(base,plan);
  else{
   if(!plan||typeof plan!=='object'||Object.keys(plan).some(k=>!['edits','style'].includes(k))||
    plan.edits!==undefined&&!Array.isArray(plan.edits)||plan.style!==undefined&&!Array.isArray(plan.style)||
    !(plan.edits?.length||plan.style?.length))
    throw Error('Use an edit array or {edits?,style?} with at least one change.');
   if(plan.edits?.length)result=await reviseCharacter(base,plan.edits);
   if(plan.style?.length)result.recipe=styleCharacterMaterials(result.recipe,plan.style);
  }
  const model=await buildAsync(result.recipe,{strict:true});
  await mkdir(out);
  await writeFile(join(out,'recipe.json'),JSON.stringify(result.recipe,null,2)+'\n',{flag:'wx'});
  await writeFile(join(out,'model.glb'),model.glb,{flag:'wx'});
  console.log(JSON.stringify({ok:true,output:out,...brief(model.report),revision:result.report}));
 }
 else if(rest[0]==='character-review'&&rest.length===3){
  const {characterReview}=await import('./capture/character-review.mjs');
  const report=await characterReview(rest[1],rest[2],flag);
  console.log(JSON.stringify(report));if(flag&&(report.pass===false||report.ok===false))process.exitCode=1;
 }
 else if(rest[0]==='character-motion'&&rest.length===3){
  const {reviewCharacterMotion}=await import('./dist/character-motion-review.js');
  const report=await reviewCharacterMotion(await json(rest[1]),await json(rest[2]));
  console.log(JSON.stringify(report));if(!report.ok)process.exitCode=1;
 }
 else if(rest[0]==='character-ink'&&rest.length===4){
  const {inkCharacterRegions}=await import('./dist/character-art.js');
  const {dirname,resolve}=await import('node:path');
  const [,source,settings,out]=rest,plan=await json(settings);
  if(!Array.isArray(plan)||plan.length>16)throw Error('Use an array of up to 16 regional ink passes.');
  const regions=await Promise.all(plan.map(async ({id,mask,ink,strength})=>({id,mask:decodePng(await readFile(resolve(dirname(settings),mask))),ink,strength})));
  const painted=inkCharacterRegions(decodePng(await readFile(source)),regions);
  await mkdir(out);await writeFile(join(out,'ink.png'),encodePng(painted),{flag:'wx'});
  console.log(JSON.stringify({ok:true,output:out,regions:regions.map(r=>r.id)}));
 }
 else if(rest[0]==='character-silhouette'&&rest.length===4){
  const {reviewCharacterSilhouette}=await import('./dist/character-silhouette.js');
  const [a,b,settings]=await Promise.all([readFile(rest[1]),readFile(rest[2]),json(rest[3])]);
  const report=reviewCharacterSilhouette(decodePng(a),decodePng(b),settings);
  emit(report);
 }
 else if(rest[0]==='character-wardrobe'&&rest.length===4){
  const {buildCharacterWardrobe}=await import('./dist/character-wardrobe.js');
  const [,source,settings,out]=rest;
  const {assets,report}=await buildCharacterWardrobe(await json(source),await json(settings));
  if(report.pass){
   await mkdir(out);
   for(const a of assets){
    await mkdir(join(out,a.id));
    await writeFile(join(out,a.id,'model.glb'),a.glb,{flag:'wx'});
    await writeFile(join(out,a.id,'recipe.json'),JSON.stringify(a.recipe,null,2)+'\n',{flag:'wx'});
   }
   await writeFile(join(out,'manifest.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  }else process.exitCode=1;
  console.log(JSON.stringify({...report,...(report.pass?{output:out}:{})}));
 }
 else if(rest[0]==='palette-audit'&&rest.length===2&&!flag){
  const {auditPalette}=await import('./dist/palette-audit.js');
  console.log(JSON.stringify({ok:true,...await auditPalette(await json(rest[1]))}));
 }
 else if(rest[0]==='optimize'&&rest.length===2){
  const {planExport}=await import('./dist/optimize.js');
  emit(await planExport(await json(rest[1])));
 }
 else if(rest[0]==='inspect'&&rest.length===2){console.log(JSON.stringify({ok:true,...brief((await read(rest[1])).report)}))}
 else if(rest[0]==='capture-parts'&&rest.length===2&&!flag){
  const {captureParts}=await import('./capture/command.mjs');
  console.log(JSON.stringify(await captureParts(rest[1])));
 }
 else if((rest[0]==='capture'&&rest.length===4)||(rest[0]==='compare'&&rest.length===5)){
  const {capture}=await import('./capture/command.mjs');
  const out=rest.at(-1),report=await capture(rest.slice(1,-2),rest.at(-2),out),ok=!flag||!report.issues.length;
  console.log(JSON.stringify({ok,output:out,...report}));
  if(!ok)process.exitCode=1;
 }
 else if(rest[0]==='revision-check'&&rest.length===4){
  const {checkRevision}=await import('./dist/revision-contract.js');
  const report=checkRevision(...await Promise.all([readFile(rest[1]),readFile(rest[2]),json(rest[3])]));
  emit(report);
 }
 else if(rest[0]==='route-check'&&rest.length===2){
  const {routeCheck}=await import('./route/command.mjs');
  const report=await routeCheck(rest[1]);
  console.log(JSON.stringify({ok:!flag||report.pass,...report}));if(flag&&!report.pass)process.exitCode=1;
 }
 else if(rest[0]==='paint'&&rest.length===3){
  const {paintCommand}=await import('./paint/command.mjs');
  console.log(JSON.stringify({ok:true,...await paintCommand(rest[1],rest[2])}));
 }
 else if(rest[0]==='ink'&&rest.length===4){
  const {inkCommand}=await import('./ink/command.mjs');
  console.log(JSON.stringify(await inkCommand(rest[1],rest[2],rest[3])));
 }
 else if(rest[0]==='bridge'&&rest.length===4){
  const [,source,settings,out]=rest;
  const {recipe,report}=await bridgePoses(await json(source),await json(settings));
  const model=await buildAsync(recipe,{strict:flag});
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),model.glb,{flag:'wx'}),
   writeFile(join(out,'bridge-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  console.log(JSON.stringify({ok:true,output:out,...report}));
 }
 else if(rest[0]==='sprite-place'&&rest.length===4&&!flag){
  const {spritePlaceCommand}=await import('./sprites/place.mjs');
  console.log(JSON.stringify(await spritePlaceCommand(...rest.slice(1))));
 }
 else if(['room','room-runtime'].includes(rest[0])&&rest.length===3){
  const {roomCommand}=await import('./stage/room.mjs');
  const report=await roomCommand(rest[1],rest[2],flag,{live:rest[0]==='room-runtime'});
  console.log(JSON.stringify(report));
  if(flag&&!report.ok)process.exitCode=1;
 }
 else if(rest[0]==='stage-pan'&&rest.length===3&&!flag){
  const {stagePanCommand}=await import('./stage/pan.mjs');
  console.log(JSON.stringify(await stagePanCommand(...rest.slice(1))));
 }
 else if(rest[0]==='stage-read'&&rest.length===3){
  const {stageReadCommand}=await import('./stage/read.mjs');
  const report=await stageReadCommand(...rest.slice(1),flag);
  console.log(JSON.stringify(report));
  if(flag&&!report.ok)process.exitCode=1;
 }
 else if(rest[0]==='sprite-contact'){
  if((rest.length!==3&&rest.length!==4)||flag)throw Error('Usage: meshmint sprite-contact <atlas-directory> [review.json] <new-output-directory>');
  const {spriteContact}=await import('./sprites/contact.mjs');
  console.log(JSON.stringify(await spriteContact(rest[1],rest.length===4?rest[2]:undefined,rest.at(-1))));
 }
 else if(rest[0]==='sprite-preflight'){
  if(rest.length<2||rest.length>3||flag)throw Error('Usage: meshmint sprite-preflight <atlas-directory> [budget.json]');
  const {spritePreflight}=await import('./sprites/preflight.mjs');
  console.log(JSON.stringify(await spritePreflight(rest[1],rest[2])));
 }
 else if(rest[0]==='sprite-batch'&&(rest.length===3||rest.length===5&&rest[3]==='--reuse'&&!rest[4].startsWith('--'))){
  const {spriteBatch}=await import('./sprites/batch.mjs');
  console.log(JSON.stringify(await spriteBatch(rest[1],rest[2],{reuseFrom:rest[4]})));
 }
 else if(rest[0]==='recolor-sheet'&&rest.length>=6&&!rest.slice(1,4).some(a=>a.startsWith('--'))){
  // CPU only: recolor named parts of an existing sheet through the part-ID masks that sprites wrote.
  const {recolorSheet}=await import('./sprites/recolor.mjs');
  const [,sheet,manifest,out,...opts]=rest,parts={},hint='Use recolor-sheet <sheet.png> <sprite-sheet.json> <new-output.png> --part <id>=#rrggbb [--part ...] [--mode replace|shade] [--clip <id>].';
  let mode,clip;
  for(let i=0;i<opts.length;i+=2){
   const k=opts[i],v=opts[i+1];
   if(v===undefined||v.startsWith('--'))throw Error(hint);
   if(k==='--part'){const m=/^([^=]+)=(#[0-9a-fA-F]{6})$/.exec(v);if(!m||Object.hasOwn(parts,m[1]))throw Error('--part takes a new <id>=#rrggbb. '+hint);parts[m[1]]=m[2];}
   else if(k==='--mode'&&mode===undefined)mode=v;
   else if(k==='--clip'&&clip===undefined)clip=v;
   else throw Error(hint);
  }
  emit(await recolorSheet(sheet,manifest,out,{parts,mode,clip}));
 }
 else if(rest[0]==='sprites'&&rest.length>=4){
  const {spriteSheet}=await import('./sprites/command.mjs');
  const [,asset,settings,out,...opts]=rest;
  let incremental=false,reuseFrom;
  for(let i=0;i<opts.length;i++){
   if(opts[i]==='--incremental'&&!incremental){incremental=true;continue;}
   if(opts[i]==='--reuse'&&reuseFrom===undefined&&opts[i+1]&&!opts[i+1].startsWith('--')){reuseFrom=opts[++i];continue;}
   throw Error('Use optional --incremental and --reuse <previous-directory> after the sprite output directory.');
  }
  const report=await spriteSheet(asset,await json(settings),out,{incremental:incremental||reuseFrom!==undefined,reuseFrom});
  console.log(JSON.stringify({ok:true,output:out,...report}));
 }
 else if(rest[0]==='grip'&&rest.length===4){
  const [,file,settings,out]=rest;
  const {recipe,report}=await followGrips(await json(file),await json(settings));
  const model=await buildAsync(recipe,{strict:flag});
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),model.glb,{flag:'wx'}),
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'grip-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  console.log(JSON.stringify({ok:true,output:out,...report}));
 }
 else if(rest[0]==='gaze'&&rest.length===4){
  const [,file,settings,out]=rest;
  const {recipe,report}=await directGaze(await json(file),await json(settings));
  const model=await buildAsync(recipe,{strict:flag});
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),model.glb,{flag:'wx'}),
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'gaze-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  console.log(JSON.stringify({ok:true,output:out,...report}));
 }
 else if(rest[0]==='beats'&&rest.length===4){
  const [,input,settings,out]=rest;
  const recipe=await json(input),{clip,report}=await buildBeatClip(recipe,await json(settings));
  const next={...recipe,clips:[...(recipe.clips??[]).filter(c=>c.name!==clip.name),clip]};
  const asset=await buildAsync(next,{strict:flag});
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),asset.glb,{flag:'wx'}),
   writeFile(join(out,'recipe.json'),JSON.stringify(next,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'beat-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  console.log(JSON.stringify({ok:true,output:out,...report}));
 }
 else if(rest[0]==='polish-preview'&&rest.length===5){
  const {polishPreview}=await import('./capture/polish-preview.mjs');
  const [,a,b,settings,out]=rest;
  const report=await polishPreview([a,b],await json(settings),out);
  const ok=Object.values(report).every(r=>r.issues.length===0);
  console.log(JSON.stringify({ok,output:out,...report}));
  if(flag&&!ok)process.exitCode=1;
 }
 else if(rest[0]==='motion-preview'&&(rest.length===4||rest.length===5)){
  const {motionPreview}=await import('./capture/motion-preview.mjs');
  const out=rest.at(-1),report=await motionPreview(rest.slice(1,-2),await json(rest.at(-2)),out);
  console.log(JSON.stringify({ok:!report.issues.length,output:out,...report}));
  if(flag&&report.issues.length)process.exitCode=1;
 }
 else if(rest[0]==='motion-review'&&rest.length===3){
  const report=await reviewMotion(await json(rest[1]),await json(rest[2]));
  console.log(JSON.stringify(report));
  if(flag&&!report.ok)process.exitCode=1;
 }
 else if(rest[0]==='adorn'&&rest.length===4){
  const [,file,settings,out]=rest;
  const details=await json(settings),{recipe:next,report}=await adornWithReport(await json(file),details);
  await writeFile(out,JSON.stringify(next,null,2)+'\n',{flag:'wx'});
  emit({...report,output:out});
 }
 else if(rest[0]==='batch'&&rest.length===4){
  const [,file,settings,out]=rest;
  const result=await batchMeshes(await json(file),await json(settings),{decode:bytes=>decodePng(Buffer.from(bytes)),encode:encodePng});
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),result.glb,{flag:'wx'}),
   writeFile(join(out,'batch-report.json'),JSON.stringify(result.report,null,2)+'\n',{flag:'wx'}),
  ]);
  emit({output:out,...result.report});
 }
 else if(rest[0]==='retarget'&&rest.length===5){
  const [,src,dst,settings,out]=rest;
  const {recipe,report}=await retargetMotion(await json(src),await json(dst),await json(settings));
  const a=await buildAsync(recipe,{strict:flag});
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),a.glb,{flag:'wx'}),
   writeFile(join(out,'retarget-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  emit({output:out,...report});
 }
 else if(rest[0]==='form-build'&&rest.length===3){
  const {composeGameForm}=await import('./dist/game-form.js');
  const {recipe,report:forms}=composeGameForm(await json(rest[1]));
  const asset=await buildAsync(recipe,{strict:true});
  const out=rest[2];
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),asset.glb,{flag:'wx'}),
   writeFile(join(out,'report.json'),JSON.stringify({...asset.report,forms},null,2)+'\n',{flag:'wx'}),
   ...views.map(view=>writeFile(join(out,view+'.svg'),asset.preview(view),{flag:'wx'})),
  ]);
  console.log(JSON.stringify({ok:true,output:out,...brief(asset.report),forms}));
 }
 else if(rest[0]==='coral-fuse'&&rest.length===4){
  const {fuseCoralForm}=await import('./dist/coral-fuse.js');
  const [,sourceFile,settingsFile,out]=rest;
  const [plan,settings]=await Promise.all([json(sourceFile),json(settingsFile)]);
  const {glb,report,preview}=await fuseCoralForm(plan,settings);
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'plan.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'fusion.json'),JSON.stringify(settings,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),glb,{flag:'wx'}),
   writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
   ...views.map(view=>writeFile(join(out,view+'.svg'),preview(view),{flag:'wx'})),
  ]);
  emit({...report,output:out});
 }
 else if(rest[0]==='form-revise'&&rest.length===5){
  const {composeGameForm}=await import('./dist/game-form.js');
  const {checkFormRevision}=await import('./dist/form-revision.js');
  const [,baseFile,nextFile,lockFile,out]=rest;
  const [basePlan,nextPlan,lock]=await Promise.all([json(baseFile),json(nextFile),json(lockFile)]);
  const base=composeGameForm(basePlan).recipe,{recipe,report:forms}=composeGameForm(nextPlan);
  // Budgets belong to the approved asset, not to the proposed edit.
  const stable=v=>JSON.stringify(Object.entries(v??{}).sort(([a],[b])=>a<b?-1:a>b?1:0));
  if(stable(base.budget)!==stable(recipe.budget))throw Error('form-revise cannot change the approved recipe budget.');
  const [b,asset]=await Promise.all([buildAsync(base,{strict:true}),buildAsync(recipe,{strict:true})]);
  const revision=checkFormRevision(b.glb,asset.glb,lock);
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'plan.json'),JSON.stringify(nextPlan,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),asset.glb,{flag:'wx'}),
   writeFile(join(out,'report.json'),JSON.stringify({...asset.report,forms,revision},null,2)+'\n',{flag:'wx'}),
   ...views.map(view=>writeFile(join(out,view+'.svg'),asset.preview(view),{flag:'wx'}))
  ]);
  console.log(JSON.stringify({ok:true,output:out,...brief(asset.report),revision}));
 }
 else if(rest[0]==='hero-sculpt'&&rest.length===3){
  const {buildHeroSculptAsync}=await import('./dist/hero-sculpt.js');
  const {glb,report}=await buildHeroSculptAsync(await json(rest[1]));
  const out=rest[2];
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),glb,{flag:'wx'}),
   writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  emit({...report,output:out});
 }
 else if(rest[0]==='sculpt-texture'&&rest.length===4){
  const [,plan,request,out]=rest;
  const [{textureHeroSculpt},{builtinBakeCodec}]=await Promise.all([import('./dist/sculpt-texture.js'),import('./bake/command.mjs')]);
  const {glb,normal,mask,preview,report}=await textureHeroSculpt(await json(plan),await json(request),builtinBakeCodec,{strict:flag});
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),glb,{flag:'wx'}),
   writeFile(join(out,'normal.png'),normal,{flag:'wx'}),
   writeFile(join(out,'hit-mask.png'),mask,{flag:'wx'}),
   writeFile(join(out,'preview.png'),preview,{flag:'wx'}),
   writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  emit({...report,output:out});
 }
 else if(rest[0]==='complex-rig'&&rest.length===4){
  const {authorComplexRig}=await import('./dist/complex-rig.js');
  const {recipe,report}=await authorComplexRig(await json(rest[1]),await json(rest[2]));
  const model=await buildAsync(recipe,{strict:true});
  const out=rest[3];
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),model.glb,{flag:'wx'}),
   writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  console.log(JSON.stringify({...report,ok:true,output:out}));
 }
 else if(rest[0]==='walk-author'&&rest.length===4){
  const {walkAuthor}=await import('./dist/walk-author.js');
  const {recipe,report}=await walkAuthor(await json(rest[1]),await json(rest[2]));
  const model=await buildAsync(recipe,{strict:true});
  await mkdir(rest[3]);
  await Promise.all([
   writeFile(join(rest[3],'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(rest[3],'model.glb'),model.glb,{flag:'wx'}),
   writeFile(join(rest[3],'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  console.log(JSON.stringify({ok:true,output:rest[3],...report}));
 }
 else if(rest[0]==='foot-plant'&&rest.length===4){
  const [,file,settings,out]=rest;
  const {recipe,report}=await plantFeet(await json(file),await json(settings));
  const a=await buildAsync(recipe,{strict:flag});
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),a.glb,{flag:'wx'}),
   writeFile(join(out,'ik-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'}),
  ]);
  console.log(JSON.stringify({ok:true,output:out,...report}));
 }
 else if(rest[0]==='weight-transfer'&&rest.length===5){
  const [,source,target,settings,out]=rest;
  const {recipe,report}=await transferWeights(await json(source),await json(target),await json(settings));
  const a=await buildAsync(recipe,{strict:flag});
  await mkdir(out);
  const summary={...report,triangles:a.report.triangles,rigs:a.report.rigs,bytes:a.report.bytes,diagnostics:a.report.diagnostics};
  await Promise.all([
   writeFile(join(out,'recipe.json'),JSON.stringify(recipe,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'model.glb'),a.glb,{flag:'wx'}),
   writeFile(join(out,'weight-report.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'rest.svg'),a.preview('iso'),{flag:'wx'}),
  ]);
  emit({...summary,output:out});
 }
 else if(rest[0]==='project'&&rest.length===5){
  const [,high,low,request,out]=rest;
  const {project}=await import('./projection/command.mjs');
  const result=await project(await json(high),await json(low),await json(request));
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),result.glb,{flag:'wx'}),
   writeFile(join(out,'projection-report.json'),JSON.stringify(result.report,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'hit-mask.png'),result.mask,{flag:'wx'}),
   ...Object.entries(result.pngs).map(([name,buffer])=>writeFile(join(out,name+'.png'),buffer,{flag:'wx'})),
  ]);
  const ok=!flag||result.report.projection.metProjectionBudget;
  console.log(JSON.stringify({ok,output:out,...result.report,...(!ok?{diagnostics:[{code:'PROJECTION_MISS',path:'$projection.pairs',message:'Projection missed its coverage target. Check alignment, distance, surface facing, or atlas resolution.',severity:'error'}]}:{})}));
  if(!ok)process.exitCode=1;
 }
 else if(rest[0]==='bake'&&rest.length===4){
  const [,file,request,out]=rest;
  const {bake}=await import('./bake/command.mjs'),result=await bake(await json(file),await json(request));
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),result.glb,{flag:'wx'}),
   writeFile(join(out,'bake-report.json'),JSON.stringify(result.report,null,2)+'\n',{flag:'wx'}),
   ...Object.entries(result.pngs).map(([name,buffer])=>writeFile(join(out,name+'.png'),buffer,{flag:'wx'})),
  ]);
  const ok=!flag||!result.report.skippedTriangles;
  if(ok)for(const w of result.report.warnings)console.error(JSON.stringify({...w,severity:'warning'}));
  console.log(JSON.stringify({...result.report,ok,output:out,...(!ok?{diagnostics:[{code:'BAKE_SUBTEXEL',path:'$bake.resolution',message:'Some faces had no texel centers. Increase atlas resolution or select fewer parts.',severity:'error'}]}:{})}));
  if(!ok)process.exitCode=1;
 }
 else if(rest[0]==='unwrap'&&rest.length===4){
  const [,file,request,out]=rest,result=await unwrap(await json(file),await json(request));
  const {chartSVG}=await import('./unwrap/chart.mjs');
  await mkdir(out);
  await Promise.all([
   writeFile(join(out,'model.glb'),result.glb,{flag:'wx'}),
   writeFile(join(out,'unwrap-report.json'),JSON.stringify(result.report,null,2)+'\n',{flag:'wx'}),
   writeFile(join(out,'charts.svg'),chartSVG(result.triangles,result.groups),{flag:'wx'}),
  ]);
  console.log(JSON.stringify({ok:true,output:out,...result.report}));
 }
 else if(rest[0]==='lod'&&rest.length===4){
  const [,file,request,out]=rest, recipe=await json(file), plan=await json(request);
  if(!plan||typeof plan!=='object'||Array.isArray(plan))throw Error('Use a LOD plan object with levels.');
  const series=await buildLODs(recipe,{...plan,strict:flag,...(engine?{engine}:{})});
  await mkdir(out);
  // With an engine, the output directory holds only what the engine imports: model.glb with every level (Unreal: lod0.glb, lod1.glb, ...)
  // and the files that engine reads next to it. Review files (per-level GLBs, SVGs, lod-report.json) go to review/, which Godot skips (.gdignore).
  const review=engine?'review/':'',levelDir=engine&&series.combined?review:'';
  if(engine){await mkdir(join(out,'review'));if(engine==='godot')await writeFile(join(out,'review','.gdignore'),'',{flag:'wx'});}
  const list=[series.base,...series.levels];
  const levels= list.map((l,i)=>({file:levelDir+'lod'+i+'.glb',triangles:l.report.triangles,vertices:l.report.vertices,bytes:l.report.bytes,
   ...(i?{ratio:l.ratio,maxError:l.maxError,...(l.semantic?{semantic:l.semantic,collapseRatio:l.collapseRatio}:{}),meshes:l.metrics}:{})}));
  // With an engine, model.glb holds every level in one scene (except for Unreal), plus any files that engine reads next to it.
  const extra=series.combined?[['model.glb',series.combined.glb],...series.combined.files('model.glb').map(f=>[f.name,f.data])]:[];
  await Promise.all([...list.flatMap((l,i)=>[
   writeFile(join(out,levelDir+'lod'+i+'.glb'),l.glb,{flag:'wx'}),
   writeFile(join(out,review+'lod'+i+'.svg'),l.preview('iso'),{flag:'wx'}),
  ]),...extra.map(([name,data])=>writeFile(join(out,name),data,{flag:'wx'}))]);
  await writeFile(join(out,review+'lod-report.json'),JSON.stringify({levels,...(series.engine?{engine:series.engine}:{})},null,2)+'\n',{flag:'wx'});
  emit({ok:series.ok,checked:series.checked,unchecked:series.unchecked,warnings:series.warnings,output:out,levels:levels.map(({meshes,...l})=>({...l,metTarget:meshes?.every(p=>p.metTarget)??true,
   sampledMaxError:meshes?.reduce((a,p)=>Math.max(a,p.sampledMaxError),0)??0})),
   ...(series.engine?{engine:{...series.engine,files:extra.length?extra.map(([name])=>name):list.map((_,i)=>'lod'+i+'.glb')},review:'review'}:{})});
 }
 else if(rest[0]==='atlas'&&rest.length===4){
  const [,file,manifest,out]=rest,base=await json(file);
  const {atlasFromManifest}=await import('./atlas/command.mjs');
  const {recipe,png,report}=await atlasFromManifest(base,manifest),a=await buildAsync(recipe,{strict:flag});
  await mkdir(out);
  const info={...report,atlasBytes:png.length,glbBytes:a.report.bytes,primitives:a.report.primitives,triangles:a.report.triangles,diagnostics:a.report.diagnostics};
  const files={'recipe.json':JSON.stringify(recipe,null,2)+'\n','atlas.png':png,'atlas-report.json':JSON.stringify(info,null,2)+'\n',
   'model.glb':a.glb,'report.json':JSON.stringify(a.report,null,2)+'\n',...Object.fromEntries(views.map(v=>[v+'.svg',a.preview(v)]))};
  await Promise.all(Object.entries(files).map(([name,value])=>writeFile(join(out,name),value,{flag:'wx'})));
  console.log(JSON.stringify({ok:true,output:out,tiles:report.slots.length,faces:report.assignments.length,
   width:report.width,height:report.height,contentOccupancy:report.contentOccupancy,
   overlaps:report.overlaps,atlasBytes:info.atlasBytes,glbBytes:info.glbBytes,primitives:info.primitives,diagnostics:info.diagnostics}));
 }
 else if(rest[0]==='faces'&&(rest.length===3||rest.length===4)){
  const [,file,id,face]=rest,r=(await read(file)).report,p=r.parts.find(p=>p.id===id);
  if(!p?.topology)throw Error('No named topology for part '+id+'. Use a box without bevel or shape mesh.');
  const faces=face?p.topology.faces.filter(f=>f.id===face):p.topology.faces.map(({id,normal,area,fingerprint,finish})=>({id,normal,area,fingerprint,material:finish?.material}));
  if(!faces.length)throw Error('Unknown face '+face+'. Omit face ID to list available faces.');
  console.log(JSON.stringify({ok:true,part:id,...(p.topology.surface?{surface:p.topology.surface,boundaryEdges:p.topology.boundaryEdges}:{}),faces}));
 }
 else if(rest[0]==='patch'&&rest.length===4){
  const [,file,change,out]=rest,recipe=await json(file),patch=await json(change),edited=applyFacePatch(recipe,patch);
  const a=await buildAsync(recipe,{strict:false}),b=await buildAsync(edited,{strict:flag});
  const before=new Map(a.report.parts.map(p=>[p.id,p.topology])),edits=[];
  for(const x of b.report.parts){
   const z=before.get(x.id);if(!z||!x.topology)continue;
   const delta=diffFaces(z,x.topology),finished=diffFinishes(z,x.topology);
   if(delta.changed.length||delta.added.length||delta.removed.length||finished.length)edits.push({part:x.id,...delta,...(finished.length?{finished}:{})});
  }
  await writeFile(out,JSON.stringify(edited,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({ok:true,file:out,edits,triangles:b.report.triangles,diagnostics:b.report.diagnostics}));
 }
 else if(rest[0]==='poses'&&rest.length===5){
  const [,file,out,clip,list]=rest;
  if(!/^(?:\d+(?:\.\d+)?|\.\d+)(?:,(?:\d+(?:\.\d+)?|\.\d+))*$/.test(list))throw Error('Use comma-separated numeric times without spaces.');
  const times=list.split(',').map(Number),a=await read(file),frames=a.storyboard(clip,times);
  await mkdir(out,{recursive:true});await Promise.all(frames.map((frame,i)=>writeFile(join(out,'pose-'+i+'.svg'),frame)));
  console.log(JSON.stringify({ok:true,clip,times,files:frames.map((_,i)=>'pose-'+i+'.svg')}));
 }else if(rest.length===2&&!rest.some(a=>a.startsWith('--'))){
  const [file,out]=rest,a=await buildAsync(await json(file),{strict:flag,instancing,...(engine?{engine}:{})});
  await mkdir(out,{recursive:true});
  const extra=a.engine?a.engine.files('model.glb'):[];
  await Promise.all([writeFile(join(out,'model.glb'),a.glb),writeFile(join(out,'report.json'),JSON.stringify(a.report,null,2)+'\n'),...views.map(view=>writeFile(join(out,view+'.svg'),a.preview(view))),
   ...extra.map(f=>writeFile(join(out,f.name),f.data))]);
  if(a.engine){const {checked,unchecked,warnings,...rest}=a.engine.report;
   emit({ok:true,checked:['compile','glb-export',...checked],unchecked,warnings,...brief(a.report),engine:{...rest,files:extra.map(f=>f.name)}});}
  else console.log(JSON.stringify({ok:true,...brief(a.report)}));
 }else{console.error(usage);process.exitCode=2}
}catch(e){console.error(JSON.stringify({ok:false,...(e?.stage?{stage:e.stage}:{}),diagnostics:e?.diagnostics??[{code:'INPUT',path:'$',message:e instanceof Error?e.message:String(e),severity:'error'}]}));process.exitCode=1}
