# Migration notes

One entry per release: changed report fields, error codes, CLI exit codes and
output bytes. Additive fields are listed so that consumers who compare whole
reports know what to expect.

## Unreleased

The audit closes blind spots found by the checker benchmark and says what it
did not verify. Existing codes keep their meaning; GLB bytes are unchanged.

- New audit codes (warnings unless noted): `LOD_PART_LOST` (a level loses a
  part of LOD0 while the overall silhouette still passes; info when under 2%
  of the outline), `PIVOT_AT_EDGE` (origin on a footprint edge or corner;
  `--pivot any` for hinges), `NORMALS_FLIPPED` (normals against the
  winding, or a closed mesh wound inside out), `ENGINE_HINT_NOT_RECOGNISED`
  (collider-like names Godot or Unreal import as visible meshes),
  `SKIN_ROOT_BOUND` and `SKIN_WEIGHT_ISLAND` (a patch weighted 100% to a far
  joint). Files that passed before can now report these.
- `NORMALS_MISSING` is no longer reported for collision-only meshes.
- Every `auditGlb`, `diffGlb` and `auditSpriteSheet` report has a new
  `coverage` string, and `unchecked` always lists what was not verified
  (`visual-quality`, `task-requirements`, `thresholds`, `lod-detail`,
  `skin-deformation`; diff: `allowed-changes`, `asset-checks`,
  `silhouette-detail`; sprites: `frame-content`, `task-requirements`).
  `checked` gains `lod-parts`. `lods[].lostPixels` is new.
- The `audit`, `audit-diff` and `audit-sprites` CLI commands print the
  `coverage` line as plain text after the JSON finding lines on stderr.
- Also exported from `dist/audit.js`: `lostRegions`, `skinIslands`,
  `coverageLine`, `GLB_NOT_JUDGED`.

## 0.94.0

Audit any GLB or sprite sheet, however it was made. Additive: existing
commands, reports and GLB bytes are unchanged.

### New commands and API
- `meshmint audit <file.glb|.gltf> [lod1.glb ...] [options]` and
  `auditGlb(glb, options)`: validity, scale and orientation, grounding and
  pivot, budgets (`profile` `mobile`/`desktop`, `maxTriangles`,
  `maxDrawCalls`, `maxMaterials`, `maxTextures`, `maxTextureSize`,
  `maxJoints`, `maxInfluences`), collider coverage, LOD chains (triangles,
  silhouettes, ranges), engine import naming (`engine`), skins and
  animations. Codes and thresholds: `examples/AUDIT.md`. Exit code 1 on any
  error-level finding.
- `meshmint audit-diff <before.glb> <after.glb> [--allow ...]` and
  `diffGlb(before, after, options)`: node, transform, bounds, triangle,
  geometry, material, extras, animation, skin and silhouette changes; each
  change not covered by `allow` is an `UNEXPECTED_CHANGE` error.
- `meshmint audit-sprites <sheet.png> <manifest.json>` and
  `auditSpriteSheet(pixels, manifest, options)`: frame bounds and overlaps,
  sizes, clipped content, empty frames, stale alphaBounds, pivots and ground
  row drift. Reads MeshMint, TexturePacker and generic manifests.
- Also exported: `readGlbModel`, `imageSize`, `spriteFrames`,
  `AUDIT_PROFILES`, `AuditInputError` and their types.

### Report shape
- The audit reports use the shared envelope. Each entry in `warnings` also
  has `severity` (`error` or `warning`), `fix`, and, where they apply,
  `where`, `value` and `limit`. Info-level notes go to a separate `info`
  list, and `counts` gives `{errors, warnings, info}`.

### MCP
- New tool `audit` (twelve tools in all, after `check`): `glb` (plus `lods`)
  to audit, `before` + `glb` + `allow` to compare, `sheet` + `manifest` for
  sprites, and `options`. Input errors have code `AUDIT_INPUT`. The server
  instructions now ask agents to audit after every asset change.

## 0.93.0

Reports that flag silently wrong output. GLB bytes are unchanged for existing
recipes; reports gain warnings and fields, and `lod --engine` moves its
review files.

### Build reports (`build`, `inspect`, `buildAsync`, MCP `build`/`inspect`)
- `ground` also takes `"y"` (lift to y=0, keep the authored X/Z origin) and
  `"center"` (same as `true`). Any other value now fails with code `GROUND`
  (was `BOOLEAN`).
