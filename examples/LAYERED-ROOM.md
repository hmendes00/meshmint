# One recipe for layered game-room previews

Use the blockout as the source of truth for the route. Author scenery in stable room coordinates and keep the character, walkable plate and interaction targets registered. MeshMint's `room` command is an offline compositor; the game engine still owns the camera, animation, physics, triggers and collision.

```sh
node cli.mjs room porch.json new-preview --strict
```

```json
{
  "width": 928, "height": 540,
  "cameras": [{"id":"porch","at":[0,0]},{"id":"panRight","at":[32,0]}],
  "masks": {"reedShadow":"reed-shadow.png"},
  "layers": [
    {"id":"marsh","role":"background","image":"marsh.png","requireCoverage":true},
    {"id":"tower","role":"scenery","image":"tower.png"},
    {"id":"deck","role":"play","image":"deck.png","protect":{"maxOcclusion":0,"by":"foreground"}},
    {"id":"keeper","role":"actor","image":"hesk.png","protect":{"maxOcclusion":0.02}},
    {"id":"reeds","role":"foreground","image":"reeds.png","factor":1.15,
     "finish":[{"gain":0.55,"softness":0.35,"mask":"reedShadow"}]}
  ]
}
```

## Order, camera and inputs

- Order plates back-to-front: `background`, `scenery`, `play`, `actor`, `foreground`. Within a role the declared order wins. Default scroll factor is 0.35 for background and 1 for other roles. Use a number for both axes or `"factor":[0.45,0.09]` for independent horizontal and vertical rates (0–1.5 per axis). `play` and `actor` must remain at 1 (or `[1,1]`). Set `origin` in room pixels (default [0,0]). Each source coordinate is `round(camera.at[i] * rate[i]) - origin[i]`. Leave overscan in large moving plates rather than stretching to hide gaps.
- Each layer has either an `image` PNG or an inline `paint` plan. The latter takes the same ordered ops as `paint` with its own width, height, background and optional named local PNG rasters. For example, a transparent Paint source with a masked waterline makes an isolated water layer. Procedural layers are prepared in room coordinates before panning and are not live engine effects. Paths are local to the room folder. Source PNGs can be up to 8192 px on either axis within the 8.4-megapixel per-raster budget. Viewport and inline paint limits are separate. You can name up to 32 checkpoints, subject to the output pixel/work budget.
- `mask` multiplies source coverage by a named mask's alpha. It is separate from the optional `mask` on each finish step, which limits a color treatment without cutting the layer. Put a mask on the same pixel grid and frame size as its target plate. Alpha, not mask RGB, determines the amount.

## Art-specific finishes

Apply up to four ordered source-space finishes. `gain` is a linear-light exposure multiplier; `saturation` scales chroma; `tint` with optional `tintStrength` mixes toward a chosen color. `softness` is a fraction of a small, alpha-aware color filter; it does not blur or shrink the silhouette. These effects keep the layer's alpha and RGB outside each finish mask intact. For room light, add a masked finish to the back wall or author a transparent light plate, not a post-process over the player.

## Proofs, not pretend physics

Use `"requireCoverage":true` if a layer must be opaque by itself. If you deliberately cut transparent holes behind the opaque playfield, use `"requireCoverage":{"with":["deck"]}` on the background, where `deck` is a named play layer. The check uses the projected, effective opacity after masking. At least one nominated plate must contribute a fully opaque pixel at each checked location; clear color, actors and foreground cannot fill gaps. Use `"screen":{"cover":[x,y,width,height]}` to protect only a viewport rectangle. With `cameraLimits`, the grouped audit checks every distinct rounded offset state, including between named views. The audit reuses identical opaque row patterns so ordinary two-axis travel does not repeat a scan of every viewport pixel for every state. Highly fragmented large textures can still exceed the work budget; use a smaller protected rectangle or split the travel range in that case. These checks use static reference art (frame zero for animated layers).

`protect.maxOcclusion` defines the fraction of the visible protected plate that front layers may cover. Default `by:"all-front"` catches overlap from any layer drawn over it. Use `by:"foreground"` on the deck to allow actors to stand on that deck without triggering the check. This measures optical alpha blockage, not semantic visibility or collision; a completely off-camera actor is reported as not visible. At source resolution, nominate regions that must stay legible, or identify blocking layers:

```json
{"maxOcclusion":0.15,"by":"foreground","byLayer":true,
 "regions":[{"id":"face","rect":[40,12,32,25],"maxOcclusion":0.02}]}
```

Region rectangles use layer-local pixels, so they move with the target. Each region gets its own coverage and hidden bounds. `byLayer` attributes hidden alpha to the frontmost blocker first, without double-counting stacked overlap. It remains optional because the breakdown adds work.

The command writes annotated JSON camera/coverage/occlusion findings and a PNG per camera. Under `--strict`, findings return a failing exit code but keep the evidence. Inspect the game-size previews and test the final result in the real engine.
