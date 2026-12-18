# MeshMint assets in Unreal Engine 5

MeshMint ships no Unreal plugin. `--engine unreal` names the files so that
Unreal's own Interchange glTF import does the work. The full guide, with
sources and a manual check, is in [the engine guide](../../examples/ENGINES.md#unreal-engine-5).

- **Collision.** Each MeshMint box collider is written as an 8-vertex box mesh
  named `UBX_<RenderMeshName>_00`, `_01`, …, which Unreal reads as simple box
  collision on the static mesh with that name. Import with the Content Browser
  (**+Add > Import**, or drag and drop). Unreal 5.8 is reported to drop this
  collision with **File > Import Into Level**.
- **Import settings.** Turn on **Combine Static Meshes** so the parts become
  one static mesh, and keep **Import Collision According to Mesh Name** on.
- **Units and axes.** MeshMint writes glTF meters with +Y up. Interchange
  converts to centimeters and +Z up; do not scale the file yourself. A
  1.3 m prop should show about 130 cm in the Static Mesh editor.
- **LODs.** glTF has no LOD groups that Interchange reads, so `lod --engine
  unreal` writes one file per level. Import `lod0.glb`, then in the Static
  Mesh editor use **LOD Import > Import LOD Level 1** with `lod1.glb`, and so
  on. Set each level's screen size from the distances in `lod-report.json`.
