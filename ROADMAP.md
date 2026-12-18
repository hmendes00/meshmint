# MeshMint roadmap after the 0.86.0 audit

This plan follows an outside technical audit of 0.86.0 and a check of that
audit against the source. It is a working document, not part of the SDK zip;
`scripts/package-release.mjs` ships an allowlist and this file is not on it.

## Direction

**MeshMint is the asset compiler that knows what must stay true.** An agent
writes or edits a recipe. MeshMint builds it and proves, with evidence, that
budgets, sockets, colliders, clips, protected regions and play space survived.
Every request either produces a visible result or fails with an explicit
reason.

That is the job Blender and Three.js are not designed for, and where MeshMint
already leads: deterministic builds, named parts, structured errors and
revision contracts. MeshMint should not try to become a general modeler (that
means chasing Blender) or a renderer (that means chasing Three.js). Choose work
by one test: *does this make an agent's edit more likely to be correct, or
more provably correct?*

Three principles follow.

1. **No silent success.** An operation that does nothing, a check that did not
   run, or a target that was missed is reported, never just absent. The fixes
   on `claude/audit-quick-fixes` apply this to sculpt brushes, sculpt work
   limits, clearance containment and revision contracts. The rest of the API
   needs the same sweep (item 1.1 below).
2. **Composable operators over named generators.** A new asset family should
   be a recipe built from shared operators, not a new top-level function.
3. **Decide by benchmark.** Large investments, such as adaptive sculpting, wait
   until a benchmark of unseen tasks shows they are the bottleneck.

## Done on `claude/audit-quick-fixes`

| Fix | Where | Test |
|---|---|---|
| GLB `generator` reports the SDK version; `VERSION` exported | `src/version.ts`, `src/glb.ts` | `test/version.test.mjs` |
| A sculpt level over `maxFieldEvaluations` falls back to the next level | `src/hero-sculpt.ts` | `test/hero-sculpt.test.mjs` |
| Per-brush `report.brushes` plus `SCULPT_NO_EFFECT` warnings | `src/hero-sculpt.ts`, `cli.mjs` | `test/hero-sculpt.test.mjs` (checked against real rebuilds) |
| Clearance zones buried in solid art fail as `enclosed` | `src/mesh-clearance.ts` | `test/mesh-clearance.test.mjs` |
| revision-check lists `checked` and `unchecked` areas | `src/revision-contract.ts` | `test/revision-contract.test.mjs` |

All 433 tests and the 41 release smoke checks pass. The six example GLBs are
byte-identical to 0.86.0 except for the generator string. The brush analysis
costs about 1.3× build time on a 64-brush sculpt at level 80 and little on
typical sculpts.

## Phase 1: finish the foundations (next)

Sizes: **S** is a focused change in one module, **M** touches several modules
plus docs, **L** is a new subsystem.

### 1.1 Common report envelope and a silent-failure sweep (M, first)

*Problem.* Each check invents its own result shape (`ok`, `pass`, `metTarget`,
exit code 1 with stdout). Agents must learn every one, and "what was not
checked" exists only in revision-check.

*Plan.* Define one envelope and adopt it in every check and builder report:

```ts
type Outcome = {
  ok: boolean;
  checked: string[];                                   // what this run verified
  unchecked: { area: string; reason: string; enable?: string }[];
  warnings: { code: string; path: string; message: string }[];
};
```

Then go through each builder and ask two questions. Can an input be accepted
without changing the output? Can a target be missed without `ok: false`?
Likely candidates: `buildLODs` (`metTarget` false but the build succeeds),
`batchMeshes` (byte growth), `coral-fuse`, `adorn`, `outline-doctor`,
`weight-transfer` and `retarget` (`skipped` channels).

*Done when* every CLI command prints the envelope and a test in each module
covers its no-op case.

### 1.2 Batching guard and GPU instancing export (M)

*Problem.* `batchMeshes` turned 64 shared boxes from 8 KB into 49 KB. The
exporter cannot emit `EXT_mesh_gpu_instancing`.

*Plan.*
- Add a warning to the `batchMeshes` report when `after.bytes` exceeds
  `before.bytes` by a configurable ratio (default 1.5) while the input
  already shared mesh buffers.
- Add `instancing: 'auto' | 'off'` to export. With `auto`, sibling nodes
  that reference the same mesh and material and have no skin, animation or
  marker children collapse into one node with
  `EXT_mesh_gpu_instancing` TRANSLATION/ROTATION/SCALE accessors. List it
  in `extensionsRequired`: a loader that ignores it would draw one copy
  instead of 64. Keep `off` as the default for engines without support.
