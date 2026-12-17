# Character revisions for agents

Start with a shape and a rig you can play. Edit the mesh without changing the skeleton if the brief is a wardrobe, silhouette, or finish change. For new limb lengths, reuse [production motion tools](PRODUCTION.md), including weight transfer, retargeting, foot planting and grip solving, then review the exported poses.

```sh
node cli.mjs examples/character-warden.json warden --strict
node cli.mjs character-wardrobe examples/character-warden.json examples/character-warden-outfits.json outfits
```

Both variants start from the same recipe. The example applies different indexed cape offsets without changing the rows of skin weights. The storm outfit replaces the hood outline without changing its joint binding. If a variant fails its GLB budget or animation/marker check, no output directory is created. A plan may limit per-variant triangles, draws, bytes and textures with `budget`, and all exported variant GLBs with `maxTotalBytes`. The manifest is a size/contract report, not an atlas or a game wardrobe.

## Pick the check closest to the change

- **Silhouette and outfit revision:** `character-revise recipe.json revision.json out-dir`. See [shape edits and preserved wiring](CHARACTER-REVISION.md). This is not arbitrary retopology with automatic weight transfer. To reshape and restyle in a single command, use `{"edits":[{"part":"cape","vertexOffsets":{"0":[-0.1,0,0]}}],"style":[{"part":"cape","color":"#514638"}]}`. No separate palette script is needed. A bare edit array still works.
- **Local finishes:** `character-style recipe.json styles.json out-dir`. See [named-region materials and ink](CHARACTER-ART.md). The new `character-ink input.png regions.json out-dir` accepts the same region array with each `mask` a PNG path relative to the settings file. Masks must match the capture and describe the visible areas; a renderer does not generate them automatically.
- **Rig and contacts:** `character-motion recipe.json motion.json`. Specify `clip` and optional `rate` (default 60). Use `plants:[{node,offset?,window:[start,end],maxMeters}]`, `grips:[{hand:{node,offset?},prop:{node,offset?},window?,maxMeters}]` and/or `bends:[{root,hinge,tip,window?,minDegrees,maxDegrees}]`. IDs are source IDs such as `warden/forearm`; offsets are node-local meters. Each check reports the extreme and timestamp. This samples poses and flags violations, not cloth penetration or continuous collision. Use `foot-plant` or `grip` to author corrections.
- **No accidental animation edits:** `revision-check before.glb after.glb contract.json` with `{"exactMotion":true,"require":{"markers":1,"clips":1}}`. A pass covers only the areas in the report's `checked` list; `unchecked` names everything else, such as keyframe values when `exactMotion` is off, and the option that enables each check. This compares emitted TRS channel names, times, interpolation, and values, rather than only clip lengths. Intended for self-contained MeshMint GLBs with unambiguous named nodes; not a test that two differently authored curves look the same. It is opt-in so older contracts still work.
- **Prove the silhouette changed:** Capture both variants at a fixed, transparent gameplay camera, including front and three-quarter views, then use `character-silhouette before.png after.png review.json` on each paired frame. Example: `{"minHeight":48,"minPadding":4,"minChange":0.02,"protect":[{"id":"boots","rect":[70,131,60,24],"maxChanged":0}]}`. Bounds are pixel positions; right and bottom are exclusive. Change is alpha-mask XOR divided by union, not color or an art score. Tune rectangles to the shot. Compare at intended pose and scale, and inspect the composite with the actual backdrop.

CLI check failures return nonzero with structured reports on stdout. Malformed inputs are diagnostic JSON on stderr. Check both streams. Do not trade visual readability for a passing numerical gate.

## Draw a finish on the visible part, not on its blockers

Ask `capture` or paired `compare` for masks in an existing shot JSON, with `"stage":"transparent"` and `"lighting":"flat"` or `"pbr"`:

```json
{"masks":[{"id":"cape","nodes":["cape"]},{"id":"eye","nodes":["eye"]}]}
```

Add those fields to your normal explicit camera and pose settings. The renderer follows the same camera and animation time; a prop or garment in front hides the selected pixels. Run `node cli.mjs capture-parts model.glb` first to get the exact `selector` values without launching Chromium. Use those exported selectors, not recipe hierarchy paths such as `torso/head/eye-socket` (the GLB name may be simply `eye-socket`). Group selection includes descendants. For sprite per-clip regions, use uniquely named exported nodes. `"mode":"isolated"` optionally ignores other meshes to show potential coverage, not for a visible finish. This is a depth-tested, alpha-cutoff mask, not a breakdown of light transmitted through translucent fabric. For one frame, pass the generated `<view>-mask-<id>.png` to `character-ink`. For a whole sprite clip, no manual masks are needed: add this to the clip's settings object.

```json
{"id":"rain","clip":"lift","regionInk":[{"id":"cape","nodes":["cape"],
 "ink":{"palette":[{"at":0,"color":"#211d18"},{"at":1,"color":"#6e5d48"}]}}]}
```

Up to four disjoint regions per clip; overlapping selections are rejected where their combined mask alpha exceeds coverage. The exporter generates registered masks at every sampled pose, applies the finish after optional global ink, and keeps sprite alpha, pivot and frame timings. Use `capture` if you also need the individual mask images; the sprites command packs the finished art.

## Turn a visual regression into a local edit

```sh
node cli.mjs compare original.glb revision.glb shots.json compare-out
node cli.mjs character-review review.json review-out --strict
```

If your paired captures include an `eye` mask, `review.json` can be as short as:

```json
{"capture":"compare-out","parts":[{"id":"eye","maxVisibilityLoss":0.05,"maxColorChange":0.03}]}
```

The CLI finds the earliest failing sampled pose and names the target part, view and clip time, with fixed-registration before/after crops. Keep camera, pose and framing fixed between versions; measure visible area and shared-pixel color separately. A missing or fully hidden baseline part is not a passing proof. This checks regressions, not artistic quality or every frame outside the sample set.

## Rebuild only dirty outputs

```sh
node cli.mjs sprites model.glb sprites.json first --incremental
node cli.mjs sprites model.glb sprites-edited.json second --reuse first
node cli.mjs sprite-batch cast.json cast-first
node cli.mjs sprite-batch cast.json cast-second --reuse cast-first
```

Example `cast.json`: `{"actors":[{"id":"warden","asset":"model.glb","plan":"sprites.json"}]}`. Give each actor a stable ID and paths relative to the plan folder. The report lists reused and rendered clips by actor. Byte and metadata hashes validate reuse. Editing one clip’s finish or frame rate does not repack the others; editing an actor’s GLB conservatively rerenders its clips, but not other actors. Shared camera/ink settings and renderer changes invalidate affected clips. Reuse only your own previous build directories, never an untrusted cache.
