# Composable operators: sweep, scatter, fracture, attach

Four general recipe nodes cover work that otherwise needs a dedicated
generator: cables, rails and hoops (`sweep`), rivets, rocks and grass
(`scatter`), broken pillars and crates (`fracture`), and eyes, handles and hats
(`attach`). They are ordinary recipe nodes. Knobs, `revise`, `inspect`,
`preview`, `lod` and `--engine` work on them unchanged. Each one is
deterministic: the same recipe gives the same GLB bytes. A recipe that does not
use them builds exactly as before.

```sh
node cli.mjs preview examples/operator-combined-stash.json look-1
node cli.mjs examples/operator-scatter-rocks.json rocks-out --strict --instancing
```

| Example | What it shows |
|---|---|
| [operator-sweep-rail.json](operator-sweep-rail.json) | Dock rail: a twisted three-strand rope sagging between posts (curved sweep, `twist`) and a hollow iron rail with mitered corners (linear sweep, SVG profile) |
| [operator-scatter-rocks.json](operator-scatter-rocks.json) | Rocky mound: rocks, pebbles and grass tufts scattered on a lathe mound, kept to the upward-facing slopes by a `facing` mask |
| [operator-fracture-pillar.json](operator-fracture-pillar.json) | Broken pillar: a fluted column cut by seeded, mostly level planes with the top pieces removed, a fallen drum split once, chips scattered around |
| [operator-attach-critter.json](operator-attach-critter.json) | Moss slime: eyes, horns and a hat attached to a sphere by direction, seated with `embed` |
| [operator-combined-stash.json](operator-combined-stash.json) | Abandoned stash: all four together, with a barrel, hoops, rivets, a lantern on the lid, a smashed crate, a rope and stones |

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

## Knobs and revise

Operator parameters are numeric fields like any other, so knobs bind them:

```json
"knobs":{
 "rock-count":{"range":[4,40],"step":1,"bind":[{"part":"rocks","field":"scatter.count","round":true}]},
 "rope-twist":{"range":[0,2880],"step":90,"bind":[{"part":"rope","field":"twist"}]},
 "pillar-cuts":{"range":[1,8],"step":1,"bind":[{"part":"column","field":"fracture.cuts","round":true}]}}
```

`revise` with `{"change":[{"knob":"rock-count","toward":"+"}]}` adds rocks
until the triangle budget or the knob's range stops it, and names which one
did, as in `rivets 25 exceeds the recipe's triangles budget 600 (612)`.

## Rules that hold for all four

- Targets (`on`, `to`) and generated nodes live in the operator's own `parts`
  list or component. An operator inside a group or component use is placed
  with it, including mirror copies.
- `item` and `source` take no `id` or transform: the operator sets them. Put
  fixed offsets inside a component and use it.
- LOD `sides` caps apply to sweeps with `radius` and to operator items and
  fracture sources.
- Fracture pieces and scatter copies become ordinary parts in `report.parts`,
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