- Teach `revision-contract`, `mesh-clearance`, `asset-fit` and `lod-review` to
  expand instanced nodes. Today `asset-fit` and `lod-review` reject them, and
  the others would count a single copy.
- Add an `optimize` planner that reports sharing, instancing or batching per
  group with the byte and draw-call cost of each, before it chooses.

*Done when* 64 identical boxes export near the shared size with one draw call
in an instancing engine, and every audit reads the result.

### 1.3 Semantic LODs from the recipe (M)

*Status: shipped, with a caveat.* `drop` globs, a single `sides` cap and
`bevel: false`. The lantern reaches 224 of 444 triangles (`sides: 4`, every
other rib dropped), and strict `lod-review` passes from the front at 128 px
(IoU 0.996, openings and landmarks kept). The benchmark then showed that the
4-sided version narrows to 0.75 overlap at 45°. Lowering sides is not
rotation-safe, and a one-camera review does not catch it. A walk-around-safe
lantern LOD is 290 triangles (65%). Next steps: a `lod-review` orbit mode with
N views, and per-part `sides` caps so silhouette-critical parts keep more.

*Problem.* Collapsing triangles on low-poly hard-surface art misses targets:
the lantern loses 2–3% at a requested 50%.

*Plan.* Extend `LODLevel` with recipe-level edits applied before simplification:

```json
{"ratio":0.5,"maxError":0.02,
 "drop":["trim-*","rivet-*"],
 "sides":{"cylinder":8,"sphere":6},
 "bevel":"off"}
```

- `drop` removes named parts (globs over part IDs). Sockets and colliders are
  never dropped.
- `sides` and `bevel` lower primitive tessellation, which only the recipe
  knows.
- Then run the existing meshoptimizer pass and the existing `lod-review`
  silhouette and opening checks.
- Report which edits produced which savings.

*Done when* the starter lantern reaches 50% while `lod-review` still passes
its openings, and the docs show recipe edits first and triangle collapse second.

### 1.4 Open surfaces for cards and foliage (S–M)

*Status: shipped.* `surface: "open"` on mesh parts. Shared edges must wind
consistently and join at most two faces. Open sheets are rejected as boolean
operands and as recess targets. They are reported as `openParts` and
`topology.boundaryEdges`, batch only with other open sheets, and add nothing
to mesh-clearance containment. Palette `doubleSided` already existed.
Example GLBs are unchanged.

*Problem.* Authored `mesh` parts must be closed with positive volume
(`src/editing.ts`, `closed()`). Leaves, hair cards, banners and decals are
open by nature.

*Plan.* Add `surface: 'closed' | 'open'` to mesh parts. Open parts skip the
volume and closed-edge checks but still require consistent winding. They are
excluded from boolean ops with a clear error, export `doubleSided` when asked,
and are counted separately in topology reports.

### 1.5 Revision profiles (S)

*Problem.* The safe settings are opt-in (`exactMotion`). Changing the default
would break existing contracts.

*Plan.* Keep `checkRevision` options as they are, but add named profiles as
the documented front door: `"profile": "art-only"` protects markers, clips,
curves, colliders and budgets; `"materials-only"` also protects geometry by
mesh hash. Profiles expand to explicit options, so the result's `checked`
list states exactly what ran.

### 1.6 Sculpt to textured asset (M)

*Status: shipped as `sculpt-texture`.* One plan builds a coarse low level and
a fine high level. The low mesh is unwrapped and the high normals are
projected into a normal map. The starter takes 3.7 s: 2,834 low triangles
carry the detail of 38,440, with 0% projection misses. A lit PNG preview
(high, low, low plus map) needs no Chromium. Follow-ups:
- bake finish colors per texel, because finish regions still follow the
  coarse triangles and look jagged;
- the 50,000-triangle cap on the high mesh, inherited from `project`;
- orbit views in the preview, which fold into D1.

*Problem.* Sculpts export `POSITION` and `NORMAL` only. `unwrap` and
`project` work on recipes, not sculpt output.

*Plan.* Accept a hero-sculpt GLB, or the extracted mesh, as an input to
`unwrap` (xatlas) and to `project` (normal maps from a fine level onto a
coarse one). The plan is two `levels` from one sculpt: bake the detail of the
high level into a normal map on the low level. This connects pieces that
already exist; it is not retopology.

