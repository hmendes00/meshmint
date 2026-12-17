# Character and room workflow

## A character with interchangeable props

Outline errors report the part and offending points or edges. Indices are zero-based: authored point indices for arrays, flattened sample indices for path strings. Paths remove redundant forward samples, not crossings or reversals. A contour can contain up to 512 points; a part can carry up to 1,024 points across its holes. The recipe schema accepts the same closed path strings as the CLI.

1. Run `node cli.mjs palette-audit npc.json` to see usage by key, unused keys and exactly equivalent compiled finishes. Strict modeling only enforces a material limit when you opt into `budget.materials`. Distinct palette keys are not necessarily distinct finishes; conversely merging a finish that only looks similar can alter your asset.
2. Put the item at an authored position in a group. Set `pivot:[x,y,z]` to offset the local rotation and scale center without shifting the child at neutral rotation and scale. Animate the existing group ID. For example:
   ```json
   {"id":"horn","at":[0.42,0.55,0.12],"pivot":[-0.08,-0.11,0],"parts":[{"id":"horn-body","shape":"cylinder","radius":0.08,"height":0.27,"material":"brass"}]}
   ```
3. Compile once, then export an ink atlas using e.g. `"clips":[{"clip":"idle","hide":["horn"]},{"clip":"notice"}]`. The group disappears only in idle. The mask belongs to the baking recipe; any 3D game's runtime GLB is unchanged.
4. Use `sprite-preflight` to check the packed sheets, then `sprite-contact` to review actual pixels at the in-game actor height. Neither check replaces watching the animations in the target game.

## Large scrolling layers

Use the room blockout to set meters, a fixed orthographic target and frame. Render each layer at the same origin and scale before compositing it. `capture` supports a maximum 4096 px per side, 8,388,608 px per view and 18,874,368 total output pixels. `paint` accepts registered PNGs up to 4096 px per side and 8.4 million pixels, with up to 128 paths in a brush group and 512 total paths within its render-work limits; use its frame and brush budgets rather than splitting a scene for the old 1280/2048 limits. If an edge is intentionally cropped, specify that edge in the shot's `crop` list instead of disabling strict checks. Marked crop edges can be occupied without reporting a fault.

For illustration instead of hard 3D values, give the artist a readability target (where should the player's eye go?) and choose per-layer treatment: e.g. brush an atmospheric matte, use projected geometry for structural elements, hand-paint local highlights. Use optional ink `dryBrush` on a **selected** plate and compare at gameplay size. It adds directional texture without changing layer alpha. It will not improve a weak composition or replace material painting.

`MESHMINT_CHROME` can point to a Chromium-based executable, including Chrome Headless Shell 149.0.7827.55, which was tested for strict capture and sprite export. The default keeps Chromium's sandbox. In a trusted isolate that cannot use that sandbox, only after reviewing the environment, set `MESHMINT_CHROME_NO_SANDBOX=1`. A standalone headless browser is optional for modeling, paint, and palette audit.
