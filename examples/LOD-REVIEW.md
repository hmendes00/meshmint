# Build and validate an LOD at gameplay size

## Build the LOD: recipe edits first, triangle collapse second

Triangle collapse alone rarely halves low-poly hard-surface art. Flat-shaded
edges, material seams and extremes are locked, so the starter lantern only
falls from 444 to 434 triangles at `"ratio": 0.5`. Remove detail where the
recipe defines it, then let collapse handle what is left:

```json
{"levels":[
  {"ratio":0.5,"maxError":0.01,"sides":4,"drop":["rib-1","rib-3","rib-5","rib-7"]}
]}
```

`node cli.mjs lod examples/starter-lantern.json lod.json lod-out` writes a
224-triangle `lod1.glb`, down from 444 drawn triangles, with no warnings.

- `drop` lists part or group IDs. `*` matches any run of characters, so
  `"trim-*"` works. A group with every child dropped is removed too. Dropping
  a socket or collider, or a group that contains one, is an error. A pattern
  that matches nothing gives an `LOD_DROP_UNMATCHED` warning.
- `sides` caps the radial segments of cylinders, spheres, lathes and tubes.
  Sphere rings scale down with it.
- `"bevel": false` removes box and extrusion bevels.
- `ratio` is measured against the base asset's drawn triangles, counting each
  shared-mesh instance. Collapse then runs only for the remainder: the level
  reports it as `collapseRatio`, set to `1` when the edits alone hit the target.
- Each level reports `semantic`: the `dropped`, `resided` and `unbeveled`
  part IDs, the `removedParts`, and `triangles.before`/`after` for the edits.
  `maxError` bounds only the collapse step. Recipe edits change the shape on
  purpose, so the report lists `recipe-edit-deviation` under `unchecked`.
  Review the result as described below.

Each level edits the original recipe on its own, so levels can use different
edits.

Fewer sides change round parts unevenly around the axis. At `"sides": 4` the
lantern above keeps its front and side outline (IoU 0.995) but turns square:
seen at 45° its outline overlap falls to 0.75. Keep `sides` at 6 or more for
props that players walk around. At `"sides": 6`, with every other rib and the
front mask dropped, the lantern has 290 triangles and keeps at least 0.89
overlap from every side. Review an LOD with views around the asset, not one
front camera.

## Review the LOD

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

### Review without a browser

Source mode renders through Chromium by default, so it needs
`MESHMINT_CHROME`, and sandboxed agent hosts often also need
`MESHMINT_CHROME_NO_SANDBOX=1`. Add `"renderer":"cpu"` to `source` to draw both
GLBs with MeshMint's CPU rasterizer instead:

```json
"source": {"base": "lod0/model.glb", "candidate": "lod1/model.glb",
           "shots": "game-cameras.json", "renderer": "cpu"}
```

The same alpha masks, global IoU, opening and landmark checks run on the result,
and the report gains `"renderer":"cpu"`. Only coverage is measured, so shot
lighting does not matter. The CPU renderer draws the rest pose: views with a
`pose` and shot files with `masks` are refused. Frames up to 1,048,576 pixels
use 4 samples per pixel in the rotated-grid pattern GPUs use for 4× MSAA;
larger frames use 1.

Against Chromium on the starter lantern and its `sides: 4` LOD at 256 px, the
two renderers agree to within 0.001 IoU per view and give the same issues
(see [the preview guide](PREVIEW.md) for the per-view mask comparison).
Opening and landmark rectangles a few pixels wide can still differ by a pixel
row between renderers, so pick rectangles from renders made with the renderer
you review with.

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