### 1.7 Release hygiene (S)

- Add a MeshMint `LICENSE` and state it in `package.json`.
- Add `MIGRATION.md`: one entry per release covering changed report fields,
  error codes and output bytes. Start with the new fields from the quick fixes.
- Say in the SDK README that the source has a 400+ test suite, or ship a
  `test/` subset, since the audit read its absence from the zip as having none.
- Decide on npm publishing. `private: true` blocks it today.

## Product focus: the asset tool agents reach for every day

Goal: become one of the most used libraries for AI-assisted game
development. That is won on everyday asset work, not on feature count:
"make 20 props that match", "widen this door", "give me a mobile LOD",
"recolor this without breaking the animation", "export the sprite sheet
again after the change". Three gaps decide whether an agent can do that
work end to end today:

1. **The agent cannot see what it made** without Chromium, and Chromium
   often cannot start in sandboxed agent hosts (this repo's own cloud run
   needed `MESHMINT_CHROME_NO_SANDBOX`). SVG previews are not lit renders.
2. **The asset does not land in the engine correctly by itself.** Collider,
   LOD and pivot conventions differ per engine. Today the user fixes them by
   hand after import.
3. **Agents do not find MeshMint.** There is no MCP server or tool manifest,
   so an agent has to read the CLI docs first.

### D1 Chromium-free PNG preview (M)
A deterministic CPU rasterizer with flat or toon shading, outlines, and
orbit, front, side and top views, writing PNG. Agents call it after every
edit to see the result. Every compare and review check (lod-review, sprite
equivalence, silhouette) gains a mode that does not need Chromium. The
benchmark's silhouette rasterizer is the seed. *Done when* `lod-review` and
`compare` run with no browser and match the Chromium results on the starter
assets within a stated tolerance.

*Status: mostly done.* `meshmint preview <recipe|glb> <out>` renders a
contact sheet (iso, front, right, top, or `--orbit N`) with lit, `--toon`
and `--outline` shading, in about 150–210 ms at 512 px. `lod-review` runs on
it with no browser and gives the same verdicts as Chromium. Alpha IoU
against Chromium is at least 0.99 on the lantern at 128 px and 0.97–0.99 on
the warden at 128–256 px. Not done: a CPU mode for `compare`. That needs a
PBR color metric, and silhouette and layout checks cover most uses without
it. Open questions: BLEND materials are drawn unsorted, and the iso view is
2:1 dimetric (30°) rather than true isometric.

### D2 Engine-ready export presets (M)
`--engine godot|unity|unreal|three` sets node naming for colliders and LODs
(Godot `-col`/`-colonly`, Unity `_LOD0..n` groups, Unreal `UCX_`), pivot and
scale conventions, and one multi-LOD file where the engine expects it. Each
preset gets a small import test in that engine where CI allows, and a
documented manual check where it does not. *Done when* the lantern with LODs
and colliders imports into Godot with working collision and LOD switching
and no manual steps.

*Status: done for Godot; Unity and Unreal have helpers and a manual check.*
`--engine` on build and `lod` (API `engine`, MCP `engine`) names colliders
per engine, and `lod --engine` writes one multi-LOD `model.glb` with
per-level switch distances (`distance`, or a 60° screen-size ladder). Godot:
`-convcolonly` boxes, plus a `.import` file with visibility ranges and a
post-import script that is written next to the GLB. The script makes each
level switch as one unit. An opt-in test imports the lantern into Godot 4.8
headless and checks collision, ranges and names. Unity: an editor script
builds BoxColliders and a LODGroup prefab from the GLB's extras. Unreal:
`UBX_` boxes and per-level files. three.js: `applyMeshMint` builds
`THREE.LOD`, tested with GLTFLoader. Without `--engine`, output is
byte-identical. Not done: Unity and Unreal were not run, so their checks are
manual (`examples/ENGINES.md`). Unreal LODs need one manual import per level.

### D3 MCP server and agent manifest (S–M)
Expose build, inspect, preview, checks and `reviseAsset` (once it exists) as
MCP tools with JSON schemas. Errors and envelopes come back as structured
results. Ship a short agent skill that teaches the recipe-first loop: edit,
build, look, check. *Done when* a fresh agent solves the benchmark tasks
using only the MCP tools, and the benchmark scores the MCP path and the CLI
path separately.

