// audit, audit-diff and audit-sprites on small GLBs written by hand (not by MeshMint), plus one MeshMint build.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {auditGlb,diffGlb,auditSpriteSheet,buildAsync} from '../dist/index.js';
import {encodePng} from '../atlas/png.mjs';

// Tiny hand-written GLB writer for tests: files that MeshMint did not make.
const COMPONENT={Float32Array:5126,Uint16Array:5123,Uint32Array:5125,Uint8Array:5121};
const LANES={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
/** build(acc) returns the glTF JSON; acc(typedArray, type, {normalized, minmax}) adds an accessor and returns its index. */
export function handGlb(build,{generator='hand-written test'}={}){
 const parts=[],accessors=[],bufferViews=[];let offset=0;
 const acc=(data,type,{normalized=false,minmax=type==='VEC3'&&data instanceof Float32Array}={})=>{
  const bytes=new Uint8Array(data.buffer,data.byteOffset,data.byteLength),pad=(4-bytes.length%4)%4;
  bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length});parts.push(bytes,new Uint8Array(pad));offset+=bytes.length+pad;
  const n=LANES[type],a={bufferView:bufferViews.length-1,componentType:COMPONENT[data.constructor.name],count:data.length/n,type};
  if(normalized)a.normalized=true;
  if(minmax){a.min=[0,1,2].map(k=>Math.min(...Array.from({length:a.count},(_,i)=>data[i*3+k])));a.max=[0,1,2].map(k=>Math.max(...Array.from({length:a.count},(_,i)=>data[i*3+k])));}
  return accessors.push(a)-1;
 };
 const json={asset:{version:'2.0',generator},...build(acc)};
 json.accessors=accessors;json.bufferViews=bufferViews;json.buffers=[{byteLength:offset}];
 const bin=Buffer.concat(parts.map(p=>Buffer.from(p))),text=Buffer.from(JSON.stringify(json));
 const jpad=Buffer.alloc((4-text.length%4)%4,0x20),head=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
 const jlen=text.length+jpad.length;
 head.writeUInt32LE(0x46546c67,0);head.writeUInt32LE(2,4);head.writeUInt32LE(12+8+jlen+8+bin.length,8);
 jh.writeUInt32LE(jlen,0);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length,0);bh.writeUInt32LE(0x004e4942,4);
 return new Uint8Array(Buffer.concat([head,jh,text,jpad,bh,bin]));
}
/** An axis-aligned box mesh (24 vertices, 12 triangles) as POSITION/NORMAL/indices arrays. */
export function boxArrays([sx,sy,sz],[cx,cy,cz]=[0,0,0]){
 const p=[],n=[],idx=[];
 for(let axis=0;axis<3;axis++)for(const side of [-1,1]){
  const b=(axis+1)%3,c=(axis+2)%3,start=p.length/3;
  for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]){const q=[0,0,0];q[axis]=side;q[b]=u;q[c]=v;p.push(cx+q[0]*sx/2,cy+q[1]*sy/2,cz+q[2]*sz/2);const nn=[0,0,0];nn[axis]=side;n.push(...nn);}
  idx.push(...(side>0?[0,1,2,0,2,3]:[0,2,1,0,3,2]).map(i=>i+start));
 }
 return {positions:new Float32Array(p),normals:new Float32Array(n),indices:new Uint16Array(idx)};
}
/** A mesh entry for a box. */
export function boxMesh(acc,name,size,center,{normals=true,material}={}){
 const b=boxArrays(size,center),attributes={POSITION:acc(b.positions,'VEC3')};
 if(normals)attributes.NORMAL=acc(b.normals,'VEC3');
 return {name,primitives:[{attributes,indices:acc(b.indices,'SCALAR'),...(material!==undefined?{material}:{})}]};
}

const cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
const codes=r=>[...r.warnings,...(r.info??[])].map(w=>w.code);
const find=(r,code)=>[...r.warnings,...(r.info??[])].find(w=>w.code===code);
/** One mesh node per box: [name, size, center, options]. */
const boxes=(list,extra={})=>handGlb(acc=>({scene:0,scenes:[{nodes:list.map((_,i)=>i)}],
 nodes:list.map(([name],i)=>({name,mesh:i})),meshes:list.map(([name,size,center,o])=>boxMesh(acc,name,size,center,o)),...extra}));

