# Composable operators: sweep, scatter, fracture, attach, branch, loft

Six general recipe nodes cover work that otherwise needs a dedicated
generator: cables, rails and hoops (`sweep`), rivets, rocks and grass
(`scatter`), broken pillars and crates (`fracture`), eyes, handles and hats
(`attach`), trees, roots, pipes and coral (`branch`), and hulls, limbs and
bottles (`loft`). They are ordinary recipe nodes. Knobs, `revise`, `inspect`,
`preview`, `lod` and `--engine` work on them unchanged. Each one is
deterministic: the same recipe gives the same GLB bytes. A recipe that does not
use them builds exactly as before.

```sh
node cli.mjs preview examples/operator-combined-stash.json look-1
node cli.mjs preview examples/operator-branch-tree.json look-2
node cli.mjs examples/operator-scatter-rocks.json rocks-out --strict --instancing
```

| Example | What it shows |
|---|---|
| [operator-sweep-rail.json](operator-sweep-rail.json) | Dock rail: a twisted three-strand rope sagging between posts (curved sweep, `twist`) and a hollow iron rail with mitered corners (linear sweep, SVG profile) |
| [operator-scatter-rocks.json](operator-scatter-rocks.json) | Rocky mound: rocks, pebbles and grass tufts scattered on a lathe mound, kept to the upward-facing slopes by a `facing` mask |
| [operator-fracture-pillar.json](operator-fracture-pillar.json) | Broken pillar: a fluted column cut by seeded, mostly level planes with the top pieces removed, a fallen drum split once, chips scattered around |
| [operator-attach-critter.json](operator-attach-critter.json) | Moss slime: eyes, horns and a hat attached to a sphere by direction, seated with `embed` |
| [operator-combined-stash.json](operator-combined-stash.json) | Abandoned stash: all four together, with a barrel, hoops, rivets, a lantern on the lid, a smashed crate, a rope and stones |
| [operator-branch-tree.json](operator-branch-tree.json) | Stylized oak: a seeded `grow` tree with a crown of leaf clusters at its `tips`, and knobs for depth, angle and trunk length |
| [operator-branch-roots.json](operator-branch-roots.json) | Old stump: explicit nodes with `via` points, a flat-cut root cap, a forked root and tapering round tips |
| [operator-loft-boat.json](operator-loft-boat.json) | Rowboat: a hull lofted from four profiles and hollowed by a smaller loft, with seats, oars and a `beam` knob on a section scale |
| [operator-combined-camp.json](operator-combined-camp.json) | Lakeside camp: a grown tree with crowns, a canoe lofted from ellipses, a lantern attached to a post, a mooring rope and scattered stones |

The report's `operators` list says what each operator did. Warnings appear in
`diagnostics` as usual, so `--strict` stops on them.

## sweep: a profile along a path

`sweep` is a part shape. It is the general form of `tube`, which is unchanged.

```json
{"id":"rope","shape":"sweep","material":"hemp",
 "path":[[-1.2,0.9,0],[0,0.7,0],[1.2,0.9,0]],"curve":"catmull-rom","steps":12,
 "profile":[[0.03,0],[0.015,0.026],[-0.015,0.026],[-0.03,0],[-0.015,-0.026],[0.015,-0.026]],
 "twist":1440,"taper":[1,0.8]}
```

| Field | Meaning |
|---|---|
| `path` | 2–256 points. `curve`: `catmull-rom` (default, centripetal, passes through every point), `linear` (sharp, mitered corners) or `bezier` (anchor, control, control, anchor, ...) |
| `steps` | samples per segment (default 8 for curves, 1 for linear) |
| `profile` / `holes` | the cross-section in the extrude format: a point array or an SVG path string with `M L Q C Z`, plus hole contours. `curveTolerance` as in `extrude` |
| `radius`, `innerRadius`, `sides` | shorthand for a round profile, or a pipe with a hole, instead of `profile` |
| `twist` | degrees the profile turns from start to end |
| `taper` | `[start, end]` profile scale |
| `closed` | joins the ends into a loop: no caps, and the seam matches. A closed sweep needs `twist` in whole turns (multiples of 360) and equal `taper` values |
| `caps` | `false` leaves an open sweep's ends open (the part becomes `surface:"open"`) |
| `up` | the profile's up direction at the start (default +Y; +X is used when the path starts vertical) |

