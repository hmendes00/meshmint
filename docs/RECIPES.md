# Model and animation recipes

MeshMint exports standard GLB from editable JSON recipes or typed objects. Run `node cli.mjs recipe.json model-out --strict`. `node cli.mjs inspect recipe.json --strict` reports without making files. See [exact command syntax](CLI.md), the [JSON schema](../schema.json), and [TypeScript declarations](../dist/index.d.ts).

Look at the asset after every edit: `node cli.mjs preview recipe.json look-1` writes lit PNG views (iso, front, right, top by default) and a labeled `sheet.png`, with no browser. Add `--orbit 8` for turns around Y, or `--toon --outline` for a cel look. See the [preview guide](../examples/PREVIEW.md).

## Coordinates and simple parts

3D work is right-handed in meters, +X right, +Y up, +Z front. Nodes accept optional `at`, degrees `rotate` in X/Y/Z order, and positive `scale`. Start with a few named parts and materials before adding details.

| Shape | Typical fields |
|---|---|
| `box` | `size:[x,y,z]`, optional flat `bevel` |
| `cylinder` | `radius`, `height`, `sides`; optional `topRadius` (0 makes a cone) |
| `sphere` | `radius`, `sides`, `rings` |
| `extrude` | XY `outline`, `depth`, optional `holes` or convex `bevel` (not both) |
| `lathe` | bottom-to-top `profile` as [radius,Y], `sides` |
| `tube` | `path`, `radius`, optional `innerRadius`, `sides`, `steps` |
| `sweep` | `path` with `curve`, plus an extrude-format `profile` (or `radius`); optional `twist`, `taper`, `closed`, `caps` |
| `loft` | `path` plus 2–32 `sections` (each a `profile`, `radius` or `ellipse`, with optional `at`, `rotate`, `scale`); optional `interpolation`, `sides`, `caps` |
| `branch` | `nodes` (points with `radius` and `parent`) or seeded `grow`; optional `sides`, `tipCap`, `rootCap`, `tips` |
| `solid` | `operation` of union, subtract or intersection, plus `operands` |
| `mesh` | `vertices` and named `faces` for authored topology; `surface:"open"` for cards and foliage |
| Group (no shape field) | `id`, `parts`, optional `pivot` and `mirror` |

Example detail with a curved silhouette:

```json
{"id":"cap","shape":"extrude","material":"paint","depth":0.08,
 "outline":"M 0 0 L 1 0 Q 1.2 0.5 1 1 L 0 1 Z"}
```

Use absolute M/L/Q/C/Z, one closed path per string (or a point array), up to 512 flattened points per contour. Pass separate hole contours. Use `curveTolerance` in local units (default 0.002), not screen pixels. `ground:true` moves the whole asset to Y=0 and centers X/Z on the bounds of every part, accessories included; when that moves the origin more than 1 cm the build warns `GROUND_SHIFTED` with the distance and the parts that set the bounds. `ground:"y"` only lifts to Y=0 and keeps the authored X/Z origin (use it when the origin means something: a wheel axle, a sprite or engine pivot). `ground:"center"` is `true` without the warning. The report's `ground` gives the mode and the shift applied. Leave it off for prescribed origins. Group `pivot:[x,y,z]` offsets the rotation and scale anchor without redoing neutral child offsets. Omit optional transforms, rather than setting them to null.

Authored `mesh` parts are closed by default: every edge joins two faces with opposite winding, and the shell must enclose positive volume. Leaves, hair and grass cards, banners and decals are open, so set `surface:"open"` on them. An open mesh needs 3 vertices and 1 face at least. Faces still wind counterclockwise seen from the front. An edge shared by two faces must run in opposite directions in them (`OPEN_WINDING`), and an edge may join at most two faces (`OPEN_EDGE`). Edges used by one face form the border. The report marks the part with `topology.surface:"open"` and `topology.boundaryEdges`, and counts open parts in `openParts`. Open meshes cannot be `solid` operands (`OPEN_OPERAND`) and cannot take a recess, a negative `extrude` (`OPEN_RECESS`). Insets and positive extrusions work. The back of a card is culled unless its palette material sets `doubleSided:true`. Give cards their own material instead of making a finish shared with closed parts double-sided. `mesh-clearance` still reports hits on open cards, but they never count as enclosing a zone.

```json
{"palette":{"leaf":{"color":"#5f9a4a","doubleSided":true}},
 "parts":[{"id":"leaf","shape":"mesh","surface":"open","material":"leaf",
  "vertices":[[-0.5,0,0],[0.5,0,0],[0.5,1.4,0],[-0.5,1.4,0]],
  "faces":[{"id":"card","vertices":[0,1,2,3]}]}]}
```

## Operators: sweep, scatter, fracture, attach, branch, loft

Six general nodes compose detail that would otherwise need a generator. All are deterministic, report what they did in `report.operators`, and work with knobs, `revise`, `preview`, `lod` and `--engine`. See the [operators guide](../examples/OPERATORS.md) and its nine examples.