test('a clean hand-made crate passes with no findings',()=>{
 const r=auditGlb(boxes([['Crate',[0.8,0.6,0.8],[0,0.3,0]]]),{engine:'godot',expectSize:[0.8,0.6,0.8]});
 assert.ok(r.ok,JSON.stringify(r.warnings));assert.deepEqual(codes(r),[]);
 assert.equal(r.stats.triangles,12);assert.equal(r.stats.generator,'hand-written test');
 for(const c of ['validity','scale','grounding','pivot','budget:desktop','expected-size','engine:godot'])assert.ok(r.checked.includes(c),c);
});

test('a centimeter export, a floating mesh and a pivot off the footprint are named with value, limit and fix',()=>{
 const cm=auditGlb(boxes([['Crate',[80,80,80],[0,40,0],{normals:false}]]),{height:[0.5,1]});
 assert.equal(cm.ok,false);assert.deepEqual(codes(cm).sort(),['HEIGHT_OUT_OF_RANGE','NORMALS_MISSING','SCALE_TOO_LARGE']);
 const h=find(cm,'HEIGHT_OUT_OF_RANGE');assert.equal(h.severity,'error');assert.equal(h.value,80);assert.deepEqual(h.limit,[0.5,1]);assert.match(h.message,/centimeters/);assert.match(h.fix,/by 0\.0093/);
 // Lying on its side: the expected height is on Z.
 const side=auditGlb(boxes([['Door',[1,0.1,2],[0,0.05,0]]]),{height:[1.9,2.1]});
 assert.equal(find(side,'AXIS_SWAPPED').severity,'error');
 const floating=auditGlb(boxes([['Lamp',[0.4,0.4,0.4],[1.5,0.5,0]]]));
 assert.ok(floating.ok,'heuristics are warnings');
 assert.deepEqual(codes(floating).sort(),['FLOATING','PIVOT_OUTSIDE_FOOTPRINT']);
 assert.equal(find(floating,'FLOATING').value,0.3);assert.match(find(floating,'FLOATING').fix,/0\.3 m/);
 assert.equal(auditGlb(boxes([['Lamp',[0.4,0.4,0.4],[1.5,0.5,0]]]),{strict:true}).ok,false);
 assert.deepEqual(codes(auditGlb(boxes([['Lamp',[0.4,0.4,0.4],[0,0.5,0]]]),{ground:'none'})),[]);
});

test('validity: NaN, bad indices, degenerate triangles, unused data, a damaged file',()=>{
 const glb=handGlb(acc=>{
  const b=boxArrays([1,1,1],[0,0.5,0]);b.positions[4]=NaN;
  const d=boxArrays([1,1,1],[0,0.5,0]);const idx=Uint16Array.from([...d.indices,0,0,1,0,1,99]);
  return {scene:0,scenes:[{nodes:[0,1]}],nodes:[{name:'A',mesh:0},{name:'B',mesh:1}],materials:[{name:'Used'},{name:'Orphan'}],
   meshes:[{name:'A',primitives:[{attributes:{POSITION:acc(b.positions,'VEC3'),NORMAL:acc(b.normals,'VEC3')},indices:acc(b.indices,'SCALAR'),material:0}]},
    {name:'B',primitives:[{attributes:{POSITION:acc(d.positions,'VEC3'),NORMAL:acc(d.normals,'VEC3')},indices:acc(idx,'SCALAR'),material:0}]}]};
 });
 const r=auditGlb(glb);
 assert.equal(r.ok,false);
 assert.ok(codes(r).includes('ACCESSOR_NOT_FINITE'));assert.ok(codes(r).includes('INDEX_OUT_OF_RANGE'));
 assert.match(find(r,'UNUSED_DATA').message,/1 materials/);assert.equal(find(r,'UNUSED_DATA').severity,'info');
 const degenerate=auditGlb(handGlb(acc=>{const d=boxArrays([1,1,1],[0,0.5,0]);return {scene:0,scenes:[{nodes:[0]}],nodes:[{name:'D',mesh:0}],
  meshes:[{name:'D',primitives:[{attributes:{POSITION:acc(d.positions,'VEC3'),NORMAL:acc(d.normals,'VEC3')},indices:acc(Uint16Array.from([...d.indices,0,0,1,2,2,3]),'SCALAR')}]}]};}));
 assert.equal(find(degenerate,'DEGENERATE_TRIANGLES').value,2);assert.equal(find(degenerate,'DEGENERATE_TRIANGLES').severity,'warning');
 const whole=boxes([['A',[1,1,1],[0,0.5,0]]]),broken=auditGlb(whole.subarray(0,whole.length-100));
 assert.equal(broken.ok,false);assert.deepEqual(codes(broken),['GLB_INVALID']);
});

