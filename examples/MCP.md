# Use MeshMint from an agent through MCP

`npx -y meshmint mcp` (or `node cli.mjs mcp` from an unzipped SDK) starts a Model Context Protocol server on stdio. An agent
host such as Claude Code or Cursor launches it and gets twelve tools: it can
audit any GLB or sprite sheet, and build, look at and check assets, without
reading the CLI docs first. The server
has no dependencies and writes nothing but protocol messages to stdout (logs go
to stderr). Only `sprites` can need a browser: see below.

## Connect a client

Claude Code: add `.mcp.json` to the project (or run
`claude mcp add meshmint -- npx -y meshmint mcp`):

```json
{
  "mcpServers": {
    "meshmint": {
      "command": "npx",
      "args": ["-y", "meshmint", "mcp"]
    }
  }
}
```

With an unzipped SDK instead of npm, use `"command": "node"` and
`"args": ["/path/to/meshmint-sdk/cli.mjs", "mcp"]`.

Other MCP clients (Cursor's `.cursor/mcp.json`, desktop apps, your own) use
the same `mcpServers` entry. Set the root explicitly when the client does not
start servers in the project directory:

```json
{
  "mcpServers": {
    "meshmint": {
      "command": "npx",
      "args": ["-y", "meshmint", "mcp", "--root", "/path/to/game/assets"]
    }
  }
}
```

To teach the working loop as well, copy [the agent skill](../mcp/SKILL.md) to
`.claude/skills/meshmint/SKILL.md` in the project. The `docs` tool also serves
it as topic `skill`.

## Tools

| Tool | Use it to |
|---|---|
| `docs` | Read a guide (`skill`, `recipes`, `preview`, `lod-review`, ...) or the schema of one node kind (`schema` with `entry: "lathe"`). |
| `inspect` | Compile a recipe without writing files: triangles, bounds, per-part sizes, sockets, colliders, diagnostics; with `part`, its named faces. |
| `build` | Compile a recipe to a new directory (`model.glb`, `report.json`) or a new `.glb` path. With `engine` (`godot`, `unity`, `unreal`, `three`), colliders get that engine's names; see [engine export](ENGINES.md). |
| `build_set` | Build up to 64 related assets in one call: recipe paths, inline recipes, or one base recipe with knob values per item. Writes `<name>.glb` per item (plus `<name>.json` for inline and knob items) and checks the set: duplicate geometry, shared palette, triangle budgets, size and grounding. Without `out` it is a dry run. See [sets](SETS.md). |
| `preview` | Render lit CPU views of a recipe or GLB and return the contact sheet as an image the agent sees inline. With `set` (recipes, GLBs or a `build_set` directory), one labeled grid of iso thumbnails for the whole set. |
| `patch` | Set or remove fields on parts found by id, change palette entries or apply face patches; save to a new `.json` or get the recipe back. |
| `lod` | Build LOD levels with recipe edits (`drop`, `sides`, `bevel`) and triangle collapse. With `engine`, also writes `model.glb` holding every level with switch distances (per-level `distance`), ready for that engine; the per-level review GLBs and `lod-report.json` then go to `review/`, so `out` holds only what the engine imports. |
| `check` | Run `revision-check`, `mesh-clearance`, `route-clearance`, `lod-review` (on the CPU), `palette-audit` or `collider-coverage` (do the GLB's colliders cover every visible part; see [engine export](ENGINES.md#collider-coverage)). `checks: [{"kind": ...}, ...]` runs up to 16 in one call: `ok` is true when all pass, each warning's path starts with `$checks.<i>:`, and `results` holds each check's own report. |
| `audit` | Check any GLB or `.gltf`, however it was made, for silent errors: validity, scale (centimeter exports, Z-up), grounding and pivot, budgets (`options.profile` `mobile`/`desktop` or explicit limits), collider coverage, LOD chains (`lods` as extra files), engine naming (`options.engine`), skin weights and clips. With `before`, compares the approved GLB with `glb` and flags every change not in `allow` (`node:<name>`, `materials`, `triangles`, ...) as `UNEXPECTED_CHANGE`. With `sheet` and `manifest`, checks a sprite sheet. Read-only. See [audit](AUDIT.md). |
| `sprites` | Bake a GLB or recipe into a sprite sheet. With `settings.directions`, every clip in every direction at a fixed game camera on one `sheet.png` with one manifest; without clips, the still pose of a prop; with `masks`, a pixel-aligned part-ID sheet. Returns the sheet as an image. See [sprites in every direction](SPRITE-DIRECTIONS.md). |
| `recolor_sheet` | Recolor named parts of an existing sheet through those part masks, on the CPU: alpha and every other pixel stay byte-identical. Returns the new sheet as an image. |
| `revise` | Search recipe knobs for the best change that keeps sockets, floor and bounds and meets clearance, budget and kit requirements; returns the new recipe, each knob's limiting check and, with `preview`, a before/after image. See [constraint-aware revision](REVISE.md). |

Recipes come as a file path (`recipe`) or inline (`recipeJson`). Prefer a
file the agent edits between calls; the recipe stays the source of truth.

`preview` defaults to iso, front, right and top at 256 px per view: a 518 px
sheet of about 20 KB for the starter lantern. Use `orbit: 8` to see an asset
from all sides, and `out` to also save the PNGs. See
[the preview guide](PREVIEW.md) for what the renderer draws.

`preview` also takes `fixed` (`pixelsPerMeter`, `yaws`, `elevation`,
`pivot`, `origin`) with `width` and `height` to look through a game's fixed
camera, as `--ppm` does on the CLI.

`sprites` renders in Chromium unless `settings.renderer` is `"cpu"` (still
props without masks). Give the server `MESHMINT_CHROME` (the path of a
Chromium or Chrome Headless Shell executable) in the `env` of its
`mcpServers` entry; without it a Chromium bake fails at once with
`CHROMIUM_REQUIRED` instead of waiting on a browser.

For a set, `preview` with `set` draws one iso thumbnail per item at one shared
scale: 96 px thumbnails for 13 to 36 items, so a 30-item sheet is 590 x 492 px
and well under 150 KB of base64 (`sheet.base64Bytes` reports it).

## Results

Each call returns the shared envelope (`ok`, `checked`, `unchecked`,
`warnings` plus the tool's own fields) as `structuredContent` and as a JSON
text block. `isError` is true when `ok` is false (a check failed) or the call
failed. A failure carries `diagnostics`: `code`, a JSON `path` and a message,
the same codes the CLI and the library use (`NUMBER`, `UNKNOWN_KEY`,
`LOD_REVIEW`, ...). Server-side codes:

- `PATH_OUTSIDE_ROOT`: a path resolves outside the root, through `..`, an
  absolute path or a symlink.
- `OUTPUT_EXISTS`: the output file or directory exists. Outputs never
  overwrite; choose a new name.
- `NOT_FOUND`, `JSON`: an input file is missing or is not valid JSON.
- `ARGUMENT`: a tool argument is missing, unknown or of the wrong type.
- `CHROMIUM_REQUIRED`: `sprites` needs Chromium and `MESHMINT_CHROME` is not
  set for the server.
- `SET_BASE`, `SET_NAME`: a `build_set` item names a missing base, or a name
  that is unsafe or already taken. These fail only that item.

Paths resolve against the root: `--root DIR`, or the directory the server
starts in. Output directories are created with their parents.

## Protocol

JSON-RPC 2.0, one message per line. The server answers `initialize` with the
client's protocol version when it is 2025-06-18, 2025-03-26 or 2024-11-05, and
with 2025-06-18 otherwise. It handles `ping`, `tools/list` and `tools/call`,
answers unknown methods with -32601 and lines that are not JSON with -32700,
and exits when stdin closes. Calls run one at a time, in order.
