# MeshMint SDK

**Check any game asset for silent errors before you ship it.** A GLB can import without complaint and still be wrong. It can be in centimeters instead of meters, float above the floor or go one triangle over budget. An LOD can be heavier than the level before it, a collider can stop short of the lid, and skin weights can fail to sum to 1. `meshmint audit` finds these in any GLB, whether it came from Blender, an artist, a script or MeshMint. Each finding has a code, the measured value, the limit and a fix. `audit-diff` lists everything that changed between two versions, so an edit can be checked for unintended changes. `audit-sprites` checks a sprite sheet against its manifest. Run them after every change to an asset, whatever made it: see [the audit guide](examples/AUDIT.md).

```sh
npx meshmint audit model.glb --profile mobile --engine godot
npx meshmint audit-diff approved.glb edited.glb --allow node:Lid
```

MeshMint also generates assets. It compiles JSON recipes into GLBs, sprite sheets and layered room previews, deterministically and with these checks built in. That is the fast path when you build an asset set from scratch or revise one many times. The engine owns gameplay.

**Node.js 20 or newer.** For a Git checkout, install the locked development dependencies and build once:

```sh
npm ci
npm run build
```

For a ready-to-run SDK ZIP, run `npm run release:zip -- /absolute/path/MeshMint-v0.93.0-SDK.zip`. The ZIP is tested after unpacking and needs no installation or compilation. Run `npm test` to check the source; browser tests can use a Chromium or Chrome Headless Shell binary via `MESHMINT_CHROME` and `MESHMINT_CHROMIUM`. Chromium is only needed for the browser-based workflows.

To release, bump `version` in `package.json` (and `src/version.ts`), close the "Unreleased" section of `MIGRATION.md` under that version, and push to `main`. The release workflow then tests and packages the SDK, publishes it to npm through trusted publishing (no stored token), and creates the `v<version>` tag and GitHub release. It skips whichever of those already exists.

```sh
node cli.mjs --version
node cli.mjs examples/starter-lantern.json lantern-out --strict
```

The second command produces `model.glb`, `report.json`, and orthographic SVG views. Keep the recipe as your editable source; the GLB is a build artifact.

| If you're building… | Start here |
|---|---|
| Checking any GLB or sprite sheet for silent errors, or what an edit changed | [Audit](examples/AUDIT.md) |
| An AI-agent workflow | [AGENTS.md](AGENTS.md) |
| An agent host with MCP (Claude Code, Cursor, ...) | [MCP server](examples/MCP.md) |
| Looking at what you built after each edit, without a browser | [CPU preview](examples/PREVIEW.md) |
| Importing into Godot, Unity, Unreal or three.js with working collision and LODs, no manual fixes | [Engine export](examples/ENGINES.md) |
| A 3D asset, prop kit, or animation | [Recipe reference](docs/RECIPES.md) |
| Ropes, rails, rivets, rocks, broken pillars, attached accessories, trees, roots and lofted hulls from a few general nodes | [Composable operators](examples/OPERATORS.md) |
| First-pass silhouettes and exact named mesh edits | [Game forms](examples/FORM-BUILD.md) |
| One connected low-poly coral, editable source | [Coral growth and fusion](examples/CORAL-GROWTH.md) |
| A sculpted form with volumes, cuts, and relief | [Hero sculpting](examples/HERO-SCULPT.md) |
| A named sculpt edit with untouched 3D zones | [Sculpt revision](examples/SCULPT-REVISION.md) |
| Checking visible art against a play opening | [Mesh clearance](examples/MESH-CLEARANCE.md) |
| A cross-kit opening change with fixed connectors | [Kit release](examples/KIT-RELEASE.md) |
| "Widen this as much as the budget allows" in one call, with checks | [Constraint-aware revision](examples/REVISE.md) |
| Live bone targets, contacts, and release baked into a game clip | [Complex rig authoring](examples/COMPLEX-RIG.md) |
| A new character or an existing atlas for a cast | [NPC profiles](examples/NPC-PROFILE.md) |
| A side-view character atlas | [Ink NPC guide](examples/INK-NPC.md) |
| A layered 2D/2.5D room | [Layered room workflow](examples/LAYERED-ROOM.md) |
| Live browser playback for a room | [Three.js room runtime](examples/LIVE-ROOM.md) |
| A scrolling room, waterline, or ground-contact check | [Side-on art checks](examples/SIDE-ON.md) |
| Room physics, camera travel, reflections, or materials | [Room handoff](examples/ROOM-HANDOFF.md) |
| Proving a late edit, contact, or repack is safe | [Asset assurance](examples/ASSET-ASSURANCE.md) |
| Bounds, trim, palettes, pivots, and delivery | [Production checks](examples/PRODUCTION.md) |

Use [CLI commands](docs/CLI.md), [recipe schema](schema.json), or the [TypeScript declarations](dist/index.d.ts) rather than guessing arguments.

## Use as a library

```ts
import { buildAsync, define } from "./dist/index.js";
import { writeFile } from "node:fs/promises";

const recipe = define({
  name: "Supply chest",
  ground: true,
  palette: { wood: "#a16f4d" },
  parts: [
    { id: "body", shape: "box", size: [0.8, 0.5, 0.55], material: "wood" }
  ]
});
const { glb, report } = await buildAsync(recipe, { strict: true });
await writeFile("chest.glb", glb);
console.log(report.triangles);
```

The example assumes your TypeScript file is next to `dist/`; adapt the import path if your SDK lives elsewhere. For game runtime code, import only the player or engine adapter you need.

MeshMint is [MIT licensed](LICENSE): use, modify and ship it in any project, open or closed source, as long as the license notice stays with copies of MeshMint itself. Recipes you write and the assets MeshMint builds from them (GLB, PNG, JSON) are yours, under whatever terms you choose.

See [third-party notices](THIRD_PARTY.md) for bundled runtime licenses.

For named-part edits, safe outfit variants, and gameplay-scale checks, start with the [character workflow](examples/CHARACTER-WORKFLOW.md).