test('budgets: profiles warn, explicit limits fail; texture size and power of two',()=>{
 const png=encodePng({width:6,height:5,rgba:new Uint8Array(6*5*4).fill(200)});
 const glb=handGlb(acc=>{
  const b=boxArrays([1,1,1],[0,0.5,0]),uv=new Float32Array(48);
  const img=acc(new Uint8Array(png),'SCALAR');
  return {scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Box',mesh:0}],images:[{name:'albedo',bufferView:img,mimeType:'image/png'}],textures:[{source:0}],
   materials:[{name:'Painted',pbrMetallicRoughness:{baseColorTexture:{index:0}}}],
   meshes:[{name:'Box',primitives:[{attributes:{POSITION:acc(b.positions,'VEC3'),NORMAL:acc(b.normals,'VEC3'),TEXCOORD_0:acc(uv,'VEC2')},indices:acc(b.indices,'SCALAR'),material:0}]}]};
 });
 const mobile=auditGlb(glb,{profile:'mobile'});
 assert.ok(mobile.ok);assert.equal(find(mobile,'TEXTURE_NOT_POWER_OF_TWO').severity,'warning');assert.deepEqual(mobile.textures,[{index:0,name:'albedo',width:6,height:5,mimeType:'image/png'}]);
 const tight=auditGlb(glb,{maxTriangles:11,maxTextureSize:4});
 assert.equal(tight.ok,false);
 assert.deepEqual([find(tight,'BUDGET_TRIANGLES').value,find(tight,'BUDGET_TRIANGLES').limit,find(tight,'BUDGET_TRIANGLES').severity],[12,11,'error']);
 assert.equal(find(tight,'TEXTURE_TOO_LARGE').where.material,'Painted');
 assert.equal(find(auditGlb(glb),'TEXTURE_NOT_POWER_OF_TWO').severity,'info');
});

test('colliders: a short Godot -colonly box, a missing collider, and another engine\'s naming',()=>{
 const glb=boxes([['Barrel',[0.6,1,0.6],[0,0.5,0]],['Barrel-colonly',[0.6,0.9,0.6],[0,0.45,0]]]);
 const r=auditGlb(glb);
 assert.ok(r.checked.includes('collider-coverage'));assert.equal(find(r,'COLLIDER_PARTIAL').path,'$part.Barrel');
 assert.equal(r.stats.triangles,12,'collision meshes are not counted as drawn');
 assert.equal(find(auditGlb(glb,{engine:'unreal'}),'ENGINE_COLLIDER_UNREAD').severity,'warning');
 assert.ok(!codes(auditGlb(glb,{engine:'godot'})).includes('ENGINE_COLLIDER_UNREAD'));
 const none=auditGlb(boxes([['Rock',[1,1,1],[0,0.5,0]]]),{expectCollider:true});
 assert.equal(none.ok,false);assert.equal(find(none,'COLLIDER_MISSING').severity,'error');
 const ucx=auditGlb(boxes([['Rock',[1,1,1],[0,0.5,0]],['UCX_Stone_00',[1,1,1],[0,0.5,0]]]),{engine:'unreal'});
 assert.match(find(ucx,'ENGINE_COLLIDER_NAME').message,/"Stone"/);
});

