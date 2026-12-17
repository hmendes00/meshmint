# Fit a static asset without moving mount points

Use `fitStaticAsset(glb, {axis, map})` to apply one piecewise-linear coordinate
fit in **world meters** to already-baked static triangle art. An agent can
widen the throat of a doorway, compress one section of a prop, or resize a
strip while pinning the ends. This edits a **copy** of the GLB, not its
original source recipe.

```ts
import { readFileSync, writeFileSync } from 'node:fs';
import { fitStaticAsset, auditMeshClearance } from './dist/index.js';

const original = readFileSync('door.glb');
const result = fitStaticAsset(original, {
  axis: 'x',
  map: [[-0.88, -0.88], [-0.36, -0.51], [0.36, 0.51], [0.88, 0.88]],
});
const clearance = auditMeshClearance(result.glb, {
  zones: [{ id: 'play-opening', min: [-0.50, 0.08, -0.72], max: [0.50, 1.53, 0.72] }],
});
if (!clearance.ok) throw Error('Art still overlaps the required opening.');
writeFileSync('door-wide.glb', result.glb);
```

Each knot is `[inputMeters, outputMeters]`; both columns must strictly
increase. First and last knots must map to themselves so the outside is an
identity transform. Intermediate identity knots can pin additional areas.
The fit moves only vertex geometry; node transforms, sockets, physics
collider metadata, triangle indices, materials and UV coordinates do not
move. If a collider is meant to follow an art change, revise it separately
and test playability. Shared geometry is reused for matching world poses;
different poses can get independent mesh payloads. Inspect their byte size
and instancing cost before release.

Input is a self-contained static one-scene GLB with ordinary uncompressed
float-position triangles, and without morph targets, skins, animations or
required extensions. Nested affine transforms (including rotation and scale)
are supported. Normal and tangent directions use the local segment's
Jacobian. At an interior knot the right segment supplies the slope; at the
outer two knots the identity slope is used. This is not a crease or a perfect
reconstruction of smooth normals across knots. The tool does not split
triangles or change the UV layout, so wide triangles can bridge multiple map
segments and textured art can stretch. Review the actual fitted render and
rerun the gameplay checks on the returned GLB.

To preserve a crown above the playable opening, add
`taper: { axis: 'y', full: 1.55, stop: 1.80 }` to an X fit. The whole map
applies at or below `full`, fades with a smoothstep to `stop`, and becomes
identity at and above `stop`. The taper axis must be perpendicular to the
fit axis, with increasing world coordinates. Normals and tangents also
account for the taper's shear. Surface vertices in the upper identity band
are unchanged, but a triangle that crosses a band edge is not split; review
the actual crown pixels and measure the gameplay opening after fitting.

Plain static GLBs also discard replaced, now-unreferenced accessors and
buffer views. Inputs with optional extensions, sparse accessors, or unused
mesh definitions conservatively skip this packing step. Distinct instances
that need different deformations can still require duplicated geometry.
The report contains original and output GLB byte counts.
