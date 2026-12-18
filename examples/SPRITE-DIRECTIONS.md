# Sprites in every direction at a fixed game camera

A 2D-look game built in 3D (an isometric town, a top-down RPG) draws each
asset as a pre-rendered sprite seen from 4, 8 or 16 directions. `sprites`
with `directions` bakes all of them in one run: every clip in every direction
on **one** `sheet.png`, described by **one** `sprite-sheet.json`, all through
the same camera.

## Bake a prop in eight directions

Match the game's camera: its scale (`pixelsPerMeter`), how far it looks down
(`elevation`, degrees below the horizon), the frame size, and the frame pixel
where the asset's ground point is drawn (`pivot`, x right and y down from the
frame's top-left corner).

```json
{"width": 128, "height": 128, "pixelsPerMeter": 40, "elevation": 30,
 "pivot": [64, 104], "directions": 8}
```

```sh
node cli.mjs cart.json cart-model
node cli.mjs sprites cart-model/model.glb cart-8dir.json cart-sprites
```

`cart-sprites/` gets `sheet.png` (eight 128 x 128 frames in one row) and
`sprite-sheet.json`. A GLB without animation clips is a prop: it bakes as one
still pose per direction (`clips.still`, `"still": true`). The output
directory must be new.

Chromium renders it: set `MESHMINT_CHROME` to a local Chromium or Chrome Headless Shell executable.
Without a browser, add `"renderer": "cpu"`: MeshMint's CPU rasterizer bakes
still props (no clips, no masks) through the same cameras. `flat` lighting
(the default) gives the same unlit base colors; `pbr` becomes a Lambert key
light plus ambient. The manifest's `renderer` says which one drew the sheet.

## Which way the directions turn

Direction `k` of `directions: 8` is seen from yaw `45 × k` degrees.

- Yaw is the camera's turn around the vertical (+Y) axis through `origin`.
- Yaw 0 puts the camera on **+Z**, looking at the asset's front (+Z side).
- Yaw 90 puts it on **+X**. Yaw grows from +Z toward +X: counterclockwise
  seen from above.

So direction 1 sees the front and the +X side, direction 2 the +X side,
direction 4 the back, direction 6 the −X side. The asset itself never turns.
`sprite-sheet.json` spells this out per direction, so an importer never has
to guess (a mirrored orbit swaps directions 1–3 with 7–5 and is easy to miss
by eye):

```json
"directions": {
  "count": 8,
  "convention": "Yaw is the camera's turn in degrees around the vertical (+Y) axis ...",
  "list": [
    {"index": 0, "yaw": 0,  "sees": "+Z",   "from": [0, 0.5, 0.866025404], "position": [...], "target": [...]},
    {"index": 1, "yaw": 45, "sees": "+Z+X", "from": [0.612372436, 0.5, 0.612372436], ...},
    {"index": 2, "yaw": 90, "sees": "+X",   "from": [0.866025404, 0.5, 0], ...}
  ]
}
```

`from` is the unit vector from `origin` toward the camera; `sees` names the
side of the asset facing it (for yaws on a 45° step).

Other sets of directions:

- `"directions": {"count": 8, "startYaw": 22.5}`: evenly spaced, starting
  elsewhere.
- `"directions": {"yaws": [0, 90, 180, 270]}`: any list, in your order.
  Frame `direction` is the index into this list.

## The manifest

```json
{
  "format": "meshmint.sprite-directions.v1",
  "image": "sheet.png", "sheetSize": [1024, 128],
  "renderer": {"name": "chromium", "detail": "..."},
  "frameSize": [128, 128], "pixelsPerMeter": 40, "pivot": [64, 104], "origin": [0, 0, 0],
  "camera": {"projection": "orthographic", "elevation": 30, "orthoHeight": 3.2, "lighting": "flat", "distance": 100},
  "directions": {...},
  "layout": {"columns": 8, "rows": 1, "padding": 0, "order": "..."},
  "clips": {"still": {"still": true, "pose": "rest", "frames": 1, "uniqueFrames": 8}},
  "frames": [
    {"clip": "still", "direction": 0, "yaw": 0, "frame": 0, "time": 0, "rect": [0, 0, 128, 128], "alphaBounds": [17, 46, 94, 67]},
    ...
  ]
}
```

- `frames` lists every frame once, keyed by `clip`, `direction` and `frame`
  (its index in the clip). `rect` is `[x, y, width, height]` in the sheet;
  frames never overlap. `alphaBounds` is the visible part inside the frame.
- `pivot` is the same frame pixel in every frame: the game anchors each frame
  there, so the asset does not jump when it turns.
- Animated clips add `duration`, `loop`, `requestedFps`, `sampleRate` and
  `events` under `clips`, and a closed loop is proved per direction in
  `seams`.

Layout: by default each clip-direction strip of an animated clip is one row
(frames left to right), and a still clip puts all its directions on one row.
`"columns": 4` wraps cells row by row instead (8 directions become a 4 x 2
grid); each clip starts on a new row. `padding` (default 0) adds a
transparent gutter around each frame; every frame also keeps `margin` (default
2) transparent pixels inside its edge, and a pose that comes closer fails with
`FRAME_MARGIN` naming the direction and edge.