test('LODs: named levels that do not decrease, a level file that loses the silhouette',()=>{
 const two=handGlb(acc=>({scene:0,scenes:[{nodes:[0,1]}],nodes:[{name:'Chair_LOD0',mesh:0},{name:'Chair_LOD1',children:[2,3]},{name:'Seat',mesh:1},{name:'Leg',mesh:2}],
  meshes:[boxMesh(acc,'Chair',[0.5,1,0.5],[0,0.5,0]),boxMesh(acc,'Seat',[0.5,1,0.5],[0,0.5,0]),boxMesh(acc,'Leg',[0.1,0.1,0.1],[0,0.05,0])]}));
 const r=auditGlb(two,{engine:'godot'});
 assert.equal(r.ok,false);
 assert.deepEqual(r.lods.map(l=>[l.level,l.triangles]),[[0,12],[1,24]]);
 assert.equal(find(r,'LOD_TRIANGLES_NOT_DECREASING').severity,'error');
 assert.equal(find(r,'ENGINE_LOD_UNREAD').severity,'warning');
 // Per-level files: LOD1 drops the antenna, so the outline changes from every side.
 const lod0=boxes([['Body',[1,0.5,1],[0,0.25,0]],['Antenna',[0.1,1.5,0.1],[0,1.25,0]]]),lod1=boxes([['Body',[1,0.5,1],[0,0.25,0]]]);
 const f=auditGlb(lod0,{lods:[lod1]});
 assert.ok(f.checked.includes('lod-silhouettes'));
 assert.ok(f.lods[1].iou<0.85,String(f.lods[1].iou));assert.equal(find(f,'LOD_SILHOUETTE').where.level,1);
 assert.equal(auditGlb(lod0,{lods:[lod0]}).lods[1].iou,1);
 // MSFT_lod: the lower level hangs off the extension, not the scene; screen coverage must decrease.
 const msft=handGlb(acc=>({scene:0,scenes:[{nodes:[0]}],extensionsUsed:['MSFT_lod'],
  nodes:[{name:'Rock',mesh:0,extensions:{MSFT_lod:{ids:[1]}},extras:{MSFT_screencoverage:[0.2,0.5]}},{name:'Rock_low',mesh:1}],
  meshes:[boxMesh(acc,'Rock',[1,1,1],[0,0.5,0]),{name:'Low',primitives:[{attributes:{POSITION:acc(new Float32Array([-.5,0,.5,.5,0,.5,0,1,0]),'VEC3')}}]}]}));
 const m=auditGlb(msft);
 assert.deepEqual(m.lods.map(l=>[l.level,l.source,l.triangles,l.coverage]),[[0,'MSFT_lod',12,0.2],[1,'MSFT_lod',1,0.5]]);
 assert.ok(codes(m).includes('LOD_RANGES_NOT_INCREASING'));assert.equal(m.stats.triangles,12);
});

test('skins and clips: weights that do not sum to 1, a weightless vertex, a zero-length unnamed clip',()=>{
 const glb=handGlb(acc=>{
  const b=boxArrays([0.4,1.6,0.3],[0,0.8,0]),n=b.positions.length/3;
  const joints=new Uint8Array(n*4),weights=new Float32Array(n*4);
  for(let i=0;i<n;i++)weights[i*4]=1;
  weights.set([0.5,0.2,0,0],0);weights.set([0,0,0,0],4);
  return {scene:0,scenes:[{nodes:[0,1]}],nodes:[{name:'Body',mesh:0,skin:0},{name:'Hip',children:[2]},{name:'Spine',translation:[0,0.5,0]}],
   skins:[{name:'Rig',joints:[1,2]}],
   meshes:[{name:'Body',primitives:[{attributes:{POSITION:acc(b.positions,'VEC3'),NORMAL:acc(b.normals,'VEC3'),JOINTS_0:acc(joints,'VEC4'),WEIGHTS_0:acc(weights,'VEC4')},indices:acc(b.indices,'SCALAR')}]}],
   animations:[{samplers:[{input:acc(new Float32Array([0]),'SCALAR'),output:acc(new Float32Array([0,0,0,1]),'VEC4')}],channels:[{sampler:0,target:{node:1,path:'rotation'}}]}]};
 });
 const r=auditGlb(glb);
 assert.equal(r.ok,false);
 assert.equal(find(r,'SKIN_WEIGHTS_NOT_NORMALIZED').value,1);assert.match(find(r,'SKIN_WEIGHTS_NOT_NORMALIZED').message,/worst 0\.7/);
 assert.equal(find(r,'SKIN_WEIGHTS_ZERO').value,1);
 assert.ok(codes(r).includes('ANIMATION_UNNAMED')&&codes(r).includes('ANIMATION_ZERO_LENGTH'));
 assert.match(find(r,'SKIN_UNUSED_JOINTS').message,/Spine/);
});

