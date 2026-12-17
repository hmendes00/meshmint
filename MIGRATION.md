# Migration notes

One entry per release: changed report fields, error codes, CLI exit codes and
output bytes. Additive fields are listed so that consumers who compare whole
reports know what to expect.

## Unreleased

### Output bytes
- Every GLB's `asset.generator` is now `MeshMint <version>` (was the fixed
  string `MeshMint 0.10`). Geometry, materials and animation bytes are
  unchanged; byte-for-byte hashes of GLBs change once because of the JSON
  chunk. `VERSION` is exported from the package entry.

### Mesh parts
- Authored `mesh` parts accept `surface: "closed" | "open"` (default
  `closed`). Recipes without it build byte-identical GLBs and reports.
- Open meshes need 3 vertices and 1 face at least. New error codes:
  `MESH_SURFACE` (unknown value), `OPEN_WINDING` (a shared edge runs the same
  way in both faces), `OPEN_EDGE` (an edge joins more than two faces),
  `OPEN_OPERAND` (open mesh as a `solid` operand), `OPEN_RECESS` (negative
  `extrude` on an open mesh).
- Reports of open parts gain `parts[].topology.surface: "open"` and
  `parts[].topology.boundaryEdges`, and the report gains `openParts`. Closed
  parts and reports without open parts are unchanged. The `faces` command
  prints `surface` and `boundaryEdges` for open parts.
- GLB meshes built from open parts carry `extras.meshmint.surface: "open"`,
  also after `lod`, `unwrap`, `bake` and `batch`. `batch` merges open meshes
  only with other open meshes.
- The `GEOMETRY` error for a closed mesh with a one-face edge now ends with a
  hint to set `surface: "open"`. Code and path are unchanged.
- The SVG preview draws the back of open meshes whose material is
  `doubleSided`.

### hero-sculpt
- A level whose grid exceeds `maxFieldEvaluations` is now skipped
  (`tries[].skipped: "work-limit"`, with `fieldEvaluations`) and the next
  level is tried. Before, the build failed with `SCULPT_WORK` at the first
  such level. `SCULPT_WORK` is now raised only when every level is over the
  limit, and it names the last level.
- New report fields: `brushes` (per-brush `affectedSamples`,
  `flippedSamples`, `status: "visible" | "no-effect"`), `warnings`
  (`SCULPT_NO_EFFECT`), `ok`, `checked`, `unchecked`. The CLI prints each
  warning as a JSON line on stderr.

### mesh-clearance
- Zones gain `windingNumber` and `enclosed`. A zone that no triangle touches
  but whose center is inside the exported surface is `enclosed: true` and
  makes `ok` false (CLI exit 1). Before, it passed.
- Triangles of meshes flagged `extras.meshmint.surface: "open"` count as
  hits but not toward `windingNumber`. When there are any, results gain
  `openTriangles` and an `open-surface-containment` entry in `unchecked`.

### revision-check
- Results gain `ok` (equal to `pass`), `checked`, `unchecked` and
  `warnings`. `pass` and `issues` are unchanged.

- Contracts accept `profile` (`art-only`, `materials-only`,
  `animation-only`) and `geometry: true`, which compares world-space mesh
  positions and topology per node path. New issue codes:
  `GEOMETRY_CHANGED`, `GEOMETRY_REMOVED`, `GEOMETRY_ADDED`. Contracts without
  these keys behave as before.

### Export
- `build`/`buildAsync` accept `instancing: 'off' | 'auto'` (default `off`,
  output unchanged). `auto` merges sibling leaf nodes that draw the same mesh
  into one node with `EXT_mesh_gpu_instancing` in `extensionsRequired`;
  `report.instancing` gives groups, instanced nodes and draw calls saved. CLI:
  `--instancing` on the build command.
- New `optimize <recipe.json>` command and `planExport()` compare shared,
  instanced and batched exports.
- mesh-clearance, inspectStaticGeometry and revision-check read
  instanced exports (triangles and geometry are expanded per instance).

### lod
- LOD levels accept recipe edits applied before triangle collapse: `drop`
  (part ID patterns), `sides` (radial cap) and `bevel: false`. Levels with
  edits report `semantic` (`dropped`, `resided`, `unbeveled`, `removedParts`,
  `triangles`) and `collapseRatio`, and add `recipe-edit-deviation` to
  `unchecked`. New warning: `LOD_DROP_UNMATCHED`. New error code: `LOD_EDIT`.
  Levels without these keys produce the same GLBs as before.
- The `LOD_TARGET_MISSED` message now counts drawn triangles, each instance
  of a shared mesh included, to match `report.triangles`.

### Shared envelope
- `route-clearance`, `character-silhouette`, `premiumGate`, `buildLODs`,
  `batchMeshes`, `retargetMotion` and `bake` reports gain `ok`, `checked`,
  `unchecked` and `warnings`. Existing fields are unchanged.
- New warning codes: `LOD_TARGET_MISSED`, `LOD_NO_REDUCTION`,
  `BATCH_BYTES_GROWTH`, `BATCH_NO_MERGE`, `ATLAS_MATERIAL_SKIPPED`,
  `RETARGET_CHANNEL_SKIPPED`, `RETARGET_NOTHING_MOVED`,
  `BAKE_SKIPPED_TRIANGLES`.
- The `lod` and `retarget` CLI output now takes `ok` from the report rather
  than always printing `ok: true`. Exit codes are unchanged; `--strict` still
  decides failure for missed LOD targets and bake coverage.
