import {RecipeError,type Compiled,type Mesh,type Node,type Mat} from './compile.js';
import {cross,dot,minus,unit} from './geometry.js';
import type {Unchecked,OutcomeWarning} from './outcome.js';
import type {V3} from './types.js';

/**
 * Engine export presets. Each preset only renames and adds nodes so that the
 * engine's own importer builds collision and LOD switching. Geometry, units
 * (meters), up axis (+Y) and pivot stay as glTF defines them: Godot, Unity
 * (glTFast) and three.js use the same conventions, and Unreal's Interchange
 * importer converts meters and +Y-up to centimeters and +Z-up itself.
 * See examples/ENGINES.md for the sources and the per-engine checks.
 */
export const ENGINES=['godot','unity','unreal','three'] as const;
export type Engine=typeof ENGINES[number];
/** A file to write next to the GLB. */
export type EngineFile={name:string;data:string};
export type EngineCollider={id:string;node:string;shape:'box';size:V3;result:string};
/** begin/end are camera distances in meters from the asset's bounds center; end null means never hidden. */
export type EngineLOD={level:number;node:string;begin:number;end:number|null;screenRelativeHeight:number};
export type EngineReport={engine:Engine;
 /** The file to import into the engine. */
 import:string;
 conventions:{units:'m';up:'+Y';front:'+Z';pivot:string;converted:string};
 colliders:EngineCollider[];lods?:EngineLOD[];renamed:{from:string;to:string}[];
 /** Engine-side helpers shipped with MeshMint, as package paths. */
 helpers:{path:string;purpose:string}[];
 checked:string[];unchecked:Unchecked[];warnings:OutcomeWarning[]};

const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'ENGINE',path,message,severity:'error'}]);};
export function checkEngine(engine:unknown,path='$export.engine'):Engine{
 return ENGINES.includes(engine as Engine)?engine as Engine:fail(path,'Choose one of '+ENGINES.join(', ')+'.');
}
type Extras={meshmint?:{kind?:string;size?:V3}};
const kind=(n:Node)=>(n.extras as Extras|undefined)?.meshmint?.kind;
const isMarker=(n:Node)=>kind(n)==='collider'||kind(n)==='socket';
const shown=(n:Node)=>n.exportName??n.name;

