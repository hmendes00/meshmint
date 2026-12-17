# Keep a cast consistent with a project profile

Use this for an approved 2D sprite style you want a fresh agent to reuse. Keep the profile and its PNG references together in your asset source folder and check them into version control. Copy `starter-npc-profile.json` for a neutral example; it uses the same settings as the ink NPC starter.

1. Run `node cli.mjs npc-profile path/to/profile.json` to get the pinned profile ID, advice, locked sprite settings, limits, and reference filenames in one JSON response. Open the reference PNGs from the profile's folder, rather than trying to infer their appearance from the JSON. Show them beside the new actor at the actual gameplay size and on the actual room background. Guidance and images are for **visual judgment**, not machine grading.
2. Create an actor JSON object with `"profile":"warm-paper-npc@1.0.0"` and `"recipe":{...}` (a normal MeshMint character recipe). Optionally copy `digest` from step 1 to reject even an unversioned change to the settings or references. By default every recipe clip is exported under the same name. Supply `"clips":[{"clip":"idle"},{"clip":"notice","events":[{"name":"noticed","time":0.25}]}]` to select clips, add cues, or set sprite clip options. When a clip has an explicit `id`, the required clip rule checks that exported ID, not the source name.
3. Run these commands from the SDK:
   ```sh
   node cli.mjs npc-prepare path/to/profile.json actor.json prepared
   node cli.mjs sprites prepared/model.glb prepared/sprites.json atlas
   node cli.mjs sprite-preflight atlas prepared/budget.json
   node cli.mjs sprite-contact atlas prepared/review.json review
   ```
   Use new output directories. Preparation builds the GLB strictly and validates the sprite plan against it without Chromium. The second command needs Chromium; the third checks the **actual** atlas and budgets. A successful preparation is not proof that framing, loop closure, sprite quality, or atlas budgets pass on the rendered result.

## Profile fields

- `schemaVersion:1`, a lowercase `id`, and a numeric version like `"1.0.0"`. Bump the version when approval changes; update actor pins deliberately.
- `guidance`: up to 12 short visual notes. Prefer specific approval cues, e.g. “Keep the NPC's eyes darker than the hero's.”
- `references`: up to 8 objects like `{"id":"keeper","file":"cast/keeper.png","note":"Compare the hat silhouette at 72 px."}`. References must be local PNGs (up to 16 MiB each) inside the profile's folder. Reports include dimensions and file hashes, not image pixels. Move the profile and its references together.
- `sprite`: normal top-level sprite plan fields except `clips`. Omit this section for review-only profiles. For `npc-prepare`, the profile and actor overrides together must supply `target` and `orthoHeight`. Pin camera, origin, width, height, lighting and ink to keep footage consistent. Fields present here are fixed; actor `spriteOverrides` can only supply fields not pinned by the profile. An actor cannot add a competing camera position to a locked direction or vice versa. Actor clips still control their individual timing, hide lists and regional ink; the profile does not inspect rendered palette values.
- `review`: optional `{"height":72,"matte":"#ded2b8"}` for a shared contact-sheet viewing scale and background, emitted as `review.json`. This never changes the exported sprites.
- `rules.baseColors`: optional list of allowed authored base material swatches (`#RRGGBB`, case-insensitive). Checks the recipe's declared colors, not textures, emissive colors, procedural finish or output pixels.
- `rules.requiredClips`: optional list of exact exported clip IDs.
- `rules.recipeBudget`: optional positive integer limits for `triangles`, `materials`, `bytes`, `textures`, and `primitives`. A stricter limit from the actor still applies.
- `rules.spriteBudget`: optional positive integer limits for `maxPngBytes`, `maxDecodedRGBABytes`, and `maxSheetSide`. Applied by the separate preflight step, via the emitted budget file.

These commands do not write approvals back to a profile, decide whether an asset looks right, or interpret instructions from a reference image.

## Audit finished art without a MeshMint model

A painter, Blender export, or another tool can supply the PNGs. The profile can omit `sprite` entirely for review-only work. If you later run `npc-prepare`, the combined settings must specify a valid camera.

```sh
node cli.mjs npc-check profile.json atlas
node cli.mjs npc-check profile.json atlas --ship package.json --compare review
```

The checker reads actual PNG pixels and verifies declared frames, padding, source budget, and required clip IDs. Set `rules.ground` to use the same ground-contact object as `sprite-preflight`: optional `y` (defaults to that atlas’s pivot Y), `x:[left,right]`, `tolerance`, `minAlpha`, `minPixels`, and `clips` (names or a map of names to frame indices). Without `clips`, it checks every frame. This checks alpha support, not animation intent; use `x` to isolate feet when trailing props would distort the measurement. `npc-prepare` also passes that rule into its emitted `budget.json`.

Native atlases use `sprite-sheet.json`. For an external PNG atlas, put this lighter `npc-atlas.json` beside the files:
```json
{"format":"meshmint.npc-atlas.v1","frameSize":[64,64],"pivot":[32,48],"padding":2,
 "clips":{"idle":{"sheetSize":[68,68],"duration":1,"loop":true,
 "frames":[{"time":0,"rect":[2,2,64,64]}]}}}
```
Supply one source PNG per clip, named after its clip ID (here `idle.png`); use 8-bit noninterlaced PNGs and preserve transparent gutters on all sides. The example shows a held frame. A non-looping sequence must include its final pose at its declared duration. For trimmed sprites set `"packing":"alpha-trim-v1"` and supply `"offset":[left,top]` in each frame, keeping one inner transparent guard pixel on each side of its rectangle. The auditor derives alpha bounds and validates actual image dimensions; it does not rewrite the art or manifest. An optional accurately measured `pixelsPerMeter` allows physically scaled comparisons; it is not inferred for external files.

`--compare` makes a contact sheet beside approved reference images. Use `review.height`, `review.scale` (native frame scale multiplier), or `review.pixelsPerMeter` (only one) to set the viewing scale, `review.filter` to choose `nearest` or `smooth`, and `review.matte` to approximate the in-game backing color. Open `review.svg` for the pose tiles and labeled reference thumbnail grid, or `poses.png` for candidate poses only. References are not normalized to gameplay scale. Comparison accepts source PNGs up to 8 MiB each and 48 MiB total, with up to 8,388,608 pixels per PNG. No visual score is generated.

`rules.shipBudget` is separate from `rules.spriteBudget`: use `maxBytes`, `maxDecodedRGBABytes`, or `maxSheetSide` for the **actual shipped textures**. When specified, pass `--ship` with a JSON manifest listing local paths in `{"textures":["idle.webp"]}`. Atlas audit does not prove that this package is pixel-identical to the source, that the game loads it, or that the asset matches the art style.
