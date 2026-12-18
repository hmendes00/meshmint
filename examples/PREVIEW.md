# Look at the asset after every edit

`preview` renders lit PNG views of a recipe or a GLB on the CPU. It needs no
browser, no GPU and no environment variables, so it runs in any agent sandbox.
Run it after each edit and open the contact sheet: a report that passes can
still describe the wrong shape, and the picture shows it.

```sh
node cli.mjs preview examples/starter-lantern.json look-1
```

`look-1/` gets one PNG per view (`iso.png`, `front.png`, `right.png`,
`top.png` by default), a labeled `sheet.png` with all of them, and
`report.json`. The report is also printed on stdout in the shared envelope
(`ok`, `checked`, `unchecked`, `warnings`). The output directory must be new.

The input can be a recipe or a `.glb` (detected from the file's bytes). A GLB
and the recipe it was built from give byte-identical PNGs.

## Options

| Flag | Effect |
|---|---|
| `--views front,iso,...` | Any of `front`, `back`, `left`, `right`, `top`, `iso`. |
| `--orbit N` | Adds `orbit-0` … `orbit-(N-1)`, N turns evenly spaced around Y (1–36), starting at the front and turning toward the right. Without `--views`, only the turns are drawn. |
| `--elevation DEG` | Camera elevation of the orbit turns, default 30. |
| `--size PX` | Square view size, 16–2048, default 512. |
| `--width PX`, `--height PX` | A non-square frame (each 16–2048); either defaults to `--size`. |
| `--ppm N` | Adds fixed game cameras at N pixels per meter: see below. |
| `--yaw DEG,...` | With `--ppm`: one view per yaw (`dir-0`, `dir-1`, ...), default `0`. |
| `--pivot X,Y` | With `--ppm`: the frame pixel where `--origin` is drawn, x right and y down from the top-left corner; default the frame's horizontal center, three quarters down. |
| `--origin X,Y,Z` | With `--ppm`: the world point at the pivot, default `0,0,0`. |
| `--toon` | Three light bands instead of smooth shading. |
| `--outline` | Dark lines at depth jumps, creases sharper than 40° and the inner edge of the silhouette. |
| `--background transparent\|#rrggbb` | View background, default transparent. The sheet always uses a neutral gray. |

`front` looks along −Z at the asset's +Z side, as in the recipe coordinates.
`iso` is the 2:1 pixel-art angle: 45° around Y and 30° down. Orbit turns at the
default elevation use the same 30°, so `--orbit 8` gives the eight directions of
a classic isometric sprite set.

## A fixed game camera

Automatic views frame the asset for you. A game's camera does not: it has a
fixed scale, a fixed pitch, and draws an asset's ground point at a fixed
pixel of its sprite frame. `--ppm` aims exactly that camera:

```sh
node cli.mjs preview cart.json look-2 --ppm 40 --elevation 30 --pivot 64,104 \
  --width 128 --height 128 --yaw 0,45,90,135,180,225,270,315
```

Each view is orthographic at 40 pixels per meter, 30° down, with world
`0,0,0` drawn at pixel (64, 104) of a 128 x 128 frame. Yaw 0 looks at the
asset's +Z front; yaw 90 is seen from +X; yaw grows from +Z toward +X
(counterclockwise seen from above). With `--ppm`, `--elevation` sets this
camera's pitch (with `--orbit` as well, it stays the orbit's). Each view in
the report adds `yaw`, `elevation`, `pivot`, `origin` and `from` (the unit
vector toward the camera). `PREVIEW_TOUCHES_FRAME` says when the frame cuts
the asset off. The same camera bakes sheets with
[`sprites` directions](SPRITE-DIRECTIONS.md); the library takes it as
`renderPreview(glb, {fixed: {pixelsPerMeter, yaws, elevation, pivot, origin}, width, height})`
and `fixedCamera()`.

