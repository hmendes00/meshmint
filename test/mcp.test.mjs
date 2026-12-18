import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {decodePng,encodePng} from '../atlas/png.mjs';

const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const lantern=fileURLToPath(new URL('../examples/starter-lantern.json',import.meta.url));

/** A minimal MCP client: one JSON-RPC message per line on the child's stdin and stdout. */
function connect(root,env=process.env){
 const child=spawn(process.execPath,[cli,'mcp','--root',root],{stdio:['pipe','pipe','pipe'],env});
 const lines=[],waiting=new Map();let buffer='',stderr='',next=1;
 child.stdout.setEncoding('utf8');
 child.stdout.on('data',chunk=>{
  buffer+=chunk;let i;
  while((i=buffer.indexOf('\n'))>=0){
   const line=buffer.slice(0,i);buffer=buffer.slice(i+1);lines.push(line);
   let m;try{m=JSON.parse(line);}catch{continue;}
   const done=waiting.get(m.id);if(done){waiting.delete(m.id);done(m);}
  }
 });
 child.stderr.on('data',d=>{stderr+=d;});
 const raw=(text,id)=>new Promise(done=>{waiting.set(id,done);child.stdin.write(text+'\n');});
 return {
  lines,stderr:()=>stderr,raw,
  request(method,params){const id=next++;return raw(JSON.stringify({jsonrpc:'2.0',id,method,...(params?{params}:{})}),id);},
  notify:(method,params)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,...(params?{params}:{})})+'\n'),
  async call(name,args){return (await this.request('tools/call',{name,arguments:args})).result;},
  close:()=>new Promise(done=>{child.on('close',code=>done({code,buffer}));child.stdin.end();}),
 };
}

let root,outside,server;
test.before(async()=>{
 root=await mkdtemp(join(tmpdir(),'mcp-root-'));outside=await mkdtemp(join(tmpdir(),'mcp-outside-'));
 await copyFile(lantern,join(root,'lantern.json'));
 await writeFile(join(outside,'secret.json'),JSON.stringify({name:'secret',palette:{a:'#ffffff'},parts:[{id:'b',shape:'box',size:[1,1,1],material:'a'}]}));
 await symlink(outside,join(root,'link'));
 server=connect(root);
});
test.after(async()=>{
 if(server){
  const {code,buffer}=await server.close();
  // Nothing but complete JSON-RPC messages ever reached stdout.
  assert.equal(code,0);assert.equal(buffer,'');
  assert.ok(server.lines.length>10);
  for(const line of server.lines){const m=JSON.parse(line);assert.equal(m.jsonrpc,'2.0',line.slice(0,200));}
 }
 await rm(root,{recursive:true,force:true});await rm(outside,{recursive:true,force:true});
});

const structured=r=>{
 // The JSON text block always mirrors structuredContent.
 const text=r.content.filter(c=>c.type==='text').at(-1).text;
 assert.deepEqual(JSON.parse(text),r.structuredContent);
 const v=r.structuredContent;
 assert.equal(typeof v.ok,'boolean');assert.ok(Array.isArray(v.checked)&&Array.isArray(v.unchecked)&&Array.isArray(v.warnings));
 assert.equal(r.isError,v.ok===false);
 return v;
};
const refused=(r,code)=>{assert.equal(r.isError,true);const v=structured(r);assert.equal(v.ok,false);assert.equal(v.diagnostics[0].code,code,JSON.stringify(v.diagnostics));return v.diagnostics[0];};

