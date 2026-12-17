# Validate an LOD at gameplay size

A large prop can keep a 99% silhouette score and still lose the opening that
identifies it. Use `lod-review` to require both a global overlap score and
retention of important view-local negative space or silhouettes. This command
checks an LOD you already built; it does not generate or approve art.

Use `compare`-style shot settings at real gameplay frame dimensions with
`"stage":"transparent"` and an explicit `position`, `target`, and
`orthoHeight` in every view. Do not auto-frame each asset. Record the view IDs
and identify protected rectangles on the **reference** before evaluating a
candidate.

```json
{
  "source": {
    "base": "lod0/model.glb",
    "candidate": "lod1/model.glb",
    "shots": "game-cameras.json"
  },
  "maxTriangles": 500,
  "minIoU": 0.98,
  "views": [
    {
      "id": "front",
      "openings": [{"id": "eyelet", "rect": [49, 35, 6, 6], "minRetained": 0.9}],
      "landmarks": [{"id": "handle", "rect": [17, 53, 6, 4], "minRetained": 0.9}]
    }
  ]
}
```

Run `node cli.mjs lod-review plan.json review-out --strict`. Use one to five
views matching the capture and a new output directory. Source mode renders
the exact candidate bytes whose triangles are counted and records their SHA-256.
Counting covers triangle-list, strip or fan primitives in the active glTF scene,
once per mesh node; GPU instancing is rejected by this audit.

For existing paired renders, replace `source` with `"capture":"paired"`.
The command reads the capture report and the registered `*-base.png` and
`*-revision.png` images. It runs without Chromium in this mode. If using
`maxTriangles` also supply `"candidate":"lod1/model.glb"`. The report then marks
that it counted the specified GLB **without** proving it produced the PNGs.

Metrics use the alpha threshold (default 128). Global IoU is occupied-pixel
intersection divided by occupied-pixel union. For an opening, retention counts
how many pixels that were clear in the reference **stay clear in place**; new
clear pixels elsewhere cannot compensate. Openings have to lie inside the
reference projection's bounds. A landmark instead requires occupied reference
pixels to stay occupied. Rectangles use `[x, y, width, height]` and each rule
needs meaningful clear/occupied reference support (`minPixels`, default 4).
A failed view gets a marked diff, named failed region, lost-pixel bounds, and
machine-readable counts. The audit samples only the chosen cameras and scale;
it does not establish a model-space opening, geometry equivalence, shading
quality, or correct LOD swap timing in the game.