// Godot reads these node-name endings (after -, $ or _, any case, optional digits) as import instructions.
// https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/importing_3d_scenes/node_type_customization.html
const GODOT_SUFFIX=/[-$_](col|convcol|colonly|convcolonly|rigid|vehicle|wheel|navmesh|occ|occonly|noimp)\d*$/i;
// Characters Godot replaces in node names.
const GODOT_INVALID=/[.:@/"%]/g;

/** An 8-vertex box, the shape Godot's convex import and Unreal's UBX_ prefix expect. No material. */
function boxMesh(name:string,size:V3):Mesh{
 const corner=(i:number):V3=>[(i&1?.5:-.5)*size[0],(i&2?.5:-.5)*size[1],(i&4?.5:-.5)*size[2]];
 const positions=new Float32Array(24),normals=new Float32Array(24);
 for(let i=0;i<8;i++){positions.set(corner(i),i*3);normals.set(unit(corner(i)),i*3);}
 const indices:number[]=[];
 for(let axis=0;axis<3;axis++)for(const side of [0,1]){
  const [b,c]=[(axis+1)%3,(axis+2)%3],at=(u:number,v:number)=>(side<<axis)|(u<<b)|(v<<c);
  const q=[at(0,0),at(1,0),at(1,1),at(0,1)],out=[0,0,0];out[axis]=side?1:-1;
  const p=q.map(corner),n=cross(minus(p[1],p[0]),minus(p[2],p[0]));
  const t=dot(n,out as unknown as V3)>0?[0,1,2,0,2,3]:[0,2,1,0,3,2];
  for(const k of t)indices.push(q[k]);
 }
 return {name,material:-1,positions,normals,indices:Uint16Array.from(indices)};
}

/** Distances (meters from the bounds center) at which levels 1..n begin, by default where the asset
 * fills 1/2^i of a 60° vertical view. */
export function defaultLODDistances(size:number,levels:number){
 return Array.from({length:levels},(_,i)=>round(size*2**(i+1)/(2*Math.tan(Math.PI/6))));
}
const round=(x:number)=>Math.round(x*1000)/1000;
/** Unity LODGroup screen-relative height at a distance, for a 60° vertical field of view. */
export const screenHeight=(size:number,distance:number)=>Math.round(size/(2*distance*Math.tan(Math.PI/6))*1e4)/1e4;

const slug=(name:string)=>name.replace(/[^A-Za-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'')||'asset';
function sameMesh(a:Mesh,b:Mesh){
 const keys=['positions','normals','colors','uvs','uvs2','tangents','indices','triangleMaterials'] as const;
 if(a.material!==b.material||a.surface!==b.surface||!!a.compactUV!==!!b.compactUV||a.smooth!==b.smooth)return false;
 return keys.every(k=>{const x=a[k],y=b[k];return x===y||!!x&&!!y&&x.constructor===y.constructor&&x.length===y.length&&x.every((v,i)=>v===y[i]);});
}

/**
 * One scene holding every level: a group node `<asset>_LOD<n>` per level, with `extras.meshmint`
 * {kind:'lod', level, begin, end, screenRelativeHeight}. Level 0 keeps its node names and its sockets
 * and colliders; nodes in later levels end in `_LOD<n>` and drop the markers, which level 0 already has.
 */
export function combineLODs(levels:readonly Compiled[],begins:readonly number[],size:number):{scene:Compiled;lods:EngineLOD[]}{
 const base=levels[0],materials:Mat[]=[],images:Compiled['images']=[],meshes:Mesh[]=[],nodes:Node[]=[],roots:number[]=[],lods:EngineLOD[]=[];
 const image=(s:Compiled,i:number|undefined)=>{
  if(i===undefined)return undefined;
  const im=s.images[i];let j=images.findIndex(x=>x.name===im.name);
  if(j<0)j=images.push(im)-1;
  return j;
 };
 const prefix=slug(base.report.name);
 levels.forEach((s,level)=>{
  const mat=s.materials.map(m=>{
   let j=materials.findIndex(x=>x.name===m.name);
   if(j<0)j=materials.push({...m,texture:image(s,m.texture),normal:image(s,m.normal),orm:image(s,m.orm),emissiveMap:image(s,m.emissiveMap)})-1;
   return j;
  });
  const meshMap=new Map<number,number>();
  const mesh=(i:number)=>{
   let j=meshMap.get(i);if(j!==undefined)return j;
   const m=s.meshes[i],copy:Mesh={...m,material:mat[m.material],...(m.triangleMaterials?{triangleMaterials:m.triangleMaterials.map(x=>mat[x])}:{})};
   j=level?meshes.findIndex(x=>sameMesh(x,copy)):-1;
   if(j<0)j=meshes.push(level?{...copy,name:m.name+'_LOD'+level}:copy)-1;
   meshMap.set(i,j);return j;
  };
  const copy=(i:number):number=>{
   const n=s.nodes[i];
   if(level&&isMarker(n))return -1;
   const at=nodes.push({...n,children:[]})-1,out=nodes[at];
   if(level){out.name=shown(n)+'_LOD'+level;delete out.exportName;}
   if(n.mesh!==undefined)out.mesh=mesh(n.mesh);
   out.children=n.children.map(copy).filter(c=>c>=0);
   // A later level's group that only held markers draws nothing; leave it out.
   if(level&&out.mesh===undefined&&!out.children.length){nodes.pop();return -1;}
   return at;
  };
  const group=nodes.push({name:prefix+'_LOD'+level,translation:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1],children:[]})-1;
  nodes[group].children=s.roots.map(copy).filter(c=>c>=0);
  const begin=begins[level],end=level+1<levels.length?begins[level+1]:null;
  const lod={level,node:prefix+'_LOD'+level,begin,end,screenRelativeHeight:end===null?0:screenHeight(size,end)};
  nodes[group].extras={meshmint:{kind:'lod',...lod}};
  lods.push(lod);roots.push(group);
 });
 return {scene:{...base,nodes,roots,meshes,materials,images},lods};
}

/** Rename and add nodes for one engine. Returns a new scene; the input is not changed. */
export function engineScene(s:Compiled,engine:Engine){
 const nodes=s.nodes.map(n=>({...n})),meshes=[...s.meshes],warnings:OutcomeWarning[]=[],colliders:EngineCollider[]=[],renamed:{from:string;to:string}[]=[];
 const render=s.nodes.find(n=>n.mesh!==undefined);
 let count=0;
 for(const n of nodes){
  if(kind(n)!=='collider')continue;
  const size=(n.extras as Extras).meshmint!.size!,id=n.name;
  if(engine==='godot'){
   // -convcolonly turns an 8-vertex box into a StaticBody3D with an exact 8-point convex shape.
   const body=shown(n).replace(GODOT_INVALID,'_');
   n.exportName=shown(n)+'-convcolonly';n.mesh=meshes.push(boxMesh(n.exportName,size))-1;
   colliders.push({id,node:n.exportName,shape:'box',size,result:'StaticBody3D "'+body+'" with an 8-point ConvexPolygonShape3D'});
  }else if(engine==='unreal'){
   // UBX_<RenderMeshName>_## is simple box collision for the static mesh of that name.
   n.exportName='UBX_'+s.meshes[render!.mesh!].name+'_'+String(count++).padStart(2,'0');n.mesh=meshes.push(boxMesh(n.exportName,size))-1;
   colliders.push({id,node:n.exportName,shape:'box',size,result:'simple box collision on the static mesh'});
  }else colliders.push({id,node:shown(n),shape:'box',size,
   result:engine==='unity'?'BoxCollider added by MeshMintImporter.cs':'userData.meshmint; applyMeshMint lists it'});
 }
 if(engine==='godot'){
  const names=new Set<string>();
  for(const n of nodes){
   const from=shown(n);let to=from.replace(GODOT_INVALID,'_');
   for(let i=2;names.has(to);i++)to=from.replace(GODOT_INVALID,'_')+'-'+i;
   names.add(to);
   if(to!==from){n.exportName=to;renamed.push({from,to});}
   // -noimp removes any node; the other endings act on mesh nodes.
   if(kind(n)!=='collider'&&(n.mesh!==undefined?GODOT_SUFFIX.test(to):/[-$_]noimp\d*$/i.test(to)))warnings.push({code:'ENGINE_GODOT_SUFFIX',path:'$export.engine',
    message:'Godot reads the end of node "'+to+'" as an import instruction ('+to.match(GODOT_SUFFIX)![0]+') and will not import it as authored. Rename the part.'});
  }
  for(const c of colliders)c.node=renamed.find(r=>r.from===c.node)?.to??c.node;
 }
 if(engine==='unreal'&&s.skins.length)warnings.push({code:'ENGINE_UNREAL_SKINNED',path:'$export.engine',message:'UBX_ collision applies to static meshes. A skeletal mesh in Unreal takes its collision from a Physics Asset.'});
 return {scene:{...s,nodes,meshes},colliders,renamed,warnings};
}

/** Godot .import settings: explicit LOD ranges replace Godot's automatic mesh LODs, and the post-import script runs. */
export function godotImportFile(s:Compiled,lods:readonly EngineLOD[]){
 const num=(x:number)=>Number.isInteger(x)?x.toFixed(1):String(x),entries:string[]=[];
 const walk=(i:number,path:string,lod:EngineLOD)=>{
  const n=s.nodes[i],at=path+'/'+shown(n);
  if(n.mesh!==undefined&&kind(n)!=='collider')entries.push(JSON.stringify('PATH:'+at.slice(1))+': {\n"mesh_instance/visibility_range_begin": '+num(lod.begin)+
   ',\n"mesh_instance/visibility_range_end": '+num(lod.end??0)+'\n}');
  for(const c of n.children)walk(c,at,lod);
 };
 s.roots.forEach((r,i)=>walk(r,'',lods[i]));
 return '[remap]\n\nimporter="scene"\ntype="PackedScene"\n\n[params]\n\nmeshes/generate_lods=false\nimport_script/path="'+GODOT_IMPORT_SCRIPT_NAME+'"\n'+
  '_subresources={\n"nodes": {\n'+entries.join(',\n')+'\n}\n}\n';
}

export const GODOT_IMPORT_SCRIPT_NAME='meshmint_import.gd';
/** engines/godot/meshmint_import.gd, kept identical by test/engines.test.mjs. */
export const GODOT_IMPORT_SCRIPT=`@tool
extends EditorScenePostImport
## MeshMint LOD import step for Godot 4.
##
## MeshMint writes this file next to a multi-LOD GLB, and the GLB's .import
## file runs it. The .import file already sets each mesh's visibility range.
## Godot measures a visibility range from each mesh's own bounding-box center,
## so the parts of one level would switch at slightly different distances.
## This step gives every mesh in a level the whole asset's bounding box, so
## each level switches as one unit at the distances MeshMint reported.

func _post_import(scene: Node) -> Object:
	var lod := RegEx.create_from_string("_LOD\\\\d+$")
	var meshes: Array[MeshInstance3D] = []
	for child in scene.get_children():
		if child is Node3D and lod.search(child.name) != null:
			for node in child.find_children("*", "MeshInstance3D", true, false):
				meshes.append(node)
	if meshes.is_empty():
		return scene
	var bounds := AABB()
	for i in meshes.size():
		var box := _to_scene(meshes[i], scene) * meshes[i].get_aabb()
		bounds = box if i == 0 else bounds.merge(box)
	for mesh in meshes:
		mesh.custom_aabb = _to_scene(mesh, scene).affine_inverse() * bounds
	return scene


func _to_scene(node: Node3D, scene: Node) -> Transform3D:
	var transform := node.transform
	var parent := node.get_parent()
	while parent != scene and parent is Node3D:
		transform = parent.transform * transform
		parent = parent.get_parent()
	return transform
`;

export function engineHelpers(engine:Engine,lods:boolean){
 if(engine==='godot')return lods?[{path:'engines/godot/meshmint_import.gd',purpose:'Post-import script, written next to the GLB as '+GODOT_IMPORT_SCRIPT_NAME+'; the .import file runs it.'}]:[];
 if(engine==='unity')return [{path:'engines/unity/Editor/MeshMintImporter.cs',purpose:'Copy once into Assets/…/Editor/. On import it saves <name>_MeshMint.prefab with BoxColliders and a LODGroup.'}];
 if(engine==='three')return [{path:'engines/three/meshmint-three.mjs',purpose:'applyMeshMint(THREE, gltf.scene) builds THREE.LOD and lists colliders and sockets.'}];
 return [{path:'engines/unreal/README.md',purpose:'Import settings and LOD steps for Unreal Engine 5.'}];
}

const CONVENTIONS:Record<Engine,string>={
 godot:'none: Godot imports glTF meters and +Y up as is',
 unity:'none in MeshMint: glTFast keeps meters and +Y up and mirrors X into Unity\'s left-handed space',
 unreal:'none in MeshMint: Interchange converts meters to centimeters and +Y up to +Z up on import',
 three:'none: three.js uses glTF meters and +Y up',
};
const UNCHECKED:Record<Engine,Unchecked>={
 godot:{area:'godot-import',reason:'Collision shapes, LOD switching and material names are created by Godot\'s importer; this run did not start Godot.',enable:'Run test/engines-godot.test.mjs with MESHMINT_GODOT set, or the manual check in examples/ENGINES.md.'},
 unity:{area:'unity-import',reason:'The LODGroup and BoxColliders are built inside the Unity editor by MeshMintImporter.cs; this run did not start Unity.',enable:'Follow the manual check in examples/ENGINES.md.'},
 unreal:{area:'unreal-import',reason:'UBX_ collision, the cm conversion and LOD import happen inside Unreal Engine; this run did not start Unreal.',enable:'Follow the manual check in examples/ENGINES.md.'},
 three:{area:'three-runtime',reason:'THREE.LOD switching happens when your renderer draws; MeshMint does not render with three.js.',enable:'Follow the check in examples/ENGINES.md.'},
};

/** Apply one preset to a built scene. lods are set for a combined multi-LOD scene. */
export function exportForEngine(s:Compiled,engine:Engine,lods?:EngineLOD[]){
 const e=engineScene(s,engine),warnings=[...e.warnings];
 const b=s.report.bounds,floor=Math.abs(b.min[1])<1e-5,grounded=floor&&Math.abs(b.min[0]+b.max[0])<1e-5&&Math.abs(b.min[2]+b.max[2])<1e-5;
 // ground "y" keeps the authored X/Z origin on purpose: a pivot on the floor at that origin is what was asked.
 const authored=floor&&s.report.ground?.mode==='y';
 if(!grounded&&!authored)warnings.push({code:'ENGINE_PIVOT',path:'$.ground',message:'The pivot is not at the base center (bounds min '+b.min.map(round).join(', ')+'). Engines place props by their pivot; set "ground": true (center the base) or "y" (floor only, keep the authored X/Z origin) unless the offset is intended.'});
 const godotLODs=engine==='godot'&&lods!==undefined;
 // Godot only sees the ranges through the .import file, so the file names come from the scene that is written.
 const files=(glb:string):EngineFile[]=>godotLODs?[{name:glb+'.import',data:godotImportFile(e.scene,lods!)},{name:GODOT_IMPORT_SCRIPT_NAME,data:GODOT_IMPORT_SCRIPT}]:[];
 const checked=['engine-collider-naming',...(engine==='godot'?['godot-name-suffixes']:[]),...(lods?['engine-lod-ranges']:[])];
 const report=(glb:string):EngineReport=>({engine,import:glb,
  conventions:{units:'m',up:'+Y',front:'+Z',pivot:grounded?'base center':authored?'authored origin, on the floor':'recipe origin',converted:CONVENTIONS[engine]},
  colliders:e.colliders,...(lods?{lods}:{}),renamed:e.renamed,helpers:engineHelpers(engine,!!lods),
  checked,unchecked:[UNCHECKED[engine]],warnings});
 return {scene:e.scene,files,report};
}