test('handshake negotiates the protocol version and answers ping',async()=>{
 const init=await server.request('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'test',version:'1'}});
 assert.equal(init.result.protocolVersion,'2025-03-26');
 assert.equal(init.result.serverInfo.name,'meshmint');
 assert.match(init.result.serverInfo.version,/^\d+\.\d+\.\d+$/);
 assert.deepEqual(init.result.capabilities,{tools:{listChanged:false}});
 assert.match(init.result.instructions,/recipe/);
 server.notify('notifications/initialized');
 assert.deepEqual((await server.request('ping')).result,{});
 for(const v of ['2025-06-18','2024-11-05'])assert.equal((await server.request('initialize',{protocolVersion:v})).result.protocolVersion,v);
 assert.equal((await server.request('initialize',{protocolVersion:'1999-01-01'})).result.protocolVersion,'2025-06-18');
});

test('tools/list: a small tool set, each with a description and a valid input schema',async()=>{
 const {tools}=(await server.request('tools/list')).result;
 assert.deepEqual(tools.map(t=>t.name),['docs','inspect','build','build_set','preview','patch','lod','check','audit','revise','sprites','recolor_sheet']);
 const types=['object','array','string','number','integer','boolean'];
 const walk=(s,path)=>{
  if(s.type!==undefined)assert.ok(types.includes(s.type),path+' type');
  if(s.enum)assert.ok(Array.isArray(s.enum)&&s.enum.length,path+' enum');
  if(s.items)walk(s.items,path+'.items');
  if(s.properties)for(const [k,v] of Object.entries(s.properties))walk(v,path+'.'+k);
  for(const r of s.required??[])assert.ok(s.properties&&r in s.properties,path+' requires unknown '+r);
 };
 for(const t of tools){
  assert.ok(t.description.length>150,t.name+' description');
  assert.equal(t.inputSchema.type,'object');assert.equal(t.inputSchema.additionalProperties,false);
  walk(t.inputSchema,t.name);
  for(const [k,v] of Object.entries(t.inputSchema.properties))assert.ok(v.description||v.enum||v.items,t.name+'.'+k+' needs a description');
  JSON.stringify(t.inputSchema);
 }
});

test('build writes a GLB and returns the brief report in the envelope',async()=>{
 const v=structured(await server.call('build',{recipe:'lantern.json',out:'build-1',strict:true}));
 assert.equal(v.ok,true);assert.equal(v.triangles,444);assert.equal(v.output,'build-1');
 assert.deepEqual(v.files,['build-1/model.glb','build-1/report.json']);
 assert.ok(v.checked.includes('budget')&&v.checked.includes('strict'));
 assert.deepEqual(v.bounds.size,[0.76,1.295,0.76]);
 assert.equal((await readFile(join(root,'build-1','model.glb'))).toString('ascii',0,4),'glTF');
 // A .glb out writes only that file, creating parent directories.
 const single=structured(await server.call('build',{recipeJson:JSON.parse(await readFile(lantern,'utf8')),out:'deliver/lantern.glb'}));
 assert.deepEqual(single.files,['deliver/lantern.glb']);
 assert.deepEqual(await readFile(join(root,'deliver','lantern.glb')),await readFile(join(root,'build-1','model.glb')));
});

test('preview returns the contact sheet as a decodable PNG image',async()=>{
 const r=await server.call('preview',{recipe:'lantern.json'});
 const v=structured(r);
 assert.equal(r.content[0].type,'text');assert.match(r.content[0].text,/iso, front, right, top/);
 const image=r.content.find(c=>c.type==='image');
 assert.equal(image.mimeType,'image/png');
 const png=decodePng(Buffer.from(image.data,'base64'));
 assert.equal(png.width,v.sheet.width);assert.equal(png.height,v.sheet.height);
 assert.equal(v.size,256);assert.equal(v.views.length,4);
 assert.ok(v.views.every(x=>x.foreground.pixels>1000&&!x.foreground.edges.length));
 assert.ok(image.data.length<60_000,'default preview stays small: '+image.data.length);
 // A GLB input, orbit turns and saved files.
 const o=structured(await server.call('preview',{glb:'build-1/model.glb',orbit:8,size:64,toon:true,outline:true,out:'look-1'}));
 assert.equal(o.views.length,8);assert.equal(o.input,'glb');
 assert.deepEqual((await readdir(join(root,'look-1'))).sort(),[...Array.from({length:8},(_,i)=>'orbit-'+i+'.png'),'report.json','sheet.png'].sort());
});

test('recipe errors come back as isError with code and path, and the server keeps running',async()=>{
 const bad={name:'bad',palette:{a:'#ffffff'},parts:[{id:'p',shape:'box',size:[1,-1,1],material:'a'}]};
 const d=refused(await server.call('inspect',{recipeJson:bad}),'NUMBER');
 assert.equal(d.path,'$.parts.0.size.1');
 refused(await server.call('build',{recipeJson:{...bad,parts:[{...bad.parts[0],size:[1,1,1],colour:'red'}]},out:'never'}),'UNKNOWN_KEY');
 await assert.rejects(readFile(join(root,'never','model.glb')));
 refused(await server.call('build',{recipe:'lantern.json'}),'ARGUMENT');
 refused(await server.call('build',{recipe:'lantern.json',recipeJson:bad,out:'x'}),'ARGUMENT');
 refused(await server.call('inspect',{recipe:'missing.json'}),'NOT_FOUND');
 refused(await server.call('preview',{recipe:'lantern.json',views:['under']}),'ARGUMENT');
 assert.deepEqual((await server.request('ping')).result,{});
});

test('paths that leave the root are refused',async()=>{
 for(const recipe of ['../lantern.json',join(outside,'secret.json'),'link/secret.json','build-1/../../x.json'])
  refused(await server.call('inspect',{recipe}),'PATH_OUTSIDE_ROOT');
 refused(await server.call('build',{recipe:'lantern.json',out:'../escaped'}),'PATH_OUTSIDE_ROOT');
 refused(await server.call('build',{recipe:'lantern.json',out:'link/escaped'}),'PATH_OUTSIDE_ROOT');
 assert.deepEqual(await readdir(outside),['secret.json']);
 // An absolute path inside the root is fine.
 assert.equal(structured(await server.call('inspect',{recipe:join(root,'lantern.json')})).triangles,444);
});

test('outputs never overwrite',async()=>{
 const before=await readFile(join(root,'build-1','model.glb'));
 const d=refused(await server.call('build',{recipe:'lantern.json',out:'build-1'}),'OUTPUT_EXISTS');
 assert.match(d.message,/new directory/);
 refused(await server.call('build',{recipe:'lantern.json',out:'deliver/lantern.glb'}),'OUTPUT_EXISTS');
 refused(await server.call('preview',{recipe:'lantern.json',out:'look-1'}),'OUTPUT_EXISTS');
 refused(await server.call('patch',{recipe:'lantern.json',palette:{iron:'#000000'},out:'lantern.json'}),'OUTPUT_EXISTS');
 assert.deepEqual(await readFile(join(root,'build-1','model.glb')),before);
 assert.deepEqual(await readFile(join(root,'lantern.json')),await readFile(lantern));
});

test('operators build through MCP: scatter and attach report what they placed, and the schema documents them',async()=>{
 const recipe={name:'studded',palette:{wood:'#8a5a32',iron:'#4a4f55'},parts:[
  {id:'lid',shape:'box',size:[1,.1,.6],material:'wood'},
  {id:'studs',scatter:{on:'lid',item:{shape:'sphere',radius:.025,sides:8,rings:4,material:'iron'},count:12,spacing:.12,seed:5,mask:{facing:{direction:[0,1,0],maxAngle:5}}}},
  {id:'handle',attach:{to:'lid',face:'top',item:{shape:'sweep',radius:.015,sides:6,path:[[-.15,0,0],[-.1,.1,0],[.1,.1,0],[.15,0,0]],material:'iron'},embed:.01}}]};
 const v=structured(await server.call('build',{recipeJson:recipe,out:'ops-1',strict:true,instancing:true}));
 assert.equal(v.ok,true);
 assert.deepEqual(v.operators.map(o=>[o.id,o.kind]),[['studs','scatter'],['handle','attach']]);
 assert.equal(v.operators[0].placed,12);
 assert.equal((await readFile(join(root,'ops-1','model.glb'))).toString('ascii',0,4),'glTF');
 const schema=(await server.call('docs',{topic:'schema',entry:'scatter'})).content[0].text;
 assert.match(schema,/"spacing"/);assert.match(schema,/component use/);
 assert.match((await server.call('docs',{topic:'schema',entry:'sweep'})).content[0].text,/"twist"/);
 assert.match((await server.call('docs',{topic:'operators'})).content[0].text,/^# /);
 refused(await server.call('build',{recipeJson:{...recipe,parts:[recipe.parts[0],{id:'x',scatter:{on:'nope',item:{use:'q'},count:1}}]},out:'ops-2'}),'COMPONENT');
});

test('branch and loft build through MCP and report what they made, and the schema documents them',async()=>{
 const recipe={name:'grove',palette:{bark:'#6e4b33',leaf:'#5b9e3c',wood:'#a7774a'},parts:[
  {id:'tree',shape:'branch',material:'bark',grow:{depth:2,splits:2,seed:3},tips:{item:{shape:'sphere',radius:.2,sides:6,rings:4,material:'leaf'}}},
  {id:'hull',shape:'loft',material:'wood',at:[1.5,0,0],path:[[0,0,-.5],[0,0,.5]],sections:[{radius:.1},{ellipse:[.3,.15]},{radius:.1}]}]};
 const v=structured(await server.call('build',{recipeJson:recipe,out:'ops-3',strict:true}));
 assert.equal(v.ok,true);
 assert.deepEqual(v.operators.map(o=>[o.id,o.kind]),[['tree','branch'],['hull','loft']]);
 assert.equal(v.operators[0].placed,4);assert.equal(v.operators[1].match,'points');
 const branch=(await server.call('docs',{topic:'schema',entry:'branch'})).content[0].text;
 assert.match(branch,/"grow"/);assert.match(branch,/"radiusFalloff"/);assert.match(branch,/branch tips item/);
 assert.match((await server.call('docs',{topic:'schema',entry:'loft'})).content[0].text,/"interpolation"/);
 assert.match((await server.call('docs',{topic:'operators'})).content[0].text,/## branch/);
 refused(await server.call('build',{recipeJson:{...recipe,parts:[{...recipe.parts[0],grow:{depth:8,splits:4}}]},out:'ops-4'}),'BRANCH_LIMIT');
});

test('patch, lod, checks and docs',async()=>{
 const p=structured(await server.call('patch',{recipe:'lantern.json',parts:[{id:'rib-1',set:{material:'copper'}}],palette:{copper:'#b87333'},out:'next/lantern.json'}));
 assert.deepEqual(p.edits.parts.map(e=>e.id),['rib-1']);assert.equal(p.triangles.after,444);
 assert.equal(JSON.parse(await readFile(join(root,'next','lantern.json'),'utf8')).palette.copper,'#b87333');
 refused(await server.call('patch',{recipe:'lantern.json',parts:[{id:'nope',set:{at:[0,0,0]}}]}),'PATCH_PART');
 const wide=structured(await server.call('patch',{recipe:'lantern.json',parts:[{id:'pedestal',set:{at:[0,0,0.5]}}]}));
 assert.ok(wide.recipe&&wide.changedParts.some(c=>c.id==='pedestal'));
 const l=structured(await server.call('lod',{recipe:'lantern.json',levels:[{ratio:.5,maxError:.01,sides:6,drop:['rib-1','rib-3','rib-5','rib-7']}],out:'out/lantern-lod.glb'}));
 assert.ok(l.levels[0].triangles<444);assert.deepEqual(l.files,['out/lantern-lod.glb']);
 structured(await server.call('build',{recipe:'next/lantern.json',out:'build-2'}));
 const rev=structured(await server.call('check',{kind:'revision-check',before:'build-1/model.glb',after:'build-2/model.glb',plan:{profile:'materials-only'}}));
 assert.equal(rev.ok,true);
 // A failed check is ok:false and isError, with the report intact.
 const hit=await server.call('check',{kind:'mesh-clearance',glb:'build-1/model.glb',plan:{zones:[{id:'core',min:[-.1,.5,-.1],max:[.1,.7,.1]}]}});
 assert.equal(hit.isError,true);assert.equal(structured(hit).zones[0].id,'core');
 await writeFile(join(root,'shots.json'),JSON.stringify({width:96,height:96,stage:'transparent',lighting:'flat',views:[{id:'front',position:[0,.65,4],target:[0,.65,0],orthoHeight:1.5}]}));
 const review=structured(await server.call('check',{kind:'lod-review',plan:{source:{base:'build-1/model.glb',candidate:'out/lantern-lod.glb',shots:'shots.json'},views:[{id:'front',landmarks:[{id:'roof',rect:[30,15,36,8]}]}]}}));
 assert.equal(review.renderer,'cpu');assert.equal(typeof review.pass,'boolean');
 assert.ok(!(await readdir(root)).some(f=>f.startsWith('.meshmint-review')));
 assert.equal(structured(await server.call('check',{kind:'palette-audit',recipe:'lantern.json'})).used,5);
 // Several checks in one call: each runs on its own; warnings carry their check index; one bad check does not hide the rest.
 const many=await server.call('check',{checks:[{kind:'palette-audit',recipe:'lantern.json'},{kind:'mesh-clearance',glb:'build-1/model.glb',plan:{zones:[{id:'core',min:[-.1,.5,-.1],max:[.1,.7,.1]}]}},{kind:'collider-coverage'}]});
 const m=structured(many);assert.equal(many.isError,true);
 assert.deepEqual(m.results.map(r=>[r.kind,r.ok]),[['palette-audit',true],['mesh-clearance',false],['collider-coverage',false]]);
 assert.ok(m.warnings.some(w=>w.path.startsWith('$checks.2:')&&w.code==='ARGUMENT'));
 refused(await server.call('check',{kind:'palette-audit',checks:[{kind:'palette-audit',recipe:'lantern.json'}]}),'ARGUMENT');
 // The starter lantern has no collider: the coverage check says so instead of passing.
 const none=structured(await server.call('check',{kind:'collider-coverage',glb:'build-1/model.glb'}));
 assert.deepEqual([none.ok,none.warnings.map(w=>w.code)],[false,['COLLIDER_NONE']]);
 const index=await server.call('docs',{});
 assert.match(index.content[0].text,/- skill:/);assert.match(index.content[0].text,/- preview:/);
 assert.match((await server.call('docs',{topic:'skill'})).content[0].text,/^---\nname: meshmint/);
 assert.match((await server.call('docs',{topic:'schema',entry:'lathe'})).content[0].text,/"profile"/);
 refused(await server.call('docs',{topic:'nope'}),'DOCS_UNKNOWN');
});

test('build and lod take an engine: engine naming, engine files and what to verify in the engine',async()=>{
 await copyFile(fileURLToPath(new URL('../examples/engine-lantern.json',import.meta.url)),join(root,'engine-lantern.json'));
 const b=structured(await server.call('build',{recipe:'engine-lantern.json',engine:'godot',out:'engine-build'}));
 assert.deepEqual(b.engine.colliders.map(c=>c.node),['body-collider-convcolonly']);
 assert.ok(b.checked.includes('engine-collider-naming')&&b.unchecked.some(u=>u.area==='godot-import'));
 const u=structured(await server.call('build',{recipe:'engine-lantern.json',engine:'unreal',out:'engine-ue/lantern.glb'}));
 assert.equal(u.engine.import,'lantern.glb');assert.equal(u.engine.colliders[0].node,'UBX_pedestal_00');
 const levels=[{ratio:.7,maxError:.01,sides:6,drop:['rib-1','rib-3','rib-5','rib-7','front-mask'],distance:5}];
 const l=structured(await server.call('lod',{recipe:'engine-lantern.json',levels,engine:'godot',out:'engine-lod'}));
 assert.deepEqual(l.files,['engine-lod/review/lod0.glb','engine-lod/review/lod1.glb','engine-lod/model.glb','engine-lod/model.glb.import','engine-lod/meshmint_import.gd','engine-lod/review/lod-report.json']);
 assert.deepEqual((await readdir(join(root,'engine-lod'))).sort(),['meshmint_import.gd','model.glb','model.glb.import','review'],'only what Godot imports sits next to model.glb');
 assert.deepEqual(l.engine.lods.map(x=>[x.begin,x.end]),[[0,5],[5,null]]);
 assert.match(await readFile(join(root,'engine-lod','model.glb.import'),'utf8'),/visibility_range_begin": 5\.0/);
 refused(await server.call('lod',{recipe:'engine-lantern.json',levels,engine:'godot',out:'engine-lod.glb'}),'ARGUMENT');
 assert.equal(refused(await server.call('build',{recipe:'engine-lantern.json',engine:'blender',out:'engine-bad'}),'ARGUMENT').path,'$args.engine');
 const schema=(await server.request('tools/list')).result.tools.find(t=>t.name==='lod').inputSchema;
 assert.deepEqual(schema.properties.engine.enum,['godot','unity','unreal','three']);
});

test('revise searches knobs in one call: the new recipe, the limiting check and a before/after image',async()=>{
 await copyFile(fileURLToPath(new URL('../examples/kit-door.json',import.meta.url)),join(root,'kit-door.json'));
 await copyFile(fileURLToPath(new URL('../examples/kit-door-revise.json',import.meta.url)),join(root,'kit-door-revise.json'));
 const r=await server.call('revise',{recipe:'kit-door.json',requestFile:'kit-door-revise.json',preview:true,size:96,out:'wider-1'});
 const v=structured(r);
 assert.equal(v.ok,true);assert.deepEqual(v.best.values,{opening:1.59});
 assert.equal(v.limits[0].message,"opening 1.6 exceeds the recipe's triangles budget 340 (404)");
 assert.match(r.content[0].text,/opening 0\.9 → 1\.59/);
 const image=r.content.find(c=>c.type==='image'),png=decodePng(Buffer.from(image.data,'base64'));
 assert.ok(png.width>2*96&&png.height>96);
 assert.deepEqual((await readdir(join(root,'wider-1'))).sort(),['after.png','before.png','compare.png','model.glb','recipe.json','report.json']);
 assert.equal(JSON.parse(await readFile(join(root,'wider-1','recipe.json'),'utf8')).parts[2].size[0],1.59);
 // Inline request on a recipe without knobs, no output: the recipe comes back in the result.
 const inline=structured(await server.call('revise',{recipe:'lantern.json',request:{knobs:{lift:{range:[0,.2],step:.01,bind:[{part:'pedestal',field:'at.1'}]}},change:[{knob:'lift',target:.1}]}}));
 assert.equal(inline.ok,true);assert.equal(inline.recipe.parts.find(p=>p.id==='pedestal').at[1],.1);
 refused(await server.call('revise',{recipe:'kit-door.json',request:{change:[{knob:'opening',toward:'+'}]},out:'wider-1'}),'OUTPUT_EXISTS');
 refused(await server.call('revise',{recipe:'kit-door.json',request:{change:[{knob:'nope',toward:'+'}]}}),'KNOB_UNKNOWN');
 refused(await server.call('revise',{recipe:'kit-door.json'}),'ARGUMENT');
 assert.match((await server.call('docs',{topic:'revise'})).content[0].text,/knobs/);
});

// A crate whose width and height are knobs; the band follows the body.
const crate={name:'crate',ground:true,palette:{wood:'#7a5a3c',iron:'#3f4245'},parts:[
 {id:'body',shape:'box',size:[.6,.5,.6],material:'wood'},{id:'band',shape:'box',size:[.62,.06,.62],at:[0,0,0],material:'iron'}],
 knobs:{width:{range:[.3,1.5],step:.01,bind:[{part:'body',field:'size.0'},{part:'band',field:'size.0',offset:.02}]},
  height:{range:[.2,1.5],step:.01,bind:[{part:'body',field:'size.1'}]}}};

test('build_set: 30 crates of different sizes from one knobbed recipe in one call',async()=>{
 const items=Array.from({length:30},(_,i)=>({name:'crate-'+String(i+1).padStart(2,'0'),base:'crate',knobs:{width:+(.4+.03*i).toFixed(2),height:+(.3+.02*(i%10)).toFixed(2)}}));
 const r=await server.call('build_set',{bases:{crate:{recipeJson:crate}},items,out:'crates-1',checks:{palette:crate.palette,exactPalette:true,maxTriangles:600,totalTriangles:720,maxSize:2}});
 const v=structured(r);
 assert.equal(v.ok,true);assert.deepEqual(v.warnings,[]);
 assert.deepEqual(v.summary,{items:30,built:30,failed:0,triangles:720,warnings:0});
 assert.deepEqual(v.checked,['compile','glb-export','set-duplicates','set-palette','set-budget','set-size','set-grounded']);
 assert.match(r.content[0].text,/Built 30 of 30 items into crates-1/);
 const files=(await readdir(join(root,'crates-1'))).sort();
 assert.equal(files.length,60);assert.ok(files.includes('crate-07.glb')&&files.includes('crate-07.json'));
 const seventh=v.items[6];
 assert.deepEqual(seventh.files,['crates-1/crate-07.glb','crates-1/crate-07.json']);
 assert.deepEqual([seventh.ok,seventh.triangles,seventh.grounded,seventh.source],[true,24,true,'base crate']);
 assert.deepEqual(seventh.materials,['wood','iron']);assert.deepEqual(seventh.bounds.size,[.6,.42,.62]);
 // The knob values are written into the saved recipe, which carries the item name and rebuilds the same GLB.
 const saved=JSON.parse(await readFile(join(root,'crates-1','crate-07.json'),'utf8'));
 assert.equal(saved.name,'crate-07');assert.deepEqual(saved.parts[0].size,[.58,.42,.6]);assert.equal(saved.parts[1].size[0],.6);
 const again=structured(await server.call('build',{recipe:'crates-1/crate-07.json',out:'crate-07.glb'}));
 assert.deepEqual(await readFile(join(root,again.output)),await readFile(join(root,'crates-1','crate-07.glb')));
 // A dry run without out checks the same set and writes nothing.
 const before=(await readdir(root)).sort();
 const dry=structured(await server.call('build_set',{bases:{crate:{recipeJson:crate}},items:items.slice(0,3)}));
 assert.equal(dry.ok,true);assert.equal(dry.items[0].files,undefined);assert.ok(!dry.checked.includes('glb-export'));
 assert.deepEqual((await readdir(root)).sort(),before);
 const guide=(await server.call('docs',{topic:'sets'})).content[0].text;
 assert.match(guide,/^# Build a set of assets in one call/);assert.match(guide,/SET_DUPLICATE/);assert.doesNotMatch(guide,/use the tools instead of the CLI/);
 assert.match((await server.call('docs',{})).content[0].text,/- sets:/);
});

test('build_set: one broken item is reported and the rest still build; the set is ok false',async()=>{
 const bad={...crate,name:'bad',knobs:undefined,parts:[{...crate.parts[0],size:[1,-1,1]}]};
 const r=await server.call('build_set',{bases:{crate:{recipeJson:{...crate,knobs:undefined}}},out:'mixed-1',items:[
  {recipe:'lantern.json'},{recipeJson:{...crate,name:'Big Crate'}},{base:'crate',knobs:{tall:1.2},defineKnobs:{tall:{range:[.2,2],bind:[{part:'body',field:'size.1'}]}}},
  {name:'broken',recipeJson:bad},{base:'nope'},{name:'x',recipe:'lantern.json',recipeJson:crate},{name:'lantern',recipeJson:crate},{base:'crate',knobs:{width:9}}]});
 assert.equal(r.isError,true);
 const v=structured(r);
 assert.equal(v.ok,false);assert.deepEqual(v.summary,{items:8,built:3,failed:5,triangles:444+24+24,warnings:v.warnings.length});
 assert.deepEqual(v.items.map(x=>[x.name,x.ok]),[['lantern',true],['big-crate',true],['crate-3',true],['broken',false],['nope-5',false],['x',false],['lantern',false],['crate-8',false]]);
 assert.deepEqual(v.items[0].files,['mixed-1/lantern.glb']); // a recipe file is not copied
 assert.deepEqual(v.items[1].files,['mixed-1/big-crate.glb','mixed-1/big-crate.json']);
 assert.equal(v.items[2].bounds.size[1],1.2);assert.equal(v.items[2].source,'base crate');
 const code=i=>[v.items[i].diagnostics[0].code,v.items[i].diagnostics[0].path];
 assert.deepEqual(code(3),['NUMBER','$.parts.0.size.1']);
 assert.deepEqual(code(4),['SET_BASE','$args.bases.nope']);
 assert.deepEqual(code(5),['ARGUMENT','$args.items.5']);
 assert.deepEqual(code(6),['SET_NAME','$args.items.6.name']);
 assert.equal(code(7)[0],'KNOB_UNKNOWN');assert.equal(code(7)[1],'$args.items.7.knobs.width');
 assert.match(r.content[0].text,/Failed: broken \(NUMBER\)/);
 assert.deepEqual((await readdir(join(root,'mixed-1'))).sort(),['big-crate.glb','big-crate.json','crate-3.glb','crate-3.json','lantern.glb']);
});

test('build_set: duplicate geometry under different names is a warning at the item path',async()=>{
 const moved={...crate,name:'crate-b',palette:{...crate.palette,wood:'#000000'},at:undefined,parts:[{...crate.parts[1],at:[2,0,1]},{...crate.parts[0],at:[2,0,1]}]};
 const v=structured(await server.call('build_set',{items:[{name:'a',recipeJson:crate},{name:'b',recipeJson:moved},{name:'c',recipeJson:{...crate,name:'crate'},knobs:{width:.7}},{name:'d',recipeJson:crate}]}));
 assert.equal(v.ok,true);
 const dupes=v.warnings.filter(w=>w.code==='SET_DUPLICATE');
 // Moved, recolored and reordered is still the same model; a knob variant is not.
 assert.deepEqual(dupes.map(w=>w.path),['$args.items.1','$args.items.3']);
 assert.match(dupes[0].message,/b has the same geometry as a \(item 0\)/);
 assert.deepEqual(v.warnings.filter(w=>w.code==='SET_DUPLICATE_NAME').map(w=>w.path),['$args.items.3']);
 // strict turns set warnings into a failed set.
 assert.equal(structured(await server.call('build_set',{items:[{name:'a',recipeJson:crate},{name:'d',recipeJson:crate}],strict:true})).ok,false);
});

test('build_set: palette, budget, size and grounded warnings',async()=>{
 const shared={wood:'#7a5a3c',iron:'#3f4245',rope:'#b59a6a'};
 const floating={...crate,name:'float',ground:false,parts:crate.parts.map(p=>({...p,at:[0,.5,0]}))};
 const v=structured(await server.call('build_set',{checks:{palette:shared,maxTriangles:100,totalTriangles:500,maxSize:1},items:[
  {name:'ok',recipeJson:crate},{name:'extra',recipeJson:{...crate,name:'e',palette:{...crate.palette,gold:'#ffd700'}}},
  {name:'changed',recipeJson:{...crate,name:'c',palette:{...crate.palette,iron:'#000000'}}},{name:'float',recipeJson:floating},
  {name:'tall',recipeJson:crate,knobs:{height:1.5}},{name:'lamp',recipe:'lantern.json'}]}));
 const at=code=>v.warnings.filter(w=>w.code===code).map(w=>w.path);
 assert.deepEqual(at('SET_PALETTE'),['$args.items.1','$args.items.2','$args.items.5']);
 assert.match(v.warnings.find(w=>w.code==='SET_PALETTE'&&w.path==='$args.items.1').message,/adds gold/);
 assert.match(v.warnings.find(w=>w.code==='SET_PALETTE'&&w.path==='$args.items.2').message,/changes iron/);
 assert.deepEqual(at('SET_NOT_GROUNDED'),['$args.items.3']);
 assert.deepEqual(at('SET_OVER_BUDGET'),['$args.items.5']);
 assert.deepEqual(at('SET_TOO_LARGE'),['$args.items.4','$args.items.5']);
 assert.deepEqual(at('SET_TOTAL_OVER_BUDGET'),['$args.checks.totalTriangles']);
 assert.equal(v.items[3].grounded,false);assert.equal(v.ok,true);
 // exactPalette also flags entries an item lacks; grounded false skips the floor check.
 const exact=structured(await server.call('build_set',{checks:{palette:shared,exactPalette:true,grounded:false},items:[{name:'ok',recipeJson:crate},{name:'float',recipeJson:floating}]}));
 assert.deepEqual(exact.warnings.filter(w=>w.code==='SET_PALETTE').map(w=>w.path),['$args.items.0','$args.items.1']);
 assert.match(exact.warnings.find(w=>w.code==='SET_PALETTE').message,/lacks rope/);assert.ok(!exact.checked.includes('set-grounded'));
});

test('preview with set: one labeled grid image of the set, small enough to return inline',async()=>{
 const r=await server.call('preview',{set:['crates-1']});
 const v=structured(r),image=r.content.find(c=>c.type==='image'),png=decodePng(Buffer.from(image.data,'base64'));
 assert.equal(v.input,'set');assert.equal(v.items.length,30);assert.equal(v.frame,'shared');assert.equal(v.view,'iso');
 assert.deepEqual([v.sheet.columns,v.sheet.rows,v.sheet.cell],[6,5,96]);
 assert.deepEqual([png.width,png.height],[6*96+7*2,5*96+6*2]);assert.deepEqual([v.sheet.width,v.sheet.height],[png.width,png.height]);
 assert.equal(v.sheet.base64Bytes,image.data.length);assert.ok(image.data.length<150_000,'set sheet stays small: '+image.data.length);
 assert.deepEqual(v.sheet.order.slice(0,2),['crate-01','crate-02']);
 assert.equal(new Set(v.items.map(x=>x.pixelsPerMeter)).size,1);
 assert.ok(v.items.every(x=>x.foreground.pixels>100));
 assert.match(r.content[0].text,/6 columns x 5 rows/);
 // Recipes and GLBs mix; a recipe that does not build is skipped with a warning; out saves the sheet.
 await writeFile(join(root,'broken.json'),JSON.stringify({name:'b',palette:{a:'#ffffff'},parts:[{id:'p',shape:'box',size:[1,-1,1],material:'a'}]}));
 const m=structured(await server.call('preview',{set:['lantern.json','crates-1/crate-01.glb','broken.json'],frame:'each',views:['front'],out:'set-look-1'}));
 assert.deepEqual(m.sheet.order,['lantern','crate-01']);assert.equal(m.view,'front');
 assert.deepEqual(m.warnings.map(w=>[w.code,w.path]),[['PREVIEW_SET_SKIPPED','$args.set.2']]);
 assert.deepEqual((await readdir(join(root,'set-look-1'))).sort(),['report.json','sheet.png']);
 refused(await server.call('preview',{set:['lantern.json'],orbit:4}),'ARGUMENT');
 refused(await server.call('preview',{set:['lantern.json'],views:['iso','front']}),'ARGUMENT');
 refused(await server.call('preview',{recipe:'lantern.json',frame:'each'}),'ARGUMENT');
 // build_set can return the same sheet in its own call.
 const b=await server.call('build_set',{items:[{name:'a',recipeJson:crate},{name:'b',recipeJson:crate,knobs:{width:1}}],preview:true});
 assert.equal(decodePng(Buffer.from(b.content.find(c=>c.type==='image').data,'base64')).width,structured(b).sheet.width);
});

test('build_set and set previews keep to the root and never overwrite',async()=>{
 const one=[{name:'a',recipeJson:crate}];
 refused(await server.call('build_set',{items:one,out:'../escaped'}),'PATH_OUTSIDE_ROOT');
 refused(await server.call('build_set',{items:one,out:'link/escaped'}),'PATH_OUTSIDE_ROOT');
 assert.deepEqual(await readdir(outside),['secret.json']);
 const before=await readFile(join(root,'crates-1','crate-01.glb'));
 const d=refused(await server.call('build_set',{items:one,out:'crates-1'}),'OUTPUT_EXISTS');assert.match(d.message,/new directory/);
 assert.deepEqual(await readFile(join(root,'crates-1','crate-01.glb')),before);
 refused(await server.call('build_set',{items:one,out:'set.glb'}),'ARGUMENT');
 // A recipe path outside the root fails that item only.
 const v=structured(await server.call('build_set',{items:[{recipe:'link/secret.json'},{name:'a',recipeJson:crate}],out:'safe-1'}));
 assert.deepEqual(v.items.map(x=>x.ok),[false,true]);assert.equal(v.items[0].diagnostics[0].code,'PATH_OUTSIDE_ROOT');
 assert.deepEqual(await readdir(join(root,'safe-1')),['a.glb','a.json']);
 for(const set of [['../x'],['link'],['link/secret.json']])refused(await server.call('preview',{set}),'PATH_OUTSIDE_ROOT');
 refused(await server.call('preview',{set:['crates-1'],out:'set-look-1'}),'OUTPUT_EXISTS');
 refused(await server.call('preview',{set:['missing']}),'NOT_FOUND');
 refused(await server.call('build_set',{items:Array.from({length:65},()=>({recipeJson:crate}))}),'ARGUMENT');
});

test('sprites bakes a still prop in eight directions on the CPU and returns the sheet as an image',async()=>{
 const r=await server.call('sprites',{recipe:'lantern.json',settings:{width:96,height:128,pixelsPerMeter:60,pivot:[48,100],directions:8,renderer:'cpu'},out:'sprites/lantern-8'});
 const v=structured(r);
 assert.equal(v.ok,true);assert.equal(v.renderer,'meshmint-cpu');assert.deepEqual(v.directions,[0,45,90,135,180,225,270,315]);
 assert.deepEqual(v.files,['sprites/lantern-8/sheet.png','sprites/lantern-8/sprite-sheet.json']);
 const png=decodePng(Buffer.from(r.content.find(c=>c.type==='image').data,'base64'));
 assert.deepEqual([png.width,png.height],[8*96,128]);
 const m=JSON.parse(await readFile(join(root,'sprites/lantern-8/sprite-sheet.json'),'utf8'));
 assert.equal(m.format,'meshmint.sprite-directions.v1');assert.equal(m.directions.list[2].sees,'+X');
 refused(await server.call('sprites',{recipe:'lantern.json',settings:{pixelsPerMeter:60,directions:8,renderer:'cpu'},out:'sprites/lantern-8'}),'OUTPUT_EXISTS');
 refused(await server.call('sprites',{glb:'link/x.glb',settings:{pixelsPerMeter:60,directions:8,renderer:'cpu'},out:'sprites/x'}),'PATH_OUTSIDE_ROOT');
});

test('sprites without MESHMINT_CHROME refuses Chromium bakes at once with what to set',async()=>{
 const env={...process.env};delete env.MESHMINT_CHROME;
 const bare=connect(root,env);
 try{
  const d=refused(await bare.call('sprites',{recipe:'lantern.json',settings:{pixelsPerMeter:60,directions:8},out:'sprites/needs-chrome'}),'CHROMIUM_REQUIRED');
  assert.match(d.message,/MESHMINT_CHROME/);assert.match(d.message,/"cpu"/);assert.equal(d.path,'$args.settings.renderer');
  await assert.rejects(readFile(join(root,'sprites/needs-chrome/sprite-sheet.json')));
 }finally{await bare.close();}
});

test('recolor_sheet recolors one part through its mask and keeps alpha and the other pixels',async()=>{
 const row=(...px)=>Uint8Array.from([...px,...Array(16).fill(0)]);
 await mkdir(join(root,'shipped'),{recursive:true});
 await writeFile(join(root,'shipped/sheet.png'),encodePng({width:4,height:2,rgba:row(90,40,200,255, 90,40,200,255, 90,40,200,128, 10,20,30,255)}));
 await writeFile(join(root,'shipped/sheet-masks.png'),encodePng({width:4,height:2,rgba:row(255,0,0,255, 0,255,0,255, 255,0,0,128, 0,0,0,0)}));
 await writeFile(join(root,'shipped/sprite-sheet.json'),JSON.stringify({format:'meshmint.sprite-directions.v1',image:'sheet.png',
  masks:{image:'sheet-masks.png',encoding:'meshmint.part-id.v1',parts:[{id:'brew',color:'#ff0000'},{id:'emblem',color:'#00ff00'}]}}));
 const r=await server.call('recolor_sheet',{sheet:'shipped/sheet.png',manifest:'shipped/sprite-sheet.json',parts:{brew:'#6fd23c'},out:'shipped/poison.png'});
 const v=structured(r);
 assert.equal(v.ok,true);assert.deepEqual(v.parts.brew,{color:'#6fd23c',pixels:2,edgePixels:0});assert.equal(v.output,'shipped/poison.png');
 const png=decodePng(await readFile(join(root,'shipped/poison.png')));
 assert.deepEqual([...png.rgba.subarray(0,16)],[0x6f,0xd2,0x3c,255, 90,40,200,255, 0x6f,0xd2,0x3c,128, 10,20,30,255]);
 assert.ok(r.content.some(c=>c.type==='image'));
 refused(await server.call('recolor_sheet',{sheet:'shipped/sheet.png',manifest:'shipped/sprite-sheet.json',parts:{brew:'#6fd23c'},out:'shipped/poison.png'}),'OUTPUT_EXISTS');
 refused(await server.call('recolor_sheet',{sheet:'shipped/sheet.png',manifest:'shipped/sprite-sheet.json',parts:{rim:'#6fd23c'},out:'shipped/rim.png'}),'RECOLOR');
 refused(await server.call('recolor_sheet',{sheet:'link/sheet.png',manifest:'shipped/sprite-sheet.json',parts:{brew:'#6fd23c'},out:'shipped/o.png'}),'PATH_OUTSIDE_ROOT');
});

test('protocol errors: unknown method, unknown tool, malformed JSON',async()=>{
 const m=await server.request('resources/list');
 assert.equal(m.error.code,-32601);
 assert.equal((await server.request('tools/call',{name:'explode',arguments:{}})).error.code,-32602);
 const bad=await new Promise(done=>{
  const seen=server.lines.length,timer=setInterval(()=>{if(server.lines.length>seen){clearInterval(timer);done(JSON.parse(server.lines[seen]));}},5);
  server.raw('{"jsonrpc":"2.0","id":',-1);
 });
 assert.equal(bad.error.code,-32700);assert.equal(bad.id,null);
 assert.deepEqual((await server.request('ping')).result,{});
});