- `sweep` (a shape) runs a profile along a path: ropes, rails, hoops, pipes. Frames never flip, and `closed:true` makes a seamless loop.
- `{"id":"rivets","scatter":{"on":"lid","item":{...},"count":12,"spacing":0.1,"seed":3}}` places seeded copies on a part's surface or in a `region`, with Poisson-disk `spacing`, random `yaw`/`scale`/`tilt` and a `mask`. It warns `SCATTER_SHORT` when fewer fit, and instances with `--instancing`.
- `{"id":"pillar","fracture":{"source":{...},"cuts":4,"seed":2,"gap":0.01,"remove":{"above":1.2}}}` cuts a closed part into solid pieces `pillar.piece-N`, with optional `colliders`.
- `{"id":"eye","attach":{"to":"head","direction":[0,0,1],"item":{...},"embed":0.02}}` seats one item on a named `face` or where a ray meets the surface. It reports the contact gap and warns `ATTACH_DETACHED` or `ATTACH_INTERPENETRATING`.
- `{"id":"tree","shape":"branch","grow":{"depth":3,"splits":2,"seed":4},"tips":{"item":{"use":"crown"}}}` turns a graph of radii into one watertight mesh with smooth fork joints: trees, roots, pipes, coral. Give explicit `nodes` (`at`, `radius`, `parent`, optional `via`) or seeded `grow`; raising `grow.depth` keeps the existing limbs. `tips` places items at the free ends. It refuses joints it cannot weld with `BRANCH_JOINT`.
- `{"id":"hull","shape":"loft","path":[[0,0,-1],[0,0,1]],"sections":[{"radius":0.1},{"ellipse":[0.4,0.2],"scale":1},{"radius":0.1}]}` blends sections along a path without twisting: hulls, limbs, bottles. Sections can be extrude profiles, circles or ellipses, each with `at`, `rotate` and `scale`; `interpolation:"smooth"` eases between them.

An `item` (also a branch `tips` item) or `source` is one part without `id` or transform, or `{"use":"component"}`; targets live in the operator's own `parts` list or component. Knobs bind operator numbers such as `grow.depth` or `sections.1.scale`.

## Materials, budgets, and component kits

The palette maps names to six-digit sRGB colors or material objects. Reuse finishes where appropriate. GLB can embed color, normal, ORM, and emissive maps. Named faces can target separate finishes and UVs. Use `faces` to inspect and `patch` for a named topology or material revision. Use `unwrap`, `atlas`, `bake`, or `project` where needed; for a `hero-sculpt` plan, `sculpt-texture` bakes a fine level's normals onto a UV-mapped coarse level in one step (see `examples/HERO-SCULPT.md`). Validate seams and texture appearance with the actual camera. `lod` is static simplification, not an automatic engine LOD policy. A LOD level can first `drop` named parts, cap `sides` and remove bevels in the recipe, then collapse triangles. Low-poly props usually need the recipe edits to reach their target (see `examples/LOD-REVIEW.md`).

A budget may set limits on triangles, materials, textures, primitives, bytes, and size. Review expanded triangles and primitives (not just unique meshes). `palette-audit` lists used, unused and identical finishes; an 18-material limit is not built in. Repeatable modules can use named components and authored sockets; check assembled collisions separately. A box collider `{"id":"body-collider","collider":{"box":[x,y,z],"allowOutside":["tap"]},"at":[...]}` is checked against the built mesh: `COLLIDER_PARTIAL` names each part that sticks out of every collider by more than 5 mm (with how far and which side), `COLLIDER_UNCOVERED` lists parts no collider reaches, `COLLIDER_BELOW_FLOOR` and `COLLIDER_OVERSIZED` flag a collider under the floor or more than 10% past the body. `allowOutside` lists part or group ids (`name*` for a prefix) that may stick out. These stay warnings with `--strict`; see [collider coverage](../examples/ENGINES.md#collider-coverage). Standard GLBs are not automatically batched; repeated parts share one mesh buffer but draw separately. Run `optimize <recipe.json>` to compare that shared export with GPU instancing (`--instancing` when building, or `instancing:'auto'` in `build`; requires an engine that loads `EXT_mesh_gpu_instancing`) and with `batch` (fewest draws, duplicated bytes). It recommends an option with and without instancing support.

## Knobs for revisions

A `knobs` block names the numbers an edit may change, so a request such as "widen the doorway as much as the budget allows" becomes one `revise` call. Each knob has a `range`, an optional `step` and bindings that write `offset + scale × value` into a numeric field of a part found by id: `{"part":"lintel","field":"size.0"}`, `{"part":"jamb-east","field":"at.0","scale":0.5,"offset":-0.04}`, `{"part":"studs","field":"repeat.count","scale":3.125,"round":true}`. Two bindings with opposite scales move a pair of jambs by ±w/2. The compiler checks every binding (`KNOB_PART`, `KNOB_FIELD`, `KNOB_FIELD_TYPE`, `KNOB_RANGE`) but never reads knobs for geometry, so the GLB is byte-identical with or without them. `revise` searches knob values against budgets, clearance zones, kit connectors and what must stay (sockets, floor, bounds, parts, exact regions, a revision profile) and names the check that stopped each knob. See [constraint-aware revision](../examples/REVISE.md).

## Motion and cameras

Name animation targets. Use `move`, `turn` or quaternion `orient`, and `stretch` tracks on the same group or joint IDs across revisions. Keys use seconds. A compiled loop closes at the first transform; rotationally symmetric **sprite** loops can be checked in pixels by the sprite exporter separately. For skeletons and editable poses use the typed APIs, or `beats`, `poses`, `bridge`, `foot-plant`, `retarget`, `gaze`, and `grip`. Always inspect playback and planted contact before accepting motion.

For PBR or sprite baking, point `MESHMINT_CHROME` at a local Chromium executable and run `capture` (up to 24 views per run) or `sprites`. Preserve a single logical frame, projected origin and camera for sprite variants. For a 2D-look game, `sprites` with `directions` bakes every clip in every direction at the game's fixed camera onto one sheet (a prop without clips bakes as one still pose; `"renderer": "cpu"` bakes props with no browser), and `recolor-sheet` recolors named parts of a shipped sheet through part masks: see [sprites in every direction](../examples/SPRITE-DIRECTIONS.md). Use the [Ink NPC guide](../examples/INK-NPC.md) for trimmed sheets and runtime playback, or the [room guide](../examples/LAYERED-ROOM.md) for registered layers and camera rules.
