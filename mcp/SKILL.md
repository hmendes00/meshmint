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
   degrees.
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

## Updating an existing asset

- Measure first: `inspect` gives the bounds of every part. Change only the
  parts the request names, and keep ids, sockets and colliders unless asked.
- Build the old and new recipes and run `check` `revision-check` with a
  profile: `art-only` (shape may change, markers and clips stay) or
  `materials-only` (only colors and textures may change).
- For a recolor of one part, give it its own palette entry. Changing a shared
  entry recolors every part that uses it.

## LODs

Use `lod` with recipe edits first (`drop` detail parts, `sides` no lower than
6 for round parts seen from all sides), then let `ratio` collapse the rest.
Preview the level with `orbit: 8` next to the base before calling it done.

## Reading results

Every result has `ok`, `checked`, `unchecked` and `warnings`. `isError` is set
when `ok` is false or the call failed; failures carry `diagnostics` with a
`code`, a JSON `path` into your input and a message that says what to change.
Fix the recipe at that path and try again. If you cannot meet a requirement,
say so plainly instead of claiming success.
