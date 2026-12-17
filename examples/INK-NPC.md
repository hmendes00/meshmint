# Start here for a 2D ink NPC
Use this when the output is a **PNG sprite sheet** for a side-view or 2.5D game. For a 3D model seen from free angles, use the GLB workflow instead.

```sh
node cli.mjs examples/ink-npc.json npc-model --strict
node cli.mjs sprites npc-model/model.glb examples/ink-npc-sprites.json npc-sprites
node cli.mjs sprite-preflight npc-sprites
```

Node 20+ runs the prebuilt SDK; the second command needs local Chromium. Set `MESHMINT_CHROME` to its executable if necessary. Use fresh output folders. The starter is a small original Moth Postkeeper, with `idle` and `notice` clips.

1. **Draw the pose before styling it.** Make an asymmetric silhouette with shallow XY `extrude` parts: break the hood heights; put the bag on one side; leave a notch or negative space where a limb would disappear. Add a few thin front shapes for fold, face and stitch lines. Irregular contour geometry does the work an ink filter cannot. Straight-edge trace points may be redundant. Extrude accepts point arrays or closed M/L/Q/C/Z path strings. The flattener removes redundant forward points; doubled-back and crossing outlines are still errors. Keep articulated points in named groups, e.g. `head-pivot`.
2. **Capture shapes as flat color.** Use `lighting:"flat"` to keep the authored values instead of PBR lighting. Use a fixed `target`, `orthoHeight`, and e.g. `direction:[0.4,0.07,1]` for three-quarter framing. Leave the recipe facing +Z. Keep `origin` at the feet and reuse all camera fields for variants. If only a left/right pose fails the margin check, widen the frame while leaving `height` and `orthoHeight` unchanged. Pixels per meter stay fixed; use the updated manifest pivot if the frame width changes. The failed frame report gives the edge, pixels outside the frame when recoverable with a same-scale probe, and the extra margin needed. For an exact eye point, use `position` instead of `direction`.
3. **Control where the eye goes.** The inline `ink` recipe maps lightness to *your palette* on every frame before packing. With `retainColor:0`, input hue is not blended in; a purple ramp or outline still produces purple. Choose a darker warm ramp for a background NPC and leave the highest contrast to the player character. Tune `edge.hardness` for a sharper **inside** contour and `edge.variation` for uneven coverage. Neither changes alpha or redraws the edge. For smoother 2D contours, author more curved outline points or supersample and inspect at display size, rather than blurring the silhouette.
4. **For a room, build depth with separate registered layers.** Draw foreground blocks, midground accents, and distant forms against one fixed orthographic camera. Place occlusion and uneven light in Paint, not a spotlight in every model. Keep ambient glows on separate layers. Use `"background":"transparent"`, `"alphaMode":"preserve"` for tint-only strokes, and fractional layer `"softness":0.35` if you need a small interior soften. Paint's contact `blur` is a separate whole-pixel control.
5. **Review against the intended background at gameplay scale.** Decide first if the silhouette reads in a flat dark swatch. If not, fix the recipe. Then check color priority, readable moving parts, all poses inside the frame, and feet stable on the same pivot. If the game has its own painter, keep the raw atlases, finish at build time or load same-size finished atlases with the same frame rectangles. Do not add procedural grain every gameplay tick.

## Play the actual sheets
Keep the manifest and its PNGs together and serve them with your game over HTTP. In a Canvas page, import the small player module as shown below. No 3D runtime is needed.

```js
import {loadSpriteSheet, drawSpriteFrame} from './sprites/player.mjs';
const sheet = await loadSpriteSheet('./npc-sprites/sprite-sheet.json');
// On every render tick, pass elapsed time since this clip began, in seconds.
// (x,y) is the screen position of the feet; scale is relative to baked pixels.
drawSpriteFrame(ctx, sheet, 'idle', elapsedSeconds, x, y, {scale: .5});
```

By default, a one-shot holds its endpoint. The drawing helper does not fire events or implement gameplay; add the optional timeline below for authored cues and handoff. For a custom game painter, pass `{imageOverrides:{idle:finishedCanvas}}` to the loader; dimensions must match. Engine integration remains a separate test.

## Game cues and return to idle
Ordinary playback still holds a non-looping clip's last pose. To use authored
cues or automatic handoff, add the optional timeline. Keep the clock and
gameplay event handler in your game; the timeline doesn't play sound or draw.

