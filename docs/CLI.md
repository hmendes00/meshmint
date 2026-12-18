# MeshMint command index

Run commands with `node cli.mjs`. Example: `node cli.mjs inspect recipe.json --strict`. See the [SDK quick start](../README.md).

```text
Usage: meshmint --version
       meshmint audit <asset.glb|.gltf> [lod1.glb ...] [--profile mobile|desktop] [--max-triangles N] [--max-draw-calls N] [--max-materials N] [--max-textures N] [--max-texture-size PX] [--max-joints N] [--max-influences N] [--expect-size X,Y,Z] [--height MIN..MAX] [--scale-range MIN..MAX] [--ground floor|none] [--pivot footprint|center|any] [--expect-collider] [--engine godot|unity|unreal|three] [--no-silhouettes] [--options audit.json] [--strict]
       meshmint audit-diff <before.glb> <after.glb> [--allow node:NAME,materials,...] [--tolerance M] [--no-silhouettes]
       meshmint audit-sprites <sheet.png> <manifest.json> [--clip ID] [--alpha N] [--ground-tolerance PX] [--strict]
       meshmint <recipe.json> <output-directory> [--strict] [--instancing] [--engine godot|unity|unreal|three]
       meshmint optimize <recipe.json>
       meshmint ship-check <recipe.json> <ship.json>
       meshmint ship <recipe.json> <ship.json> <output-directory>
       meshmint inspect <recipe.json> [--strict]
       meshmint character-revise <recipe.json> <revision.json> <new-output-directory>
       meshmint character-review <review.json> <new-output-directory> [--strict]
       meshmint character-motion <recipe.json> <review.json>
       meshmint character-style <recipe.json> <styles.json> <new-output-directory>
       meshmint character-ink <input.png> <regions.json> <new-output-directory>
       meshmint character-silhouette <before.png> <after.png> <review.json>
       meshmint character-wardrobe <recipe.json> <plan.json> <new-output-directory>
       meshmint palette-audit <recipe.json>
       meshmint faces <recipe.json> <part-id> [face-id] [--strict]
       meshmint patch <recipe.json> <patch.json> <next-recipe.json> [--strict]
       meshmint atlas <recipe.json> <atlas.json> <new-output-directory> [--strict]
       meshmint atlas-bleed <audit.json>
       meshmint outline-doctor <recipe.json> <selector> <fresh-output-dir>
       meshmint lod <recipe.json> <lod.json> <new-output-directory> [--strict] [--engine godot|unity|unreal|three]
       meshmint lod-review <review.json> <fresh-output-dir> [--strict]
       meshmint revision-check <before.glb> <after.glb> <contract.json>
       meshmint route-check <route.json> [--strict]
       meshmint route-clearance <asset.glb> <route.json>
       meshmint mesh-clearance <asset.glb> <zones.json>
       meshmint collider-coverage <asset.glb> [options.json]
       meshmint asset-fit <asset.glb> <fit.json> <new-output-directory>
       meshmint kit-check <manifest.json>
       meshmint kit-release <manifest.json> <new-output-directory>
       meshmint sculpt-revise <plan.json> <patch.json> <new-output-directory>
       meshmint revise <recipe.json> <revise.json> <new-output-directory> [--preview]
       meshmint paint <scene.json> <new-output-directory>
       meshmint ink <input.png> <ink.json> <new-output-directory>
       meshmint capture-parts <asset.glb>
       meshmint preview <recipe.json|asset.glb> <new-output-directory> [--views front,iso,...] [--orbit N] [--elevation DEG] [--size PX] [--width PX] [--height PX] [--toon] [--outline] [--background transparent|#rrggbb] [--ppm N [--yaw DEG,...] [--pivot X,Y] [--origin X,Y,Z]]
       meshmint capture <asset.glb> <shots.json> <new-output-directory> [--strict]
       meshmint bridge <recipe.json> <bridges.json> <new-output-directory>
       meshmint npc-profile <profile.json>
       meshmint npc-check <profile.json> <atlas-directory> [--ship <package.json>] [--compare <new-output-directory>]
       meshmint npc-prepare <profile.json> <actor.json> <new-output-directory>
       meshmint sprite-preflight <atlas-directory> [budget.json]
       meshmint sprite-equivalence <atlas-directory> <packed-manifest.json>
       meshmint sprite-contact <atlas-directory> [review.json] <new-output-directory>
       meshmint sprite-place <atlas-directory> <placement.json> <new-output-directory>
       meshmint stage-pan <scene.json> <new-output-directory>
       meshmint room <room.json> <new-output-directory> [--strict]
       meshmint room-runtime <room.json> <new-output-directory> [--strict]
       meshmint stage-read <scene.json> <new-output-directory> [--strict]
       meshmint sprite-batch <batch.json> <new-output-directory> [--reuse <previous-batch-directory>]
       meshmint sprites <asset.glb> <sprites.json> <new-output-directory> [--incremental] [--reuse <previous-directory>]
       meshmint recolor-sheet <sheet.png> <sprite-sheet.json> <new-output.png> --part <id>=#rrggbb [--part ...] [--mode replace|shade] [--clip <id>]
       meshmint compare <base.glb> <revision.glb> <shots.json> <new-output-directory> [--strict]
       meshmint unwrap <recipe.json> <unwrap.json> <new-output-directory>
       meshmint bake <recipe.json> <bake.json> <new-output-directory> [--strict]
       meshmint project <high.json> <low.json> <projection.json> <new-output-directory> [--strict]
       meshmint weight-transfer <source.json> <target.json> <weights.json> <new-output-directory>
       meshmint foot-plant <character.json> <ik.json> <new-output-directory>
       meshmint walk-author <recipe.json> <plan.json> <new-output-directory>
       meshmint hero-sculpt <plan.json> <new-output-directory>
       meshmint sculpt-texture <plan.json> <texture.json> <new-output-directory> [--strict]
       meshmint form-build <plan.json> <new-output-directory>
       meshmint coral-fuse <plan.json> <fusion.json> <new-output-directory>
       meshmint form-revise <before.json> <next.json> <lock.json> <new-output-directory>
       meshmint complex-rig <recipe.json> <plan.json> <new-output-directory>
       meshmint retarget <source.json> <target.json> <retarget.json> <new-output-directory>
       meshmint adorn <recipe.json> <details.json> <new-recipe.json>
       meshmint batch <recipe.json> <batch.json> <new-output-directory>
       meshmint grip <recipe.json> <grip.json> <new-output-directory> [--strict]
       meshmint gaze <recipe.json> <gaze.json> <new-output-directory> [--strict]
       meshmint beats <recipe.json> <beats.json> <new-output-directory> [--strict]
       meshmint polish-preview <control.glb> <revised.glb> <polish.json> <new-output-directory> [--strict]
       meshmint motion-preview <asset.glb> [comparison.glb] <preview.json> <new-output-directory>
       meshmint motion-review <recipe.json> <review.json> [--strict]
       meshmint poses <recipe.json> <output-directory> <clip> <time,time,...> [--strict]
       meshmint mcp [--root DIR]

For ink sprites, start with examples/INK-NPC.md. For character revisions, start with examples/CHARACTER-WORKFLOW.md.
Command errors: JSON diagnostics on stderr. Completed checks: reports on stdout.
```

