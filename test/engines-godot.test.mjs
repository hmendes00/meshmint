// Opt-in: imports the engine lantern into a real Godot 4 and checks collision, LOD ranges and names.
// MESHMINT_GODOT=/path/to/Godot_v4.x_linux.x86_64 node --test test/engines-godot.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildAsync} from '../dist/index.js';

const godot=process.env.MESHMINT_GODOT;
const file=p=>fileURLToPath(new URL('../'+p,import.meta.url));

// Runs inside Godot after import. Prints one JSON line with what the importer made.
const CHECK=`extends SceneTree

func _initialize() -> void:
	var scene: Node3D = (load("res://props/model.glb") as PackedScene).instantiate()
	var out := {"version": Engine.get_version_info().string, "groups": [], "bodies": [], "sockets": []}
	for group in scene.get_children():
		var meshes := []
		for m in group.find_children("*", "MeshInstance3D", true, false):
			var box: AABB = m.custom_aabb if m.custom_aabb.size != Vector3.ZERO else m.get_aabb()
			var center: Vector3 = to_scene(m, scene) * box.get_center()
			var materials := []
			var lods := 0
			for i in m.mesh.get_surface_count():
				var material = m.mesh.surface_get_material(i)
				materials.append(material.resource_name if material else "")
				lods += RenderingServer.mesh_get_surface(m.mesh.get_rid(), i).get("lods", []).size()
			meshes.append({"name": String(m.name), "begin": m.visibility_range_begin, "end": m.visibility_range_end,
				"center": [center.x, center.y, center.z], "materials": materials, "lods": lods})
		out.groups.append({"name": String(group.name), "meshes": meshes})
		for body in group.find_children("*", "StaticBody3D", true, false):
			for shape in body.find_children("*", "CollisionShape3D", true, false):
				var low := Vector3.INF
				var high := -Vector3.INF
				var points: PackedVector3Array = shape.shape.points if shape.shape is ConvexPolygonShape3D else PackedVector3Array()
				for p in points:
					var q: Vector3 = to_scene(shape, scene) * p
					low = low.min(q)
					high = high.max(q)
				out.bodies.append({"name": String(body.name), "group": String(group.name), "shape": shape.shape.get_class(),
					"points": points.size(), "min": [low.x, low.y, low.z], "max": [high.x, high.y, high.z]})
		var socket := group.find_child("hang-point", true, false)
		if socket:
			var at: Vector3 = to_scene(socket, scene).origin
			out.sockets.append({"name": String(socket.name), "position": [at.x, at.y, at.z]})
	print("MESHMINT_CHECK " + JSON.stringify(out))
	scene.free()
	quit()


# The scene is not in the tree here, so compose transforms up to its root.
func to_scene(node: Node3D, scene: Node) -> Transform3D:
	var transform := node.transform
	var parent := node.get_parent()
	while parent != scene and parent is Node3D:
		transform = parent.transform * transform
		parent = parent.get_parent()
	return transform
`;

test('Godot imports the engine lantern with working collision and LOD switching',{skip:godot?false:'set MESHMINT_GODOT to a Godot 4 binary to run the real Godot import test'},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'meshmint-godot-'));
 try{
  await writeFile(join(dir,'project.godot'),'config_version=5\n\n[application]\nconfig/name="meshmint-engine-check"\n');
  await writeFile(join(dir,'check.gd'),CHECK);
  // Exactly what a user runs: the CLI output directory goes into the project unchanged.
  const lod=spawnSync(process.execPath,[file('cli.mjs'),'lod',file('examples/engine-lantern.json'),file('examples/engine-lantern-lod.json'),join(dir,'props'),'--engine','godot'],{encoding:'utf8'});
  assert.equal(lod.status,0,lod.stderr);
  const expected=JSON.parse(lod.stdout).engine.lods;
  const run=(...a)=>{const r=spawnSync(godot,['--headless','--path',dir,...a],{encoding:'utf8',timeout:300000});assert.equal(r.error,undefined);return r;};
  const imported=run('--import');
  assert.equal(imported.status,0,imported.stderr.slice(-2000));
  const r=run('--script','res://check.gd'),line=r.stdout.split('\n').find(l=>l.startsWith('MESHMINT_CHECK '));
  assert.ok(line,r.stdout.slice(-2000)+r.stderr.slice(-2000));
  const out=JSON.parse(line.slice('MESHMINT_CHECK '.length));
  t.diagnostic('Godot '+out.version+'; collider '+JSON.stringify(out.bodies[0]??null));
  assert.match(out.version,/^4\./);
  const near=(a,b,eps=1e-4)=>Math.abs(a-b)<=eps;

  // Nodes and materials keep their names; later levels end in _LOD<n>.
  assert.deepEqual(out.groups.map(g=>g.name),expected.map(l=>l.node));
  const parts=(await buildAsync(JSON.parse(await readFile(file('examples/engine-lantern.json'),'utf8')))).report;
  assert.deepEqual(out.groups[0].meshes.map(m=>m.name).sort(),parts.parts.map(p=>p.id).sort());
  assert.ok(out.groups.slice(1).every((g,i)=>g.meshes.every(m=>m.name.endsWith('_LOD'+(i+1)))));
  assert.deepEqual(new Set(out.groups.flatMap(g=>g.meshes.flatMap(m=>m.materials))),new Set(['iron','jade','ochre','ivory','shadow']));
  assert.equal(out.groups.flatMap(g=>g.meshes).reduce((n,m)=>n+m.lods,0),0,'Godot generated its own mesh LODs on top of the explicit ones');

  // Collision: one StaticBody3D with an exact convex box where the recipe put the collider.
  assert.equal(out.bodies.length,1);
  const body=out.bodies[0],want=parts.colliders[0].bounds;
  assert.deepEqual([body.name,body.group,body.shape,body.points],['body-collider',expected[0].node,'ConvexPolygonShape3D',8]);
  for(let i=0;i<3;i++)assert.ok(near(body.min[i],want.min[i])&&near(body.max[i],want.max[i]),'collider bounds axis '+i);
  assert.deepEqual(out.sockets.map(s=>s.name),['hang-point']);
  assert.ok(near(out.sockets[0].position[1],parts.sockets[0].position[1]));

  // LOD ranges are the reported distances, and every mesh in a level is measured from one center.
  const center=out.groups[0].meshes[0].center;
  for(const [level,g] of out.groups.entries())for(const m of g.meshes){
   assert.ok(near(m.begin,expected[level].begin)&&near(m.end,expected[level].end??0),m.name+' range');
   assert.ok(m.center.every((v,i)=>near(v,center[i])),m.name+' center');
  }
  // Godot hides an instance when the camera is closer than begin or farther than end (0 disables either check).
  const shown=(m,d)=>(m.begin===0||d>=m.begin)&&(m.end===0||d<=m.end);
  const [,d1,d2]=expected.map(l=>l.begin);
  for(const [d,level] of [[d1*.5,0],[d1-.01,0],[d1+.01,1],[d2-.01,1],[d2+.01,2],[d2*4,2]]){
   const visible=out.groups.map(g=>g.meshes.filter(m=>shown(m,d)).length);
   assert.deepEqual(visible,out.groups.map((g,i)=>i===level?g.meshes.length:0),'at '+d+' m');
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});
