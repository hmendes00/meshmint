/** This test runs inside the unpacked SDK with Node only. */
import {mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {packClip,spritePlan,spriteAssetMetadata} from '../sprites/command.mjs';
import {createPixiSpriteAtlas} from '../sprites/pixi.mjs';
import {createSpriteTimeline} from '../sprites/timeline.mjs';
import {sampleSpriteFrame} from '../sprites/player.mjs';
import {encodePng,decodePng} from '../atlas/png.mjs';
import {buildAsync,inkSprite,solveGroundAnkle,checkRevision} from '../dist/index.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const cwd=await mkdtemp(join(tmpdir(),'meshmint-release-smoke-'));
const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const cli=(...args)=>{
 const r=spawnSync(process.execPath,[join(root,'cli.mjs'),...args],{cwd,encoding:'utf8',timeout:25000,
  env:{...process.env,NODE_PATH:'',NODE_OPTIONS:''}});
 assert.equal(r.status,0,r.stderr||r.error?.message||r.stdout);
 return r.stdout.trim();
};
try{
 assert.equal(cli('--version'),pkg.version);assert.match(cli('--help'),/meshmint ink/);
 const block=JSON.parse(cli('hero-sculpt',join(root,'examples','starter-sculpt.json'),'sculpt'));
 assert.ok(block.ok&&block.triangles>0&&block.triangles<=9000);
 assert.equal(block.topology.boundaryEdges,0);
 assert.equal(block.topology.nonManifoldEdges,0);
 const sculpt=JSON.parse(await readFile(join(root,'examples','starter-sculpt.json'),'utf8'));
 sculpt.brushes.find(b=>b.shape==='stroke').flatten={normal:[0,0,1],ratio:.6};
 sculpt.maxTriangles=4400;sculpt.decimate={maxError:.007};
 await writeFile(join(cwd,'fine-sculpt.json'),JSON.stringify(sculpt));
 const fine=JSON.parse(cli('hero-sculpt','fine-sculpt.json','fine'));
 assert.equal(fine.level,34);
 assert.ok(fine.triangles>0&&fine.triangles<=4400&&fine.tries[0].retainedTopology);
 const baked=JSON.parse(cli('sculpt-texture',join(root,'examples','starter-sculpt.json'),join(root,'examples','starter-sculpt-texture.json'),'sculpt-texture','--strict'));
 assert.ok(baked.ok&&!baked.warnings.length&&baked.projection.missPercent<=baked.projection.maxMissPercent&&baked.normalMap.tiltedPercent>0);
 const bakedGlb=await readFile(join(cwd,'sculpt-texture','model.glb')),bakedJson=JSON.parse(bakedGlb.toString('utf8',20,20+bakedGlb.readUInt32LE(12)));
 assert.ok(bakedJson.materials.every(m=>m.normalTexture)&&bakedJson.meshes[0].primitives.every(p=>p.attributes.TANGENT!==undefined&&p.attributes.TEXCOORD_0!==undefined));
 const rim={name:'Stone study',bounds:{min:[-1,-.4,-1],max:[1,.42,1]},material:'stone',palette:{stone:'#a8aca9'},levels:[32],brushes:[
  {id:'rim',shape:'ring',at:[0,0,0],innerRadius:.38,outerRadius:.69,height:.19,round:.014},
  {id:'chip',shape:'box',op:'carve',at:[0,0,.61],size:[.24,.4,.7],rotate:[0,-7,4],round:.012}]};
 await writeFile(join(cwd,'rim.json'),JSON.stringify(rim));
 const stone=JSON.parse(cli('hero-sculpt','rim.json','rim'));
 assert.equal(stone.topology.components,1);assert.equal(stone.topology.boundaryEdges,0);
 const passageSculpt={name:'Sculpt clearance',bounds:{min:[-1,-.25,-.7],max:[1,2.13,.7]},palette:{clay:'#c7bcae'},material:'clay',levels:[32],brushes:[
  {id:'shell',shape:'box',at:[0,1,0],size:[1.62,1.92,.65],round:.05},
  {id:'opening',shape:'arch',at:[0,.79,0],size:[.85,1.92,.85],rise:.35,op:'carve'}]};
 await writeFile(join(cwd,'sculpt-passage.json'),JSON.stringify(passageSculpt));
 cli('hero-sculpt','sculpt-passage.json','sculp-passage');
 await writeFile(join(cwd,'art-clearance.json'),JSON.stringify({zones:[{id:'opening',min:[-.36,.08,-.90],max:[.36,1.33,.90]}]}));
 assert.equal(JSON.parse(cli('mesh-clearance','sculp-passage/model.glb','art-clearance.json')).ok,true);
 const scoped={name:'Scoped edit',bounds:{min:[-1,-1,-1],max:[1,1,1]},palette:{clay:'#c7bcae'},material:'clay',levels:[28],brushes:[
  {id:'head',shape:'ellipsoid',at:[0,0,0],radii:[.63,.68,.58]},
  {id:'lid',shape:'ellipsoid',at:[-.35,.25,.47],radii:[.16,.11,.15],blend:.06,mask:{at:[-.35,.25,.45],radii:[.26,.22,.24]}}]};
 await writeFile(join(cwd,'guard-plan.json'),JSON.stringify(scoped));
 await writeFile(join(cwd,'guard-patch.json'),JSON.stringify({patches:[{id:'lid',set:{radii:[.17,.14,.18]}}],
  protect:[{id:'right-eye',min:[.07,.09,.3],max:[.6,.5,.7]}]}));
 const guard=JSON.parse(cli('sculpt-revise','guard-plan.json','guard-patch.json','guarded'));
 assert.equal(guard.protect[0].removed+guard.protect[0].added,0);
 const {glb:door}=await buildAsync({name:'Kit Test',palette:{clay:'#b0aaa9'},parts:[
  {id:'west',shape:'box',size:[.58,1.84,.43],at:[-.71,.92,0],material:'clay'},
  {id:'east',shape:'box',size:[.58,1.84,.43],at:[.71,.92,0],material:'clay'},
  {id:'roof',shape:'box',size:[2,.19,.43],at:[0,1.915,0],material:'clay'},
  {id:'mate-west',socket:'mate',at:[-1,.08,0]},{id:'mate-east',socket:'mate',at:[1,.08,0]}
 ]});
 await writeFile(join(cwd,'door.glb'),door);
 await writeFile(join(cwd,'kit.json'),JSON.stringify({profile:{triangles:[36,36],keepTriangleCount:true,boundsTolerance:.002,
   zones:[{id:'slot',min:[-.47,.08,-.72],max:[.53,1.53,.72]}],openingFit:{zone:'slot',from:[-.36,.36],anchors:[-.88,.88]},
   markers:[{id:'mate-west',at:[-1,.08,0],identityBasis:true},{id:'mate-east',at:[1,.08,0],identityBasis:true}]},
   assets:[{id:'door-a',file:'door.glb'},{id:'door-b',file:'door.glb'}]}));
 const kit=JSON.parse(cli('kit-release','kit.json','kit-out'));
 assert.ok(kit.ok&&kit.assets.length===2&&kit.assets.every(v=>v.clearance.ok));
 const coarse=JSON.parse(await readFile(join(cwd,'kit.json'),'utf8'));
 coarse.profile.openingFit.taper={axis:'y',full:1.65,stop:1.87};
 await writeFile(join(cwd,'kit-coarse.json'),JSON.stringify(coarse));
 const refused=spawnSync(process.execPath,[join(root,'cli.mjs'),'kit-release','kit-coarse.json','kit-refused'],{cwd,encoding:'utf8',timeout:25000});
 assert.equal(refused.status,1);assert.equal(JSON.parse(refused.stdout).ok,false);

 assert.deepEqual(await readFile(join(cwd,'kit-out','door-a.glb')),await readFile(join(cwd,'kit-out','door-b.glb')));
 for (const name of ['ruin','coral']){
  const result=JSON.parse(cli('form-build',join(root,'examples','starter-'+name+'-form.json'),'form-'+name));
  assert.ok(result.ok&&result.forms.length===1&&result.triangles>0&&result.triangles<=2900);
  const recipe=JSON.parse(await readFile(join(cwd,'form-'+name,'recipe.json'),'utf8'));
  assert.ok(!('forms' in recipe));
  const model=await buildAsync(recipe,{strict:true});
  assert.deepEqual(Buffer.from(model.glb),await readFile(join(cwd,'form-'+name,'model.glb')));
 }
 const staghorn=JSON.parse(await readFile(join(root,'examples','starter-coral-form.json'),'utf8'));
 staghorn.forms[0].options.profile='staghorn';
 await writeFile(join(cwd,'staghorn.json'),JSON.stringify(staghorn));
 const sprig=JSON.parse(cli('form-build','staghorn.json','staghorn'));
 assert.ok(sprig.ok&&sprig.forms[0].parts>7&&sprig.triangles<=2900);
 const stout=structuredClone(staghorn);
 stout.forms[0].options.profile='stout';
 const stoutNext=structuredClone(stout);
 stoutNext.forms[0].options.roots[0].forks[0].forks[0].length=.39;
 await writeFile(join(cwd,'stout.json'),JSON.stringify(stout));
 await writeFile(join(cwd,'stout-next.json'),JSON.stringify(stoutNext));
 await writeFile(join(cwd,'stout-lock.json'),JSON.stringify({edit:['reef-lead-outer-wing']}));
 const localized=JSON.parse(cli('form-revise','stout.json','stout-next.json','stout-lock.json','stout-revised'));
 assert.deepEqual(localized.revision.changed,['reef-lead-outer-wing']);
 assert.ok(localized.revision.exact.includes('rock-primary'));
 const fuseForm={name:'Reef by the creek',palette:{clay:'#ad8e79'},budget:{triangles:1100,primitives:1,materials:1,bytes:50000},
 parts:[{id:'pedestal',shape:'box',size:[.75,.2,.69],at:[0,.1,0],material:'clay'}],
 forms:[{kind:'coral-growth',at:[.12,.23,-.19],scale:[.78,1,.64],rotate:[0,28,0],options:{
  id:'creek',material:'clay',profile:'stout',segments:5,
  roots:[
   {id:'west',at:[-.19,.18,.04],aim:[-.24,1,.11],length:1.08,radius:.15,bend:-.16,
    forks:[{id:'knee',at:.45,length:.58,radius:.86,spread:57,azimuth:150}]},
   {id:'east',at:[.23,.18,-.07],aim:[.22,1,-.11],length:.89,radius:.16,
    forks:[{id:'brow',at:.57,length:.49,radius:.82,spread:43,azimuth:-22}]}
  ]}}]};
 const fuseSettings={replaceParts:['pedestal'],ground:true,
 foundation:[{id:'footing',at:[0,.135,0],radii:[.47,.16,.33],blend:.03}],
 levels:[30,24,18],maxError:.025,maxTriangles:1100};

 await writeFile(join(cwd,'fuse-form.json'),JSON.stringify(fuseForm));
 await writeFile(join(cwd,'stout-fuse.json'),JSON.stringify({...fuseSettings,relief:{amplitude:.014,wavelength:.162,seed:9}}));
 const fused=JSON.parse(cli('coral-fuse','fuse-form.json','stout-fuse.json','stout-fused'));
 assert.equal(fused.topology.components,1);assert.equal(fused.topology.boundaryEdges,0);
 assert.ok(fused.triangles<=1500&&fused.primitives===1);








 const reach=JSON.parse(cli('complex-rig',join(root,'examples','starter-reach.json'),join(root,'examples','starter-reach-plan.json'),'reach'));
 assert.equal(reach.ok,true);assert.equal(reach.clip,'hold');
 for(const dir of ['reach','sculpt'])assert.equal((await readFile(join(cwd,dir,'model.glb'))).toString('ascii',0,4),'glTF');

 const sample=join(root,'examples','starter-lantern.json');
 assert.ok(typeof buildAsync==='function'&&typeof inkSprite==='function'&&typeof solveGroundAnkle==='function');
 cli(sample,'lantern','--strict');
 const warden=join(root,'examples','character-warden.json'), outfits=join(root,'examples','character-warden-outfits.json');
 const wardrobe=JSON.parse(cli('character-wardrobe',warden,outfits,'wardrobe'));
 assert.ok(wardrobe.pass);assert.equal(wardrobe.variants.length,2);
 await writeFile(join(cwd,'motion.json'),JSON.stringify({clip:'lift',plants:[{node:'boot-left',window:[0,.8],maxMeters:0}]}));
 assert.ok(JSON.parse(cli('character-motion',warden,'motion.json')).ok);
 const materials=JSON.parse(cli('palette-audit',sample));
 assert.equal(materials.limit,JSON.parse(await readFile(sample,'utf8')).budget.materials);
 assert.ok(materials.usage.every(x=>x.instances>0&&x.triangles>0));
 const glb=await readFile(join(cwd,'lantern','model.glb'));
 assert.equal(glb.toString('ascii',0,4),'glTF');assert.ok(checkRevision(glb,glb).pass);
 await writeFile(join(cwd,'limits.json'),'{}\n');
 assert.ok(JSON.parse(cli('revision-check','lantern/model.glb','lantern/model.glb','limits.json')).pass);
 // Exercise the copied compiler solid runtime, not just module presence.
 const c=await buildAsync({name:'solid-smoke',palette:{metal:'#4a6d7b'},parts:[{id:'plate',material:'metal',shape:'solid',operation:'subtract',operands:[{shape:'box',size:[1,.8,.3]},{shape:'cylinder',radius:.15,height:.5,rotate:[90,0,0],sides:12}]}]},{strict:true});
 assert.ok(c.glb.length>1000);
 // Composable operators from the shipped examples: sweep, scatter (instanced), fracture (solid kernel) and attach.
 const stash=JSON.parse(cli(join(root,'examples','operator-combined-stash.json'),'stash','--strict','--instancing'));
 assert.deepEqual(stash.operators.map(o=>o.kind).sort(),['attach','fracture','scatter','scatter']);
 assert.ok(stash.operators.every(o=>o.kind!=='scatter'||o.placed===o.requested)&&stash.instancing.drawCallsSaved>0);
 assert.equal(stash.operators.find(o=>o.kind==='fracture').pieces.length,2);
 for(const f of ['operator-sweep-rail','operator-scatter-rocks','operator-fracture-pillar','operator-attach-critter'])
  assert.ok(JSON.parse(cli('inspect',join(root,'examples',f+'.json'),'--strict')).ok,f);
 // Stage 2: branch (grown tree with tip items) and loft (canoe hollowed by a solid), with scatter and attach.
 const camp=JSON.parse(cli(join(root,'examples','operator-combined-camp.json'),'camp','--strict','--instancing'));
 assert.deepEqual(camp.operators.map(o=>o.kind).sort(),['attach','branch','loft','loft','scatter']);
 const tree=camp.operators.find(o=>o.kind==='branch');
 assert.ok(tree.placed===tree.tips*2&&tree.maxDepth===3&&camp.operators.filter(o=>o.kind==='loft').every(o=>o.operand&&o.match==='points'));
 for(const f of ['operator-branch-tree','operator-branch-roots','operator-loft-boat'])
  assert.ok(JSON.parse(cli('inspect',join(root,'examples',f+'.json'),'--strict')).ok,f);
 const atlas=await import('../dist/unwrap.js');
 const uv=await atlas.unwrap({name:'unwrap-smoke',palette:{metal:'#4a6d7b'},parts:[{id:'box',material:'metal',shape:'box',size:[1,.8,.3]}]},{parts:['box'],resolution:64});
 assert.ok(uv.glb.length>1000);
 await writeFile(join(cwd,'passage.json'),JSON.stringify({name:'Clearance smoke',palette:{stone:'#3e4a4b'},
  parts:[{id:'deck',shape:'box',material:'stone',size:[3,.1,3],at:[0,-.05,0]},
   {id:'wall',collider:{box:[.1,2,2]},at:[0,1,0]}]}));
 cli('passage.json','passage','--strict');
 await writeFile(join(cwd,'path.json'),JSON.stringify({body:{size:[.4,1,.4],offset:[0,.55,0]},points:[[-1,0,1.5],[1,0,1.5]]}));
 assert.equal(JSON.parse(cli('route-clearance','passage/model.glb','path.json')).ok,true);
 const atlasPixels=new Uint8Array(16*16*4).fill(255);
 await writeFile(join(cwd,'tiles.png'),encodePng({width:16,height:16,rgba:atlasPixels}));
 await writeFile(join(cwd,'bleed.json'),JSON.stringify({image:'tiles.png',maxLevel:1,tiles:[{id:'shell',sample:[3,3,5,5],owned:[0,0,8,8]}]}));
 assert.equal(JSON.parse(cli('atlas-bleed','bleed.json')).ok,true);
 await mkdir(join(cwd,'paired-lod'));
 const silhouette=new Uint8Array(8*8*4).fill(255);silhouette.fill(0,(3*8+3)*4,(3*8+4)*4);
 const viewPng=encodePng({width:8,height:8,rgba:silhouette});
 await writeFile(join(cwd,'paired-lod','front-base.png'),viewPng);
 await writeFile(join(cwd,'paired-lod','front-revision.png'),viewPng);
 await writeFile(join(cwd,'paired-lod','capture-report.json'),JSON.stringify({width:8,height:8,views:[{id:'front'}]}));
 await writeFile(join(cwd,'lod-plan.json'),JSON.stringify({capture:'paired-lod',views:[{id:'front',openings:[{id:'eye',rect:[3,3,1,1],minPixels:1,minRetained:1}]}]}));
 assert.equal(JSON.parse(cli('lod-review','lod-plan.json','lod-checked','--strict')).pass,true);
 const look=JSON.parse(cli('preview',join(root,'examples','starter-lantern.json'),'lantern-preview','--views','front,iso','--orbit','4','--size','96','--toon','--outline'));
 assert.ok(look.ok&&look.views.length===6&&look.views.every(v=>v.foreground.pixels>500&&!v.foreground.edges.length));
 assert.equal(decodePng(await readFile(join(cwd,'lantern-preview','sheet.png'))).width,look.sheet.width);
 cli(join(root,'examples','starter-lantern.json'),'lantern-build');
 await writeFile(join(cwd,'lod-shots.json'),JSON.stringify({width:96,height:96,stage:'transparent',lighting:'flat',views:[{id:'front',position:[0,.65,4],target:[0,.65,0],orthoHeight:1.5}]}));
 await writeFile(join(cwd,'cpu-lod.json'),JSON.stringify({source:{base:'lantern-build/model.glb',candidate:'lantern-build/model.glb',shots:'lod-shots.json',renderer:'cpu'},
  views:[{id:'front',landmarks:[{id:'roof',rect:[30,20,36,8]}]}]}));
 const cpuLod=JSON.parse(cli('lod-review','cpu-lod.json','cpu-lod-checked','--strict'));
 assert.ok(cpuLod.pass&&cpuLod.renderer==='cpu'&&cpuLod.views[0].iou===1);

 // MCP: handshake, tool list and tool calls over stdio on the packaged server; stdout carries only JSON-RPC.
 await writeFile(join(cwd,'mcp-lantern.json'),await readFile(sample));
 const mcpBox={name:'box',ground:true,palette:{a:'#8a5a32'},parts:[{id:'b',shape:'box',size:[1,.5,.6],material:'a'}]};
 const rpc=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,...(params?{params}:{})});
 const served=spawnSync(process.execPath,[join(root,'cli.mjs'),'mcp'],{cwd,encoding:'utf8',timeout:25000,env:{...process.env,NODE_PATH:'',NODE_OPTIONS:''},
  input:[rpc(1,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'smoke',version:'1'}}),JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}),
   rpc(2,'tools/list'),rpc(3,'tools/call',{name:'build',arguments:{recipe:'mcp-lantern.json',out:'mcp-build',strict:true}}),
   rpc(4,'tools/call',{name:'preview',arguments:{glb:'lantern-build/model.glb',size:64}}),rpc(5,'tools/call',{name:'docs',arguments:{topic:'skill'}}),
   rpc(6,'tools/call',{name:'inspect',arguments:{recipe:'../outside.json'}}),
   // A set in one call: a recipe file, an inline recipe and knob variants of one base, then one sheet of the output directory.
   rpc(7,'tools/call',{name:'build_set',arguments:{out:'mcp-set',checks:{maxTriangles:600},bases:{box:{recipeJson:mcpBox,defineKnobs:{w:{range:[.2,2],bind:[{part:'b',field:'size.0'}]}}}},
    items:[{recipe:'mcp-lantern.json'},{name:'box',recipeJson:mcpBox},...[.5,1,1.3].map(w=>({base:'box',knobs:{w}})),{name:'broken',recipeJson:{...mcpBox,parts:[]}}]}}),
   rpc(8,'tools/call',{name:'preview',arguments:{set:['mcp-set']}})].join('\n')+'\n'});
 assert.equal(served.status,0,served.stderr);
 const replies=new Map(served.stdout.trim().split('\n').map(l=>{const m=JSON.parse(l);return [m.id,m];}));
 assert.equal(replies.size,8);
 assert.equal(replies.get(1).result.protocolVersion,'2025-06-18');assert.equal(replies.get(1).result.serverInfo.version,pkg.version);
 assert.equal(replies.get(2).result.tools.length,12);
 assert.equal(replies.get(3).result.isError,false);assert.equal(replies.get(3).result.structuredContent.triangles,444);
 assert.equal((await readFile(join(cwd,'mcp-build','model.glb'))).toString('ascii',0,4),'glTF');
 const seen=replies.get(4).result.content.find(c=>c.type==='image');
 assert.equal(decodePng(Buffer.from(seen.data,'base64')).width,replies.get(4).result.structuredContent.sheet.width);
 assert.match(replies.get(5).result.content[0].text,/name: meshmint/);
 assert.equal(replies.get(6).result.structuredContent.diagnostics[0].code,'PATH_OUTSIDE_ROOT');
 const set=replies.get(7).result.structuredContent;
 assert.ok(!set.ok&&set.summary.built===5&&set.summary.failed===1,JSON.stringify(set.summary));
 assert.deepEqual(set.items.map(i=>i.name),['mcp-lantern','box','box-3','box-4','box-5','broken']);
 assert.deepEqual(set.warnings.map(w=>[w.code,w.path]),[['SET_DUPLICATE','$args.items.3']]);
 assert.equal((await readdir(join(cwd,'mcp-set'))).length,9);
 const setSheet=replies.get(8).result,grid=decodePng(Buffer.from(setSheet.content.find(c=>c.type==='image').data,'base64'));
 assert.deepEqual([grid.width,grid.height],[3*128+4*2,2*128+3*2]);assert.deepEqual(setSheet.structuredContent.sheet.order,['box-3','box-4','box-5','box','mcp-lantern']);

 // Constraint-aware revision: the shipped kit door widens as far as its triangle budget allows, sockets and floor fixed.
 const revised=JSON.parse(cli('revise',join(root,'examples','kit-door.json'),join(root,'examples','kit-door-revise.json'),'kit-door-wider','--preview'));
 assert.ok(revised.ok&&revised.best.values.opening===1.59&&revised.best.triangles===340,JSON.stringify(revised.limits));
 assert.equal(revised.limits[0].message,"opening 1.6 exceeds the recipe's triangles budget 340 (404)");
 assert.ok(['keep.floor','keep.socket.mate-west','kit.marker.mate-east','kit.zone.opening'].every(id=>revised.checked.includes(id)));
 const compare=decodePng(await readFile(join(cwd,'kit-door-wider','compare.png')));
 assert.ok(compare.width>compare.height&&compare.height>256);
 assert.equal(JSON.parse(await readFile(join(cwd,'kit-door-wider','recipe.json'),'utf8')).parts[2].size[0],1.59);
 const revisedGlb=await readFile(join(cwd,'kit-door-wider','model.glb'));
 assert.equal(revisedGlb.toString('ascii',0,4),'glTF');

 await writeFile(join(cwd,'outline.json'),JSON.stringify({parts:[{id:'coat',shape:'extrude',outline:'M 0 0 L 1 0 L 1 1 L 0 1 Z',depth:.1}]}));
 const outline=JSON.parse(cli('outline-doctor','outline.json','coat','coat-outline'));
 assert.equal(outline.ok,true);assert.match(await readFile(join(cwd,'coat-outline','outline.svg'),'utf8'),/Outline doctor/);
 const sideLegs=['near','far'];
 const walkingModel={name:'Side-on gait smoke',palette:{ink:'#554433'},parts:[{id:'body',parts:sideLegs.map((n,i)=>({
  id:n+'-upper',at:[0,.44,i*.02],parts:[{id:n+'-lower',at:[0,-.235,0],parts:[{id:n+'-foot',at:[0,-.235,0],
  parts:[{id:n+'-boot',shape:'box',size:[.09,.06,.01],material:'ink'}]}]}]}))}]};
 const walkPlan={duration:1,travel:.45,body:'body',legs:Object.fromEntries(sideLegs.map((n,i)=>[n,{
  upper:n+'-upper',lower:n+'-lower',foot:n+'-foot',sole:[0,-.065],bend:1,plants:[i?{start:.5,end:.04,x:.14}:{start:0,end:.54,x:.14}]}])),
  poses:[{phase:0,feet:{near:[.12,0,0],far:[-.1,.02,-10]}},
  {phase:.25,body:[0,-.02],feet:{near:[0,0,0],far:[.03,.09,-12]}},
  {phase:.5,feet:{near:[-.1,0,0],far:[.14,0,0]}},
  {phase:.75,body:[0,-.02],feet:{near:[.04,.09,-12],far:[0,0,0]}}]};
 await writeFile(join(cwd,'walking-model.json'),JSON.stringify(walkingModel));
 await writeFile(join(cwd,'walking-plan.json'),JSON.stringify(walkPlan));
 const walk=JSON.parse(cli('walk-author','walking-model.json','walking-plan.json','walking'));
 assert.equal(walk.speed,.45);assert.ok(walk.stance.every(v=>v.sampledPlantError<.002));
 const runPlan={...structuredClone(walkPlan),mode:'run',clip:'run',duration:.65,bodyPivot:[0,.44],
  poses:[{phase:0,pitch:-20,feet:{near:[.14,0,0],far:[.09,.1,0]}},
   {phase:.25,pitch:-25,body:[0,-.035],feet:{near:[.05,0,0],far:[-.1,.18,-13]}},
   {phase:.45,pitch:-24,body:[0,.025],feet:{near:[-.06,.07,-10],far:[.11,.055,5]}},
   {phase:.5,pitch:-20,feet:{near:[-.14,.1,0],far:[.14,0,0]}},
   {phase:.75,pitch:-25,body:[0,-.035],feet:{near:[-.1,.18,-13],far:[.07,0,0]}},
   {phase:.95,pitch:-24,body:[0,.025],feet:{near:[.1,.055,5],far:[-.06,.07,-10]}}]};
 runPlan.legs.near.plants=[{start:0,end:.4,x:.14}];
 runPlan.legs.far.plants=[{start:.5,end:.9,x:.14}];
 await writeFile(join(cwd,'running-plan.json'),JSON.stringify(runPlan));
 const run=JSON.parse(cli('walk-author','walking-model.json','running-plan.json','running'));
 assert.equal(run.flight.length,2);assert.equal(run.minBodyPitch,-25);assert.ok(run.stance.every(v=>v.sampledPlantError<.002));

 const bitmap={width:2,height:2,rgba:Uint8Array.of(90,99,102,128,0,0,0,0,90,99,102,255,0,0,0,0)};
 await writeFile(join(cwd,'sprite.png'),encodePng(bitmap));
 await writeFile(join(cwd,'paint.json'),JSON.stringify({width:2,height:2,background:'transparent',rasters:{sprite:'sprite.png'},ops:[{layer:'sprite',softness:.35}]}));
 cli('paint','paint.json','painted');
 await writeFile(join(cwd,'ink.json'),JSON.stringify({palette:[{at:0,color:'#211e2b'},{at:.45,color:'#bba786'}],dryBrush:{strength:.65,scalePx:2}}));
 cli('ink','painted/paint.png','ink.json','inked');
 const after=decodePng(await readFile(join(cwd,'inked','ink.png')));
 assert.deepEqual([...after.rgba].filter((_,i)=>i%4===3),[128,0,255,0]);
 cli(join(root,'examples','ink-npc.json'),'npc','--strict');
 const model=await readFile(join(cwd,'npc','model.glb'));
 assert.ok(JSON.parse(cli('capture-parts','npc/model.glb')).parts.some(p=>typeof p.selector==='string'));
 const recipe=JSON.parse(await readFile(join(root,'examples','ink-npc-sprites.json'),'utf8'));
 const npcSource=JSON.parse(await readFile(join(root,'examples','ink-npc.json'),'utf8'));
 const {clips:profileClips,...profileSprite}=recipe;
 const profile={schemaVersion:1,id:'smoke-npc',version:'1.0.0',sprite:profileSprite,
  rules:{baseColors:Object.values(npcSource.palette),recipeBudget:{triangles:750},spriteBudget:{maxSheetSide:1024},requiredClips:['idle','notice']}};
 await writeFile(join(cwd,'profile.json'),JSON.stringify(profile));
 const prompt=JSON.parse(cli('npc-profile','profile.json'));
 assert.equal(prompt.profile,'smoke-npc@1.0.0');assert.match(prompt.digest,/^[a-f0-9]{64}$/);
 await writeFile(join(cwd,'actor.json'),JSON.stringify({profile:prompt.profile,digest:prompt.digest,recipe:npcSource,clips:profileClips}));
 const prepared=JSON.parse(cli('npc-prepare','profile.json','actor.json','prepared'));
 assert.equal(prepared.rendered,false);assert.deepEqual(prepared.clips,['idle','notice']);
 assert.deepEqual(await readFile(join(cwd,'prepared','model.glb')),model);
 assert.equal(JSON.parse(await readFile(join(cwd,'prepared','budget.json'),'utf8')).maxSheetSide,1024);
 const sprite=spritePlan(recipe,spriteAssetMetadata(model));
 assert.equal(sprite.clips.length,2);
 assert.notEqual(sprite.pivot[0],sprite.width/2);
 assert.equal(typeof sampleSpriteFrame,'function');
 const croppedPlan=spritePlan({...recipe,trim:true},spriteAssetMetadata(model));
 const trimmedClip=croppedPlan.clips[0],single=new Uint8Array(croppedPlan.width*croppedPlan.height*4);
 single.set([100,70,90,128],(90*croppedPlan.width+100)*4);
 const pose=encodePng({width:croppedPlan.width,height:croppedPlan.height,rgba:single});
 const cropped=packClip(croppedPlan,trimmedClip,Array(trimmedClip.frames.length+1).fill(pose));
 assert.deepEqual(cropped.frames[0].offset,[99,89]);
 assert.ok(cropped.sheetSize[0]*cropped.sheetSize[1]<trimmedClip.grid.width*trimmedClip.grid.height);
 const out=join(cwd,'trim-sheet'); await mkdir(out);
 await writeFile(join(out,'idle.png'),cropped.png);
 await writeFile(join(out,'sprite-sheet.json'),JSON.stringify({format:'meshmint.sprite.v1',packing:'alpha-trim-v1',
  frameSize:[croppedPlan.width,croppedPlan.height],pivot:croppedPlan.pivot,padding:croppedPlan.padding,
  clips:{idle:{image:'idle.png',sheetSize:cropped.sheetSize,frames:cropped.frames,duration:+trimmedClip.duration.toFixed(8),
   loop:trimmedClip.loop,events:trimmedClip.events,seam:cropped.seam}}}));
 const audited=JSON.parse(cli('sprite-preflight','trim-sheet'));
 assert.equal(audited.frames,cropped.frames.length);
 assert.equal(audited.decodedRGBABytes,cropped.sheetSize[0]*cropped.sheetSize[1]*4);
 await writeFile(join(cwd,'ground.json'),JSON.stringify({ground:{clips:['idle'],y:91,tolerance:0,minAlpha:1,minPixels:1}}));
 assert.equal(JSON.parse(cli('sprite-preflight','trim-sheet','ground.json')).ground.clips.idle[0].gap,0);
 const originalPack=JSON.parse(await readFile(join(out,'sprite-sheet.json'),'utf8'));
 const {duration:packDuration,loop:packLoop,events:packEvents,frames:packFrames}=originalPack.clips.idle;
 await writeFile(join(out,'packed.json'),JSON.stringify({format:'meshmint.sprite-pack.v1',
  frameSize:originalPack.frameSize,pivot:originalPack.pivot,textures:['idle.png'],
  clips:{idle:{duration:packDuration,loop:packLoop,events:packEvents,
  frames:packFrames.map(({time,rect,offset})=>({time,rect,offset,texture:'idle.png'}))}}}));
 assert.equal(JSON.parse(cli('sprite-equivalence','trim-sheet','trim-sheet/packed.json')).ok,true);
 await writeFile(join(cwd,'continuous-motion.json'),JSON.stringify({clip:'lift',continuous:{},
  plants:[{node:'boot-left',window:[0,.8],maxMeters:.001}]}));
 const continuous=JSON.parse(cli('character-motion',warden,'continuous-motion.json'));
 assert.equal(continuous.checks[0].status,'certified');
 await writeFile(join(cwd,'location.json'),JSON.stringify({width:128,height:128,placements:[{id:'npc',clip:'idle',frame:0,at:[64,100],filter:'nearest'}]}));
 const placement=JSON.parse(cli('sprite-place','trim-sheet','location.json','placed'));
 assert.deepEqual(placement.placements[0].pivot,[64,100]);
 await writeFile(join(cwd,'water.json'),JSON.stringify({width:128,height:128,background:'#584e43',rasters:{},ops:[{waterline:105,band:4,color:'#241d18',rippleColor:'#937e67',phase:1}]}));
 cli('paint','water.json','water');
 await writeFile(join(cwd,'pan.json'),JSON.stringify({width:96,height:96,cameras:[{id:'left',at:[0,0]},{id:'right',at:[20,0]}],layers:[{id:'base',image:'water/paint.png',factor:.4,requireCoverage:true},{id:'actor',image:'placed/placed.png'}]}));
 cli('stage-pan','pan.json','panned');
 assert.equal(decodePng(await readFile(join(cwd,'panned','right.png'))).width,96);
 await writeFile(join(cwd,'read.json'),JSON.stringify({actor:'placed/placed.png',background:'water/paint.png',minFraction:0}));
 assert.equal(JSON.parse(cli('stage-read','read.json','read','--strict')).ok,true);
 await writeFile(join(cwd,'room.json'),JSON.stringify({width:96,height:96,cameras:[{id:'a',at:[0,0]},{id:'b',at:[20,0]}],
  masks:{wipe:'placed/placed.png'},cameraLimits:{min:[0,0],max:[80,0]},
  physics:{triggers:[{id:'pool',rect:[16,105,70,20],event:'water'}],interactions:[{id:'rest',at:[64,100],event:'rest'}]},layers:[
   {id:'mist',role:'background',image:'water/paint.png',requireCoverage:true},
   {id:'water',role:'scenery',material:{preset:'blackWater',strength:.23},paint:{width:128,height:128,background:'transparent',ops:[{waterline:100,color:'#211c17',band:0}]}},
   {id:'npc',role:'actor',image:'placed/placed.png',protect:{maxOcclusion:0}},
   {id:'mirror',role:'foreground',reflection:{width:128,height:128,waterline:95,band:4,sources:['water'],opacity:.25}},
   {id:'foreground',role:'foreground',image:'placed/placed.png',origin:[-50,-10],mask:'wipe',finish:[{gain:.8,mask:'wipe'}]}
  ]}));
 const room=JSON.parse(cli('room','room.json','room','--strict'));
 assert.equal(room.pass,true);assert.equal(room.layers.at(-1).finishes,1);
 assert.deepEqual(room.views[1].layers[0].source,[7,0]);
 assert.equal(room.views[1].protection[0].occlusionFraction,0);
 assert.equal(room.cameraLimits.mode,'continuous');
 const collision=JSON.parse(await readFile(join(cwd,'room','room-physics.json'),'utf8'));
 assert.equal(collision.triggers[0].event,'water');assert.deepEqual(collision.axes,{x:'right',y:'down'});
 assert.match(await readFile(new URL('../engines/godot/room_physics.gd',import.meta.url),'utf8'),/one_way_collision/);
 const group=JSON.parse(await readFile(join(cwd,'room.json'),'utf8'));
 group.layers[0].factor=[.35,.09];
 group.layers[0].requireCoverage={with:['water']};
 await writeFile(join(cwd,'group.json'),JSON.stringify(group));
 const covered=JSON.parse(cli('room-runtime','group.json','group','--strict'));
 assert.equal(covered.groupedCoverage[0].checks[0].missingPixels,0);
 assert.deepEqual(covered.layers[0].factor,[.35,.09]);
 const live=JSON.parse(cli('room-runtime','room.json','live-room','--strict'));
 const liveManifest=JSON.parse(await readFile(join(cwd,'live-room',live.runtime),'utf8'));
 assert.equal(liveManifest.format,'meshmint.room-runtime.v1');
 assert.ok(liveManifest.layers.every(l=>l.sha256?.length===1&&l.width>=2&&l.height>=2));
 const runtime=await import('../runtime/room.mjs');assert.equal(typeof runtime.createRoomRenderer,'function');



 await writeFile(join(cwd,'review.json'),JSON.stringify({height:croppedPlan.height,mirror:true,clips:[{clip:'idle',samples:[{frame:0}]}]}));
 await writeFile(join(cwd,'audit-profile.json'),JSON.stringify({schemaVersion:1,id:'audit-npc',version:'1.0.0',
  review:{scale:.5,filter:'smooth',matte:'#ded2b8'},rules:{requiredClips:['idle'],shipBudget:{maxBytes:1000000},ground:{y:91,tolerance:0,minAlpha:1,minPixels:1}}}));
 await writeFile(join(cwd,'package-textures.json'),JSON.stringify({textures:['trim-sheet/idle.png']}));
 const castAudit=JSON.parse(cli('npc-check','audit-profile.json','trim-sheet','--ship','package-textures.json','--compare','cast-review'));
 assert.equal(castAudit.atlas.ground.clips.idle[0].gap,0);
 assert.equal(castAudit.ship.textures.length,1);
 assert.equal(castAudit.comparison.filter,'smooth');
 const sheet=JSON.parse(cli('sprite-contact','trim-sheet','review.json','pose-review'));
 assert.equal(sheet.tiles,2);
 assert.ok(decodePng(await readFile(join(cwd,'pose-review','poses.png'))).rgba.some(Boolean));



 const testClip=(id,loop,events)=>({duration:1,loop,image:id+'.png',sheetSize:[16,16],
  frames:[{time:0,rect:[0,0,16,16]},...(!loop?[{time:1,rect:[0,0,16,16]}]:[])],events});
 const manifest={format:'meshmint.sprite.v1',frameSize:[16,16],pivot:[8,14],
  clips:{idle:testClip('idle',true),act:testClip('act',false,[{name:'tap',time:.47,frame:0}])}};
 const timeline=createSpriteTimeline(manifest,'idle');
 timeline.play('act',2,{then:'idle'});
 assert.deepEqual(timeline.advance(2.8).cues,[{clip:'act',name:'tap',time:.47,at:2.47}]);
 assert.equal(timeline.advance(2.9).cues.length,0);
 const step=timeline.advance(3.2);
 assert.equal(step.clip,'idle');
 // Optional Pixi adapter is loadable from the ZIP with no Pixi dependency.
 const source={width:16,height:16,resolution:1};
 class Rectangle{constructor(x,y,width,height){Object.assign(this,{x,y,width,height});}}
 class Texture{constructor(o){Object.assign(this,o);}destroy(owned){assert.equal(owned,false);}}
 const views=createPixiSpriteAtlas({Rectangle,Texture},manifest,{idle:source,act:source});
 const npcSprite={anchor:{set(x,y){assert.deepEqual([x,y],[.5,.875]);}}};
 const paint=views.bind(npcSprite);
 assert.equal(paint(step),views.textureAt('idle'));assert.equal(npcSprite.texture.source,source);views.destroy();
 // Engine presets: Godot gets one multi-LOD GLB plus its import settings and script; Unreal gets UBX_ collision.
 const engineLantern=join(root,'examples','engine-lantern.json');
 const godotLods=JSON.parse(cli('lod',engineLantern,join(root,'examples','engine-lantern-lod.json'),'engine-godot','--engine','godot'));
 assert.deepEqual(godotLods.engine.files,['model.glb','model.glb.import','meshmint_import.gd']);
 assert.equal(godotLods.engine.lods.length,3);assert.equal(godotLods.engine.colliders[0].node,'body-collider-convcolonly');
 assert.equal(await readFile(join(cwd,'engine-godot','meshmint_import.gd'),'utf8'),await readFile(join(root,'engines','godot','meshmint_import.gd'),'utf8'));
 assert.match(await readFile(join(cwd,'engine-godot','model.glb.import'),'utf8'),/mesh_instance\/visibility_range_end/);
 assert.equal(JSON.parse(cli(engineLantern,'engine-unreal','--engine','unreal')).engine.colliders[0].node,'UBX_pedestal_00');
 assert.equal(typeof (await import('../engines/three/meshmint-three.mjs')).applyMeshMint,'function');
 for(const f of ['engines/unity/Editor/MeshMintImporter.cs','engines/unreal/README.md','examples/ENGINES.md'])assert.ok((await readFile(join(root,f))).length>500);
 for(const entry of ['INK-NPC.md','ROOM-HANDOFF.md']) assert.ok((await readFile(join(root,'examples',entry))).length>100);
 console.log(JSON.stringify({ok:true,version:pkg.version,node:process.version,smoke:['cold-cli','strict-glb','cpu-preview','mcp-stdio-tools','mcp-build-set-and-sheet','constraint-aware-revise','cpu-lod-review','engine-export-presets','composable-operators','branch-and-loft-operators','swept-box-route-clearance','outline-authoring-doctor','side-on-walk-authoring','side-on-run-flight-and-lean','hero-sculpt-budget-and-topology','sculpt-flatten-and-decimation','sculpt-normal-bake','sculpt-arched-opening-and-mesh-clearance','guarded-sculpt-revision','atomic-kit-opening-fit','editable-ruin-and-coral-forms','budgeted-staghorn-profile','stout-coral-exact-form-edits','connected-coral-bake','complex-rig-contact-authoring','atlas-sampler-footprints','local-lod-opening-retention','character-wardrobe-and-motion','revision-check','boolean-wasm','unwrap-wasm','transparent-paint','ink-alpha','ink-npc-authoring-and-sprite-plan','sprite-timeline-cue-and-handoff','trimmed-atlas-pack','sprite-pack-pixel-equivalence','continuous-marker-distance','offline-sprite-preflight','offline-sprite-contact','npc-profile-pins-and-preparation','external-cast-audit-and-shipping','sprite-ground-and-place','side-on-water-and-pan','scene-readability','layered-room','combined-camera-coverage','room-physics-camera-material-reflection','live-room-bundle','optional-pixi-sprite-views']}));
}finally{await rm(cwd,{recursive:true,force:true});}
