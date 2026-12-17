# Check visible 3D art against a play opening

A collider can leave a passage clear even though the art covers it, for
example with a ribbon, a decorative rib or a thin plank that crosses the
opening. Check the triangle surface of the actual exported GLB separately
from the engine’s gameplay collision setup.

```json
{"zones":[{"id":"walk-through","min":[-0.36,0.08,-0.95],"max":[0.36,1.33,0.95]}]}
```

```sh
node cli.mjs mesh-clearance gate.glb corridor.json
```

This zone is 0.72 m wide and 1.25 m high. Extend its depth past both sides of
the gate to represent a straight crossing. The zone is in world XY/Z axes
and meters. If your camera or route is oblique, this is not a swept
capsule: put the gate in an axis-aligned asset frame and run the appropriate
engine test too.

- The check evaluates world-transformed exported triangles. It does not
  infer collision from a material, estimate occlusion from a screenshot,
  or sample a few centerline rays. Tangencies count as hits; avoid putting
  the lower bound exactly on an intended floor surface.
- Stdout contains a JSON report with one result per named zone, the number
  of intersecting triangles, and the first node/primitive/triangle and its
  three world vertices. Exit 1 means a hit. Bad inputs emit diagnostics on
  stderr. Review the actual location before changing the asset.
- The file must be a plain static GLB with uncompressed float positions and
  standard indexed or unindexed triangles. The test ignores zero-area
  triangles and does not interpret alpha, vertex displacement, skirts, or
  animation. Hidden artwork must be omitted from the checked asset if it
  should not count. Limit: 64 boxes, 300,000 triangles, three million
  triangle/zone pairs.
- A zone that no triangle touches can still be buried inside solid art.
  Each zone also reports the `windingNumber` of the exported surface at its
  center and `enclosed: true` when no triangle touches it and that center is
  inside the art; an enclosed zone fails the check. Meshes built with
  `surface: "open"` (cards, foliage) still count as hits but add nothing to
  the winding number, because a card has no inside. The result then lists
  `openTriangles` and an `open-surface-containment` entry in `unchecked`.
  Open sheets in GLBs from other tools are not flagged and still count.
  This is a containment test of the zone center against the visible
  surface, not a swept or capsule test. For a doorway, span from outside
  the asset to outside the other side. For actual
  collision boxes see [route clearance](ROUTE-CLEARANCE.md). For shipping,
  also check with the game’s real collider and controller.