```js
import {createSpriteTimeline} from './sprites/timeline.mjs';
const now = () => performance.now() / 1000;
const timeline = createSpriteTimeline(sheet.manifest, 'idle', {at: now()});

function consume(step) {
  for (const cue of step.cues) {
    if (cue.name === 'noticed') showNotice(cue.at);
  }
}
function onInteract() {
  consume(timeline.play('notice', now(), {then: 'idle'}));
}
function drawTick() {
  const step = timeline.advance(now());
  consume(step);
  drawSpriteFrame(ctx, sheet, step.clip, step.elapsed, x, y, {scale: .5});
  requestAnimationFrame(drawTick);
}
requestAnimationFrame(drawTick);
```

Use a single nondecreasing clock in seconds (simulation time if the game can
pause). Cues are based on authored times even if drawing skips the corresponding
frame. `cue.at` is the time the cue was due on that clock; delivery happens on
the next update, not retroactively. `step.completed` reports a one-shot's end
once, whether it holds or hands off; handoff carries any elapsed time forward.
A new `play` explicitly interrupts and discards undispatched old cues. Zero-time
cues may be returned by `play` itself; consume its result as well. If a long
suspension crosses more than `maxCues` (default 32), the newest cues are returned
and `step.dropped` reports how many older cues were skipped. Use this for cosmetic
events; authoritative simulation should drive gameplay from its own clock.


## Add in-betweens without changing the motion

Set `"fps": 24` on the sprite plan, or only on the targeted clip:
`{"clip":"run","fps":24}`. The exporter evaluates the animated model between
keys and renders a new pose for each sample. It does not crossfade sprite
pixels, add timing beats, or change the clip duration. At 0.65 s, requesting
12, 24, and 48 fps gives 8, 16, and 32 poses on a strict loop (the final seam
sample is verified but not stored twice). Use a gameplay preview to choose a
rate. More poses can make good motion smoother but cannot fix foot slip,
an unclear pose, or an abrupt trajectory. For a side-on stride, use
[walk-author](WALK-AUTHOR.md) to tune poses and contacts before baking.

## Keep longer clips at their intended cadence

Exports allow up to 144 frames per clip, up to 192 samples per plan including
loop-seam checks, and a maximum 2048 px atlas side per clip. Long clips still
have to fit the atlas and capture budgets. A 4.6667 s loop at a requested 30 fps
fits at 141 exported frames. For any atlas over 48 frames per clip, update the
MeshMint player or adapter in your game as well; older SDKs reject those atlases.

## Pack less texture memory
Set `"trim": true` in the sprite export settings to pack only each pose's
nonzero alpha bounds and a clear border. The exporter retains your original
logical frame dimensions, pixel pivot, camera and timings. Keep the v0.65.3+
Canvas player with the trimmed sheets. Older untrimmed sheets still work and
export the same way by default.

Custom loaders should put each source rect at `frame.offset - manifest.pivot`
in logical pixels before applying scale/flip. Keep the source rectangle and
offset from the same manifest. No alpha threshold is applied. The CLI's
`decodedRGBABytes` is width × height × 4, not compressed PNG size or a device
memory estimate. Packing can make the PNG larger even when the decoded texture
shrinks. Trimmed exports compare lossless PNG encodings and keep the smallest tested byte stream without changing the art. Check your engine's filters at the actual display size. Compare nearest and smooth scaling on your own atlas; below half size, smooth minification can alter edge and texture samples.


## Use the same atlas in PixiJS 8
Install PixiJS in **your game**, not in MeshMint. The adapter just creates
views over the existing Pixi texture sources. It was verified with PixiJS
8.23.0/WebGL2 and supports both trimmed and untrimmed MeshMint manifests.

```js
import {Assets, Rectangle, Sprite, Texture} from 'pixi.js';
import {createPixiSpriteAtlas} from './meshmint/sprites/pixi.mjs';
import {createSpriteTimeline} from './meshmint/sprites/timeline.mjs';

const url = new URL('./npc-sprites/sprite-sheet.json', import.meta.url);
const response = await fetch(url);
if (!response.ok) throw Error('Could not load the sprite manifest.');
const manifest = await response.json();
const sources = Object.fromEntries(await Promise.all(
  Object.entries(manifest.clips).map(async ([id, clip]) =>
    [id, (await Assets.load(new URL(clip.image, url).href)).source])
));
const atlas = createPixiSpriteAtlas({Rectangle, Texture}, manifest, sources);
const sprite = new Sprite(atlas.textureAt('idle'));
const drawPose = atlas.bind(sprite); // fixed ground pivot as the Pixi anchor
const time = () => performance.now() / 1000;
const timeline = createSpriteTimeline(manifest, 'idle', {at: time()});
app.stage.addChild(sprite);
app.ticker.add(() => {
  const step = timeline.advance(time());
  drawPose(step);
  for (const cue of step.cues) handleCue(cue);
});
// On interaction: timeline.play('notice', time(), {then: 'idle'}).
// Consume any immediate cues returned by play() as well.
```

