# Catch atlas seams that appear only at distance

Use `atlas-bleed` after packing a base-color atlas and before enabling its mipmapped game sampler:

```sh
node cli.mjs atlas-bleed bleed.json
```

For a MeshMint atlas export, put this next to its `atlas.png` and `atlas-report.json`:

```json
{
  "image": "atlas.png",
  "report": "atlas-report.json",
  "maxLevel": 3
}
```

The report mode reads the exported slot UV bounds, padding ownership and content rectangles. It checks actual PNG pixels in each padded gutter against the nearest edge texel, then checks the full base-level source support of every box-mip/bilinear sample in the closed UV domain, at every level from zero through the declared maximum. If you trilinearly blend two passing levels, neither can introduce foreign source texels under this same mip/filter model.

For an atlas from another packer, replace `report` with manually declared tiles using **base texel edge coordinates** (top-left is [0,0], a texel center is x+0.5/y+0.5). `sample` is a closed `[left,top,right,bottom]` rectangle. `owned` is its integer `[x,y,width,height]` footprint, including its own padding. Tiles cannot overlap. Optional `content` uses the same rect format and verifies the whole declared gutter is a literal edge copy:

```json
{
  "image": "packed.png",
  "maxLevel": 3,
  "tiles": [
    {"id":"wall","owned":[0,0,64,64],"content":[12,12,40,40],"sample":[12.5,12.5,51.5,51.5]}
  ]
}
```

Use a static 8-bit, noninterlaced PNG. Both atlas dimensions must be divisible by `2^maxLevel`, so each aligned mip block has complete 2×2 parents at every step. The proof uses clamp to the **whole atlas**, not to each tile. Nonzero contributions outside a tile's ownership are failures even if a particular image's colors happen to match. Conversely, a clean footprint alone does not establish gutter artwork; use report mode or declare `content` for strict edge-copy validation.

The JSON report gives the first unsafe mip, each failed tile's source footprint and per-side spill, and a witness UV point in base edge coordinates with its outside weight. On a failed policy the CLI exits 1 with the JSON report on stdout; invalid configuration is a diagnostic on stderr. To fix a failure, increase padding, align slot boundaries, reduce the permitted mip level, or split textures, then rerun. Compare texture cost: a slightly larger gutter can force a bigger power-of-two page.

This is a proof for rectangular UV domains, aligned 2×2 box mip generation, and clamped bilinear sampling, not a GPU render. The tool does **not** validate a runtime sampler, anisotropy, wrap/repeat, alternative mip kernels, GPU block compression, UVs after user overrides, or the actual colors of a particular game render. For nonrectangular charts, a containing rectangle gives a conservative test.
