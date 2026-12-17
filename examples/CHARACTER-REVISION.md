# Revise a character without rebuilding its rig

Use one named edit for each change in silhouette, outfit, or finish:

```js
import { reviseCharacter, buildAsync } from "../dist/index.js";

const next = await reviseCharacter(baseRecipe, [
  { part: "body", vertexOffsets: { 0: [-0.04, 0, 0] } },
  { part: "hood", shape: { shape: "sphere", radius: 0.24 }, material: "dark-wool" },
]);
const asset = await buildAsync(next.recipe, { strict: true });
```

The supplied palette must already contain `dark-wool`. An alternative to rewriting a shape is a local positive `scaleBy`, such as `[1.15, 1, 0.9]`. A nested authored part can be addressed as `group/part`. A generated component instance or socket is not a selectable mesh part.

Use `vertexOffsets` on an indexed-weight mesh to retain the original weight rows and faces. Whole-shape replacement is for parts whose original skin uses a rigid joint or a procedural axis blend (or no skin). Axis blend weights are reevaluated on the replacement geometry. Arbitrary topology changes on indexed-weight meshes and whole-shape replacements with face-specific finishes fail closed rather than attaching incorrect weights or finishes.

A revision refuses changes to compiled clip channels, inverse bind matrices, part-to-rig mapping, sockets, or colliders. Auto-grounding can move every anchor after a footprint edit. If fixed anchors matter, start with an explicitly grounded baseline and leave auto-grounding off. To preserve raw stretch animation values on rigid parts, edit geometry instead of multiplying the node's rest scale.

These checks preserve the technical contract, not the fit of clothing against a moving body. Review the rebuilt asset in its gait, jump, and contact poses at the game camera.


## Verify that only the authorized area changed

For a late color or wardrobe revision on a fixed camera, use `compare` with the
same pose list for baseline and candidate. In the capture settings, declare a
mask for the **approved original area**, such as
`{"id":"coat-zone","nodes":["coat"],"mode":"isolated"}` in `masks`.
Also declare ordinary visible masks for face features or held props that
must stay readable.

```json
{
  "capture": "paired",
  "scope": {"id": "coat-zone", "minChangedPixels": 100, "maxOutsidePixels": 0},
  "parts": [
    {"id": "eye", "maxVisibilityLoss": 0.02, "maxColorChange": 0.01, "maxSupportLoss": 0.02}
  ]
}
```

Run `node cli.mjs character-review review.json review-out --strict`. The
authorizing mask is always the **baseline** capture mask, never its candidate
counterpart. With explicit registered frames instead of `capture`, put
`scope:{"mask":"approved.png", ...}` on each sample. Draw the approved region
before reviewing the candidate if the edit needs room outside the old silhouette.

Every sampled frame must reach `minChangedPixels` inside the mask (default 1)
and stay within `maxOutsidePixels` elsewhere (default 0). `maskMinAlpha`
defaults to 1 and can be raised to exclude translucent mask borders.
`pixelTolerance` is a 0–255 per-channel threshold (default 0), comparing alpha
and premultiplied RGB so invisible RGB does not count. Different crop, camera,
postprocessing, or lighting can invalidate a strict comparison. Failed scopes
report the clip, time, view, pixel counts, and changed bounds; the optional
evidence overlay shows allowed changes in green and unauthorized changes in red.
`maxSupportLoss` is optional and compares registered baseline coverage, so
sliding an eye or jaw can fail even when overall visible area stays unchanged.

These checks measure selected frames and masks, not continuous animation or
artistic quality. A region can pass while still needing visual approval.