## Settings

| Field | Meaning |
|---|---|
| `directions` | A count (1–16), `{count, startYaw}` or `{yaws: [...]}`. Its presence selects this mode. |
| `width`, `height` | Frame size in pixels, 64–1024, default 128. |
| `pixelsPerMeter` or `orthoHeight` | Exactly one: the camera's scale, or the meters the frame height shows. |
| `elevation` | Degrees below the horizon, −85 to 85, default 30. |
| `pivot` | Frame pixel `[x, y]` where `origin` is drawn, default `[width/2, height*3/4]`. |
| `origin` | World point at the pivot and the axis the camera turns around, default `[0, 0, 0]`. |
| `clips` | As for per-clip sheets (`clip`, `id`, `fps`, `loop`, `events`, `hide`, `regionInk`). Omit for the still pose. |
| `masks` | Up to 8 parts `{id, nodes}` for a part-ID sheet (below). |
| `columns`, `padding`, `margin`, `maxSheet` | Layout: see above. `maxSheet` up to 4096, default 2048. |
| `lighting`, `ink`, `fps` | As for per-clip sheets. |
| `renderer` | `chromium` (default) or `cpu` for still props. |

Game code places the sprite by its pivot, so `origin` should be where the
asset stands. The bake warns `SPRITE_ORIGIN_OFFSET` (in the result and the
manifest's `warnings`) when the asset's ground footprint (the X/Z extent of
its lowest 5% of height, at least 2 cm) is centered more than a quarter of
the asset's width (at least 5 cm) from `origin`, or when `origin` y is more
than a quarter of its height (at least 5 cm) from its lowest point. A recipe
with `"ground": true` recenters X/Z on all parts, accessories included (the
build says so with `GROUND_SHIFTED`); `"ground": "y"` keeps the authored
origin.

A directions sheet is its own format. `sprite-preflight`, `sprite-equivalence`
and the runtime player read per-clip `meshmint.sprite.v1` sheets; `--incremental`
and `trim` apply only to those.

## Check the camera before baking

`preview` aims the same camera on the CPU, so you can check framing in a
second:

```sh
node cli.mjs preview cart.json look-1 --ppm 40 --elevation 30 --pivot 64,104 \
  --width 128 --height 128 --yaw 0,45,90,135,180,225,270,315
```

See the [preview guide](PREVIEW.md).

## Recolor a shipped sheet

A variant (a poison brew, a team color) of a sheet you already shipped must
keep every frame in place, every alpha byte, and every pixel that does not
show the recolored part. Recoloring a shared palette entry and re-baking
fails that whenever another part shares the finish (a banner emblem in the
same purple as the brew). Use part masks instead:

1. Re-bake the asset at the shipped sheet's camera and layout with `masks`.
   Group nodes that recolor together in one part:

   ```json
   {"width": 128, "height": 128, "pixelsPerMeter": 60, "elevation": 30, "pivot": [64, 108],
    "directions": 8, "columns": 4,
    "masks": [{"id": "brew", "nodes": ["brew", "bubble-a", "bubble-b", "bubble-c"]}]}
   ```

   Next to `sheet.png` this writes `sheet-masks.png`, a pixel-aligned part-ID
   sheet: each pixel's RGB is the color of the part covering most of it
   (`masks.parts[].color`) and its alpha is how much of the pixel that part
   covers. `capture-parts <asset.glb>` lists the node names you can use.

2. Recolor the shipped sheet with those masks. No browser:

   ```sh
   node cli.mjs recolor-sheet sprites/cauldron-8dir.png bake/sprite-sheet.json \
     out/cauldron-8dir-poison.png --part brew=#6fd23c
   ```

Only pixels of the named parts change. Alpha is copied byte for byte; a
pixel with no named part keeps its exact RGBA. Edge pixels blend by how much
of their visible coverage the part has. `--mode shade` keeps each pixel's
lightness relative to the part's median, for sheets baked with `pbr` lighting;
the default `replace` paints the flat color. Several `--part` flags recolor
several parts at once.

The report lists per part the pixels changed and how many were blended
edges. The mask must have the sheet's size (`MASK_SIZE` otherwise), and mask
pixels that land on transparent sheet pixels are a `MASK_MISALIGNED` warning:
the mask came from another camera, layout or version of the asset. Per-clip
(`meshmint.sprite.v1`) bakes take `masks` too and write `<clip>-masks.png`
per clip; pass `--clip <id>` when the manifest has several.

## Through MCP

`sprites` takes the same settings (`settings` inline or `settingsFile`) with
a `glb` or a recipe and returns the sheet as an image. Without
`MESHMINT_CHROME` it refuses Chromium bakes at once with `CHROMIUM_REQUIRED`;
`renderer: "cpu"` still bakes props. `recolor_sheet` takes `sheet`,
`manifest`, `parts` (`{"brew": "#6fd23c"}`), optional `mode` and a new `out`
PNG. See the [MCP guide](MCP.md).