- New warning `GROUND_SHIFTED` (path `$.ground`) when `ground: true` moves
  the origin more than 1 cm in X/Z, with the distance and the parts that set
  the bounds. `"center"` builds the same GLB without it.
- New report field `ground: {mode: "center"|"y", shift: [x,y,z]}` when the
  recipe sets `ground`.
- A recipe with colliders gets collider coverage warnings read from its GLB:
  `COLLIDER_PARTIAL` (path `$part.<id>`), `COLLIDER_UNCOVERED` (`$part`),
  `COLLIDER_BELOW_FLOOR` and `COLLIDER_OVERSIZED` (`$collider.<id>`), and
  `COLLIDER_UNCHECKED` if the GLB could not be read. Example recipes that now
  warn: `engine-lantern.json` (roof eaves), `kit-door.json`,
  `operator-fracture-pillar.json`, `operator-combined-stash.json`;
  `GROUND_SHIFTED`: `operator-attach-critter.json`,
  `operator-branch-roots.json`, `operator-combined-camp.json`,
  `operator-scatter-rocks.json`.
- `--strict` (and `strict: true`) does not turn `GROUND_SHIFTED` or the
  `COLLIDER_*` warnings into errors. When a strict build fails, its errors
  come first in `diagnostics`.
- Colliders take `allowOutside` (part or group ids, `name*` for a prefix),
  written to the collider node's `extras.meshmint.allowOutside` only when
  given.
- With `engine`, ground `"y"` gives `conventions.pivot`
  `"authored origin, on the floor"` and no `ENGINE_PIVOT`.

### New check: `collider-coverage`
- CLI `meshmint collider-coverage <asset.glb> [options.json]`, API
  `auditColliderCoverage(glb, {tolerance, allow, oversize})`, MCP `check`
  kind `collider-coverage`. Envelope plus `colliders`, `floor`,
  `bodyBounds`, `tolerance`, `parts`. `ok` is false (exit 1) when anything is
  reported, including `COLLIDER_NONE` for a GLB without colliders.

### MCP `check`
- `checks: [{kind, ...}, ...]` (1–16) runs several checks in one call:
  `results` per check (with `kind`), `ok` true when all pass, warnings with
  paths prefixed `$checks.<i>:`, unchecked entries with `check: <i>`. `kind`
  is no longer required when `checks` is given.

### `lod --engine` (CLI and MCP `lod` with `engine`)
- The output directory holds only what the engine imports. Per-level
  `lodN.glb` (except for Unreal, whose per-level files are the deliverable),
  `lodN.svg` (CLI) and `lod-report.json` move to `review/`; Godot gets
  `review/.gdignore`. `levels[].file` reads `review/lodN.glb`. The CLI result
  adds `review: "review"`, and for Unreal `engine.files` lists the
  `lodN.glb` files (was empty). Without an engine nothing moves.

### `hero-sculpt`
- A visible carve stroke in `report.brushes` gains `depth: {samples,
  requested: {min, median}, achieved: {min, median, max}}` in meters, and
  `checked` gains `carve-depth`. New warning `SCULPT_SHALLOW` (path
  `$.brushes.<i>`) when the achieved median is under 60% of the requested
  median or the achieved minimum under 25% of it.

### `sprites` (directions mode)
- New warning `SPRITE_ORIGIN_OFFSET` (in the result and the manifest's
  `warnings`) when the asset's ground footprint is far from `origin` in X/Z,
  or `origin` y is far from its lowest point.

## 0.92.0

Sprite sheets for 2D-look games built in 3D. All changes are additive:
existing settings, manifests and outputs are unchanged. See
examples/SPRITE-DIRECTIONS.md.

