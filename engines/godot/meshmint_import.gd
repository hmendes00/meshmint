@tool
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
	var lod := RegEx.create_from_string("_LOD\\d+$")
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
