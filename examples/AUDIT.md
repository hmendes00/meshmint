# Audit any game asset

A GLB can load, render and still be wrong: exported in centimeters,
floating 10 cm above the floor, one triangle over budget, an LOD with more
triangles than the level before it, a collider that stops short of the lid,
skin weights that do not add up to 1. None of these errors fail an import.
`audit` checks for them in any GLB, from Blender, an artist, a plain script or
MeshMint, with no recipe:

```sh
npx meshmint audit chair.glb                       # or: node cli.mjs audit chair.glb
npx meshmint audit chair.glb --profile mobile --engine godot --height 0.8..1.1
npx meshmint audit-diff chair-approved.glb chair.glb --allow node:Backrest
npx meshmint audit-sprites sheet.png sheet.json
```

Each command prints one JSON report on stdout and each finding as a JSON
line on stderr. Its last stderr line is a plain summary, also in the
report as `coverage`:

```text
No problems found in the checks run. Not verified: engine-import, visual-quality, task-requirements, thresholds (see unchecked). A clean audit is not proof the asset is right: also check the task's own requirements.
```

It exits 1 when any finding is an error. A typical prop takes
well under a second. The API is `auditGlb(glb, options)`,
`diffGlb(before, after, options)` and `auditSpriteSheet({width, height, rgba}, manifest, options)`.
The MCP `audit` tool runs all three.

## Use it after every edit

Whatever tool changed the asset, run `audit` on the result. When you edited an
approved asset, also run `audit-diff` against the approved file and declare
what you meant to change. Your edit script can say "done" while the file is
wrong. The audit is the second opinion. Read every warning. Fix it, or decide
it is intended and say why.

**A clean audit is not proof that the asset is right.** It finds known kinds
of silent error, at stated tolerances. It does not know what the task asked
for: a mailbox of the right size with the wrong parts, a jug whose handle
was moved, or a recolour in the wrong colour all pass. Every report lists
what it did not verify in `unchecked` (always at least `visual-quality` and
`task-requirements`). After the audit, check each requirement of the task
yourself, and look at the asset (`preview`).

## The report

```json
{"ok": false, "checked": ["validity","scale","grounding","pivot","budget:desktop", ...],
 "unchecked": [{"area":"colliders","reason":"The file has no collider.","enable":"Pass expectCollider ..."}],
 "warnings": [{"code":"SCALE_TOO_LARGE","severity":"warning","path":"$bounds",
   "message":"The asset is 25.185 x 79.029 x 154.72 m. ...","fix":"Apply scale ...","value":154.72,"limit":50}],
 "info": [...], "counts": {"errors":0,"warnings":2,"info":1},
 "stats": {"generator":"...","triangles":576,"drawCalls":1,"materials":1,"textures":1,"bounds":{...}, ...},
 "budget": {"profile":"desktop","explicit":false,"limits":{...}}, "lods": [...], "textures": [...]}
```

- `warnings` holds error- and warning-level findings, errors first. `info`
  holds notes that need no action. Every finding has a stable `code`,
  `severity`, `path`, `message` and a concrete `fix`. Where it applies, it
  also has `where` (node, mesh, material, image, level), the measured
  `value` and the `limit`.
- `ok` is false when any finding is an error. `--strict` turns warnings
  into errors.
- A pass covers only what `checked` lists. `unchecked` says what was not
  verified, why, and how to enable or check it yourself: areas that were
  skipped, what no audit judges (`visual-quality`, `task-requirements`),
  and the tolerances heuristic checks use (`thresholds`, `lod-detail`,
  `silhouette-detail`, `skin-deformation`).
- `coverage` is the one-line summary the CLI prints last on stderr.

That example is the fox from the Khronos glTF samples. It was exported in
centimeters and has no normals. The audit reports `SCALE_TOO_LARGE`,
`NORMALS_MISSING` and, as info, `SKIN_UNUSED_JOINTS`.

## Checks and codes

Errors are always wrong or break your stated expectations. Warnings are
almost always wrong for a game asset; decide, then fix or note why not.

### Validity

