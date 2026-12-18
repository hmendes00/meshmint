---
name: meshmint
description: Check any GLB or sprite sheet for silent errors (scale, grounding, pivot, budgets, colliders, LODs, engine naming, skin weights) and verify what an edit changed; create or update 3D game assets (props, modular kit pieces, LODs, recolors, pre-rendered sprite sheets) as MeshMint JSON recipes compiled to GLB, using the meshmint MCP tools. Use when asked to make, change, check or export a game asset, with MeshMint or any other tool.
---

# Make and revise game assets with MeshMint

MeshMint compiles a JSON recipe to a GLB, deterministically. The recipe is the
source; the GLB is a build artifact. Every change is a recipe edit followed by
a new build, never an edit of the exported file.

## Audit every asset change

Whatever made or changed the asset (a MeshMint build, your own script,
Blender, an artist), call `audit` on the result before you report it done:

- `audit` with `glb` checks the file. It catches centimeter exports, floating
  or sunk assets, pivots off the footprint, budget overruns (`options.profile`
  `mobile`/`desktop` or `options.maxTriangles` and other limits), colliders
  that miss parts, LODs that do not get lighter or lose the outline,
  collider and LOD naming the target engine will not read (`options.engine`),
  and skin weights that do not sum to 1. Add what you know about the asset
  (`options.height: [min, max]`, `options.expectSize`,
  `options.expectCollider`) so the audit can check it.
- `audit` with `before` (the approved GLB), `glb` (the edited one) and
  `allow` (what you meant to change: `["node:Lid"]`, `["materials"]`,
  `["triangles"]`) lists every change. Anything not allowed is an
  `UNEXPECTED_CHANGE` error. Use it after every edit of an existing asset.
- `audit` with `sheet` and `manifest` checks a sprite sheet: clipped,
  empty, overlapping frames, pivots and the ground row across frames.

`ok: false` means an error-level finding. Fix each one, or stop and say why
it is intended. Every finding carries a `fix`. Read warnings too. A clean
audit is not proof the asset is right: `unchecked` (and the `coverage`
line) lists what it did not verify, always including how it looks and the
task's own requirements. Check every requirement of the task yourself.
`docs` topic `audit` lists every code and threshold.

## The loop

1. **Learn the format once.** `docs` with topic `recipes`, then `schema` with
   `entry` set to the shapes you need (`box`, `cylinder`, `lathe`, `extrude`,
   `group`, ...). Coordinates are meters, +Y up, +Z front. Rotations are
   degrees. For ropes, rails and hoops use a `sweep`; for many small copies
   (rivets, rocks, grass) a `scatter`; for broken props a `fracture`; to seat
   eyes, handles or hats on a surface an `attach`; for trees, roots, pipes and
   coral a `branch` (explicit `nodes` or seeded `grow`, with items at its
   `tips`); for hulls, limbs and bottles a `loft` of blended sections. `docs`
   topic `operators` explains them. Read `operators` in the build result:
   placed vs requested copies, fracture pieces, attach contact gaps, and branch
   and loft triangle counts. A knob on `grow.depth` with a triangle budget lets
   `revise` find the biggest tree that fits.
2. **Write a small recipe file.** A few named parts with stable ids, a
   palette, `"ground": true` for props that sit on the floor, and a `budget`
   (triangles, materials, size). Build it before adding detail.
3. **Build.** `build` with `recipe` and a new `out` directory (or a new
   `.glb` path). Outputs never overwrite: use `build-1`, `build-2`, ...
4. **Look.** `preview` the recipe or the GLB and study the image. Check
   proportions, missing or floating parts, and the back side. Use `orbit: 8`
   for anything seen from all sides. A report that passes can still describe
   the wrong shape.
5. **Check.** `inspect` for triangles, bounds and per-part sizes. `check`
   with the kind that matches the request: `revision-check` (an update must
   keep sockets, colliders, clips and budgets), `mesh-clearance` (an opening
   must stay clear of art), `route-clearance` (a body must pass the
   colliders), `lod-review` (an LOD must keep its outline), `palette-audit`,
   `collider-coverage` (colliders must cover the visible parts). Several
   checks in one call: `checks: [{"kind": ...}, {"kind": ...}]`. Then
   `audit` the GLB (see above).
   A pass covers only what `checked` lists; read `unchecked` and `warnings`.
   Build warnings matter too: `GROUND_SHIFTED` (`"ground": true` moved the
   origin to center accessories; `"ground": "y"` keeps it) and
   `COLLIDER_PARTIAL` (a part sticks out of the colliders by the distance
   given; grow the collider or list the part in `allowOutside`).
6. **Revise.** Edit the recipe file (or use `patch` for named part, palette
   and face edits), build to a new output, preview again. Repeat from 3.
   When the request is a size under constraints ("as wide as the budget
   allows", "just enough for a 1.3 m cart", "without moving the floor or
   sockets"), use `revise` instead of guessing numbers: see below.

## Making a set

For many related assets (30 props on one palette, a crate in eight sizes),
do not build and preview them one by one.

1. **Write a few bases.** One recipe per kind of item (crate, barrel,
   lamp, ...), each with `"ground": true`, the shared palette and `knobs`
   for the numbers that vary (or `defineKnobs` in `bases`, as in `revise`).
2. **One batch call.** `build_set` with every item (`{"name": "crate-07",
   "base": "crate", "knobs": {"width": 0.8}}`, a recipe path or an inline
   `recipeJson`: do not write one file per item first), the set's rules in `checks` (`palette`, `maxTriangles`,
   `totalTriangles`, `maxSize`) and a new `out`. Add `preview: true` to get
   the sheet in the same call.
