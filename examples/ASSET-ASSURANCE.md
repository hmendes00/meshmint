# Verify the asset, not just the recipe

Set the pass conditions before making the edit. Keep the original and the candidate as separate artifacts. The checks below provide deterministic evidence with explicit limits, not an automatic art approval.

## Keep the shipped interface during an edit

```sh
node cli.mjs revision-check before.glb after.glb contract.json
```

Start the contract from a profile that names the kind of edit, then add budgets:

```json
{"profile":"materials-only","budget":{"triangles":3500,"draws":3}}
```

| Profile | May change | Must stay |
|---|---|---|
| `art-only` | geometry, materials | sockets, colliders, clip names and every keyframe |
| `materials-only` | materials, colors, textures | the above plus world-space geometry of every mesh node |
| `animation-only` | keyframes | sockets, colliders, clip names and geometry |

A profile fills only options you leave out, so `{"profile":"art-only","exactMotion":false}`
relaxes keyframes again. The result's `checked` list is the scope of a pass;
`unchecked` names everything else and the option that would check it.
Geometry is compared per mesh node path, in world space, to `meters`
tolerance (default 1 mm).

## Continuous motion contacts

```sh
node cli.mjs character-motion actor.json grip-review.json
```

Use `continuous:{}` (optional `maxDepth`, `maxIntervals`) in the review JSON to request continuous plant and grip distance bounds. A sampled maximum alone is not an upper bound on motion between samples. Pick meaningful named markers, an actual contact window and a tolerance in meters. A reported failure has a witness time. Treat an inconclusive result as not passed; don't quietly replace it with a successful sampled check. Continuous checks target transform markers, not deforming mesh collision, physics, or joint-angle constraints.

## Revise a named visual region

```sh
node cli.mjs character-review wardrobe-review.json wardrobe-report --strict
```

For registered original/revision captures, use a `scope` such as
`{"id":"wardrobe-zone","minChangedPixels":100,"maxOutsidePixels":0,"pixelTolerance":0}`.
Name the original capture's mask as the allowed region. For a silhouette expansion, use an explicit pre-approved mask in each registered sample instead of letting the candidate define its own allowed pixels. Use the protected `parts` rules independently (including `maxSupportLoss` to detect movement of registered visible pixels) for things like eyes, hands, or tools, even if they overlap the scope. A minimum change rejects a no-op edit; the outside cap catches collateral changes. Use consistent pose, camera, render settings and transparency. This checks the selected capture set, not arbitrary poses or views.

## Prove a sprite repack preserves the reviewed frames

```sh
node cli.mjs sprite-equivalence reviewed-atlas packed-manifest.json
```

Use [the sprite pack manifest](SPRITE-PACK.md) for actual shipped PNG textures:
```json
{
  "format":"meshmint.sprite-pack.v1", "frameSize":[64,64], "pivot":[32,48],
  "textures":["packed.png"],
  "clips":{"idle":{"duration":1,"loop":true,
    "frames":[{"time":0,"texture":"packed.png","rect":[2,4,14,21],"offset":[25,27],"rotate":0}]
  }}
}
```
Frame rectangles are in texture pixels. `offset` and pivot are in unrotated logical pixels. Rotation `90` means the packer stored the crop clockwise. Multiple frames can reference the same stored region. The check reconstructs and compares visible RGBA, clip/frame times, pivots and cues. Transparent RGB does not affect visible equality. It does not establish runtime texture sampling, mipmaps, GPU memory, or WebP parity. Shipping size remains a separate check.

## Prove the full player envelope can traverse an exported passage

```sh
node cli.mjs route-clearance room/model.glb route.json
```

Example plan: `{"body":{"size":[0.5,1.6,0.5],"offset":[0,0.8,0]},"points":[[0,0,0],[5,0,0]]}`.
See [route clearance](ROUTE-CLEARANCE.md) for the full plan. The path is a polyline in exported world meters. The body translates along it with the same world-axis-aligned size; `offset` moves its center relative to the path anchor. The checker uses named static box collider metadata from the actual GLB. Tangency is allowed by default; `contact:"block"` also rejects touching. Results identify the first segment and collider, entry position, and overlap witness. It is not a general navmesh, capsule, rotating-body or player-controller simulation.

## Review LOD changes at the switch camera

```sh
node cli.mjs lod-review lod-plan.json lod-review --strict
```

See [LOD review](LOD-REVIEW.md) for the full plan. Set a triangle cap, a whole-silhouette overlap requirement and separate requirements for silhouette-defining gaps such as a handle hole. One global metric can miss a small but meaningful local closure. Use the actual projected camera size when the game switches LOD, and test more than one view. The check covers the configured samples; it does not grade shading quality, temporal transitions or your engine's LOD policy.

## Check the mip footprint before shipping an atlas

```sh
node cli.mjs atlas-bleed audit.json
```

Example audit: `{"image":"atlas.png","report":"atlas-report.json","maxLevel":2}`.
See [atlas bleed](ATLAS-BLEED.md) for details. The audit checks whether the declared UV domain's bilinear footprint can tap outside its own slot at a selected level of a box mip chain. It does not infer the highest mip your engine will use or emulate anisotropic filtering, repeat wrap, vendor-specific mip kernels, compressed textures or scene shading. Limit mip selection or increase and verify gutters, then recheck.