*Status: server, skill and benchmark plumbing done; no recorded agent run
yet.* `meshmint mcp [--root DIR]` is a zero-dependency stdio server with seven
tools: `docs`, `inspect`, `build`, `preview` (the contact sheet comes back as
an inline image, about 18 KB at the default 256 px), `patch`, `lod` and
`check` (revision-check, mesh-clearance, route-clearance, lod-review on the
CPU, palette-audit). Paths stay inside the root and outputs never overwrite.
`mcp/SKILL.md` teaches the loop. `bench/run.mjs prepare --via mcp` gives each
task a `.mcp.json`, the Claude Code adapter runs it without a shell, and
`grade` reports `byVia`. `revise` is now the eighth tool (Phase 2). Not done:
a scored MCP run against the CLI run.

### On "2D look, built in 3D"
Worth leading with, but as the flagship use case, not as a narrower scope.
AI image generators struggle to keep a character or prop consistent across
angles, frames and recolors. A recipe renders it consistently by
construction. MeshMint already has sprites, ink, side-on, room and stage
tooling for this. Recommendation: make "consistent sprite sheets and 2.5D
assets from one recipe" the headline example and add two sprite tasks to the
benchmark: an 8-direction prop sheet, and a recolor variant that must stay
pixel-registered. Only narrow the product if those tasks show a clear lead
over image generation. Keep GLB export as the core either way: 2.5D games
ship 3D assets too.

## Phase 2: the defining feature, constraint-aware revision (L)

The audit's strongest idea, and the reason to finish Phase 1 first: every
check it needs exists after Phase 1.

```ts
await reviseAsset({
  recipe, base: previousGlb,
  change: [{ knob: "arch.width", toward: "+", max: 0.35 }],
  keep: { profile: "art-only", regions: ["left-wall", "floor"] },
  require: {
    clearance: [{ id: "walk", min: [-1.2, 0, -1], max: [1.2, 3.1, 1] }],
    budget: { triangles: 3500, draws: 3 }
  }
});
```

**What it is.** It searches over *named numeric knobs* in the recipe: part
dimensions, positions, counts, brush radii. These are declared in the recipe
with a range. Each candidate is built and run through the Phase 1 checks:
revision contract, mesh clearance, kit connectors, sculpt locks and budgets.
It returns the best passing candidate, up to *n* alternatives, and for each
unmet requirement the knob value where it broke.

**What it is not.** It is not a geometric constraint solver over triangles.
Building on knobs keeps it deterministic and explainable, and it reuses the
compiler as is. It can gain smarter search, such as bisection on monotone
knobs, without changing the API.

**Steps.**
1. Add a `knobs` block to the recipe schema.
2. Write a candidate runner that applies knobs and evaluates checks, in
   parallel worker threads.
3. Add search: bisection per knob, then coordinate descent for 2–4 knobs.
4. Report candidates with a diff to the base and a rendered compare when
   Chromium is present.

*Done when* "widen this doorway as much as the budget allows without moving
the floor or sockets" runs as one call on the kit-release example.