test('a MeshMint build audits clean',async()=>{
 const {glb}=await buildAsync({name:'Chest',ground:true,palette:{wood:'#a16f4d'},parts:[{id:'body',shape:'box',size:[0.8,0.5,0.55],material:'wood'}]});
 assert.deepEqual(codes(auditGlb(glb)),[]);
});

test('diff: only declared changes pass; renames and silhouettes are caught',()=>{
 const scene=({lidY=0.65,wood=[0.6,0.3,0.1,1],body='Body',extraNode=false}={})=>handGlb(acc=>({scene:0,scenes:[{nodes:extraNode?[0,1,2]:[0,1]}],
  nodes:[{name:body,mesh:0},{name:'Lid',mesh:1,translation:[0,lidY,0]},...(extraNode?[{name:'Socket',translation:[0,1,0],extras:{meshmint:{kind:'socket'}}}]:[])],
  materials:[{name:'Wood',pbrMetallicRoughness:{baseColorFactor:wood}},{name:'Metal',pbrMetallicRoughness:{baseColorFactor:[0.5,0.5,0.5,1],metallicFactor:1}}],
  meshes:[boxMesh(acc,'Body',[0.8,0.6,0.5],[0,0.3,0],{material:0}),boxMesh(acc,'Lid',[0.8,0.1,0.5],[0,0,0],{material:1})]}));
 const a=scene();
 const same=diffGlb(a,scene());
 assert.ok(same.ok);assert.deepEqual(same.changes,[]);assert.ok(same.silhouettes.every(s=>s.iou===1));
 const b=scene({lidY:0.9,wood:[0.2,0.3,0.1,1]});
 const loose=diffGlb(a,b);
 assert.equal(loose.ok,false);
 assert.deepEqual(loose.changes.map(c=>c.code).sort(),['MATERIAL_CHANGED','NODE_MOVED','SILHOUETTE_CHANGED']);
 assert.ok(loose.warnings.every(w=>w.code==='UNEXPECTED_CHANGE'));
 assert.match(loose.changes.find(c=>c.code==='MATERIAL_CHANGED').message,/base color #/);
 // Allowing the lid also drops it from the silhouette comparison, so only the colour is left.
 const lid=diffGlb(a,b,{allow:['node:Lid']});
 assert.deepEqual(lid.warnings.map(w=>w.where.change),['MATERIAL_CHANGED']);assert.match(lid.warnings[0].fix,/--allow material:Wood/);
 assert.ok(diffGlb(a,b,{allow:['node:Lid','materials']}).ok);
 const renamed=diffGlb(a,scene({body:'Base',extraNode:true}));
 assert.deepEqual(renamed.changes.map(c=>c.code),['NODE_ADDED','NODE_RENAMED']);assert.deepEqual(renamed.changes[1].where,{node:'Body -> Base'});
 assert.throws(()=>diffGlb(a,b,{allow:['colour']}),/Unknown allow token/);
});

test('sprites: clipped, empty, drifting and overlapping frames; a clean MeshMint directions sheet',()=>{
 const W=64,H=16,rgba=new Uint8Array(W*H*4);
 const fill=(x0,y0,x1,y1)=>{for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)rgba[4*(y*W+x)+3]=255;};
 fill(4,4,11,11);fill(20,0,27,7);fill(52,4,63,11); // frame 1 is 4 px higher and touches the top; frame 2 is empty; frame 3 touches the right edge
 const frames=[0,1,2,3].map(i=>({name:'walk_'+i,rect:[i*16,0,16,16]}));
 const r=auditSpriteSheet({width:W,height:H,rgba},{pivot:[8,12],frames});
 assert.ok(r.ok);
 assert.deepEqual(codes(r).sort(),['SPRITE_CLIPPED','SPRITE_EMPTY_FRAME','SPRITE_GROUND_DRIFT']);
 assert.match(find(r,'SPRITE_CLIPPED').message,/walk_1 \(top\), walk_3 \(right\)/);
 assert.equal(find(r,'SPRITE_GROUND_DRIFT').value,4);
 assert.deepEqual(r.groups,[{group:'walk',frames:4,groundRow:[-5,-1],empty:1}]);
 const overlap=auditSpriteSheet({width:W,height:H,rgba},{frames:[{rect:[0,0,16,16]},{rect:[8,0,16,16]},{rect:[60,0,16,16]}]});
 assert.equal(overlap.ok,false);assert.ok(codes(overlap).includes('SPRITE_FRAME_OVERLAP')&&codes(overlap).includes('SPRITE_FRAME_OUT_OF_BOUNDS'));
 const clean=new Uint8Array(32*16*4);for(const x0 of [4,20])for(let y=6;y<=12;y++)for(let x=x0;x<x0+8;x++)clean[4*(y*32+x)+3]=255;
 const mm=auditSpriteSheet({width:32,height:16,rgba:clean},{format:'meshmint.sprite-directions.v1',frameSize:[16,16],pivot:[8,12],
  frames:[0,1].map(d=>({clip:'still',direction:d,frame:0,rect:[d*16,0,16,16],alphaBounds:[4,6,8,7]}))});
 assert.ok(mm.ok);assert.deepEqual(codes(mm),[]);
});

