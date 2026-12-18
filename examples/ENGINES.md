# Engine-ready export: Godot, Unity, Unreal and three.js

`--engine godot|unity|unreal|three` makes an asset import with working
collision and LOD switching, with no fix-up after import. It names collider
nodes the way that engine's importer turns them into collision. On `lod`, it
also writes one multi-LOD file with switch distances where the engine reads
one. Without `--engine`, output is byte-identical to earlier releases.

```sh
node cli.mjs examples/engine-lantern.json lantern-godot --engine godot
node cli.mjs lod examples/engine-lantern.json examples/engine-lantern-lod.json lantern-lods --engine godot
```

`examples/engine-lantern.json` is the starter lantern with a box collider
(`body-collider`) and a socket (`hang-point`). `examples/engine-lantern-lod.json`
asks for two lower levels: 300 and 200 of 444 triangles.

| Engine | Collider node | LODs (`lod --engine`) | Helper | Steps in the engine |
|---|---|---|---|---|
| Godot 4 | `<id>-convcolonly` box mesh | `model.glb` with every level, plus `model.glb.import` and `meshmint_import.gd` | Written next to the GLB | None: copy the output folder into the project (Godot skips its `review/`) |
| Unity 6 (glTFast) | Empty node, `extras.meshmint` box size | `model.glb` with every level | [MeshMintImporter.cs](../engines/unity/Editor/MeshMintImporter.cs), copied once | None after the one-time copy |
| Unreal Engine 5 | `UBX_<RenderMeshName>_NN` box mesh | `lod0.glb`, `lod1.glb`, ... | [Notes](../engines/unreal/README.md) | Import options, and one LOD import per level |
| three.js | Empty node, `userData.meshmint` | `model.glb` with every level | [meshmint-three.mjs](../engines/three/meshmint-three.mjs) | Call `applyMeshMint` after loading |

## What every preset keeps

- **Units, axes and pivot.** MeshMint writes glTF as the glTF 2.0 spec
  defines it: meters, +Y up, the asset's front facing +Z. Godot, glTFast and
  three.js use these units as they are. Unreal's Interchange importer converts
  them to centimeters and +Z up. No preset rescales or rotates geometry.
  Engines place props by their pivot, so a preset warns with `ENGINE_PIVOT`
  when the pivot is not the base center. Set `"ground": true` unless the
  offset is intended. `"ground": true` centers X/Z on the bounds of every
  part, so an accessory on one side (a cart's shafts, a barrel's tap) moves
  the pivot off the body; the build says so with `GROUND_SHIFTED` and the
  distance. `"ground": "y"` lifts the asset to the floor and keeps the
  authored X/Z origin as the pivot (no `ENGINE_PIVOT`; `conventions.pivot` is
  `authored origin, on the floor`).
- **Names.** Part, socket and material names stay as in the recipe. Godot is
  the one exception: it rewrites `. : @ / " %` in node names, so the Godot
  preset does that first and lists each change in `renamed`.