| Code | Severity | When |
|---|---|---|
| `GLB_INVALID`, `NO_SCENE`, `GLTF_VERSION` | error | Not readable as glTF 2.0, or no scene to import |
| `ACCESSOR_OUT_OF_BOUNDS`, `BUFFER_VIEW_OUT_OF_BOUNDS`, `BUFFER_SHORT` | error | Data runs past its buffer |
| `ACCESSOR_NOT_FINITE` | error | NaN or infinite values (positions, normals, weights, keys, ...) |
| `INDEX_OUT_OF_RANGE` | error | An index points past the vertices |
| `MISSING_REFERENCE`, `NODE_HIERARCHY`, `NODE_TRANSFORM`, `ATTRIBUTE_COUNT_MISMATCH`, `ACCESSOR_INVALID`, `PRIMITIVE_NO_POSITION`, `PRIMITIVE_MODE` | error | Broken references, cycles, non-finite transforms, malformed primitives |
| `EMPTY_SCENE` | error | The active scene draws no triangles |
| `GLB_LENGTH`, `ACCESSOR_MINMAX`, `INDICES_NOT_TRIANGLES` | warning | Header length, POSITION min/max missing or wrong (engines cull by them), stray indices |
| `NORMALS_MISSING`, `NORMALS_INVALID` | warning | No normals (engines compute flat ones) or non-unit normals. Collision-only meshes (Godot `-colonly`, Unreal `UCX_`, ...) are not drawn and are skipped |
| `NORMALS_FLIPPED` | warning | At least 10% of a mesh's area (a) has stored normals pointing against its triangle winding (lit from behind), or (b) is a closed surface wound inside out (engines cull the outside; skipped for double-sided materials) |
| `DEGENERATE_TRIANGLES` | warning above 1% of a mesh, else info | Zero-area triangles |
| `UNUSED_DATA`, `EXTRA_SCENES` | info | Meshes, materials, textures, images or nodes nothing uses; scenes after the active one |

### Scale and orientation

| Code | Severity | Default |
|---|---|---|
| `SCALE_TOO_LARGE` / `SCALE_TOO_SMALL` | warning | Largest dimension over 50 m (likely centimeters) or under 0.02 m (likely a 0.01 scale). `--scale-range MIN..MAX` for terrain or tiny pickups |
| `ROOT_SCALE` | info | A root node scaled by exactly 0.01 or 100 |
| `SIZE_MISMATCH` | error | `--expect-size X,Y,Z` (0 skips an axis) off by more than `--size-tolerance` (default 0.1, relative) |
| `HEIGHT_OUT_OF_RANGE` | error | `--height MIN..MAX` (or `--height 1.8` for ±10%) |
| `AXIS_SWAPPED` | error | The expected size or height only fits with the axes swapped: exported Z-up or lying on its side |

glTF is always meters and +Y up. Godot, Unity (glTFast) and three.js import
it as it is, and Unreal converts it to centimeters and +Z up itself. So a file
that is too large by 100 is too large in every engine.

### Grounding and pivot

| Code | Severity | Default |
|---|---|---|
| `FLOATING` / `SUNK` | warning | Lowest point more than max(0.005 m, 1% of the height) above or below y=0. `--ground none` for things that hang or are held; `--ground-tolerance M` |
| `PIVOT_OUTSIDE_FOOTPRINT` | warning | The origin is outside the asset's X/Z footprint (plus 2%). Engines place, rotate and snap by the origin |
| `PIVOT_AT_EDGE` | warning | The origin is inside the footprint but within 5% of its size (at least 5 mm) of an X or Z edge, or at a corner: the mark of an exporter that put it on a bounding-box corner. Doors, lids and wall props with a deliberate hinge or back-edge pivot: `--pivot any` |
| `PIVOT_OFF_CENTER` | warning | With `--pivot center`: more than 5% of the footprint from its center. `--pivot any` skips the check |

### Budgets

Counted on what is drawn at LOD0. Collision meshes are not counted:
Godot `-colonly`/`-convcolonly` and Unreal `UCX_`/`UBX_`/`USP_`/`UCP_`. Godot
`-col` meshes are counted, because Godot still draws them. Draw calls are mesh
primitives; a GPU-instanced node counts once.

