# Author a side-on walk from poses, not joint keyframes

```sh
node cli.mjs walk-author actor.json walk.json walk-build
```

This writes the updated recipe, a strict-built GLB and the sampled contact report. In TypeScript, use `await walkAuthor(recipe, plan)` to get the recipe and report. It plans rigid cut-paper legs in XY for a +Z camera. Under the body group, each leg must be a direct chain **upper → lower → foot**, built in a unit-scale, unrotated rest pose. Rest offsets from upper to lower and lower to foot define the two bone lengths; they can be nonvertical. Match the geometry to those joints and make both legs readable. This tool does not draw, skin or retrofit your character for you.

```json
{
  "clip":"walk",
  "duration":1,
  "travel":0.45,
  "body":"body",
  "legs":{
    "near":{"upper":"near-upper","lower":"near-lower","foot":"near-foot","sole":[0,-0.065],"bend":1,
      "plants":[{"start":0,"end":0.54,"x":0.14}]},
    "far":{"upper":"far-upper","lower":"far-lower","foot":"far-foot","sole":[0,-0.065],"bend":1,
      "plants":[{"start":0.5,"end":0.04,"x":0.14}]}
  },
  "poses":[
    {"phase":0,"feet":{"near":[0.12,0,0],"far":[-0.1,0.02,-10]}},
    {"phase":0.25,"body":[0,-0.02],"feet":{"near":[0,0,0],"far":[0.03,0.09,-12]}},
    {"phase":0.5,"feet":{"near":[-0.1,0,0],"far":[0.14,0,0]}},
    {"phase":0.75,"body":[0,-0.02],"feet":{"near":[0.04,0.09,-12],"far":[0,0,0]}}
  ]
}
```

This example assumes both hip pivots at local Y=.44 m with .235 m upper and lower segments. Match measurements to your own rig. `feet` describes a sole in the actor's stationary world frame: `[x meters, y meters, Z pitch degrees]`. The optional body pair is a translation **offset** from its rest position. `sole` is the marker offset from the foot pivot, in foot-local units. With an ankle below the hip, `bend:1` sends the knee toward +X; `-1` sends it toward −X. Phase zero is required; omit phase one and MeshMint closes the loop from phase zero. Body defaults to zero at poses without an offset.

During each stance, the generator puts the sole on Y=0, with pitch zero, and tracks X backward in the local animation by exactly the distance the actor should move forward in the world. `x` is sole X **at the start of that stance**. A stance such as `.50→.04` wraps around the loop. Keep at least one leg planted throughout a walk. Set your game controller's signed world speed to the report's `travel / duration` if you want the reported contact behavior. No root translation is exported.

The authored pose values for a planted foot are replaced by the stance constraint; swing paths interpolate through explicit poses and plant boundaries. If the pose cannot reach the target, shorten the owner's reach or lower the hip. More `rate` (default 60) can reduce interpolation drift, but not fix reach. The default `maxPlantError` is .002 m. The report checks sole drift at emitted keys and three positions between each pair; it is a sampled marker check, not a guarantee about physical contact, actual boot mesh clearance, or game-engine playback.

The walk's old body and leg tracks are replaced; unrelated tracks such as sleeves and carried props survive. Other clips are unchanged. If a redesigned leg should look identical to an older static leg in idle/talk, set up the shared rig or deliberately merge those visual variants; walk-author won't change their keyframes.

## Lean and leave the ground for a run
Use `"mode":"run"` to allow flight between stance windows (the default is `"walk"`; it still requires at least one planted foot at all times). With `mode:"run"`, `clip` defaults to `"run"`. Give each flight gap at least one explicit interior pose in which both sole targets are raised. The report includes the two sole heights at each flight midpoint and the lowest sampled sole marker during each flight. This is not an airborne-body or collision guarantee.

Use per-pose `"pitch":-28` to lean forward toward +X. Pitch is rotation about +Z in degrees (valid range −80 to +80, default 0). Optional `"bodyPivot":[0,0.48]` puts the pivot 48 cm above the **compiled body node's rest origin**. If you already placed the node pivot near the hips, omit this or choose the offset from that existing pivot. Body translation, pitch and root-relative hip positions are solved together so stance targets remain world-aligned. The same direct, unit-scale rigid hierarchy restrictions apply. The compiler does not silently translate an individual hip or lengthen limbs to reach a target. Edit the input rig or timing if you need more reach.

A useful starting gait is a .65 s full cycle at `travel:1.0725` (1.65 m/s), with near plant phases `0→.4`, far plant `.5→.9`, and explicit both-feet-up poses at `.45` and `.95`. Adjust for your character's actual limb length, pose, playable engine speed and carried props.