test('CLI and MCP: audit exits 1 on errors; audit-diff and audit-sprites print the envelope',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'audit-cli-'));
 await writeFile(join(dir,'crate.glb'),boxes([['Crate',[80,80,80],[0,40,0]]]));
 await writeFile(join(dir,'crate2.glb'),boxes([['Crate',[80,90,80],[0,45,0]]]));
 const run=(...a)=>spawnSync(process.execPath,[cli,...a],{encoding:'utf8'});
 const r=run('audit',join(dir,'crate.glb'),'--height','0.5..1','--engine','godot');
 assert.equal(r.status,1);const report=JSON.parse(r.stdout);
 assert.equal(report.warnings[0].code,'HEIGHT_OUT_OF_RANGE');assert.match(r.stderr,/"severity":"error"/);
 const d=run('audit-diff',join(dir,'crate.glb'),join(dir,'crate2.glb'),'--allow','node:Crate');
 assert.equal(d.status,0,d.stdout);assert.equal(JSON.parse(d.stdout).changes[0].code,'NODE_BOUNDS_CHANGED');
 const rgba=new Uint8Array(16*16*4);for(let y=4;y<12;y++)for(let x=4;x<12;x++)rgba[4*(y*16+x)+3]=255;
 await writeFile(join(dir,'sheet.png'),encodePng({width:16,height:16,rgba}));
 await writeFile(join(dir,'sheet.json'),JSON.stringify({frames:{'idle.png':{frame:{x:0,y:0,w:16,h:16},pivot:{x:0.5,y:0.75}}},meta:{app:'test',size:{w:16,h:16}}}));
 const s=run('audit-sprites',join(dir,'sheet.png'),join(dir,'sheet.json'));
 assert.equal(s.status,0,s.stderr);assert.equal(JSON.parse(s.stdout).format,'texturepacker');
 // The last stderr line says what was found and what was not verified; it never reads as "the asset is correct".
 const last=x=>x.stderr.trim().split('\n').at(-1);
 assert.match(last(s),/^No problems found in the checks run\. Not verified: .*frame-content.*A clean audit is not proof/);
 assert.match(last(r),/^1 error and 1 warning in the checks run\. Not verified: .*visual-quality, task-requirements/);
 assert.match(last(d),/^No problems found in the checks run\. Not verified: .*allowed-changes/);
 const bad=run('audit',join(dir,'crate.glb'),'--max-tris','5');
 assert.equal(bad.status,1);assert.equal(JSON.parse(bad.stderr).diagnostics[0].code,'AUDIT_INPUT');
 const rpc=(id,name,args)=>JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}});
 const m=spawnSync(process.execPath,[cli,'mcp','--root',dir],{encoding:'utf8',input:[rpc(1,'audit',{glb:'crate.glb',options:{height:[0.5,1]}}),rpc(2,'audit',{before:'crate.glb',glb:'crate2.glb',allow:['geometry']}),
  rpc(3,'audit',{sheet:'sheet.png',manifest:'sheet.json'}),rpc(4,'audit',{glb:'crate.glb',options:{height:'tall'}})].join('\n')+'\n'});
 const out=new Map(m.stdout.trim().split('\n').map(l=>{const x=JSON.parse(l);return [x.id,x.result];}));
 assert.equal(out.get(1).isError,true);assert.equal(out.get(1).structuredContent.warnings[0].code,'HEIGHT_OUT_OF_RANGE');
 assert.equal(out.get(2).isError,false);assert.equal(out.get(3).structuredContent.frames,1);
 assert.match(out.get(2).structuredContent.coverage,/Not verified: .*silhouette-detail/);
 assert.deepEqual([out.get(4).structuredContent.diagnostics[0].code,out.get(4).structuredContent.diagnostics[0].path],['AUDIT_INPUT','$args.options.height']);
});