### `sprites`
- A GLB without animation clips no longer fails ("No named animation clips
  in this GLB."). Omitting `clips` bakes the rest pose as one still frame:
  clip id `still`, with `"still": true, "pose": "rest"`, `duration` 0 and
  `loop` false in the manifest (no `requestedFps`/`sampleRate`). This also
  applies to a GLB that has clips. A requested clip on a GLB without clips
  fails at `$sprites.clips.N.clip` and says to omit clips.
- New `directions` setting (a count 1–16, `{count, startYaw}` or
  `{yaws: [...]}`) selects a new mode and a new manifest format,
  `meshmint.sprite-directions.v1`: one `sheet.png` and one
  `sprite-sheet.json` holding every clip in every direction. The camera is
  fixed: `pixelsPerMeter` (or `orthoHeight`), `elevation` (default 30),
  `pivot` (frame pixel of `origin`, default `[width/2, height*3/4]`),
  `width`/`height` (64–1024, default 128). Yaw 0 puts the camera on +Z; yaw
  grows from +Z toward +X (counterclockwise seen from above). The manifest
  has `directions.convention` and per direction `index`, `yaw`, `sees`
  (`+Z`, `+Z+X`, ...), `from`, `position`, `target`; a flat `frames` list of
  `{clip, direction, yaw, frame, time, rect, alphaBounds}`; `layout`
  (`columns`, `rows`, `padding`, `order`); `clips` metadata without frames;
  `seams` per clip and direction for loops; and `renderer`. Layout options:
  `columns`, `padding` (0–12, default 0 in this mode), `maxSheet` (up to
  4096). `trim`, `--incremental` and `--reuse` are refused in this mode, and
  the runtime player, `sprite-preflight` and `sprite-equivalence` still read
  only `meshmint.sprite.v1`.
- New `renderer` setting in directions mode: `chromium` (default) or `cpu`,
  which bakes still poses without a browser through the CPU rasterizer
  (`flat` is unlit base color; `pbr` becomes Lambert plus ambient).
- New `masks` setting (1–8 `{id, nodes}`), in both modes, writes a
  pixel-aligned part-ID sheet: `sheet-masks.png` in directions mode,
  `<clip>-masks.png` per clip otherwise (`clips.<id>.masks` with `image`,
  `bytes`, `sha256`). The manifest's `masks` has `encoding`
  (`meshmint.part-id.v1`), `note` and `parts` (`id`, `color`, `nodes`). Not
  with `trim`, `--incremental` or `--reuse`; part ids may not reuse a clip's
  `regionInk` ids, and a clip may use 8 masks in all.
- New error paths: `$sprites.directions...`, `$sprites.pivot`,
  `$sprites.elevation`, `$sprites.columns`, `$sprites.renderer`,
  `$sprites.masks...`; in directions mode frame errors are at
  `$sprites.clips.<id>.directions.<n>.frames.<i>` with `direction` and `yaw`
  in `frame`, and `SHEET_SIZE` is raised while planning.

### `recolor-sheet` (new command)
- `recolor-sheet <sheet.png> <sprite-sheet.json> <new-output.png>
  --part <id>=#rrggbb [--part ...] [--mode replace|shade] [--clip <id>]`
  recolors named parts through the manifest's part masks on the CPU. Alpha
  and every pixel without a named part stay byte-identical. Report: `parts`
  (`color`, `pixels`, `edgePixels`), `maskMisalignedPixels`, `mask`, `size`,
  `output`, `bytes`. Errors `MASK_SIZE`, `MASK_ENCODING`, `NO_MASKS`,
  `RECOLOR`, `OUTPUT_EXISTS`; warnings `MASK_MISALIGNED`,
  `PART_NOT_VISIBLE`.

### `capture`
- A shot file may hold up to 24 views (was 5). The output pixel budget per
  job is unchanged.

### `preview` and `renderPreview`
- New CLI flags `--width`, `--height` (non-square frames) and a fixed game
  camera: `--ppm N` with `--yaw DEG,...`, `--pivot X,Y`, `--origin X,Y,Z`;
  with `--ppm`, `--elevation` sets that camera's pitch unless `--orbit` is
  also given. Library options `width`, `height` and `fixed`
  (`{pixelsPerMeter, yaws?, elevation?, pivot?, origin?}`); views are named
  `dir-0`, `dir-1`, ... with `kind: "fixed"` and `yaw`, `elevation`, `pivot`,
  `origin`, `from` in the report. A non-square report adds `frame: [w, h]`
  and `sheet.cellSize`; square reports are unchanged.
- New library exports `fixedCamera()` and `FIXED_CAMERA_DISTANCE`.

### MCP (additive)
- Two new tools after `revise` (eleven in all): `sprites` (a `glb`, `recipe`
  or `recipeJson`; `settings` or `settingsFile`; a new `out` directory;
  returns the sheet as an image) and `recolor_sheet` (`sheet`, `manifest`,
  `parts`, optional `mode` and `clip`, a new `.png` `out`). A Chromium bake
  without `MESHMINT_CHROME` fails at once with the new code
  `CHROMIUM_REQUIRED`.
- `preview` takes `fixed`, `width` and `height`.

## 0.91.0

Batch MCP operations for sets of assets. See examples/SETS.md.

### MCP (additive)
- New tool `build_set` (the server now lists nine tools; `build_set` comes
  after `build`). Up to 64 items, each a recipe path, an inline recipe or a
  base from `bases` with `knobs` values (and optional `defineKnobs`, as in
  `revise`). Writes `<name>.glb` per item, plus `<name>.json` for inline and
  knob items, to a new `out` directory; without `out` it writes nothing.
  Reports per item `ok`, `name`, `source`, `files`, `triangles`, `bounds`,
  `grounded`, `materials`, `diagnostics`, plus `summary`. A failing item
  does not stop the others and makes the set `ok: false`.
- Set warnings, each at `$args.items.N`: `SET_DUPLICATE`,
  `SET_DUPLICATE_NAME`, `SET_PALETTE`, `SET_OVER_BUDGET`, `SET_TOO_LARGE`,
  `SET_NOT_GROUNDED`; `SET_TOTAL_OVER_BUDGET` at
  `$args.checks.totalTriangles`. `checked` gains `set-duplicates`,
  `set-palette`, `set-budget`, `set-size` and `set-grounded`.
- New per-item error codes: `SET_BASE` (unknown or invalid base) and
  `SET_NAME` (unsafe or repeated item name).
- `preview` takes `set` (recipe paths, GLB paths or directories of GLBs) and
  `frame` (`shared` or `each`): one labeled grid of thumbnails returned as
  one image, with `input: "set"`, `items`, `sources` and
  `sheet.bytes`/`sheet.base64Bytes` in the report. A recipe in the set that
  does not build is skipped with the warning `PREVIEW_SET_SKIPPED`. Calls
  without `set` are unchanged.
- `docs`: new topic `sets`. The `inspect`, `docs` and server instructions
  text mention the new tool.

### Library (additive)
- New export `renderPreviewSet(items, options, codec)` with types
  `PreviewSetItem` and `PreviewSetOptions`. `renderPreview` output is
  unchanged.

## 0.90.0

Composable operators, stage 2: `branch` and `loft`. See examples/OPERATORS.md.

### New recipe nodes (additive)
- Part shape `branch`: `nodes` (`id`, `parent`, `at`, `radius`, `base`,
  `via`, `sides`) or `grow` (`depth`, `splits`, `angle`, `length`, `radius`,
  `lengthFalloff`, `radiusFalloff`, `seed`, `gravity`, `gnarl`, `spin`,
  `leader`, `direction`), plus `sides`, `minSides`, `curve`, `steps`,
  `tipCap`, `rootCap`, `maxTriangles` and `tips` (items at the free ends).
  It builds one closed, 2-manifold mesh with convex-hull fork joints.
- Part shape `loft`: `path`, `curve`, `steps`, `up`, `sections` (each one of
  `profile`, `radius` or `ellipse`, with `at`, `rotate`, `scale`),
  `interpolation`, `divisions`, `sides`, `caps`, `curveTolerance`.
- Both are also `solid` operands and scatter, attach and fracture items. The
  schema change is additive: every recipe that validated before still
  validates. `$defs.item` accepts the two new shapes.
- Recipes that use neither build byte-identical GLBs and reports to 0.89.0
  (all examples and recipes.mjs entries checked, plain, with instancing, and
  with the Godot and Unreal presets).
- New export `coralBranch(options)`: coralGrowth's tree as one branch part.

### Report and output fields (additive)
- `report.operators` gains `{kind:'branch', nodes, segments, joints, tips,
  maxDepth, triangles, placed?}` and `{kind:'loft', sections, match
  ('points' or 'length'), ringVertices, rings, triangles}`. A branch or loft
  used as a `solid` operand reports under the solid's id with `operand`
  (such as `"operands.0"`).
- Branch tip items appear in `report.parts` as `<id>.tip-N` (or
  `<id>.tip-N/<part>` for a component).

### Error and warning codes
- New errors: `BRANCH`, `BRANCH_NODES`, `BRANCH_GROW`, `BRANCH_JOINT`,
  `BRANCH_LIMIT`, `BRANCH_TIPS`; `LOFT`, `LOFT_SECTION`, `LOFT_LIMIT`. Loft
  path frames use `SWEEP`.
- The `SHAPE` error message now lists `loft` and `branch`.

### Other changes
- A LOD level's `sides` cap now also applies to lofts and branches (their
  `sides`, `minSides` and node `sides`) and to branch tip items.