- **Colliders** are MeshMint's box colliders (`{"collider":{"box":[x,y,z]}}`),
  centered on their node. Every build checks them against the exported mesh
  (see [collider coverage](#collider-coverage)).

### Collider coverage

A collider that stops 2 cm short of a lid handle looks right in every view.
So whenever a recipe declares colliders, the build reads the GLB back and
reports, as warnings that never fail the build (also with `--strict`):

| Code | When |
|---|---|
| `COLLIDER_PARTIAL` | A part is partly inside a collider and sticks out of every collider by more than 5 mm. One warning per part, with the distance, the side (`+Y`) and how many vertices. |
| `COLLIDER_UNCOVERED` | Parts no collider reaches at all, in one warning. Often on purpose (a floor slab, a door frame); list them in `allowOutside` if so. |
| `COLLIDER_BELOW_FLOOR` | A collider reaches below the asset's lowest point. |
| `COLLIDER_OVERSIZED` | A collider reaches past the visible asset by more than 10% of its size on that axis. |

Thin accessories that may stick out are a judgement call: name them in the
collider, `{"collider":{"box":[0.76,0.97,0.76],"allowOutside":["tap*","rope-loop"]}}`
(a part or group id; `name*` matches a prefix). The list is kept in the GLB
(`extras.meshmint.allowOutside`), so a later check sees it too. For example,
the brine barrel with `{"box":[0.77,0.95,0.77]}` at `[0,0.475,0]` reports
`Part lid-handle sticks out of every collider by up to 0.02 m (+Y; 48 of 96 vertices)`,
and the engine lantern reports its roof eaves (3 cm).

`node cli.mjs collider-coverage model.glb [options.json]` runs the same check
on any GLB: MeshMint collider markers, or engine-named collision meshes (Godot
`-col`, `-colonly`, `-convcol`, `-convcolonly`; Unreal `UBX_`, `UCX_`, `USP_`,
`UCP_`), each taken as the box around its vertices in its own frame. Options:
`tolerance` (meters, default 0.005), `allow` (part ids) and `oversize`
(default 0.1). As a check it is `ok: false` when anything is reported. The
report lists `colliders`, `floor`, `bodyBounds` and every part that sticks out
(`parts`, with `allowed: true` for allowed ones). Skinned parts are listed
in `unchecked`; only level 0 of a multi-LOD file is checked. The API is
`auditColliderCoverage(glb, options)`; the MCP `check` tool runs it as kind
`collider-coverage`.

### LOD levels and switch distances

The multi-LOD file has one group node per level, named `<asset>_LOD0`,
`<asset>_LOD1`, ... (`Waylight-Beacon_LOD0` for the lantern). Level 0 keeps
the original node names, sockets and colliders. Nodes in later levels end in
`_LOD<n>` and carry no markers, because level 0 already has them. Each group's
`extras.meshmint` is `{kind:"lod", level, begin, end, screenRelativeHeight}`.

`begin` and `end` are camera distances in meters from the asset's bounds
center. By default, level *n* begins where the asset fills 1/2ⁿ of a 60°
vertical view: 1.73 × and 3.46 × its largest dimension for levels 1 and 2. The
last level never hides (`end: null`). To set your own distances, give every
level a `distance`:

```json
{"levels":[
  {"ratio":0.7,"maxError":0.01,"sides":6,"drop":["rib-1","rib-3","rib-5","rib-7","front-mask"],"distance":6},
  {"ratio":0.45,"maxError":0.02,"sides":4,"drop":["rib-1","rib-3","rib-5","rib-7","front-mask","finial"],"distance":15}
]}
```

Distances must increase. Without `--engine`, `distance` has no effect and
gives the warning `LOD_DISTANCE_UNUSED`. `screenRelativeHeight` is the Unity
LODGroup value at which that level ends, for a 60° field of view.

### What the report says

`build` and `lod` add `engine` to the envelope: `import` (the file to import),
`conventions`, `colliders` (each with the node name and what the engine
makes of it), `lods`, `renamed`, `helpers` and `files`. `checked` gains
`engine-collider-naming`, plus `godot-name-suffixes` and `engine-lod-ranges`
where they apply. `unchecked` always names the in-engine result
(`godot-import`, `unity-import`, `unreal-import` or `three-runtime`). MeshMint
does not run the engine, so use the checks below. The API takes the same
`engine` option: `buildAsync(recipe, {engine})` returns `asset.engine` with
`report` and `files(glbName)`, and `buildLODs(recipe, {levels, engine})`
adds `engine` and, except for Unreal, `combined` (`glb`, `files(glbName)`).
The MCP `build` and `lod` tools take `engine` too; with `lod`, `out` must be
a directory.

With `--engine`, the `lod` output directory holds only what the engine
imports: `model.glb` and the files the engine reads next to it (Unreal:
`lod0.glb`, `lod1.glb`, ...). Review files go to `review/`: the per-level
GLBs (except Unreal's), `lodN.svg` and `lod-report.json`, whose `file` fields
are relative to the output directory (`review/lod1.glb`). Godot would import
every GLB in the project as a scene, so `review/` holds a `.gdignore` and
Godot skips it. For Unity and three.js, copy everything except `review/`.

## Godot 4

Checked against Godot 4.8 (4.8.stable.official.6b1d9928d) and its
documentation.

**Collision.** Godot's scene importer reads node-name suffixes. `-colonly` on
a mesh replaces it with a StaticBody3D and a trimesh
(ConcavePolygonShape3D), which Godot only allows on static bodies.
`-convcolonly` gives a ConvexPolygonShape3D instead. MeshMint writes each box
collider as an 8-vertex box mesh named `<id>-convcolonly`. Godot 4.8 imports
it as a StaticBody3D named `<id>` with an 8-point convex shape at the
collider's place. Godot's convex step moved two faces of the lantern's box by
0.07 mm. A box primitive (BoxShape3D) is only reachable through per-node
import options that size it by hand, so MeshMint uses the convex box.

Godot reads these endings, after `-`, `$` or `_`, in any case, and with
trailing digits: `col`, `convcol`, `colonly`, `convcolonly`, `rigid`,
`vehicle`, `wheel`, `navmesh`, `occ`, `occonly`, `noimp`. So a part named
`pillar-col` or `door_col2` would turn into collision. The Godot preset
reports such parts with `ENGINE_GODOT_SUFFIX`. Rename them.

**LODs.** Godot generates mesh LODs on import by itself. It has no import
convention for authored LODs, but every mesh instance has a visibility range
(`visibility_range_begin` and `visibility_range_end`, where 0 turns off that
end). `lod --engine godot` writes three files that work together:

- `model.glb`: every level, as above.
- `model.glb.import`: Godot's import settings for the GLB. They set each mesh
  node's visibility range per level (`_subresources`, the same entries the
  Advanced Import Settings dialog writes). They turn off Godot's own LOD
  generation (`meshes/generate_lods=false`) and name the post-import script
  (`import_script/path`). Godot fills in every other option with its defaults
  and adds a `uid` on first import.
- `meshmint_import.gd` ([source](../engines/godot/meshmint_import.gd)): a
  post-import script. Godot measures a visibility range from each instance's
  own bounding-box center, so without this script the struts of a level would
  switch at different distances from the base. The script gives every mesh in
  a level the whole asset's box (`custom_aabb`), so the level switches as one
  unit at the reported distances. A relative `import_script/path` is resolved
  next to the GLB, so the script needs no fixed place in the project.

Copy the three files into the project, together, in any folder. On import
you get a scene with one Node3D per level, the StaticBody3D and the socket
node. There are no manual steps.

Notes:
- `build --engine godot` (no LODs) needs no extra files: only the collider
  names change.
- Hard switches. Visibility ranges use no margin and no fade. To fade, set
  Fade Mode and margins in the Import dock: the `.import` file holds them.
- The larger `custom_aabb` makes frustum culling slightly more conservative
  for parts of the asset.
- Replacing an asset: copying a new `model.glb.import` over the old one drops
  the `uid` Godot added, and Godot assigns a new one. Scenes that use the
  asset still find it by path.

**Verified automatically** (`test/engines-godot.test.mjs`, opt-in): the test
builds the lantern with `lod --engine godot` into a fresh project, runs
`godot --headless --path <project> --import`, then a GDScript reads the
imported scene. It checks the level and node names, the material names, that
Godot generated no LODs of its own, the StaticBody3D with an 8-point convex
shape at the collider's bounds (within 0.1 mm), the socket position, each
mesh's visibility range against the reported distances, and that every mesh
in a level is measured from the same center. It then applies Godot's
visibility-range rule to the imported values at distances on both sides of
each switch, and requires exactly one whole level to be visible. Run it with:

```sh
MESHMINT_GODOT=/path/to/Godot_v4.8-stable_linux.x86_64 node --test test/engines-godot.test.mjs
```

Without `MESHMINT_GODOT` the test is skipped and says so. Headless Godot uses
a dummy renderer, so the test checks the imported values and Godot's
documented rule rather than pixels on screen.

**Manual check in the editor:** open the project and the imported
`model.glb`. In the 3D view, zoom out from the lantern: the ribs thin to four,
then the finial goes, at the distances in `review/lod-report.json`. With Debug >
Visible Collision Shapes on, run a scene with the lantern and a falling
RigidBody3D: it lands on the lantern's box.

## Unity

Targets Unity 6 with glTFast 6.20 as the `.glb` importer. UnityGLTF also
works, because the script reads only the GLB and object names.

Unity's model importer builds a LODGroup from meshes named `_LOD0`, `_LOD1`,
... in FBX files. glTFast does not document that convention, nor MSFT_lod,
and Unity has no naming convention for colliders. So Unity needs a small
editor script: [MeshMintImporter.cs](../engines/unity/Editor/MeshMintImporter.cs).
Copy it once into any `Editor` folder of the project. When a MeshMint `.glb`
is imported, it reads the GLB's own JSON (glTFast does not expose glTF
extras on the imported objects) and saves `<name>_MeshMint.prefab` next to
it. That is a prefab variant of the imported model with:

- a BoxCollider on each collider node (static, as there is no Rigidbody), and
- a LODGroup on the root, built from the `_LOD<n>` groups, with
  `screenRelativeHeight` as each level's transition height. Unity's height
  depends on the camera's field of view and the quality LOD bias. MeshMint's
  values assume 60°, Unity's default camera.

Use `build --engine unity` or `lod --engine unity`: the GLB is the same as a
plain export, and the report lists what the script will add. Re-importing
the GLB rebuilds the prefab, so put your own changes in a variant of it.

**Not verified by MeshMint** (no Unity in the test environment). Manual
check: copy the script into `Assets/Editor/` and the `lod --engine unity`
output's `model.glb` into `Assets/`. Wait for `model_MeshMint.prefab`, then
open it. The root has a LODGroup with three levels at 50%, 25% and 0%.
`body-collider` has a BoxCollider of 0.7 × 1.34 × 0.7. Drag it into a scene
and move the camera away: the level indicator in the LODGroup inspector
changes at the reported distances.

## Unreal Engine 5

Targets Unreal Engine 5.8–5.9 with the Interchange glTF importer. See
[the Unreal notes](../engines/unreal/README.md).

- **Collision.** Unreal reads `UBX_[RenderMeshName]_##` as simple box
  collision (`UCX_` convex, `USP_` sphere, `UCP_` capsule) for the render
  mesh of that name. The box must stay a rectangular box. MeshMint writes
  each box collider as an 8-vertex box named `UBX_<first mesh>_00`, `_01`,
  ..., which is `UBX_pedestal_00` for the lantern. Keep **Import Collision
  According to Mesh Name** on and turn on **Combine Static Meshes**, so the
  parts become one static mesh. Import with the Content Browser: a
  5.8 bug report says this collision is dropped with **Import Into Level**.
- **Units and axes.** Do not scale the file. Interchange converts glTF
  meters and +Y up.
- **LODs.** Interchange imports LODs from LOD groups in the source file, and
  glTF has none. `lod --engine unreal` writes `lod0.glb`, `lod1.glb`, ...
  with the same collider naming. Import `lod0.glb`, then in the Static Mesh
  editor's Details panel use **LOD Import > Import LOD Level 1** with
  `lod1.glb`, and so on.

**Not verified by MeshMint** (no Unreal in the test environment). Manual
check: import the `lod --engine unreal` output's `lod0.glb` with the settings
above. Open the static mesh and turn on **Show > Simple Collision**: one box
wraps the lantern, and the bounds read about 76 × 76 × 130 cm. Import LOD
levels 1 and 2 and check **LODs** in the Details panel shows three.

## three.js

three.js has no import step to configure. GLTFLoader copies glTF extras into
`userData`, so the markers arrive as `userData.meshmint`.
[meshmint-three.mjs](../engines/three/meshmint-three.mjs) has no dependency;
pass it your `THREE`:

```js
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {applyMeshMint} from './meshmint/engines/three/meshmint-three.mjs';

const gltf = await new GLTFLoader().loadAsync('lantern-lods/model.glb');
const {lods, colliders, sockets} = applyMeshMint(THREE, gltf.scene);
scene.add(gltf.scene);
// colliders: [{object, shape: 'box', size}] for your physics library.
```

The `_LOD<n>` groups become one `THREE.LOD`, placed at the asset's bounds
center, with each level added at its `begin` distance. The renderer switches
levels on each draw. **Verified automatically** in `test/engines.test.mjs`
with three 0.187's GLTFLoader: the LOD switches level just before and after
each reported distance, and the collider and socket come back with their
sizes and tags.

## Sources

Engine conventions change between versions. These are the pages and versions
this preset was checked against, in December 2026:

- glTF 2.0 units and axes: <https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#coordinate-system-and-units>
- Godot 4.8, node-name suffixes: <https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/importing_3d_scenes/node_type_customization.html>
- Godot 4.8, import configuration and import scripts: <https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/importing_3d_scenes/import_configuration.html>
- Godot 4.8, advanced import settings: <https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/importing_3d_scenes/advanced_import_settings.html>
- Godot 4.8, visibility ranges: <https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html>
- Godot 4.8, GeometryInstance3D (`custom_aabb`, ranges): <https://docs.godotengine.org/en/stable/classes/class_geometryinstance3d.html>
- Godot download (4.8 stable, Linux x86_64): <https://godotengine.org/download/linux/>
- Unity 6, importing LOD meshes (`_LOD0`, FBX): <https://docs.unity3d.com/Manual/importing-lod-meshes.html>
- glTFast 6.20 features (extras, no MSFT_lod): <https://docs.unity3d.com/Packages/com.unity.cloud.gltfast@6.20/manual/features.html>
- glTFast editor import (ScriptedImporter): <https://docs.unity3d.com/Packages/com.unity.cloud.gltfast@6.2/manual/ImportEditor.html>
- Unreal Engine 5.9, Interchange import reference (`UBX_`, `UCX_`, `USP_`, `UCP_`, Import Lods): <https://dev.epicgames.com/documentation/en-us/unreal-engine/interchange-import-reference-in-unreal-engine>
- Unreal Engine 5.9, FBX static mesh pipeline (`UBX_[RenderMeshName]_##` rules): <https://dev.epicgames.com/documentation/en-us/unreal-engine/fbx-static-mesh-pipeline-in-unreal-engine>
- Unreal Engine 5.9, importing glTF: <https://dev.epicgames.com/documentation/en-us/unreal-engine/importing-gltf-files-into-unreal-engine>
- Unreal Engine 5.9, creating and using LODs (LOD Import menu): <https://dev.epicgames.com/documentation/en-us/unreal-engine/creating-and-using-lods-in-unreal-engine>
- Unreal 5.8 report, glb collision lost with Import Into Level: <https://forums.unrealengine.com/t/collisions-not-imported-with-glb-gltf-using-import-into-level/2747472>
- three.js `LOD`: <https://threejs.org/docs/#api/en/objects/LOD>
