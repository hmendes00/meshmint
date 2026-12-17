# Coral growth: compose a branching silhouette

Use `coralGrowth` for staghorn, dead twigs, reef growth and similar layered
silhouettes. Author the few main gestures, then parent the accents instead
of tracing every tube endpoint. The output is normal MeshMint recipe parts
in meters, with no custom renderer or dependency.

~~~js
import { build, coralGrowth } from './dist/index.js';

const colony = coralGrowth({
  id: 'reef', material: 'coral', seed: 148, sides: 7, segments: 5,
  maxTriangles: 1000,
  roots: [{
    id: 'spine', at: [0, .02, 0], aim: [-.12, 1, .07],
    length: 1.25, radius: .14, tip: .22, bend: .11,
    forks: [{
      id: 'left-fan', at: .52, length: .82, radius: .68,
      spread: 53, azimuth: 180, bend: .22,
      forks: [{ id: 'split', at: .64, length: .60, radius: .61, azimuth: -12 }]
    }],
    sprigs: { count: 3, from: .53, to: .87, azimuth: 10, variation: .14 }
  }]
});
const asset = build({
  name: 'Reef', palette: { coral: '#b7807d' },
  parts: colony.parts, budget: { triangles: 1000 }
}, { strict: true });
~~~

- **Start broad.** Each root chooses a location, aim, axial length and
  start radius. Positive bend sweeps right; negative bend sweeps left.
  Default fan normal is +Z; set `normal` when the main fan faces away
  from the default camera. Use one strong fork and a smaller counterweight
  rather than a uniformly symmetric spray.
- **Art direct each tier.** A fork's `at` locates its center on the
  parent sweep. Its `length` is a parent-length ratio and `radius`
  is a ratio of the parent's actual radius at the attachment. Its
  `spread` tilts away from the parent tangent; `azimuth` turns the
  spread around that tangent (0 right, 180 left, 90 toward the plane
  normal). A nested fork follows its ancestors automatically. 
  `tip` is final/base radius; `bend` controls the sideways arc.
- **Add little structure last.** `sprigs` places count accents over
  the chosen `from`–`to` span, alternating around the parent. Seeded
  `variation` (0–.45) changes only sprig length, spacing and angles.
  Explicit branch names and controls remain exact.
- **Count before bake.** Each closed branch uses
  `2*sides*segments + 2*(sides-2)` triangles. `report` exposes bounds,
  authored branch IDs, sampled centerlines, parent IDs and total triangles.
  The helper throws when your requested graph does not fit the budget;
  it never silently prunes sprouts.

The fast-path recipe uses separately capped branches deliberately
intersecting at their roots. It is **not** a welded single surface;
arbitrary authored roots may overlap or collide with scenery. Keep sprig
tips above several pixels and keep the root caps buried or embedded in a
pedestal. Check any play opening against the compiled GLB with
[mesh clearance](MESH-CLEARANCE.md). For close-up real union, the helper also
returns `brushes`, ordinary HeroSculpt pressure strokes from the same sampled
tree. Use that only with separately tested work, triangle and bounds
settings; direct branch meshes are the predictable low-poly mode.

## A quick staghorn silhouette

For fuller projecting clusters in a reef prop, add `profile: 'staghorn'`
to the same recipe or `"profile": "staghorn"` in JSON. Start with two or
three deliberately different root gestures and a few main splits. The
profile inserts up to three short curved tips on bare branch ends, with
seeded variation and a small out-of-plane fork. Shape the big negative
spaces with the explicit branches; the generated tips are only accents.
Give a terminal axis its own upper `forks` or `sprigs` to author that cluster
instead. Forks in the lower three quarters leave the parent crown available. The profile may still accent their bare child tips.

The preset rounds the mesh ends and spends the remaining budget
round-robin on the longest eligible terminals after keeping **all**
explicit forks and requested sprigs. IDs end in `-fan1` through `-fan3`.
With tight budgets some or all fans are omitted; inspect `report.branches`
for actual output. Changing the seed affects generated fans and sprigs, not
authored branch centerlines. Rounded branches cost
`2*sides*segments + (sides-2) + 3*sides` triangles each; the preset's default
budget is 3,000. Ordinary coral recipes have unchanged output and limits.
The optional fused sculpt brushes already have rounded implicit ends.

## Fewer, heavier trunks with readable gaps

Choose `profile: 'stout'` when the prop will be seen at gameplay size and
small forks become noise. The preset **does not add branches**. Instead it uses
blunt rounded ends, thicker default tips, flared bases, and low geometric
ridges that survive neutral lighting without textures. Use 4–6 thick main
trunks for a broad colony, then give each the space for 1–3 bold forks.
Vary `aim`, `bend`, and `azimuth` across front and back (not just left/right).
Keep their crowns separated in at least two views. Anchor the trunk caps in a
shared low footing or a separate pedestal; the preset won't merge them.