- MCP `docs`: schema entries `branch` and `loft`; the `operators` topic
  covers them.

### Generator replacement: coral-growth as one branch
`coralGrowth` output is unchanged. `coralBranch` rebuilds the first recipe in
examples/CORAL-GROWTH.md (seed 148) from the same samples, radii and sides as
one branch part with 36 nodes and 4 joints. It is not byte-identical:

| | coral-growth | branch |
|---|---|---|
| parts | 6 closed tubes, overlapping at forks | 1 closed part |
| triangles | 480 | 556 |
| volume | 0.0271979 m³ (union of the tubes) | 0.0280074 m³ (+2.98%) |
| symmetric difference | | 6.36% of the coral volume |

Why they differ: coral-growth emits one capped tube per branch, and the tubes
pass into each other at forks. branch welds each fork into one hull joint,
which fills the crotch slightly (most of the extra volume and triangles).
branch turns its rings with rotation-minimizing frames, so ring vertices sit
at other angles. Ridges (`ridges`) are not carried over, because branch rings
are round. The three sprigs that start close together share one joint. The
test suite pins these figures. Keep `coralGrowth` when you need its exact
tubes, ridges or per-branch parts.

## 0.89.0

Composable operators, stage 1: `sweep`, `scatter`, `fracture` and `attach`. See examples/OPERATORS.md.

