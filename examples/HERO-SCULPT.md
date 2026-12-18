# Hero sculpt: author organic masses as named edits

Use this for an organic bust, monster head, horn cluster, or stylized organic
prop. Work in metres, +Y up, +Z front. The input is a bounded field, not an
existing polygon mesh. Author the skull, jaw, neck and chest from ellipsoids,
then block out the silhouette using tapered pressure strokes. Add cuts and
color after the silhouette reads from the actual camera.

Start with [starter-sculpt.json](starter-sculpt.json):

```sh
node cli.mjs hero-sculpt examples/starter-sculpt.json out-hero
```

The result is `model.glb` and `report.json`. Keep the JSON plan as the editable
source. To place the result in a scene, load or instance the static GLB in the
game engine; this is not a shape in the ordinary MeshMint `Recipe` format.
For code, call `buildHeroSculpt(plan)` for the GLB bytes, report, and a quick SVG
preview function. Evaluate the GLB in a real renderer at your gameplay size,
and in an independent engine import before shipping.

## Quick decisions

- **Build a smooth cheek or neck:** add a second ellipsoid with `blend: 0.08`
  rather than intersecting independent meshes. Radii are half-extents.
  `rotate: [x,y,z]` uses Euler degrees in the normal MeshMint convention.
  A larger blend can bridge small gaps or inflate a profile, so inspect the
  silhouette rather than treating it as just a shading parameter.
- **Make a tapered tentacle, horn or crease:** use `shape:"stroke"` with a list
  of `[x,y,z,radius]` points. The radius varies linearly along each segment,
  and its envelope is round. Add intermediate controls for a bend instead of
  expecting a curve spline. Don't author two points at the same position.
  Use `flatten:{"normal":[0,0,1],"ratio":0.25}` for fin membranes, flattened
  ridges, or broad thin cuts instead of round tubes. The thickness along the
  chosen direction shrinks to 25%; in perpendicular directions width stays
  authored. Point radii still vary along each segment. The thin direction is
  fixed for a stroke (mirror reflects it). Tune the blend with the thinner
  stroke and leave multiple grid samples across important edges.
- **Carve a socket or draw a scar:** set `op:"carve"` on a brush after the base.
  A deeply buried cut can make an enclosed cavity; check component count and
  make sure a visible scar actually intersects the exterior. Pass a `mask` with
  `at`, `radii`, optional `rotate` and `fade` for a local edit. Outside the
  mask no field values change; changing geometry near the boundary can still
  affect sampled triangles/normals there.
- **Sculpt clean stone beside organic forms:** use `shape:"ring"` with
  `at`, `innerRadius`, `outerRadius`, and `height` for an upright rim with
  a real bore and planar caps. Use `shape:"box"` with `at` and `size` as an
  additive block or a planar chisel. Both accept Euler `rotate` and a small
  `round` fillet in meters. Use little or no `blend` where a stone surface
  should meet skin cleanly instead of melting into it. Cut entirely across
  the rim wall to create a visible break.
- **Carve a real arched opening:** use `shape:"arch"` with `op:"carve"`,
  an authored center `at`, full `size:[width,height,depth]`, and the optional
  elliptical cap height `rise` (default half the width, limited by height).
  It gives vertical jambs below the springline at
  `at.y + size.y / 2 - rise` and a curved cap above it. Give a walk-through
  extra width, make the cut deeper than the art, and put the springline above
  the required headroom. Verify the exported opening with
  [mesh clearance](MESH-CLEARANCE.md).
- **Repeat without maintenance:** `mirror:"x"` stamps the brush onto both sides
  about x=0. Paint volume selectors can also mirror. Keep scars, crests, or
  other individual details unmirrored. Mirror before writing a narrow mask;
  the mask is evaluated in authored coordinates, not mirrored automatically.