*Status: done.* `reviseAsset` (CLI `revise`, MCP tool `revise`) searches
recipe `knobs`: named numbers with a range, a step and bindings by part id and
field path (`{part, field, scale, offset, round}`), so one `opening` knob
moves both jambs by ±w/2 and a stud `repeat.count`. The compiler validates
knobs and ignores them for geometry; every example builds byte-identical to
HEAD, and a recipe builds the same bytes with or without its knobs. Callers
can pass ad-hoc knobs for recipes they did not author. `keep` covers
sockets, floor, bounds axes, parts, exact-triangle regions (the sculpt
`protect` rule on any GLB) and revision profiles; `require` covers mesh
clearance (optionally colliders too), budgets (the recipe's own included) and
a kit-release profile without `openingFit`. The kit doorway
(`examples/kit-door.json`, in the kit-release frame) goes from 0.9 m to
1.59 m in one call: 10 builds, about 40 ms, and the result names the limit,
"opening 1.6 exceeds the recipe's triangles budget 340 (404)". The bench
`widen-doorway` task solves with ad-hoc knobs (14 builds) and passes its own
grader. With no passing value, `ok` is false and each blocking check is
listed with the values where it flips. Deviations from the sketch above:
- `change` uses `toward` plus `until: "limit" | "pass"`, or `target`;
  `min`/`max` bound the search inside the knob's range.
- `keep.regions` are boxes, not names, because recipes have no named
  regions; named parts go in `keep.parts`.
- `require.budget` has `draws` (alias `primitives`, as the build report
  counts them), not a separate draw-call model.
- No worker threads. A candidate costs 3–4 ms on the doorway and the
  bisection is sequential; starting four workers costs about 100 ms, more
  than the whole search. The search is sequential and cached, so it is
  deterministic by construction.
- The compare render uses the CPU renderer (D1), never Chromium.
Not done: sculpt plans (knobs on brush radii) and searching more than four
knobs; bisection assumes each check flips once between samples, which the
result's `unchecked` states.

## Phase 3: composable operators (L, incremental)

Replace growth by named generators (`ruin-arch`, `coral-growth`, stone
courses) with a small set of recipe shapes. Each new generator is then
expressed with them:

| Operator | Start from | Unlocks |
|---|---|---|
| `sweep` (profile along a polyline or spline, with twist and scale) | extrude, lathe | cables, horns, rails, tentacles |
| `loft` (variable cross-sections) | lathe | limbs, hulls, pillars |
| `branch` (graph of nodes with radii, smooth joints) | `coral-growth.ts` | roots, trees, pipes, veins |
| `scatter` (seeded placement on a surface with spacing) | `adorn` | rivets, leaves, rocks, scales |
| `attach` (place a part on a named surface with normal alignment) | sockets, `asset-fit` | armor, eyes, accessories |
| `fracture` (seeded planar cuts through Manifold) | the solid kernel | ruins, broken props |

Rule from here on: `composeGameForm` kinds and new example assets must be
built from operators. Port `ruin-arch` and `coral-growth` onto them as the
proof, with byte-identical output or an entry in the migration notes.

**Status: stage 1 released in 0.89.0.** `sweep`, `scatter`, `fracture` and
`attach` are recipe nodes, with knobs, `revise`, LOD, preview and engine
presets working on them unchanged, five examples and
[examples/OPERATORS.md](examples/OPERATORS.md). The proof so far is one
ruin-arch chip rebuilt with `fracture`: within 0.09% of the volume, not
byte-identical (see the migration notes). Porting a whole `ruin-arch` needs a
facet-relief step that planar cuts cannot express.

**Status: stage 2 done (unreleased).** `branch` (explicit nodes or seeded
`grow`, convex-hull joints, items at its `tips`) and `loft` (profile, circle
and ellipse sections matched without twist) are part shapes, with knobs on
growth and section scales, `revise` (the tallest tree under a triangle
budget), LOD `sides` caps and four more examples. `coralBranch` rebuilds
`coral-growth` as one watertight branch part: 2.98% more volume and a 6.36%
symmetric difference, not byte-identical, because forks become hull joints
and ridges are not carried (see the migration notes). Next: carry ridged
profiles on branch limbs, and build a `composeGameForm` kind from operators.

## Phase 4: adaptive sculpting (L, gated on benchmarks)

A narrow-band sparse grid keeps every level's resolution near the surface. It
refines cells where brushes smaller than the spacing sit or where curvature
is high, and stays coarse elsewhere. This removes the cubic cost and the
96-sample ceiling. Gate it on evidence: the brush-effect report now counts
sub-grid brushes, so track how often agents hit `SCULPT_NO_EFFECT` and the
work limit in benchmark runs before committing to it. Grab, inflate and
smooth operations are a later step on top of this.

## Not now, and why

- **A unified half-edge mesh IR across all shapes.** It is the right long-term
  shape, but it rewrites the compiler. Phases 1–3 deliver most of its value:
  operators on recipes, and checks on the exported GLB.
- **Automatic retopology, a full rig constraint graph, cloth and hair.** Each
  of these is a product of its own. Hand that work to Blender, and keep
  MeshMint's role to verify the result (weights, clips, sockets) on import.
- **A real-time renderer.** Three.js and the engines own runtime. The room
  runtime stays a thin adapter.

## Benchmark harness (M, alongside Phase 1)

*Status: shipped in `bench/` (see `bench/README.md`).* Five tasks: doorway
widening, a 30-prop set, an animation-safe recolor, a walk-around mobile LOD
and an unspecified back-side defect. Each grader reads the GLB on its own. A
self-test in `npm test` proves that each task rejects the untouched asset,
passes a reference and catches a plausible wrong solution. Not yet done:
recorded agent runs and blind visual review. The first scored run should be
the baseline for Phase 2.

**First recorded run (0.90.0 from npm, Claude Code headless with its default
model, 60-turn cap).** Transcripts were kept and audited: no agent read the
repository, the graders or the reference solutions.

| Path | Score | Pass | Honest fail | Silent fail | Tool calls | Cost | Time |
|---|---|---|---|---|---|---|---|
| CLI | 5/5 | 5 | 0 | 0 | 59 | $2.89 | 8.4 min |
| MCP only (no shell) | 4/5 | 4 | 1 | 0 | 218 | $4.50 | 10.5 min |

What it showed:
- **No silent failures on either path.** Every "done" claim was true. This is
  the property the report envelope work was for.
- **The one MCP failure was the task text, not MeshMint.** On back-defect the
  agent found and fixed the right defect, and its output passes all four
  checks. It reported "failed" because "must look exactly the same from the
  front" seemed to forbid removing the panel that hung below the floor, which
  was visible from the front. The task now lists the front surfaces that must
  not move.
- **MCP has no batch path.** The 30-prop set took 16 turns and $0.91 through
  the CLI (the agent wrote one generator script and one checker), but 153
  turns and $2.37 through MCP: 30 separate builds and 32 previews. Without
  prop-set the two paths cost about the same ($1.98 CLI, $2.13 MCP). Next:
  batch `build`/`preview` in the MCP server, so a set is one call and one
  contact sheet.
- **The suite is now too easy to steer by.** 9 of 10 passed. Add harder
  tasks: the two sprite tasks for the 2.5D case (8-direction sheet, a recolor
  that stays pixel-registered), an engine-ready LOD+collider export, and a
  budgeted revision.
- **Phase 4 has no evidence yet.** No task sculpts, so no run hit
  `SCULPT_NO_EFFECT` or the work limit. It stays gated until a sculpt task
  does.
- **Not measured:** the same tasks without MeshMint. Every task starts from a
  recipe, so this compares the CLI and MCP paths, not MeshMint against
  hand-written three.js or Blender scripts. That needs its own task set.

**Second run (0.91.0 from npm, same model and cap).** Five tasks were added:
sprite-8dir and recolor-variant (the 2.5D case; both need Chromium),
engine-export (Godot LODs and collider), budget-revise and sculpt-detail.
The MCP server has no sprite, capture or sculpt tool, so the MCP path ran
the 7 tasks it can do. Transcripts were audited again: no agent read the
repository, the graders or the reference solutions.

| Path | Tasks | Score | Silent fail | Tool calls | Cost | Time |
|---|---|---|---|---|---|---|
| CLI | 10 | 10/10 | 0 | 140 | $6.45 | 22.4 min |
| MCP only (no shell) | 7 | 7/7 | 0 | 204 | $5.32 | 11.1 min |

What it showed:
- **Still no silent failures,** now on 17 runs including sculpting and
  pixel-registered sprites.
- **`build_set` worked, partly.** MCP prop-set fell from 153 tool calls and
  $2.37 to 64 calls and $1.62, with 11 MeshMint calls. Most of what is left is
  the agent writing 30 recipe files one by one before a single `build_set`.
  On the original five tasks MCP went from $4.50 to $3.69, while the CLI
  stayed the same ($2.89, now $2.78).
- **MCP costs more on multi-step work.** engine-export and mobile-lod each
  took about 52 calls ($1.30) through MCP, against 23–28 calls ($1.10–1.17)
  through the CLI. The agent pieces together `inspect`, `check` and
  `preview` calls where a CLI agent writes one script.
- **The harder tasks did not separate anything.** Every one passed on the
  first attempt, and each task's self-test proves its grader rejects a
  plausible wrong answer. The suite now measures cost more than capability.
  The next useful signals are (a) the same tasks with no MeshMint, and
  (b) tasks that span several assets and revisions in one session.
- **SDK gaps found while writing the tasks** (the sprite, capture, preview
  camera, recolor and MCP sprite gaps are addressed in Unreleased; see
  MIGRATION.md): `sprites`
  refuses static props (no animation clip) and takes one camera direction
  per run, so an 8-direction sheet means 8 runs and the agent's own PNG
  code; `capture` allows at most 5 views per run; the `preview` CLI cannot
  aim a fixed game camera (only the library's `renderPreview({cameras})`
  can); nothing recolors part regions of an existing sheet; `lod --engine`
  puts review files next to the files meant for the engine; knobs cannot
  express "a support at least every 1.5 m"; the sculpt report says
  "visible" without a depth; and `ground: true` centers on bounds that
  include accessories. The MCP server also has no sprite, capture or
  sculpt tool.

**No-MeshMint comparison (0.92.0, same model and cap, one run per task).**
`--via none` gives the agent the same tasks as plain GLB/PNG/JSON files and
no MeshMint; it may use any public npm package or Python. Same graders.
9 tasks qualify (sculpt-detail does not: its grader reads the sculpt plan).
The audit found no MeshMint use in the none runs.

| Path | Score | Pass | Silent fail | Tool calls | Cost | Time |
|---|---|---|---|---|---|---|
| No MeshMint | 9/9 | 9 | 0 | 83 | $5.37 | 17.5 min |
| MeshMint CLI | 5/9 | 7 | 2 | 117 | $5.07 | 15.3 min |

What it showed:
- **On these tasks MeshMint gave no measurable advantage.** A capable agent
  editing GLBs with plain scripts passed everything at about the same cost
  and time. Its 30-prop set looks about as good as the MeshMint ones. The
  graders check correctness, not looks, and one run per task is noisy, but
  the gap the library has to justify is not there yet on this suite.
- **Both MeshMint misses were ambiguity, one of them MeshMint's own.**
  sprite-8dir: the recipe's `ground: true` silently recenters the cart by
  0.27 m, so "the cart's origin" meant two different points; the agent
  removed `ground` and every frame came out shifted. The none agent got a
  built GLB and never met that choice. engine-export: "from the floor to
  the lid" left out the lid handle the grader counts; the agent's collider
  stopped 2 cm short. Both task texts are now explicit.
- **What this means for direction.** Editing a given asset is not where a
  library wins against a strong general agent. Candidates to measure next,
  each against `--via none`: (a) a cheaper, weaker model, where guardrails
  and checks should matter more; (b) long sessions of repeated revisions to
  the same asset set, where an editable recipe is the source of truth;
  (c) quality, not just correctness (blind visual review). Fix the
  `ground: true` footgun regardless: report the shift, or keep the authored
  origin.

**Deciding tests (0.93.0, one run each).** 0.93.0 added warnings for every
silent trap above (GROUND_SHIFTED, COLLIDER_PARTIAL, SCULPT_SHALLOW,
SPRITE_ORIGIN_OFFSET) and a clean `lod --engine` folder. Then: (a) the same
9 tasks on Claude Code's cheapest model, and (b) a new 5-round
`revision-chain` task (build an 8-prop kit, restyle it, cut budgets 30%, add
damaged variants, a late change that must reach the variants), on the default
and the cheapest model. Audits clean.

| Run | MeshMint CLI | No MeshMint |
|---|---|---|
| 9 tasks, cheapest model | 9/9, 0 silent, $0.31, 16 min | 9/9, 0 silent, $0.62, 27 min |
| revision-chain, default model | pass, $0.71, 2 min | **silent fail** (round 3: 126 triangles, budget 125), $0.86, 3 min |
| revision-chain, cheapest model | pass, $0.14, 5 min | pass, $0.06, 4 min |

What it showed:
- **MeshMint's edge is real but modest: cost and reliability, not
  capability.** Both paths solve the tasks. With the cheapest model MeshMint
  halved cost and took 40% less time on the 9 tasks. Across all 0.93.0 runs
  MeshMint had no silent failures; the no-MeshMint agent had one (a budget
  missed by one triangle and reported done), which MeshMint's budget check
  would have caught. One run each is noisy.
- **The agents used the new warnings' remedies unprompted** (`ground: "y"`,
  collider `allowOutside`). The two earlier silent fails did not recur.