## Audit any asset

`node cli.mjs audit model.glb [lod1.glb ...] [options]` checks any GLB or
self-contained `.gltf`, whatever made it. It checks validity, scale and
orientation, grounding and pivot, budgets (`--profile mobile|desktop`,
`--max-triangles` and other limits), colliders, LOD chains (triangles and
silhouettes), engine import naming (`--engine`), and skins and animations.
Every finding has a code, severity, value, limit and fix. The command exits
1 on any error-level finding (`--strict`: any warning).
`node cli.mjs audit-diff before.glb after.glb --allow node:Lid,materials`
reports every change between two GLBs. Each change that `--allow` does not
cover is an `UNEXPECTED_CHANGE` error.
`node cli.mjs audit-sprites sheet.png manifest.json` checks frames, clipping,
pivots and the ground row of a sprite sheet (MeshMint, TexturePacker or
generic manifests). Run them after every asset change. The last stderr
line of each says what was found and what was not verified; a clean audit
is not proof the asset is right, so also check the task's own requirements. See
[the audit guide](../examples/AUDIT.md) for codes and default thresholds.

## Constraint-aware revision

`node cli.mjs revise recipe.json revise.json wider-1 [--preview]` searches the
recipe's `knobs` (or `knobs` given in `revise.json`) for the best value that
keeps what `keep` lists and meets what `require` lists. It writes
`recipe.json`, `model.glb` and `report.json` to a new directory, plus
`before.png`, `after.png` and `compare.png` with `--preview`. When no value
passes it writes only `report.json`, naming the blocking checks, and exits 1.
See [constraint-aware revision](../examples/REVISE.md).