- **Paint a region without altering its geometry:** add an ellipsoidal
  `finish` rule with a named `material`. Rules are ordered; the last matching
  volume wins. By default, assignment tests triangle centroids and writes one
  primitive per used material, so crisp boundaries follow triangulation and
  can look jagged at coarse resolution. Named supports are `color`,
  `roughness`, `metallic` and `emissive`; this tool does not produce UVs or
  texture maps.
  Use `finishMode:"tint"` for softly painted transitions on one shared PBR
  material. Each volume takes an optional `feather` (default 0.035, in the
  volume's approximate distance units; 0 for a hard selection). Volumes blend
  in listed order using linear-light vertex colors. The base material sets
  roughness, metalness and emissive for the whole mesh in this mode; use slots
  if regions need different physical material properties. Vertex tint adds
  color data, not triangles, and its spatial resolution still depends on the
  mesh. Review the GLB under the actual game renderer.
- **Keep a hard triangle budget:** set `maxTriangles` and a strictly decreasing
  list such as `levels:[64,48,36]`. The builder uses the first nonempty level
  within budget and lists every attempt. These are longest-grid-axis samples,
  not requested triangle counts. Finer features can disappear at lower tiers;
  inspect the chosen bake, especially small eyes, scars and horn tips. If none
  fits, change the plan; the builder never silently breaks the budget.
  A level that would exceed `maxFieldEvaluations` is skipped like a level
  over budget (`"skipped":"work-limit"` in `tries`), so a fine first level
  can fall back to a coarser one. The build fails with `SCULPT_WORK` only
  when every listed level is over the work limit.
- **Confirm every brush landed:** `report.brushes` lists each brush with
  `status` `visible` or `no-effect` for the chosen level, measured on the
  sampled grid before any decimation. `no-effect` means the exported mesh
  is identical with or without that brush: it is buried in other volumes,
  removed by a later carve or mask, or falls between grid samples. Each one
  also appears in `report.warnings` as `SCULPT_NO_EFFECT` (and on stderr
  from the CLI). Enlarge or move the brush, or list a finer level first.
  A brush with only a handful of `affectedSamples` is barely visible;
  inspect it in a render before relying on it.
- **Check a carve's depth, not just that it shows:** a carve stroke also
  reports `depth`, measured at 16 points along the stroke from the surface
  without that brush, straight in along its normal: `requested` (`min`,
  `median`, from the exact field) and `achieved` (`min`, `median`, `max`, on
  the exported mesh), in meters. At a coarse grid a 1.8 cm groove can be
  `visible` yet 0 to 2.6 cm deep along its length. When the achieved median
  is under 60% of the requested median, or its minimum under 25%, the report
  warns `SCULPT_SHALLOW` and names a finer level (grid spacing at most half
  the requested depth); pair it with `maxTriangles` and `decimate` to stay
  in budget, or widen the stroke.
- **Keep a fine carve under a lower triangle cap:** add
  `"decimate":{"maxError":0.006}` and try a higher `levels` grid first.
  This uses the bundled WebAssembly mesh reducer after extraction. The
  reported `estimatedError` is the kernel's estimate in meters, not a
  continuous surface guarantee. When reduction creates a bad edge, the next
  attempt protects its local neighborhood; the tool tries a lower authored
  tier if the result still misses the triangle or topology requirements.
  When the source is first approved, put important regions in
  `decimate.protect` as an array of world-space `{min,max}` boxes. The
  reducer locks triangles overlapping them and one adjacent ring of
  vertices. This can cost polygons; keep the zones tight. It is not a
  promise that a later edit will preserve geometry. Pair these locks
  with the [exact exported-sculpt revision check](SCULPT-REVISION.md).
  Do not add locks or change grid settings silently after approval;
  rebuilding with different locks can itself change an existing asset.
  Check the silhouette, contact surfaces, and small cutouts in the exported
  model. For regions with separate material slots, the slots are classified
  again in the reduced mesh, not individually locked. Use the CLI or
  `await buildHeroSculptAsync(plan)` for this option.
  If a detailed brush stack exceeds the default 30 million grid field
  evaluations per tier, set an explicit `maxFieldEvaluations` (hard cap
  240 million). That's a work limit, not a quality or runtime guarantee.

A useful first loop is silhouette → camera → carve → rerender → budget
check. Reserve working-box padding: a clipped surface is an error, not an
implicit cut. Start at 32–48 grid divisions, and move to finer levels only if
the rendered asset shows the need. Cost grows with sampled grid volume and
brush count. The incremental mesh itself is not an authoring interface;
change a named brush rather than post-editing generated triangle IDs.

## Bake to a textured low mesh

`sculpt-texture` turns one plan into a game-ready low mesh: the plan is built
twice, a coarse level for the shape and a fine level for the detail. The coarse
mesh is UV-unwrapped and the fine normals are ray-projected into a
tangent-space normal map:

```sh
node cli.mjs sculpt-texture examples/starter-sculpt.json examples/starter-sculpt-texture.json out-baked
```

[starter-sculpt-texture.json](starter-sculpt-texture.json) is
`{"low":{"level":20},"high":{"level":72},"resolution":1024}`. The output has
`model.glb` (POSITION, NORMAL, TEXCOORD_0, TANGENT; the plan's palette slots
as materials, each with the shared `normalTexture`; tint mode keeps COLOR_0),
`normal.png`, `hit-mask.png` (green: found high surface, red: missed),
`preview.png` (front view: high mesh, low mesh, low mesh with the map) and
`report.json`. The starter bakes 2,834 low triangles from 38,440 high ones
in about four seconds.

- `low` is optional. Leave it out to use the plan's own result (its `levels`,
  `maxTriangles` and `decimate`), or set `level` and/or `triangles` (the
  triangle cap; it reduces only if the plan has `decimate`). This is not
  retopology: the low mesh is the coarse extraction, with needle triangles
  under 2% of the grid spacing collapsed so the UV kernel can chart it
  (`low.collapsedNeedles`).
