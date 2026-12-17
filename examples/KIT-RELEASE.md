# One change across a modular asset kit

Fit a new playable opening through every member of a modular kit. Check the
actual exported art, the world grid connections, and the approved source
version before publishing. Input assets can come from MeshMint or another
modeler.

~~~json
{
  "profile": {
    "triangles": [1250, 2250],
    "width": [1.98, 2.02],
    "height": [1.90, 2.15],
    "depth": [0.30, 0.68],
    "floor": [-0.006, 0.012],
    "centerX": [-0.01, 0.01],
    "keepTriangleCount": true,
    "boundsTolerance": 0.002,
    "markers": [
      {"id":"mate-west","at":[-1,0.08,0],"identityBasis":true},
      {"id":"mate-east","at":[1,0.08,0],"identityBasis":true}
    ],
    "zones": [
      {"id":"opening","min":[-0.47,0.08,-0.72],"max":[0.53,1.53,0.72]}
    ],
    "openingFit": {
      "zone": "opening",
      "axis": "x",
      "from": [-0.36,0.36],
      "anchors": [-0.88,0.88],
      "margin": 0.015,
      "taper": {"axis":"y","full":1.65,"stop":1.87}
    }
  },
  "assets": [
    {"id":"stone","file":"approved/stone.glb"},
    {"id":"coral","file":"approved/coral.glb"},
    {"id":"timber","file":"approved/timber.glb"}
  ]
}
~~~

~~~sh
node cli.mjs kit-check profile.json
node cli.mjs kit-release profile.json fresh-kit
~~~

- **Check vs release.** kit-check performs the same fit and checks but writes
  no models. kit-release stages all replacements and publishes only when
  every member passes. Use a new output directory. Source files never
  change. A rejected member's JSON names the exact gate; no partial kit
  is published. Normal CLI input errors are JSON on stderr.
- **Shared opening.** The fit derives a monotonic world-axis map from the old
  opening to the named target zone plus margin. It first checks the old
  opening. Set fixed exterior anchors, then optionally taper the change
  perpendicular to the width axis if the crown should stay intact. Very
  coarse faces crossing the taper can still change visually. For non-doorway
  uses, specify a member-specific [asset-fit plan](ASSET-FIT.md) instead.
- **Outside tools.** To check edited exports without applying a fit,
  omit openingFit and provide each member's revised file and baseline file
  when preservation is required. expectedSha256 optionally pins file
  byte-for-byte. Use relative GLB paths inside the manifest directory.
  Maximum 24 assets.
- **Limits.** The operation fits static visual triangles, not physics
  objects, textures or rigs. UVs remain authored; stretching can change
  texel density. Shared geometry may need multiple shapes after fitting,
  increasing file size. Review the style at game size. For a direct
  clearance diagnostic, see [mesh clearance](MESH-CLEARANCE.md).