## MCP server

`node cli.mjs mcp [--root DIR]` serves the main commands as MCP tools on
stdio for agent hosts: `docs`, `inspect`, `build`, `build_set`, `preview` (returns the
contact sheet as an image), `patch`, `lod`, `check`, `audit` (any GLB, a
`before`/`glb` diff, or a sprite sheet), `revise` (returns a
before/after image), `sprites` and `recolor_sheet` (both return the sheet as an
image). Paths resolve against
`--root` (default: the current directory) and outputs never overwrite. See
[MCP setup](../examples/MCP.md).

## Sprites in every direction

`node cli.mjs sprites asset.glb sprites.json out-1` with `"directions": 8` in
`sprites.json` bakes every clip (or, without clips, the still pose) in eight
directions at one fixed camera (`pixelsPerMeter`, `elevation`, `pivot`,
`width`, `height`) onto one `sheet.png` with one `sprite-sheet.json`
(`meshmint.sprite-directions.v1`). Yaw 0 looks at the +Z front; yaw grows
from +Z toward +X. `masks` adds `sheet-masks.png`, which
`node cli.mjs recolor-sheet sheet.png out-1/sprite-sheet.json new.png --part brew=#6fd23c`
uses to recolor named parts with no browser, keeping alpha and every other
pixel. See [sprites in every direction](../examples/SPRITE-DIRECTIONS.md).

## Engine export

`--engine godot|unity|unreal|three` on a build or on `lod` names colliders for
that engine's importer. On `lod` it also writes `model.glb` with every level
and its switch distances (Godot also gets `model.glb.import` and
`meshmint_import.gd` next to it; Unreal gets per-level files only). With
`--engine`, the `lod` output directory holds only what the engine imports;
the per-level review GLBs, SVGs and `lod-report.json` go to `review/`
(Godot skips it through `review/.gdignore`). Give each
LOD level a `distance` in meters to choose where it switches. The report's
`engine` field says what the engine will build, and `unchecked` names what
only the engine can confirm. Without `--engine`, output is unchanged. See
[engine export](../examples/ENGINES.md).

## Collider coverage

A build whose recipe declares colliders checks them against the exported GLB
and warns (it never fails, also with `--strict`): `COLLIDER_PARTIAL` names
each part that is partly inside a collider but sticks out of every collider
by more than 5 mm, with the distance and side; `COLLIDER_UNCOVERED` lists
parts no collider reaches; `COLLIDER_BELOW_FLOOR` and `COLLIDER_OVERSIZED`
flag a collider under the asset's lowest point or more than 10% past its
body. List parts that may stick out in the collider's `allowOutside`.
`node cli.mjs collider-coverage asset.glb [options.json]` runs the same check
on any GLB (MeshMint markers, Godot `-col`/`-colonly`/`-convcolonly` or
Unreal `UBX_`/`UCX_` meshes); options are
`{"tolerance":0.005,"allow":["tap","rope-*"],"oversize":0.1}`, and it exits 1
when anything is reported. See [engine export](../examples/ENGINES.md).

## Reading results

Checks and builders that report through the shared envelope (`audit`, `audit-diff`, `audit-sprites`, `mesh-clearance`, `collider-coverage`,
`route-clearance`, `revision-check`, `character-silhouette`, `hero-sculpt`,
`sculpt-texture`, `lod`, `batch`, `retarget`, `bake`, `preview`, `revise`) add four fields to their report:

- `ok`: for a check, whether it passed (exit code 1 when false). A builder
  that returns has built its output, so `ok` is true and missed targets are
  warnings; `--strict` turns them into errors where the command supports it.
- `checked`: what this run verified.
- `unchecked`: `{area, reason, enable?}` for what it did not verify, and the
  option or command that would.
- `warnings`: `{code, path, message}` for inputs that had no effect or targets
  that were missed. The CLI also prints each one as a JSON line with
  `"severity":"warning"` on stderr. The `audit` commands add `severity`
  (`error` or `warning`), `fix`, `value`, `limit` and `where` to each finding,
  print that severity, and put notes in a separate `info` list.