- `high.level` is required and must be finer than the low level. The same
  level is allowed only when the low mesh was decimated from it; otherwise
  both meshes are identical and the request is an error. The high mesh is
  never decimated and may have at most 50,000 triangles.
- `resolution` (64–2048, default 512), `padding`, `hardEdges` and
  `maxStretch` are the `unwrap` options. `maxDistance`, `maxAngle` and
  `maxMissPercent` are the `project` options. `maxDistance` defaults to the
  low grid spacing plus `decimate.maxError`, and `maxMissPercent` to 1.
- Read `projection.missPercent` and the hit mask first. Misses above
  `maxMissPercent` give `PROJECTION_MISS`; missed texels stay flat. A search
  that hits nothing at all is an error. `normalMap.tiltedPercent` is the share
  of hit texels tilted more than 2° from the low surface; a map with none
  gives `SCULPT_TEXTURE_FLAT`. `BAKE_SKIPPED_TRIANGLES` counts triangles with
  no baked texel at or around them; sub-texel triangles inside a chart are
  only counted in `normalMap.subTexelTriangles`.
- With `--strict` those target misses (and `SCULPT_TEXTURE_NO_DETAIL`) become
  `diagnostics` with `severity: "error"`, `ok` is false and the exit code is
  1. The files are still written, so you can inspect them.
- `normalOnlyBrushes` lists brushes that change only the fine level. They reach
  the asset through the normal map alone, so check them in a lit render. A
  brush that the fine level cannot see either is a `SCULPT_NO_EFFECT`
  warning.

Finish regions stay per-triangle material slots on the low mesh, so their
edges follow the coarse triangles. A normal map changes shading, not the
outline (`unchecked: silhouette`); raise the low level when the outline reads
as faceted at the gameplay camera. In code, call
`textureHeroSculpt(plan, request, codec, {strict})` with the PNG codec from
`bake/command.mjs`.

## What this does not replace

The extractor emits an indexed, smooth-shaded triangle surface. It does not
generate animation-friendly edge loops, artist retopology, hand-placed UV
seams, painted textures or displacement maps, facial shapes, or sculpt-to-skin weight transfer;
nor does it import sculpt layers from Blender. A watertight triangle mesh is
not proof it will deform cleanly. Use Blender or a dedicated pipeline when
those are core to the assignment. Thin/sub-grid features can disappear or
split, and closed cavities count as separate boundary components. Recheck
connectedness and the actual appearance after changing the budget or grid.

For broad carved or weathered relief in the exported geometry (not a
texture), use `"relief":{"amplitude":0.024,"wavelength":0.19,"seed":7}`.
Both dimensions are in local meters. Amplitude is a signed-field
perturbation limit, not a guaranteed displacement along the mesh normal,
and it may not exceed one quarter of wavelength. Give the bounds extra
room. Choose wavelength several extraction cells wide or the details may
alias or wash out on a low triangle cap. An unchanged seed and plan
rebuild exactly; amplitude zero is the same as no relief.