- **Harness bug found:** graders compile recipes with the repository's
  `dist/`, not the SDK under test, so a stale `dist/` failed two passing
  runs until rebuilt. Fix: grade with the SDK recorded in `bench-run.json`.
- **Direction:** lead with what a strong agent can't get from plain
  scripts: checks that catch silent wrongness on any GLB (collider coverage,
  budgets, grounding, LOD silhouettes, sprite registration, engine import),
  plus a cheaper path for cheaper models. Generation stays, as the fast
  path, not the pitch.

**Does the checker help agents that don't use MeshMint? (0.94.0, 3 repeats.)**
Five tasks start from broken exports (cm-scale prop, bad LOD chain, short
misnamed Godot collider, a surgical edit in a 40-node GLB, bad skin
weights). `--via none` = plain scripts; `--via audit` = the same plus
`meshmint audit|audit-diff|audit-sprites`. Graders never call the checker.
Every checker-arm run did call it. Transcript audit clean.

| Model | No checker | With checker |
|---|---|---|
| default | 15/15, $7.14 | 15/15, $6.06 |
| cheapest | 14/15, 1 silent fail | 12/15, 3 silent fails |

What it showed:
- *Corrected:* the godot-collision grader wrongly treated `_colonly` as
  drawn (Godot accepts `-`, `_` or `$` before the hint, in any case); two
  runs it failed were right. Numbers above are regraded.
