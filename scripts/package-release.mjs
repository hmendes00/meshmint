/** Create a compact, fresh SDK instead of inheriting older release file lists. */
import {chmod,copyFile,mkdir,mkdtemp,readdir,readFile,rm,utimes,writeFile,rename,stat} from 'node:fs/promises';
import {basename,dirname,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));
const readJSON=async p=>JSON.parse(await readFile(join(root,p),'utf8'));
const pkg=await readJSON('package.json'),kind=pkg.version;
if(!/^\d+\.\d+\.\d+$/.test(kind))throw Error('Release needs an explicit semantic version.');
const out=resolve(process.argv[2]??join(root,'..','MeshMint-v'+kind+'-SDK.zip'));
if(!out.endsWith('.zip'))throw Error('Provide an output .zip path.');
const work=await mkdtemp(join(tmpdir(),'meshmint-pack-'));
const sdk=join(work,'sdk'),extracted=join(work,'fresh'),temp=join(dirname(out),'.'+basename(out)+'.'+basename(work)+'.zip');
const call=(bin,args,cwd,opts={})=>{
 const r=spawnSync(bin,args,{cwd,encoding:'utf8',maxBuffer:8*1024*1024,timeout:120000,...opts});
 if(r.status!==0)throw Error(bin+' '+args.join(' ')+': '+(r.stderr||r.stdout||r.error?.message||r.status));
 return r.stdout.trim();
};
const copy=async (p,to=p)=>{await mkdir(dirname(join(sdk,to)),{recursive:true});await copyFile(join(root,p),join(sdk,to));};
async function files(dir,p=''){
 const s=await readdir(join(dir,p),{withFileTypes:true}),out=[];
 for(const d of s){const name=p?p+'/'+d.name:d.name;if(d.isDirectory())out.push(...await files(dir,name));else if(d.isFile())out.push(name);else throw Error('Symlink or non-file in SDK: '+name);}
 return out.sort();
}
try{
 await mkdir(sdk);await mkdir(extracted);
 call(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'--outDir',join(sdk,'dist')],root);
 call(process.execPath,[join(root,'scripts/copy-solid-kernel.mjs'),join(sdk,'dist')],root);
 // A distribution is a runtime allowlist, never a copy of a workspace.
 const staticFiles=['cli.mjs','schema.json',
 'LICENSE','LICENSE-earcut','LICENSE-manifold','LICENSE-meshoptimizer','LICENSE-three','LICENSE-xatlas',
 'examples/starter-lantern.json','examples/starter-ink.json','examples/starter-lantern-shots.json',
 'examples/INK-NPC.md','examples/PREVIEW.md','examples/SPRITE-DIRECTIONS.md','examples/ASSET-ASSURANCE.md','examples/OUTLINE-DOCTOR.md','examples/WALK-AUTHOR.md','examples/HERO-SCULPT.md','examples/FORM-BUILD.md','examples/RUIN-ARCH.md','examples/CORAL-GROWTH.md','examples/starter-ruin-form.json','examples/starter-coral-form.json','examples/ASSET-FIT.md','examples/KIT-RELEASE.md','kit-contract/command.mjs','examples/SCULPT-REVISION.md','examples/MESH-CLEARANCE.md','examples/COMPLEX-RIG.md','examples/starter-sculpt.json','examples/starter-sculpt-texture.json','examples/starter-reach.json','examples/starter-reach-plan.json','examples/ROUTE-CLEARANCE.md','examples/LOD-REVIEW.md','examples/ATLAS-BLEED.md','examples/SPRITE-PACK.md','examples/NPC-PROFILE.md','examples/starter-npc-profile.json','examples/PRODUCTION.md','examples/SIDE-ON.md','examples/LAYERED-ROOM.md','examples/ROOM-HANDOFF.md','examples/LIVE-ROOM.md','examples/CHARACTER-WORKFLOW.md','examples/CHARACTER-ART.md','examples/CHARACTER-REVISION.md','examples/character-warden.json','examples/character-warden-outfits.json',
 'examples/ink-npc.json','examples/ink-npc-sprites.json','engines/godot/room_physics.gd',
 'atlas/command.mjs','atlas/bleed.mjs','atlas/png.mjs','bake/command.mjs','capture/command.mjs','capture/page.mjs','capture/motion-preview.mjs','capture/polish-preview.mjs','capture/mask.mjs','capture/character-review.mjs','capture/lod-review.mjs',
 'profiles/npc.mjs','ink/command.mjs','paint/command.mjs','projection/command.mjs','route/command.mjs','ship/command.mjs','sprites/command.mjs','sprites/recolor.mjs','sprites/incremental.mjs','sprites/batch.mjs','sprites/camera.mjs','sprites/preflight.mjs','sprites/shipped.mjs','sprites/equivalence.mjs','sprites/contact.mjs','sprites/place.mjs','stage/pan.mjs','stage/read.mjs','stage/room.mjs','stage/room-coverage.mjs','stage/room-finish.mjs','stage/room-runtime-bake.mjs','runtime/room.mjs','runtime/room.d.mts','stage/room-guard.mjs','stage/room-physics.mjs','stage/room-limits.mjs','stage/room-reflection.mjs','stage/room-material.mjs','sprites/trim.mjs','sprites/player.mjs','sprites/player.d.mts','sprites/timeline.mjs','sprites/timeline.d.mts','sprites/pixi.mjs','sprites/pixi.d.mts','unwrap/chart.mjs',
 'mcp/server.mjs','mcp/SKILL.md','examples/MCP.md','examples/SETS.md','examples/REVISE.md','examples/kit-door.json','examples/kit-door-revise.json',
 'examples/AUDIT.md','audit/command.mjs','examples/ENGINES.md','examples/engine-lantern.json','examples/engine-lantern-lod.json',
 'examples/OPERATORS.md','examples/operator-sweep-rail.json','examples/operator-scatter-rocks.json','examples/operator-fracture-pillar.json','examples/operator-attach-critter.json','examples/operator-combined-stash.json','examples/operator-branch-tree.json','examples/operator-branch-roots.json','examples/operator-loft-boat.json','examples/operator-combined-camp.json','engines/godot/meshmint_import.gd','engines/unity/Editor/MeshMintImporter.cs','engines/three/meshmint-three.mjs','engines/unreal/README.md'];
 for(const p of staticFiles)await copy(p);
 for(const p of ['README.md','AGENTS.md','llms.txt','THIRD_PARTY.md'])await copy('release-docs/'+p,p);
 await copy('release-docs/RECIPES.md','docs/RECIPES.md');
 await copy('MIGRATION.md');
 await chmod(join(sdk,'cli.mjs'),0o755);
 // The SDK is the npm package: it carries the public metadata and drops the repository's private flag.
 const {name,version,description,license,repository,homepage,bugs,keywords,type,bin,engines,exports}=pkg;
 const release={name,version,description,license,repository,homepage,bugs,keywords,type,bin,engines,exports};
 await writeFile(join(sdk,'package.json'),JSON.stringify(release,null,2)+'\n');
 const help=call(process.execPath,['cli.mjs','--help'],sdk);
 // Hand-written sections after the generated command list (## headings in docs/CLI.md) ship too.
 const sections=(await readFile(join(root,'docs/CLI.md'),'utf8')).split(/\n(?=## )/).slice(1).join('\n');
 await writeFile(join(sdk,'docs/CLI.md'),'# MeshMint command index\n\nRun commands with `node cli.mjs`. Example: `node cli.mjs inspect recipe.json --strict`. See the [SDK quick start](../README.md).\n\n'+'```text\n'+help+'\n```\n'+(sections?'\n'+sections.trimEnd()+'\n':''));
 const expected=(await files(join(root,'src'))).filter(p=>p.endsWith('.ts')&&!p.endsWith('.d.ts')).map(p=>p.slice(0,-3));
 const existing=new Set(await files(join(sdk,'dist')));
 for(const p of expected)for(const ext of ['.js','.d.ts'])assert.ok(existing.has(p+ext),'Missing built entry '+p+ext);
 const payload=await files(sdk);
 const index=new Set(payload),declared=new Set([...staticFiles,'README.md','AGENTS.md','llms.txt','THIRD_PARTY.md','docs/RECIPES.md','docs/CLI.md','MIGRATION.md','package.json']);
 for(const p of payload){
  assert.ok(declared.has(p)||/^dist\/.+\.(?:m?js|d\.ts|wasm)$/.test(p),'Unexpected SDK payload: '+p);
  if(!p.endsWith('.md'))continue;
  const doc=await readFile(join(sdk,p),'utf8');
  for(const [_,href] of doc.matchAll(/\[[^\]\n]+\]\(([^) ]+)\)/g)){
   if(/^(?:[a-z]+:|#)/i.test(href))continue;
   const ref=relative(sdk,resolve(dirname(join(sdk,p)),href.split('#')[0])).split(sep).join('/');
   assert.ok(index.has(ref),p+' links to an unshipped file: '+href);
  }
 }
 const stamp=new Date('2000-01-01T00:00:00Z'),manifest=[];
 for(const p of payload){
  const filename=join(sdk,p),data=await readFile(filename);
  manifest.push(createHash('sha256').update(data).digest('hex')+'  '+p);
  await utimes(filename,stamp,stamp);
 }
 await writeFile(join(sdk,'SDK-SHA256SUMS.txt'),manifest.join('\n')+'\n');
 await utimes(join(sdk,'SDK-SHA256SUMS.txt'),stamp,stamp);
 call('zip',['-X','-q','-9',temp,'-@'],sdk,{input:(await files(sdk)).join('\n')+'\n',env:{...process.env,TZ:'UTC'}});
 call('unzip',['-q',temp,'-d',extracted],work);
 assert.deepEqual(await files(extracted),[...payload,'SDK-SHA256SUMS.txt'].sort());
 for(const entry of manifest){
  const p=entry.slice(66),bytes=await readFile(join(extracted,p));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.slice(0,64),p);
 }
 // Run the developer harness on the exact unpacked runtime, not from the
 // repository and without putting the harness or any evidence in the ZIP.
 await mkdir(join(extracted,'scripts'));
 await copyFile(join(root,'scripts/smoke-release.mjs'),join(extracted,'scripts/smoke-release.mjs'));
 const smoke=JSON.parse(call(process.execPath,['scripts/smoke-release.mjs'],extracted,{env:{...process.env,NODE_PATH:'',NODE_OPTIONS:''}}));
 assert.equal(smoke.version,kind);
 await rename(temp,out);
 console.log(JSON.stringify({version:kind,file:out,bytes:(await stat(out)).size,entries:manifest.length+1,smoke}));
}finally{
 await rm(temp,{force:true});await rm(work,{recursive:true,force:true});
}