test('LOD parts: a dropped handle is caught though the overall silhouette passes; a kept one is not',()=>{
 const jug=(handle,sides)=>boxes([['Body',[0.24,0.28,sides??0.24],[0,0.14,0]],...(handle?[['Handle',[0.08,0.16,0.02],[0.15,0.15,0]]]:[])]);
 const r=auditGlb(jug(true),{lods:[jug(false)]});
 assert.ok(r.lods[1].iou>0.85,'the overall overlap alone passes: '+r.lods[1].iou);
 const f=find(r,'LOD_PART_LOST');assert.equal(f.severity,'warning');assert.equal(f.where.part,'Handle');assert.match(f.message,/no "Handle"/);
 assert.ok(r.checked.includes('lod-parts'));assert.match(r.unchecked.find(u=>u.area==='lod-detail').reason,/96 px/);
 assert.ok(!codes(auditGlb(jug(true),{lods:[jug(true,0.23)]})).includes('LOD_PART_LOST'));
});

test('pivot on the footprint edge, flipped normals and inside-out meshes',()=>{
 const corner=auditGlb(boxes([['Crate',[0.8,0.6,0.8],[0.4,0.3,0.4]]]));
 assert.equal(find(corner,'PIVOT_AT_EDGE').severity,'warning');assert.match(find(corner,'PIVOT_AT_EDGE').message,/corner/);assert.match(find(corner,'PIVOT_AT_EDGE').fix,/--pivot any/);
 assert.ok(!codes(auditGlb(boxes([['Door',[0.8,2,0.05],[0.4,1,0]]]),{pivot:'any'})).includes('PIVOT_AT_EDGE'));
 const box=(flipNormals,flipWinding,doubleSided=false)=>handGlb(acc=>{const b=boxArrays([1,1,1],[0,0.5,0]);
  if(flipNormals)b.normals.forEach((x,i)=>b.normals[i]=-x);
  if(flipWinding)for(let t=0;t<b.indices.length;t+=3)[b.indices[t+1],b.indices[t+2]]=[b.indices[t+2],b.indices[t+1]];
  return {scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Box',mesh:0}],materials:[{name:'M',doubleSided}],
   meshes:[{name:'Box',primitives:[{attributes:{POSITION:acc(b.positions,'VEC3'),NORMAL:acc(b.normals,'VEC3')},indices:acc(b.indices,'SCALAR'),material:0}]}]};});
 assert.deepEqual(codes(auditGlb(box(false,false))),[]);
 const lit=find(auditGlb(box(true,false)),'NORMALS_FLIPPED');assert.equal(lit.value,1);assert.match(lit.message,/against its triangle winding/);
 assert.match(find(auditGlb(box(true,true)),'NORMALS_FLIPPED').message,/inside out/);
 assert.deepEqual(codes(auditGlb(box(true,true,true))),[],'double-sided: an inward winding draws anyway');
});

