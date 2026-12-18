# Verify a sprite repack against the reviewed atlas

To bake a sheet in 4, 8 or 16 directions at a game's fixed camera, or to
recolor parts of a shipped sheet, see [sprites in every direction](SPRITE-DIRECTIONS.md).

Use `sprite-equivalence` after a texture packer, not instead of your engine playback test. It compares the real shipped PNG pixels with a MeshMint `sprite-sheet.json` and its source PNGs. Trimming, rotating a stored crop, putting clips on a shared texture, using any physical slot order, and reusing an identical crop are allowed. The chronological frames, cue order and seconds, duration, loop flag, and logical pivots must stay unchanged.

```sh
node cli.mjs sprite-equivalence reviewed-atlas shipping-pack.json
```

Build the descriptor from the **actual runtime mapping** of the packer. Do not manually reconstruct it from the reviewed source: then the checker would test the wrong mapping.

```json
{
  "format": "meshmint.sprite-pack.v1",
  "frameSize": [96, 96],
  "pivot": [48, 80],
  "textures": ["packed.png"],
  "clips": {
    "idle": {
      "duration": 1,
      "loop": true,
      "events": [{"name": "breathe", "time": 0.16}],
      "frames": [
        {"time": 0, "texture": "packed.png", "rect": [2, 15, 44, 33], "offset": [27, 24], "rotate": 90}
      ]
    }
  }
}
```

- `rect` is `[x,y,width,height]` in the **stored** PNG, excluding extruded border/gutter pixels. `rotate:90` means the logical crop was rotated clockwise when stored; this example unrotates to 33 × 44. Omit it or use 0 for an upright crop.
- `offset` is the top-left of the **unrotated** crop in the original logical frame. The global or per-frame `pivot` is in the original logical frame, not relative to the stored rect. Decimal pivot values are allowed.
- List PNG paths relative to the pack JSON. Several frames or clips may use the exact same rect. No tool run, atlas rewrite, render, or browser is needed. A mismatch localizes the first bad clip/frame, first changed pixel, changed bounds and RGBA samples. Read structured errors on stderr; failure exits 1.
- This verifier checks exact straight RGBA8 for every pixel with nonzero alpha (including partially transparent edges), plus alpha and transparent coverage. It ignores hidden RGB at alpha zero. It does not measure runtime shader sampling, color management, extruded gutter behavior, playback code, GPU memory, or style.
- Source art must be a native MeshMint atlas. Shipped images must be static noninterlaced 8-bit PNG; animated PNG and WebP are not decoded here. Use `npc-check --ship` for PNG/WebP file budgets separately. Use smaller verification packs if necessary (≤32 PNGs, ≤64 MiB each aggregate encoded and decoded, ≤4,096 px per side, ≤8 Mi pixels per texture, ≤128 Mi logical pixels compared).

A size budget can pass with wrong or stale art. This check establishes pixel-and-timeline equivalence to the reviewed inputs; it does not replace human art approval.