~~~json
{
  "id": "reef",
  "material": "clay",
  "profile": "stout",
  "sides": 8,
  "segments": 5,
  "maxTriangles": 2800,
  "roots": [{
    "id": "west", "at": [-0.26, 0.15, 0], "aim": [-0.32, 1, 0.12],
    "length": 1.25, "radius": 0.16, "bend": -0.12,
    "forks": [{
      "id": "shoulder", "at": 0.51, "length": 0.55, "radius": 0.87,
      "spread": 43, "azimuth": 163, "bend": 0.08
    }]
  }]
}
~~~

Use the object as the options of a `coral-growth` entry in
[`form-build`](FORM-BUILD.md), or pass it to `coralGrowth`. The profile raises
the maximum relative fork radius to .94 (.76 for the other profiles).
Default unflared `tip` ratios are .64 for trunks and .69 for forks; set
`tip` to taper selected ends. `flare` on a root or fork adds 0–.8 of its
unflared radius at the origin, falling off along the first section. Stout
uses .44/.18 for trunks/forks by default; `flare: 0` disables it locally.
The ridge amplitude `ridges` ranges from 0 to .24, default .14 for stout
and zero otherwise. At a fixed polygon count, it displaces ring vertices;
use 8–12 sides for distinctive ribs. Ridges don't change the sampled
center/radius strokes and are not part of the optional fused HeroSculpt.
Either control is opt-in for older profiles. Editing a named fork doesn't
reroll the rib phases or geometry of other branches.

Stout has the same per-branch triangle cost as rounded staghorn, with no
automatic branch budget use: `2*sides*segments + (sides-2) + 3*sides`.
At 8 sides and 5 segments that's 110 triangles per branch. Spend the
remaining triangles on the silhouette first, not more sprigs.

Use `bend` to arcsweep across a branch's starting plane, and optional
`curl` (−.62 to .62) to steer the tip **out of that plane** without
moving the root. A little curl can separate overlapping horns in the
gameplay camera, not only from the front. Nested forks still follow
their parent's new tangent. If left off (or zero), the path is unchanged.

## Bake the same authored growth as one fused mesh

If the overlapping branch seams read like glued sticks, try the fused bake
instead of adding twigs. It uses the original named branch centers and
pressure radii, then meshes their smooth union and reduces it against a
triangle limit. Source edits still use the compact form; the output is
one smooth, indexed, untextured GLB, not one editable output mesh per
branch. It does not retain the fast path's ridges, individual branch
surfaces, or exact silhouette. Recheck after packing, particularly at
root junctions and narrow gaps. This is not an exact mesh-lock workflow.

~~~sh
node cli.mjs coral-fuse coral-form.json fusion.json new-fused-coral
~~~

A standalone form containing one `coral-growth` group can use an empty
`fusion.json` (`{}`). This reuses form placement and starts at a 2,800
triangle limit unless the source specifies a limit. If the trunks are
separate, add a shared ellipsoid footing. If the fast version already has
one or more authored pedestal boxes, explicitly replace **all** of their
IDs and supply the new foundation, as in this example for an asset with
one source box named `pedestal`:

~~~json
{
  "replaceParts": ["pedestal"],
  "foundation": [
    {"id": "holdfast", "at": [0, 0.14, 0], "radii": [0.48, 0.17, 0.34]}
  ],
  "ground": true,
  "maxTriangles": 2600
}
~~~

Foundation positions and elliptical radii are local to the coral group.
`blend` optionally sets the foundation's blend in meters (default .028).
`joinBlend` can override the generated branch blend distances globally;
small increments preserve separate fingers, excessive blend can close a
meaningful gap. For coarse textured geometry instead of perfectly smooth
branches, try `"relief":{"amplitude":0.012,"wavelength":0.14,"seed":15}`.
These are local meters; the amplitude is limited to a quarter of the
wavelength (and no more than 2 m). Keep the wavelength large enough for
the sampled grid and gameplay camera. This perturbs the surface, not
the finish, and may affect silhouette and taper.

The bake requires one connected closed component, and
never drops unrelated scene members or bypasses the approved form budget.
Other parts (sockets, rigs, multiple forms or detailed scene assets)
belong in a separate scene, after the bake.

Optional `levels` is a descending list of long-axis grid resolutions;
omit it to select bounded grids (64, 52, 44, 36, 28, excluding tiers
beyond the work cap). `maxError` sets the decimator tolerance in meters
(default .014); it is an internal simplification tolerance, not a
certified maximum point-to-surface error. `maxFieldEvaluations` caps
work per grid; omit to stay under 30 million brush/segment evaluations.
If the bake fails to keep a thin split, strengthen the split or set
an appropriate grid and triangle budget explicitly. Inspect the GLB at
gameplay scale. The output includes both source JSON files, the GLB, an
export report and SVG views; it does not include a per-face recipe.