| Limit | `mobile` | `desktop` (default) | Flag | Code |
|---|---|---|---|---|
| Triangles | 10,000 | 100,000 | `--max-triangles` | `BUDGET_TRIANGLES` |
| Draw calls | 8 | 32 | `--max-draw-calls` | `BUDGET_DRAW_CALLS` |
| Materials | 4 | 16 | `--max-materials` | `BUDGET_MATERIALS` |
| Texture images | 8 | 32 | `--max-textures` | `BUDGET_TEXTURES` |
| Texture side (px) | 1024 | 4096 | `--max-texture-size` | `TEXTURE_TOO_LARGE` |
| Joints per skin | 64 | 256 | `--max-joints` | `BUDGET_JOINTS` |
| Bones per vertex | 4 | 8 | `--max-influences` | `BUDGET_INFLUENCES` |
| Non-power-of-two texture | warning | info | | `TEXTURE_NOT_POWER_OF_TWO` |

The profiles are conservative starting points for one prop or character,
not engine limits. A mobile prop shares the frame with dozens of others.
Desktop numbers suit a hero asset. With no `--profile`, the desktop profile
reports overruns as warnings. With `--profile` or any `--max-*` flag, overruns
are errors: you stated the limit. Texture sizes are read from PNG, JPEG,
WebP and KTX2 headers.

### Colliders

