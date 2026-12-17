# Audit a 3D route against the exported collision boxes

Run this against the GLB you will hand to the game. MeshMint reads named collider metadata and world transforms from the active scene, not recipe dimensions or visible triangles.

```sh
node cli.mjs route-clearance asset.glb route.json
```

```json
{
  "body": { "size": [0.625, 1.5, 0.5], "offset": [0, 0.75, 0] },
  "points": [[0, 0, -2], [0, 0, 2]],
  "contact": "allow"
}
```

Coordinates and size are XYZ in glTF world meters. Points are translated along a polyline without turning the body's AABB; `offset` shifts a route point to the body's center. This example anchors at the feet. The default `"contact":"allow"` allows boundary-only contact (e.g. feet touching a deck) but blocks positive overlap. Use `"contact":"block"` to fail on touching, including endpoints. `ignore` takes exact collider IDs when you intentionally exclude particular support or nonblocking markers; a typo is an error.

The checker analytically intersects every route segment with the static boxes expanded by the player's half-extents. It does not sample at discrete points. For a failure, the JSON receipt gives the first collider, segment index (zero-based), entry/exit fractions, entry point and overlap witness. When contact is allowed, the entry position may be the just-touching boundary; the witness is inside the positive overlap interval. When contact blocks, the witness may be exact tangency. Route failures exit nonzero while returning the receipt. A CLI/format failure emits a diagnostic on stderr instead.

**Scope:** static named MeshMint box-collider metadata, not render meshes, full collision meshes, capsules, animation, floor support, step-up behavior, or a particular engine controller. World-axis-aligned transforms may include translation, scaling, and axis permutations; rotated/sheared boxes and animated collider ancestors are rejected. Quarter-turn rounding is enclosed in the measured bounding box. Audit the actual engine's collision import and character controller separately.
