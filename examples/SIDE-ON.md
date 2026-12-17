# Prove a side-on room before integrating it

Use one fixed gameplay datum. Draw the backdrop, gameplay planes and foreground effects in their own registered coordinate spaces. A wide perspective reflection plane can be great for an illustration but pull a side-scroller away from its intended view. For a deliberately flat water surface, use a shallow band of interrupted horizontal motion and let silhouettes and layer motion suggest depth.

## 1. Paint a waterline, not a horizon

In a paint plan's `ops`, use e.g.:

```json
{"waterline":438,"color":"#2d2621","rippleColor":"#796850","band":10,"spacing":34,"opacity":1,"rippleOpacity":0.52,"seed":68,"phase":0.23,"clip":"waterMask"}
```

`waterline` is in frame pixels. With a mask, it follows that mask's alpha. Ripples occupy only the below-line band; the deeper water has uniform coverage. Phase 0 and 1 produce the same frame. When baking adjacent windows, set `originX` to the integer world X offset so the ripple pattern doesn't restart at the viewport edge. Paint your bank, posts, reeds and props on separate layers above.

## 2. Place the actual atlas art at gameplay size

```sh
node cli.mjs sprite-place npc-atlas placement.json actor-plate
```

```json
{"width":960,"height":540,"placements":[{"id":"keeper","clip":"idle","frame":6,"at":[393,413],"scale":0.53}]}
```

The anchor is the logical atlas pivot, usually the ground point. The command restores trim offsets, supports optional `flipX`, a clip `time` instead of an explicit `frame`, and alpha-weighted box filtering (or `filter:"nearest"`). It rejects lost visible pixels unless `allowCrop:true` and still reports the count. It writes transparent `placed.png` and a placement report; this is an offline preview, not the runtime sprite loader.

## 3. Check the visible ground contact

```sh
node cli.mjs sprite-preflight npc-atlas budget.json
```

```json
{"ground":{"clips":["idle","talk"],"tolerance":2}}
```

Default ground Y is the atlas pivot. Positive gap means the visible silhouette lifts; negative means it sinks. Use a horizontal support span (`x:[left,right]`), `minAlpha` and `minPixels` to ignore faint paint or dangling props. You can name only contact frames with `"clips":{"shuffle":[0,3,8]}`. Don't use this as a physics collision or semantic motion check.

## 4. Check readability in that scene

```sh
node cli.mjs stage-read read.json contrast-proof --strict
```

```json
{"actor":"actor-plate/placed.png","background":"porch.png","minDelta":0.10,"minFraction":0.85}
```

Identically registered PNG dimensions are required. This measures local luminance difference along the actor's visible contour. For a transparent background PNG, pass `"matte":"#242118"` using the game’s actual clear color. Without a matte, non-opaque samples are marked amber and reported as unresolved instead of aborting the render. Unresolved samples count in the denominator of `passingFraction`; half resolved and all passing reports at most 0.5, not 1. Inspect the edge mask where it fails. Readability depends on actual values and scale, but neither a green mask nor an export pass establishes good art.

## 5. Move the camera and confirm the layers hold

```sh
node cli.mjs stage-pan pan.json pan-proof
```

```json
{"width":928,"height":540,"cameras":[{"id":"left","at":[0,0]},{"id":"right","at":[32,0]}],"layers":[{"id":"mist","image":"mist.png","origin":[0,0],"factor":0.35,"requireCoverage":true},{"id":"gameplay","image":"porch-and-actor.png","factor":1}]}
```

PNG filenames are local to the plan. Smaller factors make far layers move less. Use `[horizontal,vertical]` (0–1 per axis) when vertical travel should be slower; keep character, collision plate and immediate structures at factor 1. A coverage-required plate must be opaque over the entire viewport, or the command identifies the uncovered camera and side. Output is deterministic integer-camera proof material; judge scrolling motion in the target engine before shipping.