Run when the file has colliders: MeshMint collider markers, Godot `-col`,
`-colonly`, `-convcol`, `-convcolonly`, Unreal `UBX_`, `UCX_`, `USP_`,
`UCP_`. This is the same check as `collider-coverage`. The codes are
`COLLIDER_PARTIAL`, `COLLIDER_UNCOVERED`, `COLLIDER_BELOW_FLOOR` and
`COLLIDER_OVERSIZED` (all warnings; see [ENGINES.md](ENGINES.md#collider-coverage)),
with `--collider-tolerance` (default 0.005 m) and `--collider-allow part,...`.
`--expect-collider` makes a file without one fail with `COLLIDER_MISSING`.

### LODs

LOD chains are detected from:

- MeshMint's `extras.meshmint` LOD groups (`meshmint lod`).
- Node names ending `_LOD0`, `_LOD1`, ... (or starting `LOD0_`).
- `MSFT_lod`.
- Separate files, LOD1 first: `meshmint audit lod0.glb lod1.glb lod2.glb`
  (Unreal's per-level files).

| Code | Severity | When |
|---|---|---|
| `LOD_TRIANGLES_NOT_DECREASING` | error | A level has as many triangles as the level before it, or more |
| `LOD_SILHOUETTE` | warning | A level's outline overlaps LOD0's by less than `--lod-min-iou` (default 0.85) from one of 8 yaws, 15° up. LOD*n* is compared at 96/2^(n-1) px, about its size on screen when it switches in. `--no-silhouettes` skips |
| `LOD_PART_LOST` | warning when what went is at least 2% of LOD0's outline from one side, else info | A part of LOD0 is gone from a level, even when the overall overlap passes: at least 6 px and half of a part's own outline (a node; a material when LOD0 is one node) are more than 1 px from the level's outline, one such region is over 5% of the outline, or a part has no namesake in the level (when the levels name their parts alike; dropping some copies of a repeated part, such as `rib-1` and `rib-3` of `rib-0`..`rib-7`, does not count) |
| `LOD_RANGES_NOT_INCREASING` | error | Switch distances (MeshMint) or `MSFT_screencoverage` out of order |
| `LOD_RANGES_GAP` | warning | A level ends where the next does not begin |
| `LOD_GAP` | warning | A level number is missing |
| `LOD_FILE_INVALID` | error | A level file cannot be read |

`lods` in the report lists each level's triangles, IoU and worst view.

### Engine import (`--engine godot|unity|unreal|three`)

| Code | Severity | When |
|---|---|---|
| `ENGINE_COLLIDER_UNREAD` | warning | Collision meshes named for another engine: this one imports them as visible meshes |
| `ENGINE_LOD_UNREAD` | warning | `_LODn` or `MSFT_lod` levels this engine's glTF importer does not switch, so it draws every level at once (or imports them as separate meshes) |
| `ENGINE_COLLIDER_NAME` | warning | Unreal: `UCX_<Name>_NN` where no render mesh is called `<Name>` |
| `ENGINE_NAME_CHANGED` | warning | Godot: `. : @ / " %` in node names, which Godot rewrites |
| `ENGINE_GODOT_SUFFIX` | warning | Godot: names ending `-rigid`, `-navmesh`, `-noimp`, ... which Godot treats as import instructions |
| `ENGINE_COLLIDER_EMPTY` | warning | Godot: a collision suffix on a node without a mesh |
| `ENGINE_HINT_NOT_RECOGNISED` | warning | A drawn mesh whose name looks like a collider but that the engine will import as a visible mesh. Godot: `collision`, `collider`, `col-only`, `colonly` without a separator or with text after it (Godot reads `-colonly`, `-convcolonly`, `-col`, `-convcol`, also with `_` or `$`, in any case, with trailing digits ignored). Unreal: `UCX-`, `UCX` with no separator, or lower case `ucx_` (and the same for `UBX`, `USP`, `UCP`) |
| `ENGINE_DUPLICATE_NAMES` | warning | Node names used twice |
| `ENGINE_UNREAL_SKINNED` | warning | Unreal: `UCX_` collision on a skinned asset (use a Physics Asset) |
| `ENGINE_EXTENSION_UNSUPPORTED` | error | Godot: Draco-compressed geometry is required |
| `ENGINE_LOD_HELPER`, `ENGINE_COLLIDER_HELPER` | info | MeshMint LODs or collider markers that need the helper files in [ENGINES.md](ENGINES.md) |

The engine itself is not run, so `engine-import` is always in `unchecked`.

### Skins and animation

| Code | Severity | When |
|---|---|---|
| `SKIN_WEIGHTS_NOT_NORMALIZED` | error | Vertex weights that do not sum to 1 (±0.01); the worst sum is given |
| `SKIN_WEIGHTS_ZERO` | error | Skinned vertices with no weight |
| `SKIN_JOINT_OUT_OF_RANGE`, `SKIN_JOINT_MISSING`, `SKIN_ATTRIBUTES_MISSING` | error | Joint indices past the skin, joints outside the scene, no JOINTS_0/WEIGHTS_0 |
| `ANIMATION_TIMES`, `ANIMATION_SAMPLER_MISMATCH`, `ANIMATION_TARGET_MISSING` | error | Keys out of order, value count mismatch, a target that is not in the scene |
| `ANIMATION_UNNAMED`, `ANIMATION_DUPLICATE_NAME` | warning | Clips that code cannot find by name |
| `ANIMATION_ZERO_LENGTH` | warning | A clip whose keys are all at one time |
| `SKIN_ROOT_BOUND` | warning | At least 3 connected vertices weighted 100% to the skin's root joint, surrounded by vertices with no weight on it, and more than twice as far from it as from a joint around them: weights filled with a default joint instead of the nearest bone. The patch stays behind when the skeleton moves |
| `SKIN_WEIGHT_ISLAND` | warning | The same for a joint other than the root |
| `SKIN_UNUSED_JOINTS` | info | Joints that deform no vertex |

Skinned meshes are read in their bind pose with glTF skinning (joint world ×
inverse bind matrix). How the mesh deforms when clips play is not checked
(`skin-deformation` in `unchecked`).

Files with Draco or meshopt compression are read for counts only. Their
geometry checks are listed in `unchecked`; audit the export before
compression. A `.gltf` is read with its `.bin` and images from the same
folder. Collider coverage needs a `.glb`.

## Diff: what changed, and was it meant to?

```sh
npx meshmint audit-diff approved.glb revised.glb --allow node:Lid --allow materials
```

Nodes are matched by name, or by path when a name is used twice. The diff
reports:

| Change | Category |
|---|---|
| `NODE_ADDED`, `NODE_REMOVED`, `NODE_RENAMED` (same mesh and place, new name), `NODE_PARENT_CHANGED` | `nodes` |
| `NODE_MOVED` (world transform, with bounds before and after; sockets are nodes too) | `transforms` |
| `NODE_BOUNDS_CHANGED`, `NODE_GEOMETRY_CHANGED` (same bounds and count, other vertices) | `geometry` |
| `NODE_TRIANGLES_CHANGED` | `triangles` |
| `NODE_MATERIAL_CHANGED`, `MATERIAL_ADDED`, `MATERIAL_REMOVED`, `MATERIAL_CHANGED` (base color as hex, factors, alpha mode, texture images) | `materials` |
| `NODE_EXTRAS_CHANGED` (sockets, collider markers, custom data) | `extras` |
| `ANIMATION_ADDED`, `ANIMATION_REMOVED`, `ANIMATION_CHANGED` (duration, channels, keys) | `animations` |
| `SKIN_CHANGED` | `skins` |
| `SILHOUETTE_CHANGED` (front, side, top and iso masks at 128 px; IoU below 0.995) | `silhouette` |

Changes covered by `--allow` pass without being judged, and the diff does
not audit the revised file: `unchecked` lists `allowed-changes` and
`asset-checks`, and `silhouette-detail` gives the size of one pixel.

Every change not covered by `--allow` is an `UNEXPECTED_CHANGE` error. Its
`fix` names the allow token that would cover it. Allow tokens:

- `all`, or a category from the table.
- `node:<name>`: the node and everything under it. `*` matches any
  characters, as in `node:Door*`.
- `material:<name>` and `animation:<name>`.
- A change code, such as `NODE_TRIANGLES_CHANGED`.

`triangles` also covers `NODE_GEOMETRY_CHANGED`, so a decimation that keeps
the bounds passes with `--allow triangles`. `geometry` also covers
`SILHOUETTE_CHANGED`. Nodes allowed by name are left out of the silhouette
comparison. A moved lid then does not hide an unintended change to the
body's outline.

`--tolerance M` (default 0.0005 m) sets how far bounds and translations may
move. `--min-iou` sets the silhouette threshold. The report also has
`summary` (triangles, nodes, materials, animations and bounds, before and
after) and `silhouettes` (IoU and changed pixels per view).

For a MeshMint recipe build, `revision-check` additionally checks sockets,
colliders, clips and budgets against a contract. `audit-diff` needs nothing
but the two files.

## Sprite sheets

```sh
npx meshmint audit-sprites sheet.png sprite-sheet.json [--clip walk] [--alpha 8] [--ground-tolerance 2]
```

Manifests:

- MeshMint `meshmint.sprite-directions.v1`.
- MeshMint `meshmint.sprite.v1` (one sheet per clip: `--clip`, trimmed
  frames supported).
- TexturePacker JSON (hash or array, trimmed frames, normalized pivots).
- A generic `{"frames":[{"rect":[x,y,w,h],"pivot":[x,y]?,"group":"walk"?}],"pivot":[x,y]?}`.

Generic frames without `group` are grouped by name with the trailing number
removed (`walk_03.png` is in group `walk`).

| Code | Severity | When |
|---|---|---|
| `SPRITE_SHEET_SIZE` | error | The PNG is not the size the manifest says |
| `SPRITE_FRAME_OUT_OF_BOUNDS`, `SPRITE_FRAME_OVERLAP` | error | A frame is outside the sheet or shares pixels with another |
| `SPRITE_NO_FRAMES` | error | The manifest lists no frames |
| `SPRITE_FRAME_SIZE_MISMATCH` | warning | Frames of different logical sizes |
| `SPRITE_CLIPPED` | warning | Content touches a frame edge (only edges of the logical frame, for trimmed frames), one warning per group |
| `SPRITE_EMPTY_FRAME` | warning | No pixel at or above the alpha threshold |
| `SPRITE_ALPHA_BOUNDS_STALE` | warning | The manifest's alphaBounds do not match the pixels |
| `SPRITE_PIVOT_OUTSIDE`, `SPRITE_PIVOT_INCONSISTENT` | warning | A pivot outside its frame, or different pivots within one group |
| `SPRITE_GROUND_DRIFT` | warning | Within a group, the lowest visible row moves more than 2 px relative to the pivot (feet bobbing or sliding) |
| `SPRITE_ABOVE_PIVOT` | warning | Every frame of a group ends above the pivot row, so the sprite floats |

`groups` in the report lists each group's frame count, ground row range
(relative to the pivot) and empty frames. What the frames show (pose, art,
direction order, timing) is not judged: `frame-content` in `unchecked`.

## Not checked

The audit does not judge art quality, texture content (seams, color
spaces, baked lighting), UV layout, overlapping faces, or whether the asset
looks like what was asked for. It checks only the expectations you pass as
options, not the rest of the task (part names, materials and colours, exact
placement, collider shapes). Every report says so in `unchecked`. Use
`preview`, look at the result, and check the task's requirements yourself.