3. **One sheet.** Otherwise `preview` with `set: ["<out>"]`: one labeled
   iso thumbnail per item at one shared scale. Look at every item.
4. **Fix and re-run.** Read the diagnostics of items with `ok: false` and
   each warning's item path: `SET_DUPLICATE` (the same model under another
   name: change its knobs or shape), `SET_PALETTE`, `SET_OVER_BUDGET`, `SET_TOO_LARGE`,
   `SET_NOT_GROUNDED`. Change those items or bases and run `build_set` again
   into a new `out`. One bad item never stops the rest, but the set is
   `ok: false` until every item builds.

Without `out`, `build_set` only compiles and checks: a batch inspect. See
`docs` topic `sets`.

## Updating an existing asset

- Measure first: `inspect` gives the bounds of every part. Change only the
  parts the request names, and keep ids, sockets and colliders unless asked.
- Build the old and new recipes and run `check` `revision-check` with a
  profile: `art-only` (shape may change, markers and clips stay) or
  `materials-only` (only colors and textures may change).
- Then `audit` with `before`, `glb` and `allow` naming only what the request
  changes: every other change is reported as `UNEXPECTED_CHANGE`. This also
  works for a GLB you did not build from a recipe.
- For a recolor of one part, give it its own palette entry. Changing a shared
  entry recolors every part that uses it.

## Revising within constraints

`revise` searches named numeric knobs and returns the best build that passes
every check, with the requirement that stopped each knob.

1. Find the knobs. If the recipe has a `knobs` block, use it. Otherwise
   `inspect` for part ids and sizes and pass `request.knobs`: each knob has a
   `range`, a `step` and bindings `{part, field, scale?, offset?, round?}`
   that write `offset + scale × value` into fields such as `size.0`, `at.0`
   or `collider.box.0`. Move paired parts with opposite scales, and move
   colliders with the art they cover.
2. Say what to change: `change: [{knob, toward: "+"}]` for "as much as
   allowed", `until: "pass"` for "just enough", or `target` for a value.
3. Say what must stay (`keep`: `sockets: true`, `floor: true`, `bounds`,
   `parts`, `regions`, `profile`) and what must hold (`require`: `clearance`
   zones, `budget`, `kit`). The recipe's own budget always applies.
4. Call `revise` with `preview: true` and `out`, then look at the image:
   before on the left, after on the right. Read `limits` (why each knob
   stopped) and `checked`. With `ok: false`, `blocking` says which
   requirements conflict and where; report that instead of forcing a change.
   See `docs` topic `revise`.

## LODs

Use `lod` with recipe edits first (`drop` detail parts, `sides` no lower than
6 for round parts seen from all sides), then let `ratio` collapse the rest.
Preview the level with `orbit: 8` next to the base before calling it done.

## Into a game engine

When the asset goes into Godot, Unity, Unreal or three.js, pass `engine` to
`build` and `lod`. Colliders get the names that engine's importer turns into
collision, and `lod` writes `model.glb` with every level and its switch
distances (set `distance` per level, or take the defaults). Tell the user
which files to copy (`engine.import`, `files`) and which one-time helper, if
any, the result lists in `engine.helpers`. `unchecked` names what only the
engine can confirm: say so rather than claiming it works in the engine. See
`docs` topic `engines`.

## Sprites for a 2D-look game

When the game draws the asset as a pre-rendered sprite (isometric or
top-down, 4/8/16 directions):

1. Get the game's camera: pixels per meter, elevation (degrees down), frame
   width and height, and the frame pixel where the asset's ground point
   (origin) is drawn (`pivot`). Check it with `preview` and `fixed`
   (`{"pixelsPerMeter":40,"elevation":30,"pivot":[64,104],"yaws":[0,90]}`,
   `width`, `height`): nothing may touch the frame edge.
2. `sprites` with `settings.directions` (8, or `{"yaws":[...]}` in the game's
   order) and the same camera fields. Yaw 0 looks at the +Z front and yaw
   grows from +Z toward +X (counterclockwise seen from above); map the game's
   direction numbering onto that, and say so if it differs. Omit `clips` for
   a prop. Without `MESHMINT_CHROME`, set `renderer: "cpu"` for props.
3. Look at the returned sheet, and read `frames` (`clip`, `direction`, `yaw`,
   `rect`) when writing the game's metadata. Do not stitch per-direction runs
   together yourself.

To recolor part of an existing sheet (a variant), never re-bake with a
changed palette entry when other parts share it. Re-bake at the sheet's own
camera and layout (`columns`, `padding`) with `masks` grouping the parts to
recolor, then `recolor_sheet` with the shipped sheet, the new
`sprite-sheet.json` and `parts`. Alpha and all other pixels stay
byte-identical. See `docs` topic `sprite-directions`.

## Reading results

Every result has `ok`, `checked`, `unchecked` and `warnings`. `isError` is set
when `ok` is false or the call failed; failures carry `diagnostics` with a
`code`, a JSON `path` into your input and a message that says what to change.
Fix the recipe at that path and try again. If you cannot meet a requirement,
say so plainly instead of claiming success.