All automatic views share one orthographic scale and one target (the center of
the asset's bounds), so `pixelsPerMeter` is the same in every view and the
asset does not jump between turns. Each view leaves 6% of the frame clear on
each side for the widest view.

## Reading the report

Each entry in `views` has the camera (`position`, `target`, `orthoHeight`),
`pixelsPerMeter`, and, with a transparent background, `foreground`: the
covered pixel count (alpha ≥ 128), its bounding rectangle `[x, y, w, h]` and
any frame `edges` it touches. `sheet.order` lists the views in sheet order,
left to right and top to bottom.

Warnings:

- `PREVIEW_EMPTY`: a view shows nothing.
- `PREVIEW_TOUCHES_FRAME`: an explicit camera cuts the asset off.
- `PREVIEW_TEXTURE_SKIPPED`: a texture is not drawn (not an embedded PNG).
- `PREVIEW_PRIMITIVE_SKIPPED`: point or line primitives are not drawn.
- `PREVIEW_MORPH_IGNORED`: default morph weights are not applied.
- `PREVIEW_SUPERSAMPLE_REDUCED` (library only): the requested supersample did not fit the sample budget.

For a recipe, the build's own warnings come first in `warnings`.

## What it draws

- Every mesh node of the active scene at rest pose, with node transforms, GPU
  instances (`EXT_mesh_gpu_instancing`) and skins applied.
- Lambert shading from the mesh normals with a key light from the upper left
  behind the camera, so every view is lit, plus ambient light. A face turned
  to the light shows its base color.
- Base color factor, vertex colors, and embedded PNG base color, emissive and
  normal textures. `MASK` and `BLEND` alpha modes, double-sided materials and
  `KHR_materials_unlit`.
- Back faces of single-sided materials are culled, as in a game engine.
- 4 samples per pixel (rotated grid) for antialiasing, 1 for views over
  1024 px; sRGB output with straight alpha.

It does not model roughness, metalness, environment light or shadows, and it
draws no animation. Use `capture` with `MESHMINT_CHROME` for an engine-like PBR
render, and `capture` with a `pose` or `motion-preview` for clips. Both remain
listed under `unchecked`.

## Library

```js
import {renderPreview} from 'meshmint';
import {builtinBakeCodec} from './bake/command.mjs'; // PNG encode and decode

const {views, sheet, report} = renderPreview(glbBytes, {views: ['iso'], orbit: 8, size: 256, toon: true, outline: true}, builtinBakeCodec);
// views[i].pixels is {width, height, rgba}; views[i].png and sheet.png are set when the codec has encode.
```

`renderPreview` also takes a compiled scene, explicit orthographic `cameras`
(`{id, position, target, orthoHeight, near?, far?}`, the fields of capture shot
files), `supersample` (1–4), `margin`, `ambient`, `key`, a world `light`
direction, `outline: {color, width, creaseDegrees}` and `sheetBackground`.
Without a codec, textures are skipped with a warning and no PNG bytes are made.
`readRasterScene(glb, codec?)` and `rasterize(scene, camera, {width, height})`
are the lower-level pieces.

Output is deterministic: the same input gives the same bytes on the same Node
version. A 512 px view of the starter lantern takes about 0.2 s including PNG
encoding; the default four views take about 0.55 s.

## Accuracy against Chromium

The alpha masks match Chromium's WebGL render (Three.js, 4× MSAA) closely.
Same orthographic cameras, alpha ≥ 128, views `front`, `right`, `top`, `iso`,
`back`:

| Asset | 128 px IoU (min / mean) | 256 px | 512 px |
|---|---|---|---|
| `starter-lantern.json` | 0.992 / 0.995 | 0.996 / 0.996 | 0.998 / 0.999 |
| `character-warden.json` (skinned) | 0.971 / 0.984 | 0.991 / 0.994 | 0.997 / 0.998 |
| `starter-reach.json` | 0.980 / 0.986 | 0.991 / 0.995 | 0.996 / 0.998 |

Differences are single-pixel rows along edges and thin parts, so small
silhouettes (about 1,300 pixels for the warden's side and top views at 128 px)
score lowest. Colors differ by design: Chromium renders PBR with an environment.

## Browser-free LOD review

`lod-review` source plans accept `"renderer":"cpu"`, so the same alpha masks,
IoU and opening checks run without Chromium. See
[LOD review](LOD-REVIEW.md#review-without-a-browser).