The profile's X axis is the path's side and its Y axis is the up direction.
Frames are rotation-minimizing (double reflection), so the profile never
flips, even on vertical runs and helices. A loop spreads the leftover rotation
evenly along its length. Sharp `linear` corners are mitered so the wall keeps
its thickness. A turn sharper than about 155° is an error: add a point. When the
part has UVs (a textured material or a `uv` block), they run around the
profile and along the path in meters, divided by the profile perimeter (or by
the material's `uvTile`). That is the `auto` UV mode; another `uv` mode
projects as on other shapes. A sweep can also be a `solid` operand. Errors: `SWEEP`,
`SWEEP_PROFILE`, `SWEEP_TWIST`, `SWEEP_TAPER`, `LIMIT` (more than 80,000
triangles).

## scatter: seeded copies on a surface or in a box

```json
{"id":"rocks","scatter":{"on":"mound","item":{"use":"rock"},
 "count":14,"spacing":0.32,"seed":7,"scale":[0.7,1.3],"tilt":[0,12],
 "mask":{"facing":{"direction":[0,1,0],"maxAngle":40}}}}
```

| Field | Meaning |
|---|---|
| `item` | one part without `id`, `at`, `rotate`, `scale` or `skin` (`{"shape":"sphere",...}`), or one component use (`{"use":"rock"}`) |
| `on` / `region` | exactly one. `on` is a part id in the same `parts` list or component; copies land on its surface, area-weighted. `region` is `{min,max}`; copies stand on +Y at random points inside it |
| `count` / `density` | exactly one. `density` is copies per m² of eligible surface (or of the region's XZ footprint) |
| `spacing` | minimum distance between copies (Poisson-disk). Default 0 |
| `seed` | default 1 |
| `align` | `true` (default) turns each copy's +Y to the surface normal |
| `yaw`, `scale`, `tilt` | random `[min,max]` ranges: degrees about the normal, uniform scale, degrees away from the normal |
| `offset` | meters along the normal; negative sinks copies in |
| `mask` | `box` keeps points inside `{min,max}`; `facing` keeps faces within `maxAngle` degrees of `direction` |

Copies are named `<id>.0`, `<id>.1`, ... (with a component, `<id>.0/<part>`).
Each candidate takes the same seven random numbers, so raising `count` keeps
the existing copies and adds new ones. The report gives `requested`, `placed`,
`spacing`, `candidates` and the eligible `area`. When spacing and the mask
leave too little room, fewer copies are placed and `SCATTER_SHORT` warns. With
`--instancing` (or `instancing:'auto'`), copies of one item share one GPU
instancing group. At most 512 copies per node. Errors: `SCATTER`,
`SCATTER_ITEM`, `SCATTER_WHERE`, `SCATTER_COUNT`, `SCATTER_TARGET`,
`SCATTER_EMPTY`.

## fracture: seeded planar cuts through a solid

```json
{"id":"column","at":[0,0.16,0],"fracture":{
 "source":{"shape":"cylinder","radius":0.3,"height":1.6,"sides":16,"material":"marble"},
 "cuts":5,"seed":12,"spread":0.8,"orient":{"direction":[0,1,0],"maxAngle":45},
 "gap":0.01,"remove":{"above":1.1},"colliders":true}}
```

| Field | Meaning |
|---|---|
| `source` | one closed part without `id` (any shape, including `solid` and `sweep`). Not a component, an open surface, or a part with `surfaces` |
| `cuts` / `planes` | seeded cut planes, explicit `{at, normal}` planes, or both: at most 12 in total |
| `seed`, `spread` | default seed 1. A seeded plane passes through a random point within `spread` (0–1, default 0.6) of the source's half-size around its center |
| `orient` | keep seeded normals within `maxAngle` degrees of `direction` (for example, level cuts across a column) |
| `gap` | crack width: each side of every cut moves back by half of it |
| `explode` | move each piece this far away from the source center |
| `remove` | drop pieces whose center lies `above` or `below` a height, or `inside` a box |
| `colliders` | add a box collider around each kept piece |

Pieces are named `<id>.piece-0`, `<id>.piece-1`, ..., ordered by center
height, then x, then z. Each piece is a closed solid built with the solid
kernel, so it is valid for colliders and for `mesh-clearance`. Slivers under
0.5% of the source volume are dropped with reason `sliver`. The report gives
`cuts`, `sourceVolume`, `keptVolume`, each piece's `volume` and `center` (after
`explode`, in the fracture node's frame, the frame `remove` uses), and each removed piece with its reason. Fracture needs the solid
kernel, as `solid` does: the CLI, MCP and `buildAsync()` load it, but
`build()` without a kernel fails with `FRACTURE_KERNEL`. Other errors:
`FRACTURE`, `FRACTURE_SOURCE`, `FRACTURE_CUTS`, `FRACTURE_LIMIT` (more than 64
pieces), `FRACTURE_EMPTY`.

## attach: one item on another part's surface

```json
{"id":"eye-left","attach":{"to":"body","direction":[-0.35,0.25,1],
 "item":{"use":"eye"},"embed":0.05,"scale":1.2}}
{"id":"plaque","attach":{"to":"crate","face":"front","uv":[0.5,0.3],
 "item":{"shape":"box","size":[0.3,0.02,0.2],"material":"brass"},"embed":0.01}}
```

| Field | Meaning |
|---|---|
| `to` | a part id in the same `parts` list or component |
| `face` + `uv` | a named face (un-beveled boxes and meshes) and a 0–1 point in its chart, as face UV projection uses it (default `[0.5,0.5]`) |
| `direction` + `through` | or look at the part from `direction`; the item goes where that ray first meets the surface. The ray aims at the part's bounds center, or at `through` |
| `align` | `true` (default) turns the item's +Y to the surface normal |
| `spin` | degrees about the normal |
| `offset` | meters along the normal |
| `embed` | sink the item's lowest point (along local -Y) this deep below the surface |
| `scale` | uniform item scale |

The attach node becomes its item, under the attach node's id. The report
gives the contact `point` and `normal` in world space, the `gap` to the target
at the closest point, and the `penetration` depth. These are measured on the
built meshes, as `adorn` measures them. `ATTACH_DETACHED` warns when the item
floats further off than its `offset` asks for. `ATTACH_INTERPENETRATING` warns
when it sinks deeper than its `embed` asks for. An item without `embed` has
its origin on the surface, so a centered item sinks halfway and warns. Set
`embed: 0` to seat its lowest point on the surface. Errors: `ATTACH`,
`ATTACH_ITEM`, `ATTACH_WHERE`, `ATTACH_TARGET`, `ATTACH_FACE`, `ATTACH_POINT`,
`ATTACH_MISS`.

## branch: a graph of radii as one welded mesh

`branch` is a part shape. It turns a tree of points with radii into one
closed mesh: tubes between the nodes, smooth convex joints where limbs meet,
and capped ends. Give either explicit `nodes` or seeded `grow`.

```json
{"id":"stump","shape":"branch","material":"bark","shade":"smooth","crease":70,
 "nodes":[{"id":"top","at":[0,0.62,0],"radius":0.26},
  {"id":"base","parent":"top","at":[0,0.18,0],"radius":0.31},
  {"id":"root-a","parent":"base","at":[0.7,-0.02,0.1],"radius":0.03,"base":0.15,"via":[[0.3,0.1,0.03]]},
  {"id":"root-b","parent":"base","at":[-0.6,-0.02,0.4],"radius":0.03,"base":0.15}],
 "rootCap":"flat","tipCap":"round"}
{"id":"tree","shape":"branch","material":"bark",
 "grow":{"depth":3,"splits":2,"angle":35,"length":1,"radius":0.1,"seed":4},
 "tips":{"item":{"use":"crown"},"count":2,"spread":0.2}}
```

| Field | Meaning |
|---|---|
| `nodes` | 2–512 nodes. The first is a root. Each other node names its `parent` by `id` or index (an earlier node) and gives `at` and `radius`. `base` is the radius where its limb leaves the parent (default: the parent's radius, or at a fork the area-preserving share of it). `via` adds up to 8 points along the limb. `sides` overrides the ring sides for that limb |
| `grow` | seeded growth instead of `nodes`: `depth` (0–8 fork levels), `splits` (1–4 children per fork, default 2), `angle` (degrees from the parent, default 35), `length` (trunk length, default 1), `radius` (trunk radius, default 0.1), `lengthFalloff` (default 0.75), `radiusFalloff` (default 0.65), `seed`, `gravity` (-1 to 1: droop or lift), `gnarl` (0–1 bend and jitter, default 0.2), `spin` (degrees each level turns, default 137.5), `leader` (one child keeps going straight), `direction` (default +Y) |
| `sides` / `minSides` | ring sides for the thickest limb (default 8) and the least any limb gets (default 4). Thinner limbs get fewer, by the square root of their radius |
| `curve`, `steps` | `catmull-rom` (default, 3 steps per segment) or `linear` (1 step) through each limb's nodes and `via` points |
| `tipCap`, `rootCap` | `round` (a low dome) or `flat`. Defaults: round tips, flat root |
| `maxTriangles` | refuse a larger mesh (default 20000, at most 80000) |
| `tips` | items at the free ends, as `scatter` places them: `item`, `count` per tip (1–16), `spread` (meters around the tip), `scale`, `yaw`, `offset` (along the tip direction), `align` (default false: items stay upright), `seed`, `minDepth` (only tips at least this many forks deep) |

Every joint is the convex hull of the rings that meet there, so the mesh is
watertight and 2-manifold by construction: no seams, and no tube passes
through another. Rings move out along their limbs until the hull clears them.
When a limb is too short for its fork, `BRANCH_JOINT` names it; with `grow`
the message suggests a wider `angle`, less `gravity`, a thinner `radius` or
another `seed`. Grown trees are deterministic and stable: each node's
randomness comes from its place in the tree, so raising `depth` adds limbs
and keeps the ones already there. A child's radius is capped at a tenth of its
length, so falloffs do not make stubby limbs.

The report gives `nodes`, `segments`, `joints`, `tips`, `maxDepth` (the most
forks between a tip and the root), `triangles`, and `placed` for tip items.
Tip copies are named `<id>.tip-0`, `<id>.tip-1`, ... At most 512 copies.
Errors: `BRANCH`, `BRANCH_NODES`, `BRANCH_GROW`, `BRANCH_JOINT`,
`BRANCH_LIMIT` (too many nodes, or over `maxTriangles`), `BRANCH_TIPS`.

## loft: blended sections along a path

`loft` is a part shape. It places cross-sections along a path and blends
between them: a hull from a few rib profiles, a limb from circles of changing
size, a bottle from a circle that turns square.

```json
{"id":"hull","shape":"loft","material":"wood",
 "path":[[0,0,-1.1],[0,0,1.1]],"curve":"linear","interpolation":"smooth",
 "sections":[
  {"at":0,"profile":[[-0.42,0.34],[-0.3,-0.16],[0,-0.22],[0.3,-0.16],[0.42,0.34]]},
  {"at":0.45,"profile":[[-0.55,0.3],[-0.36,-0.24],[0,-0.3],[0.36,-0.24],[0.55,0.3]],"scale":1},
  {"at":1,"profile":[[-0.03,0.5],[-0.015,-0.02],[0,-0.1],[0.015,-0.02],[0.03,0.5]]}]}
{"id":"limb","shape":"loft","material":"skin","sides":10,
 "path":[[0,0,0],[0.1,0.5,0],[0,1,0.1]],
 "sections":[{"radius":0.12},{"ellipse":[0.09,0.06],"rotate":15},{"radius":0.05}]}
```

| Field | Meaning |
|---|---|
| `path`, `curve`, `steps`, `up` | as in `sweep`, with the same rotation-minimizing frames |
| `sections` | 2–32 sections. Each has exactly one of `profile` (an extrude outline: points or an SVG path), `radius` (a circle) or `ellipse` (`[x, y]` radii), plus optional `at` (0–1 along the path, on every section or none; default evenly spaced), `rotate` (degrees) and `scale` (a number or `[x, y]`) |
| `sides` | points around circles and ellipses (default 12) |
| `interpolation` | `linear` or `smooth` (monotone cubic: no overshoot between sections) |
| `divisions` | extra rings between sections (default 4 when smooth, 0 when linear). Path samples always add rings |
| `caps` | `false` leaves the ends open (the part becomes `surface:"open"`) |

Sections are matched so the loft never twists. When every section is a
profile with the same number of points, or every section is a circle or
ellipse, point k of one section meets point k of the next (`match:"points"`).
Otherwise each loop starts where the +X ray from its center leaves it, is
anchored at its +Y, -X and -Y crossings too, and is resampled at every
section's points (`match:"length"`), keeping all corners. Write profiles
counterclockwise with the first point where you want the seam. UVs run around
the section and along the path in meters, as on a sweep. A loft can be a
`solid` operand; its report then carries `operand`, such as `"operands.0"`.
The report gives `sections`, `match`, `ringVertices`, `rings` and `triangles`.
Errors: `LOFT`, `LOFT_SECTION`, `LOFT_LIMIT` (more than 512 points around or
80,000 triangles), `SWEEP` (path frames).

## Knobs and revise

Operator parameters are numeric fields like any other, so knobs bind them:

```json
"knobs":{
 "rock-count":{"range":[4,40],"step":1,"bind":[{"part":"rocks","field":"scatter.count","round":true}]},
 "rope-twist":{"range":[0,2880],"step":90,"bind":[{"part":"rope","field":"twist"}]},
 "pillar-cuts":{"range":[1,8],"step":1,"bind":[{"part":"column","field":"fracture.cuts","round":true}]},
 "tree-depth":{"range":[1,5],"step":1,"bind":[{"part":"tree","field":"grow.depth","round":true}]},
 "beam":{"range":[0.8,1.2],"step":0.05,"bind":[{"part":"hull","field":"sections.1.scale"}]}}
```

A bound field must already hold a number, so write `"scale":1` on a section
you want a knob to drive.

`revise` with `{"change":[{"knob":"rock-count","toward":"+"}]}` adds rocks
until the triangle budget or the knob's range stops it, and names which one
did, as in `rivets 25 exceeds the recipe's triangles budget 600 (612)`.
With `tree-depth` and a triangle budget, the same request finds the tallest
tree that fits.

## Rules that hold for all six

- Targets (`on`, `to`) and generated nodes live in the operator's own `parts`
  list or component. An operator inside a group or component use is placed
  with it, including mirror copies.
- `item` and `source` take no `id` or transform: the operator sets them. Put
  fixed offsets inside a component and use it.
- LOD `sides` caps apply to sweeps with `radius`, lofts, branches (their
  `sides`, `minSides` and node `sides`), operator items, branch tip items and
  fracture sources.
- Fracture pieces, scatter copies and branch tip items become ordinary parts in `report.parts`,
  so `inspect --part` and engine naming see them by id. `patch` and LOD
  `drop` work on the recipe, so they take the operator node's id.

## Generator replacement: a ruin-arch chip

`ruinArch` (see [RUIN-ARCH.md](RUIN-ARCH.md)) chips a stone by moving one
outer corner of its voussoir inward. The test suite rebuilds that with
operators. It fractures the unchipped stone (a `breaks` amount of 0, with
`surfaces` removed) along the two new edges, through the moved corner, and
removes the corner piece with `remove.inside`. For the plan `{opening:[1.2,1.4],
rise:0.5, thickness:0.3, depth:0.4, seed:4, weather:0.65}`, stone 3 at amount
0.45:

| | ruinArch | fracture |
|---|---|---|
| volume | 0.014861 m³ | 0.014874 m³ (+0.09%) |
| symmetric difference | | 1.05% of the stone volume |
| triangles | 34 | 82, in 3 pieces |

The result is not byte-identical, for three reasons. ruinArch reshapes the
stone's relief facet after the chip (`facetRelief`), and planar cuts cannot
follow it. The planes run past the notch, so they also split the rest of the
stone into pieces. And fracture drops face finishes (`surfaces`). Use
operators to compose new props. Keep `ruinArch` when you need its masonry
rules. See [MIGRATION.md](../MIGRATION.md).

## Generator replacement: coral-growth as one branch

`coralBranch(options)` (exported by the package) runs `coralGrowth` unchanged
and rebuilds its sampled centerlines as one `branch` part: the same points,
radii and sides, with linear limbs, and each fork splitting its parent's
polyline where it starts. For the first recipe in
[CORAL-GROWTH.md](CORAL-GROWTH.md) (seed 148):

| | coral-growth | branch |
|---|---|---|
| parts | 6 capped tubes, overlapping at forks | 1 closed part: 36 nodes, 4 joints |
| triangles | 480 | 556 |
| volume | 0.0271979 m³ (union of the tubes) | 0.0280074 m³ (+2.98%) |
| symmetric difference | | 6.36% of the coral volume |

The result is not byte-identical. coral-growth emits separate tubes that pass
into each other, with their own frames, and caps each end. branch welds the
forks with hull joints that fill the crotch a little (most of the extra
volume), and turns its rings with rotation-minimizing frames. Ridged profiles
are not carried over: branch rings are round. Sprigs that start close
together share one joint. Use `branch` for new trees and corals that must be
one watertight mesh. Keep `coralGrowth` when you need its exact tubes, ridges
or per-branch parts. See [MIGRATION.md](../MIGRATION.md).