### New recipe nodes (additive)
- Part shape `sweep`: `path`, `curve` (`catmull-rom`, `linear`, `bezier`),
  `steps`, `closed`, `profile`/`holes` (extrude format) or `radius`/
  `innerRadius`/`sides`, `twist`, `taper`, `caps`, `up`, `curveTolerance`.
  It is also a `solid` operand. `tube` is unchanged.
- Node kinds `{id, scatter:{...}}`, `{id, fracture:{...}}` and
  `{id, attach:{...}}`, with `$defs.item` in schema.json. The schema change
  is additive: every recipe that validated before still validates.
- Recipes that use none of these build byte-identical GLBs, reports and CLI
  output to 0.88.0 (all examples checked, plain, with instancing, and with
  the Godot and Unreal presets).

### Report and output fields (additive)
- `report.operators` (present only when a recipe uses scatter, fracture or
  attach): `{kind:'scatter', requested, placed, spacing, candidates, area}`,
  `{kind:'fracture', cuts, sourceVolume, keptVolume, pieces:[{id, volume,
  center}], removed:[{volume, center, reason}]}` (centers in the fracture
  node's frame) and `{kind:'attach', to,
  point, normal, gap, penetration}` (world space). The CLI and MCP brief
  reports carry `operators` when present.
- Scatter copies appear in `report.parts` as `<id>.N` (or `<id>.N/<part>`),
  and fracture pieces as `<id>.piece-N`. Fracture colliders appear in
  `report.colliders` as `<id>.piece-N.collider`. The operator node itself is an empty group node
  with `extras.meshmint.operator`. An attach node becomes its item, under
  the attach node's id.

### Error and warning codes
- New errors: `SWEEP`, `SWEEP_PROFILE`, `SWEEP_TWIST`, `SWEEP_TAPER`;
  `SCATTER`, `SCATTER_ITEM`, `SCATTER_WHERE`, `SCATTER_COUNT`,
  `SCATTER_TARGET`, `SCATTER_EMPTY`; `FRACTURE`, `FRACTURE_KERNEL`,
  `FRACTURE_SOURCE`, `FRACTURE_CUTS`, `FRACTURE_LIMIT`, `FRACTURE_EMPTY`;
  `ATTACH`, `ATTACH_ITEM`, `ATTACH_WHERE`, `ATTACH_TARGET`, `ATTACH_FACE`,
  `ATTACH_POINT`, `ATTACH_MISS`. Operator fields also use the generic codes
  `OBJECT`, `ARRAY`, `RANGE`, `DIRECTION`, `BOX`, `UNKNOWN_KEY`, `NUMBER`,
  `INTEGER`, `BOOLEAN` and `COMPONENT`.
- New warnings (in `diagnostics`, severity `warning`, so `--strict` stops
  on them): `SCATTER_SHORT`, `ATTACH_DETACHED`, `ATTACH_INTERPENETRATING`.
- The `SHAPE` error message now lists `sweep` and the operator node kinds.

### Other changes
- `fracture` needs the solid kernel: `compileAsync`/`buildAsync`, the CLI
  and MCP load it for recipes that use it. `build()` without a kernel fails
  with `FRACTURE_KERNEL`.
- A LOD level's `sides` cap now also applies to round sweeps (`radius`), to
  scatter and attach items and to fracture sources. Other shapes are capped
  as before.
- MCP `docs`: schema entries `sweep`, `scatter`, `fracture` and `attach`,
  and the guide topic `operators`.

### Generator replacement: a ruin-arch chip
`ruinArch` output is unchanged. Rebuilding one chipped voussoir with
`fracture` (two planes through the moved corner, `remove.inside` around it)
matches its volume within 0.09%, with a symmetric difference of 1.05% of the
stone. It is not byte-identical, for three reasons. ruinArch recomputes the
stone's relief facet after the chip, and planar cuts cannot follow it. The
cut planes extend past the notch, so the stone comes out as 3 pieces (82
triangles against 34). And fracture drops face finishes (`surfaces`). The
generators stay; examples/OPERATORS.md gives the recipe and numbers.

## 0.88.0

Engine-ready export presets: `--engine godot|unity|unreal|three` on build and lod. See examples/ENGINES.md.

### Output bytes
- GLB material and light colors, and sculpt vertex tints, now come from a fixed sRGB-to-linear table instead of a run-time `**`. On Node 22 the values are unchanged. On Node 24 and later, 0.87.0 wrote 32 of the 256 channel levels one bit differently (V8 changed pow); those builds now match Node 22. Geometry was already identical across these Node versions.

### Engine export presets (new)
- `--engine godot|unity|unreal|three` on `<recipe.json> <output-directory>`
  builds and on `lod`. Library: `engine` in `build`/`buildAsync` options
  (the asset gains `engine: {report, files(glbName)}`) and in `buildLODs`
  options (the result gains `engine` and, except for Unreal, `combined:
  {glb, files(glbName), report}`). New export `ENGINES` and types `Engine`,
  `EngineReport`, `EngineFile`, `EngineCollider`, `EngineLOD`. MCP `build`
  and `lod` take `engine`. See `examples/ENGINES.md`.
- Without an engine, GLB bytes, reports and CLI stdout are unchanged.
- With an engine: Godot collider nodes become `<id>-convcolonly` box meshes,
  Unreal collider nodes become `UBX_<mesh>_NN` box meshes (both without a
  material), and Unity and three.js GLBs are unchanged. `lod --engine` also
  writes `model.glb` with every level under `<asset>_LOD<n>` group nodes,
  plus `model.glb.import` and `meshmint_import.gd` for Godot. The CLI and MCP
  `lod-report.json` gains `engine`.
- LOD levels accept `distance` (meters, increasing, on every level or none).
  The `$lod` shape error now reads `Expected {levels, parts?, strict?,
  engine?}.`
- New error code `ENGINE` (unknown engine). New warning codes
  `ENGINE_GODOT_SUFFIX`, `ENGINE_PIVOT`, `ENGINE_UNREAL_SKINNED` and
  `LOD_DISTANCE_UNUSED`. New `checked` entries `engine-collider-naming`,
  `godot-name-suffixes` and `engine-lod-ranges`. New `unchecked` areas
  `godot-import`, `unity-import`, `unreal-import` and `three-runtime`.
- The SDK ships `engines/godot/meshmint_import.gd`,
  `engines/unity/Editor/MeshMintImporter.cs`,
  `engines/three/meshmint-three.mjs`, `engines/unreal/README.md`,
  `examples/ENGINES.md`, `examples/engine-lantern.json` and
  `examples/engine-lantern-lod.json`.

## 0.87.0

First release on npm (`npm install meshmint`, or `npx meshmint`), under the MIT license.

### revise and recipe knobs (new)
- Recipes accept an optional `knobs` block: named numeric parameters with
  `range`, optional `step` and `bind` entries `{part, field, scale?, offset?,
  round?}`. The compiler validates bindings and never reads knobs for
  geometry: GLB bytes and build reports are identical with or without them,
  and every recipe without knobs builds exactly as before. New error codes:
  `KNOB`, `KNOB_NAME`, `KNOB_RANGE`, `KNOB_STEP`, `KNOB_BINDING`,
  `KNOB_PART`, `KNOB_FIELD`, `KNOB_FIELD_TYPE`, `KNOB_CONFLICT`,
  `KNOB_UNKNOWN`. `schema.json` documents `knobs`.
- New command `revise <recipe.json> <revise.json> <new-output-directory>
  [--preview]` and library `reviseAsset(request, codec?)`, `reviseSummary`,
  `applyKnobs`. The report (`format: "meshmint.revise.v1"`) carries the
  shared envelope plus `knobs`, `base`, `best`, `alternatives`, `limits`,
  `blocking`, `diff`, `explanation` and `search`; exit 1 when no candidate
  passes. New error codes `REVISE_INPUT`, `REVISE_CHANGE`, `REVISE_KEEP`,
  `REVISE_REQUIRE`; new warning codes `KNOB_BASE_MISMATCH`,
  `KNOB_BASE_OUTSIDE_RANGE`, `REVISE_UNCHANGED`, `REVISE_OPPOSITE_DIRECTION`,
  `REVISE_CANDIDATE_LIMIT`, `REVISE_NOT_CONVERGED`, `REVISE_BASE_DIFFERS`,
  `REVISE_NOTHING_TO_KEEP`. See `examples/REVISE.md`.
- The MCP server has an eighth tool, `revise`, which returns the before/after
  image inline with `preview: true`.
- The package also exports `regionTriangles` (exact triangles per region of a
  GLB).
- The SDK ships `examples/REVISE.md`, `examples/kit-door.json` and
  `examples/kit-door-revise.json`.

### mcp (new)
- New command `mcp [--root DIR]` runs a stdio MCP server (JSON-RPC 2.0, one
  message per line, protocol versions 2025-06-18, 2025-03-26 and 2024-11-05)
  with seven tools: `docs`, `inspect`, `build`, `preview`, `patch`, `lod` and
  `check`. Tool results carry the shared envelope as `structuredContent` and
  set `isError` when `ok` is false. `preview` returns the contact sheet as an
  inline PNG image, 256 px per view by default. See `examples/MCP.md`.
- New server-side error codes in tool results: `PATH_OUTSIDE_ROOT`,
  `OUTPUT_EXISTS`, `NOT_FOUND`, `NOT_A_FILE`, `READ`, `JSON`, `ARGUMENT`,
  `DOCS_UNKNOWN`, `INSPECT_PART`, `INSPECT_TOPOLOGY`, `INSPECT_FACE`,
  `PATCH_PART`, `PATCH_UNSET`, `PATCH_PALETTE`, `PREVIEW_INPUT`; check-only
  warnings `PALETTE_OVER_BUDGET` and `PALETTE_UNUSED`. Library error codes
  pass through unchanged.
- The SDK ships `mcp/server.mjs`, `mcp/SKILL.md` (an agent skill for the
  recipe-first loop) and `examples/MCP.md`. `--help` and `docs/CLI.md` list
  the new command. No existing command, report or output byte changes.

### preview (new)
- New command `preview <recipe.json|asset.glb> <new-output-directory>
  [--views ...] [--orbit N] [--elevation DEG] [--size PX] [--toon] [--outline]
  [--background ...]` renders lit PNG views and a `sheet.png` on the CPU, with
  no browser, and prints its report in the shared envelope. New warning codes:
  `PREVIEW_EMPTY`, `PREVIEW_TOUCHES_FRAME`, `PREVIEW_TEXTURE_SKIPPED`,
  `PREVIEW_PRIMITIVE_SKIPPED`, `PREVIEW_MORPH_IGNORED`,
  `PREVIEW_SUPERSAMPLE_REDUCED`; new error code `PREVIEW`.
- The package exports `renderPreview`, `rasterize`, `readRasterScene` and
  `previewViews`.

### sculpt-texture
- `preview.png` is drawn by the shared CPU rasterizer and is now antialiased.
  Its size, camera, light and panels are unchanged, but its bytes differ.
  `model.glb`, `normal.png`, `hit-mask.png` and `report.json` are unchanged.

### lod-review
- Source plans accept `source.renderer`: `"chromium"` (default, unchanged
  output) or `"cpu"`, which renders without a browser. CPU reports gain
  `"renderer":"cpu"`, and shot files with `pose` or `masks` are refused in
  that mode. Any other value is a `LOD_REVIEW` error at
  `$review.source.renderer`.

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
- New warning `SCULPT_LEVEL_FALLBACK` when the build uses a coarser level
  than the first listed (budget, topology or work limit). coral-fuse and
  sculpt-texture pass it through.
- New report fields: `brushes` (per-brush `affectedSamples`,
  `flippedSamples`, `status: "visible" | "no-effect"`), `warnings`
  (`SCULPT_NO_EFFECT`), `ok`, `checked`, `unchecked`. The CLI prints each
  warning as a JSON line on stderr.

### sculpt-texture (new)
- New command `sculpt-texture <plan.json> <texture.json> <new-output-directory> [--strict]`
  and `textureHeroSculpt(plan, request, codec, {strict})`. It builds a
  hero-sculpt plan at a low and a high level, unwraps the low mesh and
  projects the high normals into a normal map. Output: `model.glb`,
  `normal.png`, `hit-mask.png`, `preview.png`, `report.json`. Request:
  `{high:{level}, low?:{level?, triangles?}, resolution?, padding?,
  hardEdges?, maxStretch?, maxDistance?, maxAngle?, maxMissPercent?}`.
- Errors: `SCULPT_TEXTURE` (request fields; a high level not finer than an
  undecimated low level; a high mesh over 50,000 triangles), `PROJECTION_MISS`
  (no texel hit anything). Warnings: `PROJECTION_MISS`,
  `BAKE_SKIPPED_TRIANGLES`, `SCULPT_TEXTURE_FLAT`, `SCULPT_TEXTURE_NO_DETAIL`
  and the high level's `SCULPT_NO_EFFECT`. With `--strict` the first four
  move to `diagnostics` (severity `error`), `ok` is false and the exit code
  is 1; the files are still written.
- `hero-sculpt`, `unwrap`, `bake` and `project` outputs are byte-identical.
  Internally `prepareUnwrap` and `projectNormals` now share charting and
  texel passes that also accept compiled scenes; `unwrap` copies COLOR_0
  onto split UV vertices (recipes have no COLOR_0, so their output is
  unchanged).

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

### Silent-failure sweep, second pass
- `weight-transfer`: the report gains `ok`, `checked`, `unchecked`,
  `warnings` and per-part `trimmedVertices`. New warnings:
  `WEIGHT_TRANSFER_CLIP_DROPPED` (a clip that also moves a non-rig node is
  not carried), `WEIGHT_TRANSFER_UNBOUND_PART` (a target part with no
  mapping stays still) and `WEIGHT_TRANSFER_INFLUENCES_TRIMMED`. The CLI
  output and `weight-report.json` now include the build's `diagnostics`, and
  warnings go to stderr.
- `adorn`: new `adornWithReport()` returns `{recipe, report}`. The report
  holds per-detail `gap` to the parent surface and the envelope. New
  warnings: `DETAIL_DETACHED`, `DETAIL_NOT_ANIMATED`,
  `DETAIL_UV_NOT_INHERITED`. `adorn()` is unchanged. The CLI now prints this
  report instead of `{ok:true,details:N}`.
- `coral-fuse`: new warning `CORAL_LEVEL_SKIPPED` (default levels over the
  field budget). Budget `primitives`, `materials` and `textures` are now
  compared, not only type-checked. `checked` lists the budget checks. The
  CLI takes `ok` from the report and prints warnings on stderr.
- `outline-doctor`: the report gains `checked`, `unchecked` and `warnings`.
  `unchecked` includes `triangulation-cause` when the compiler also rejected
  a contour that already has listed issues. The SVG says when its legend
  lists only 18 edges.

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
