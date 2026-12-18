---
name: meshmint
description: Create or update 3D game assets (props, modular kit pieces, LODs, recolors) as MeshMint JSON recipes compiled to GLB, using the meshmint MCP tools. Use when asked to make, change, check or export a game asset with MeshMint.
---

# Make and revise game assets with MeshMint

MeshMint compiles a JSON recipe to a GLB, deterministically. The recipe is the
source; the GLB is a build artifact. Every change is a recipe edit followed by
a new build, never an edit of the exported file.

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
   colliders), `lod-review` (an LOD must keep its outline), `palette-audit`.
   A pass covers only what `checked` lists; read `unchecked` and `warnings`.
6. **Revise.** Edit the recipe file (or use `patch` for named part, palette
   and face edits), build to a new output, preview again. Repeat from 3.
   When the request is a size under constraints ("as wide as the budget
   allows", "just enough for a 1.3 m cart", "without moving the floor or
   sockets"), use `revise` instead of guessing numbers: see below.

## Updating an existing asset

- Measure first: `inspect` gives the bounds of every part. Change only the
  parts the request names, and keep ids, sockets and colliders unless asked.
- Build the old and new recipes and run `check` `revision-check` with a
  profile: `art-only` (shape may change, markers and clips stay) or
  `materials-only` (only colors and textures may change).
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

## Reading results

Every result has `ok`, `checked`, `unchecked` and `warnings`. `isError` is set
when `ok` is false or the call failed; failures carry `diagnostics` with a
`code`, a JSON `path` into your input and a message that says what to change.
Fix the recipe at that path and try again. If you cannot meet a requirement,
say so plainly instead of claiming success.
