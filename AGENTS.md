# MeshMint: start here

This is the ready-to-run SDK. Use Node.js 20+; do not run npm install/build. The engine, not MeshMint, owns movement, physics simulation, and gameplay.

**Agent host with MCP?** `node cli.mjs mcp` serves nine tools (docs, inspect, build, build_set, preview, patch, lod, check, revise) over stdio, with the preview image returned inline; `build_set` builds and checks up to 64 related assets in one call. See [MCP setup](examples/MCP.md) and the [agent skill](mcp/SKILL.md); the steps below are the same loop.

1. **Pick the output.** 3D: [recipe reference](docs/RECIPES.md); for ropes, rails, scattered rivets or rocks, broken pieces and attached accessories, use the [composable operators](examples/OPERATORS.md) (`sweep`, `scatter`, `fracture`, `attach`) before writing a generator script. NPC atlas: [Ink NPC](examples/INK-NPC.md). Layered stage: [room layers](examples/LAYERED-ROOM.md) and [room handoff](examples/ROOM-HANDOFF.md).
If the project supplies a versioned NPC profile, read it with `npc-profile` before authoring. Use [the profile workflow](examples/NPC-PROFILE.md) to keep the same camera, ink, and budgets without copying them into each character.

2. **Triage before generating more.** Build `examples/starter-lantern.json` once, then write your own small recipe. Use stable part, clip, layer, and socket IDs. Give the asset a budget and an intended camera/scale.
3. **Edit the source, not the export.** Use `schema.json` for JSON parts and `dist/index.d.ts` for the typed API. Try a small variation before authoring dozens of parts. Keep grounding, trim offsets, and the fixed game camera across variants.
4. **Look after every edit.** Run `node cli.mjs preview recipe.json look-N` (a new directory each time) and open `look-N/sheet.png`: lit iso, front, right and top views, rendered on the CPU with no browser. A report that passes can still describe a wrong shape; the picture shows it. See [the preview guide](examples/PREVIEW.md).
5. **Change sizes within constraints in one call.** For "widen this door as much as the budget allows without moving the floor or sockets", declare the numbers that may change as `knobs` and run `node cli.mjs revise recipe.json revise.json wider-N --preview`: it searches the knobs, checks budgets, clearance, kit connectors and what must stay, and names the requirement that stopped each knob. See [constraint-aware revision](examples/REVISE.md).
6. **Verify the requested deliverable.** Run strict compile or room checks and inspect at gameplay size. A valid GLB or a passing image check isn't an engine integration or an art-quality verdict. For an asset going into Godot, Unity, Unreal or three.js, add `--engine <name>` to the build or `lod` command so colliders and LOD levels import without manual fixes, then run the in-engine check in [engine export](examples/ENGINES.md).
7. **Read structured errors correctly.** Successful CLI results come on stdout. Thrown errors are JSON on stderr. Some completed checks print a report to stdout but exit 1; inspect both. Reports carry `ok`, `checked`, `unchecked` and `warnings`: a pass covers only what `checked` lists, and every warning (also printed as a JSON line on stderr) names an input or target that had no effect or was missed. Use new output directories for baking/proofs.

`node cli.mjs --help` (or [commands](docs/CLI.md)) lists the supported commands. Do not ship generated proof outputs or intermediate build folders with the SDK.

For a character wardrobe or silhouette change, use [the character revision workflow](examples/CHARACTER-WORKFLOW.md). Verify the output at a fixed gameplay camera. Preserve clips and named markers unless asked to change them.