Use a resolution-1 `TextureSource` for each sheet (renderer/device resolution
is separate). The normal Pixi position and scale are yours to control; flip
using a negative horizontal scale. The adapter creates frame views once and
swaps references at runtime. Destroy/detach the sprites before calling
`atlas.destroy()`. It frees the views, not your shared Pixi texture sources;
the code that loaded the source owns its unload. Do not destroy a source
while any NPC still uses it.


## Check the exported atlas before wiring it into a game

`node cli.mjs sprite-preflight npc-sprites [budget.json]` reads
`sprite-sheet.json` and the named PNGs in that directory. It does not render
the source GLB, modify any files, or require a browser. It checks the actual
PNG dimensions, declared file sizes and hashes when present, visible logical
alpha bounds, transparent crop guards and gutters, and padded frame overlap
(each frame rectangle needs the declared padding on all four sides; these
padded footprints cannot overlap),
pivot registration against the declared camera when present, and cue/loop
metadata. It does not re-render a loop's discarded endpoint, prove that the
silhouette is correct, or measure engine-specific texture memory.

Optional budget JSON uses exact units and totals across all clip PNGs:
`{"maxPngBytes":500000,"maxDecodedRGBABytes":6000000,"maxSheetSide":2048}`.
Each key is optional; RGBA bytes are width × height × 4 for each sheet,
without mipmaps or engine overhead. Success is one compact JSON line on
stdout. A failure exits 1 with the first actionable diagnostic as JSON on
stderr. Opt into ground contact with `{"ground":{}}` to check every exported
frame in every clip, or specify `ground.clips` for clips and poses that should
be grounded. Exclude clips or frames intended to be airborne. For an art or playback check, still open the in-game preview.


## Inspect the actual exported poses at game size

Write a small `review.json` (replace the clip and cue IDs with your own):

```json
{
  "height": 72,
  "columns": 4,
  "mirror": true,
  "matte": "#d8c9ae",
  "clips": [
    {"clip":"idle", "samples":[{"frame":0}, {"time":0.3}]},
    {"clip":"signal", "samples":[{"cue":"bell-strike"}]}
  ]
}
```

Run `node cli.mjs sprite-contact npc-sprites review.json npc-review` against
a fresh output path. Open `review.svg` for labeled poses and a common pivot
line, or inspect `poses.png`. Set `matte` to an opaque hex color to put dark
sprites on a lighter review background; omit it for transparent PNG output.
Exported atlas files are unchanged. The exact sampled times, atlas
frame indices, and output pivots are in `poses.json`. No browser is needed
to build the sheet; it uses the actual PNGs after preflight, not the source
rig. Height means the logical sprite frame height, not the visible ink
bounds. For an exact gameplay draw size, replace `height` with `scale`
(gameplay pixels per logical frame pixel, e.g. `0.5`) or `pixelsPerMeter`
(the game's screen pixels per meter, for atlases with source calibration).
With the same target pixels per meter, characters of different physical
size stay different sizes instead of each being forced to 72 px. For
external atlases without source calibration, use the game's actual draw
scale. Set `"filter":"smooth"` for alpha-aware box downsampling that
keeps thin shapes visible; nearest-neighbor is still the default and is
also used for magnification. This preview does not change exported frames
or guarantee the game's filtering.
If thin poses disappear at a small size, they are counted in `blankTiles`.

Run `node cli.mjs sprite-contact npc-sprites npc-review` with no settings
file for up to four evenly spaced frame indices per clip (first and last
included); omit samples for the same defaults on a selected clip. An explicit
`time` is elapsed seconds. If a clip rounds up to its two-decimal display
time (for example 4.6667 s to 4.67 s), that exact rounded time selects the
last exported frame. Other overruns fail. A loop queried at its exact end
still selects the wrapped first frame. A `frame` is zero-based, and a repeated
cue needs a
zero-based `occurrence`. Mirroring adds a second tile per pose. The sheet is
limited to 48 tiles and 4 Mi pixels; request fewer poses or a smaller height
if needed. The atlas directory is read-only throughout.

A profile-backed comparison can append pinned reference PNG panels to
`review.svg`. They are shown as a bounded thumbnail grid. Labels state each image’s
native size; thumbnails preserve aspect ratio and do not normalize
references to the candidate’s scale. The raw candidate
`poses.png` stays separate.