test('engine look-alike names: Godot collision words it does not read, Unreal prefixes with the wrong separator',()=>{
 const kiosk=name=>boxes([['Roof',[1.2,0.1,0.8],[0,0.05,0]],[name,[1.2,0.1,0.8],[0,0.05,0],{normals:false}]]);
 const bad=find(auditGlb(kiosk('Roof-collision'),{engine:'godot'}),'ENGINE_HINT_NOT_RECOGNISED');
 assert.equal(bad.severity,'warning');assert.match(bad.fix,/"Roof-colonly"/);
 // Godot reads _colonly (and any case) as well as -colonly; a collision-only mesh needs no normals.
 for(const name of ['Roof_colonly','Roof-ColOnly','Roof-colonly'])assert.deepEqual(codes(auditGlb(kiosk(name),{engine:'godot'})),[],name);
 assert.ok(codes(auditGlb(kiosk('UCX-Roof'),{engine:'unreal'})).includes('ENGINE_HINT_NOT_RECOGNISED'));
 assert.ok(!codes(auditGlb(kiosk('Column'),{engine:'godot'})).includes('ENGINE_HINT_NOT_RECOGNISED'));
});

test('skins: a patch bound 100% to the far root joint is SKIN_ROOT_BOUND; nearest-joint weights are clean',()=>{
 // A square tube, rings at y = 0..3, joints Root (y 0), Mid (y 1), Tip (y 2); the top ring is weighted to rootOrTip.
 const tube=top=>handGlb(acc=>{
  const p=[],j=[],w=[],idx=[];
  for(let y=0;y<=3;y++)for(const [x,z] of [[-.1,-.1],[.1,-.1],[.1,.1],[-.1,.1]]){p.push(x,y,z);j.push(y===3?top:Math.min(y,2),0,0,0);w.push(1,0,0,0);}
  for(let y=0;y<3;y++)for(let k=0;k<4;k++){const a=y*4+k,b=y*4+(k+1)%4;idx.push(a,b,b+4,a,b+4,a+4);}
  return {scene:0,scenes:[{nodes:[0,1]}],nodes:[{name:'Tube',mesh:0,skin:0},{name:'Root',children:[2]},{name:'Mid',translation:[0,1,0],children:[3]},{name:'Tip',translation:[0,1,0]}],
   skins:[{name:'Rig',joints:[1,2,3],inverseBindMatrices:acc(new Float32Array([0,1,2].flatMap(y=>[1,0,0,0,0,1,0,0,0,0,1,0,0,-y,0,1])),'MAT4')}],
   meshes:[{name:'Tube',primitives:[{attributes:{POSITION:acc(new Float32Array(p),'VEC3'),JOINTS_0:acc(new Uint8Array(j),'VEC4'),WEIGHTS_0:acc(new Float32Array(w),'VEC4')},indices:acc(new Uint16Array(idx),'SCALAR')}]}]};
 });
 const r=auditGlb(tube(0),{ground:'none',pivot:'any'});
 const f=find(r,'SKIN_ROOT_BOUND');assert.equal(f.severity,'warning');assert.equal(f.value,4);assert.equal(f.where.joint,'Root');assert.match(f.message,/"Tip"/);
 assert.ok(!codes(auditGlb(tube(2),{ground:'none',pivot:'any'})).some(c=>c.startsWith('SKIN_ROOT')||c==='SKIN_WEIGHT_ISLAND'));
 assert.ok(r.unchecked.some(u=>u.area==='skin-deformation'));
});