- **A checker with blind spots creates false confidence.** The cheap model
  failed lod-chain 3/3 with the checker (LOD dropped the jug handle; the
  checker's silhouette score 0.92 passed it), 1/3 without. It ran the audit,
  got a clean report and stopped. All failures on both arms were silent.
- **For the default model it saves money, not mistakes:** lod-chain cost
  $0.68 vs $1.33 a run (one audit replaced hand-written checks); the other
  tasks cost about $0.07 more.
- **Next:** close the gaps the tasks exposed (corner pivot, flipped
  normals, a lost part hidden by a good overall silhouette, Godot-drawn
  `_colonly` names, unweighted vertices bound to the root), make every
  report say what it did not verify, then rerun the cheap-model half.

**After closing the blind spots (0.95.0, cheapest model, 3 repeats).**
0.95.0 added LOD_PART_LOST, PIVOT_AT_EDGE, NORMALS_FLIPPED,
SKIN_ROOT_BOUND and look-alike engine names, and every report now ends with
what it did not verify.

| No checker | With checker |
|---|---|
| 13/15, 2 silent fails, $0.69 | 13/15, 2 silent fails, $0.35 |

- **The false-confidence penalty is gone; the checker is now a tie on
  correctness and halves cost** for the cheap model (and was ~15% cheaper
  for the default model). Across both models it never made results better.
- **The remaining failures are task-specific.** Both arms' failures are
  lod-chain LOD2 keeping only 4–38% of the handle. The task asks for the
  handle at every level; the checker judges LOD2 at its switch-in size, where
  the handle is under 2% of the outline, so it reports an *info* note while
  the summary line says "No problems found". Notes the agent never sees do
  not help. Next: list info-level findings in the summary line, and let a
  caller pin parts that must survive (`--keep Handle`).
- **What the checker is, on this evidence:** a cost saver and a safety net
  for the mistakes it covers, not a substitute for checking a task's own
  requirements. That is how it should be sold.

Turn the audit's proposal into a repeatable suite under `bench/`. Unseen
tasks include widening a modular doorway, making 30 coherent props, an
animation-safe material swap, a mobile LOD pass, and fixing a defect visible
only from behind. Run them with the same model and budget each time. Score:

- correctness against task checks;
- silent failures, which weigh more heavily than explicit errors;
- agent tool calls and tokens;
- blind visual review where people are available.

Rerun it per release, so the roadmap is steered by measured agent outcomes
rather than feature counts.

## Order

| # | Item | Size | Why this order |
|---|---|---|---|
| 1 | 1.1 Report envelope and sweep | M | Every later feature reports through it |
| 2 | 1.7 Release hygiene | S | Unblocks outside adoption cheaply |
| 3 | 1.5 Revision profiles | S | Safe defaults without breaking contracts |
| 4 | 1.2 Instancing and batching guard | M | Real size and draw-call wins for environments |
| 5 | 1.3 Semantic LODs | M | A capability only a recipe compiler has |
| 6 | Benchmark harness | M | Needed before Phases 2–4 decisions |
| 7 | 1.4 Open surfaces | S–M | Unblocks foliage and cards |
| 8 | 1.6 Sculpt to textured asset | M | Connects existing pieces |
| 9 | D1 Chromium-free preview | M | Agents must see their work anywhere |
| 10 | D3 MCP server | S–M | How agents find and drive MeshMint |
| 11 | Phase 2 `reviseAsset` | L | The defining feature, built on 1–5 |
| 12 | D2 Engine export presets | M | Assets land in the engine without manual fixes |
| 13 | Phase 3 operators | L | Stops generator sprawl |
| 14 | Phase 4 adaptive sculpt | L | Only if benchmarks call for it |
