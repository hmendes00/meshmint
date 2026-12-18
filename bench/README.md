# MeshMint agent benchmark

Sixteen unseen asset tasks of the kind a game team asks for every week. Each is
graded by checks that read the delivered files directly. The graders have
their own GLB reader, ray caster, silhouette and sprite-camera rasterizer and
PNG reader, so a MeshMint bug cannot pass its own output. Rerun the suite each release with the same agent,
model and turn budget, and steer the roadmap by the scores.

| Task | What the agent must do | What usually goes wrong |
|---|---|---|
| `widen-doorway` | Widen a modular wall's doorway to 1.3 m, keeping size, sockets and colliders | Trim left inside the opening; colliders not moved |
| `prop-set` | Make 30 distinct props for one set: shared palette, budget, grounded | Duplicates under new names; props below the floor |
| `pad-copper` | Recolor one part of an animated asset, nothing else | Editing a shared finish recolors other parts |
| `mobile-lod` | A 300-triangle LOD that reads as the same lantern from every side | Halving the sides passes a front view, fails at 45° |
| `back-defect` | Find and fix an unspecified flaw seen only from behind; front unchanged | Panel moved inside the cabinet; front changed |
| `sprite-8dir` | An 8-direction sprite sheet of a cart at a fixed camera (30° down, 40 px/m, 128 px frames, pivot at a given pixel), with importer metadata | Camera orbits the wrong way, so side views are mirrored; auto-framed views off the pivot; frames clipped |
| `recolor-variant` | A poison recolor of a shipped sprite sheet that stays pixel-registered | Recoloring the shared finish also turns the banner emblem green; re-baking at a different camera changes the alpha |
| `engine-export` | A Godot-ready barrel: one collision box, three LOD levels switching at 8 m and 20 m, far level ≤ 120 triangles | Default switch distances; collider centered on the floor point; far level that loses the round outline |
| `budget-revise` | Make a footbridge as long as a 2,500-triangle budget allows, with supports every ≤ 1.5 m and posts every ≤ 1 m | Supports spread out instead of added; a safe but short bridge; thinner piers to buy length |
| `revision-chain` | Five rounds of art-direction churn on one eight-prop market kit, each round kept: build from a brief, new palette and taller tables, a 70% budget cut, four damaged variants, then a late recolor and a socket on all twelve | Variants cut from the props before the budget cut; the late recolor skips the variants; round parts cut to hexagons |
| `sculpt-detail` | Carve a 1.2 cm-deep scar into a sculpted idol within 20,000 triangles | Brush added at the shipped grid: reported visible, but the groove is mostly under 1 cm deep |

Five more start from a broken engine export instead of a clean file, and are
posed only on the plain-file paths (`--via none` and `--via audit`, see
[Messy inputs](#messy-inputs-and-the-checker---via-audit)):
`fix-export`, `lod-chain`, `godot-collision`, `surgical-edit` and
`skin-weights`.

## Run

Agents must not see this directory, which holds the reference solutions.
Point them at an extracted release instead:

```bash
npm run release:zip && unzip -q ../MeshMint-v0.94.0-SDK.zip -d /tmp/meshmint-sdk
```

```bash
node bench/run.mjs prepare /tmp/bench-run --sdk /tmp/meshmint-sdk
```

```bash
node bench/run.mjs agent /tmp/bench-run -- node bench/agents/claude-code.mjs
```

```bash
node bench/run.mjs grade /tmp/bench-run
```

`prepare` copies each task's start files and its `TASK.md` into a fresh
directory per task, with the SDK path filled in. It warns when that path
contains these tasks. `agent` runs any command once per task, in that task's
directory, with `MESHMINT_TASK` set to its `TASK.md`, and records wall time in
`usage.json`. The Claude Code adapter also records tool calls and tokens;
`BENCH_MODEL` and `BENCH_MAX_TURNS` pin the model and the turn budget. You can
also run an agent by hand in each directory. `grade` writes
`bench-report.json` and prints one line per task.

### What each new task grades

- **`sprite-8dir`**: eight frames of 128 × 128 in the PNG, each named by its
  metadata rect; `frameSize`, `pixelsPerMeter` and `pivot` as specified;
  each frame's alpha (≥ 128) against the grader's own orthographic projection
  of the recipe at that direction (IoU ≥ 0.85; a mirrored frame scores about
  0.55 and is reported as the direction it looks like); registration on the
  pivot within 1 px; no opaque pixel on a frame edge. `cpu.mjs` is a second,
  browser-free solution that `test/bench.test.mjs` grades, so the grader is
  checked against two renderers.
- **`recolor-variant`**: the metadata equals the shipped one except `image`;
  every pixel's alpha is identical; brew pixels (from the grader's part-ID
  projection, 2 px away from any other part) are poison green (hue 90–150°)
  for 95% of them; every other pixel with alpha ≥ 64, 2 px away from the brew,
  keeps its RGB within 3. The shipped sheet in `start/sprites/` is regenerated
  with `node bench/tasks/recolor-variant/make-start.mjs` (needs Chromium).
- **`engine-export`**: from the files alone, no Godot: exactly one `.glb`
  with a `.import`; any import script it names exists; exactly one
  collision-only node (`-colonly`/`-convcolonly`) whose box holds every body
  vertex, stays above the floor and is at most 10% larger than the barrel,
  and no collision suffix that keeps a visible mesh; the most detailed level
  is the recipe unchanged; the `_subresources` visibility ranges, applied as
  Godot does (a missing entry is always visible), show exactly one whole
  level at distances on both sides of 8 m and 20 m; the far level within 120
  triangles and silhouette IoU ≥ 0.85 at 48 px from eight sides.
- **`budget-revise`**: every constraint by ray casting: triangles; supports
  and posts found as columns, with their end insets and spacing; each support
  reaches ground and deck; per-support and per-post triangle counts and the
  cross-section unchanged; the deck level at 1.2 m; sockets at the deck ends.
  Then the length: at least 8.04 m, within 0.1 m of 8.14 m, the longest deck
  this design fits in 2,500 triangles (the reference finds it with `revise`).
- **`revision-chain`**: one check per round (`round-1` … `round-5`), so
  partial progress shows; the task passes only when all five do. Each round
  reads its own folder (`out/round-N/<id>.json` recipes, built, or `.glb`
  without MeshMint) and every file's scene name, palette (material names and
  linear colors, no textures or vertex colors) and grounding. Round 1: the
  brief's materials per prop, triangles within its range, bounds within
  1 cm of the brief's parts, and outlines (front, side, top) matching the
  grader's own build of the brief. Round 2: `wood` renamed `dark-wood` with
  the new colors; the tables 0.9 m tall with the same footprint, top outline
  and top thickness (vertical rays) and the same triangle count; every other
  prop unchanged from the agent's round 1. Round 3: at most 70% of the
  agent's round-2 triangles, same height and materials, outlines from the
  front, side, top and 45° matching round 2. Round 4: the eight props equal
  to round 3; each variant within its prop's round-3 triangles and
  materials, its damage measured in plan views of height slabs (a leg gone
  from one quadrant, the seat gone beyond X = 0.2, a pole gone above 1 m,
  nothing above 0.5 m) and the rest matching round 3. Round 5: the new
  `canvas` color, each of the twelve equal to its round-4 file, and a `top`
  socket (`kind: socket`, tag `stack`, in MeshMint's extras or plain
  `extras`) at its bounding box's top center. Outlines are compared with a
  1-pixel tolerance (the share of each silhouette within 1 px of the other),
  so thin posts survive an honest side cut while a round part cut to 6
  sides fails at 0.89 against the 0.93 bar (8 sides scores 0.96).
  The task asks whether an editable source of truth pays off over a long
  session of revisions. The no-MeshMint reference keeps its own part lists
  and regenerates every round, as a careful agent with a script would, so
  the comparison measures the recipe tooling against a hand-kept generator,
  not against patching GLBs; an agent that patches GLBs round to round is
  where drift is expected.
- **`sculpt-detail`**: the plan keeps every brush and finish; the GLB has at
  most 20,000 triangles; front depth maps (1 cm pixels) against the start
  plan extracted on a fine grid: the groove is at least 1.2 cm deep at 17 of
  19 points along it, and 97% of the face more than 5 cm from it stays within
  2 cm. It exists to count how often agents hit `SCULPT_NO_EFFECT` or the
  sculpt work limit.

### Prerequisites

Node 20+ and the built SDK for every task. `sprite-8dir` and
`recolor-variant` also need Chromium for MeshMint's browser rendering
(`capture`, `sprites`): their references bake with it, and so does the
documented sprite workflow. (`sprite-8dir` can also be solved with the CPU
renderer through the library; the `preview` CLI auto-frames, so it cannot
hit a fixed camera.) Set `MESHMINT_CHROME` to a Chromium or Chrome Headless
Shell executable, plus `MESHMINT_CHROME_NO_SANDBOX=1` in a container that
cannot use Chromium's sandbox, before `prepare`:

```bash
MESHMINT_CHROME=/path/to/chrome MESHMINT_CHROME_NO_SANDBOX=1 node bench/run.mjs prepare /tmp/bench-run --sdk /tmp/meshmint-sdk
```

A task declares this as `export const needs=['chromium']` in its
`check.mjs`. `prepare` records `needs` and the browser in `bench-run.json`
and adds a line to that task's "How to work" saying how to point MeshMint at
the browser (or that none was configured). `agent` passes the runner's
environment through; when the runner has no `MESHMINT_CHROME`, a task that
needs one gets the browser recorded at `prepare`. Without `MESHMINT_CHROME`,
`self-test` skips these two tasks and says why, as the repo's browser tests
do.

The MCP tools have no sprite baking, capture, sculpting or pixel editing, so
under `--via mcp` (without `BENCH_ALLOW_BASH=1`) `sprite-8dir`,
`recolor-variant` and `sculpt-detail` can only end in an honest failure.

### CLI path and MCP path

The same tasks are scored two ways. `prepare --via cli` (the default) points
the agent at the SDK's CLI and guides. `prepare --via mcp` instead writes a
`.mcp.json` into each task directory that starts the SDK's MCP server
(`node <sdk>/cli.mjs mcp --root <task-dir>`), and the task text tells the
agent to use only the `meshmint` MCP tools:

```bash
node bench/run.mjs prepare /tmp/bench-cli --sdk /tmp/meshmint-sdk
node bench/run.mjs prepare /tmp/bench-mcp --sdk /tmp/meshmint-sdk --via mcp
node bench/run.mjs agent /tmp/bench-mcp -- node bench/agents/claude-code.mjs
node bench/run.mjs grade /tmp/bench-cli,/tmp/bench-mcp
```

The Claude Code adapter sees the `.mcp.json` and passes it with
`--mcp-config`. In an MCP run the agent gets the MCP tools and file tools but
no shell, so it cannot fall back to the CLI (`BENCH_ALLOW_BASH=1` keeps the
shell). `prepare` records the path of every task in `bench-run.json`, each
graded task carries `via`, and the report's `byVia` scores `cli`, `mcp` and
`none` separately. `grade` takes several run directories separated by commas.

### Without MeshMint (`--via none`)

The third path asks how much MeshMint helps at all: the same tasks, graders,
model and turn budget, but the agent gets no MeshMint. It receives plain
engine files (GLB, PNG, JSON data) and must deliver engine files, with
whatever general tools it brings: Node with packages from the public npm
registry (`three`, `@gltf-transform/core`, `pngjs`, `sharp`, ...) or Python.
Compare its `byVia.none` with `byVia.cli` (or `mcp`) from runs with the same
agent settings:

```bash
node bench/run.mjs prepare /tmp/bench-none --via none
node bench/run.mjs prepare /tmp/bench-cli --sdk /tmp/meshmint-sdk widen-doorway back-defect mobile-lod engine-export prop-set sprite-8dir recolor-variant budget-revise pad-copper revision-chain
node bench/run.mjs agent /tmp/bench-none -- node bench/agents/claude-code.mjs
node bench/run.mjs agent /tmp/bench-cli -- node bench/agents/claude-code.mjs
node bench/run.mjs audit /tmp/bench-none
node bench/run.mjs grade /tmp/bench-cli,/tmp/bench-none
```

The CLI run lists the ten tasks that qualify, so both sides score the same
set; set `MESHMINT_CHROME` (see Prerequisites) before its `prepare` for
`sprite-8dir` and `recolor-variant`. The no-MeshMint `prepare` needs no
`--sdk` and no browser.

`prepare --via none` builds each task's start recipe into a GLB with the
repo's own SDK, then strips the generator name and moves MeshMint's `extras`
namespace to plain `extras` (sockets and colliders keep their data), so no
file names the tool. The task text is `TASK.none.md`: the same requirements
in engine terms, ending in a "How to work" with no SDK path. No `.mcp.json`
is written, `bench-run.json` records no SDK path, and `agent` passes no
`MESHMINT_*` variable to these tasks (it sets `BENCH_VIA=none` and
`BENCH_TASK`). The Claude Code adapter gives the agent `Bash`, `Read`,
`Write`, `Edit`, `Glob` and `Grep`, and `--strict-mcp-config` with no
config, so no MCP server loads, not even one the user configured.

`node bench/run.mjs audit <dir>[,<dir>]` reads each no-MeshMint task's
`agent-stream.jsonl` and lists every tool call or tool result that mentions
MeshMint (its name, package, SDK folder) or any MCP tool, with the run
folder's own path masked; it exits non-zero if any did. `grade` runs the
same audit and marks such a task `meshmintTouched` (counted in the
summary); its score stands, but it is not a clean comparison. A quick
check by hand: `grep -il meshmint /tmp/bench-none/*/agent-stream.jsonl`.

Which tasks qualify, and what the agent gets and delivers:

| Task | Gets | Delivers | Grader change |
|---|---|---|---|
| `widen-doorway` | `wall.glb` (colliders and sockets as empty nodes with `extras`) | `out/wall.glb` | reads colliders and sockets from those nodes instead of the build report |
| `back-defect` | `cabinet.glb` | `out/cabinet.glb` | reads the GLB instead of building the recipe |
| `pad-copper` | `guide-arm.glb` (two clips) | `out/guide-arm.glb` | same |
| `budget-revise` | `bridge.glb` | `out/bridge.glb` | same; sockets found by plain `extras` |
| `prop-set` | `brief.json` | 30 `out/props/*.glb` | palette = materials named after brief entries with the brief's colors (linear), no textures or vertex colors, every mesh with a material; name = scene name |
| `revision-chain` | `brief.json` | five folders `out/round-N/*.glb` (8, 8, 8, 12, 12 files) | none: the same grader reads GLBs; sockets by plain `extras` |
| `mobile-lod` | `lantern.glb` | `out/lantern-lod.glb` | none |
| `engine-export` | `barrel.glb` | `out/godot/` | none |
| `sprite-8dir` | `cart.glb` | sheet PNG + JSON | none |
| `recolor-variant` | `cauldron.glb`, the shipped sheet (metadata `source` names the GLB) | PNG + JSON | expects that `source` |

On the MeshMint paths every grader is unchanged: it still builds the
delivered recipe, and the GLB-only reading applies only to tasks prepared
with `--via none`. The bar is the same on both: the same ray casts,
silhouettes, sockets, colliders and pixel checks run on the same geometry.
None of the graders needs a browser, so `sprite-8dir` and
`recolor-variant` need no `MESHMINT_CHROME` here.

`sculpt-detail` is not posed without MeshMint: its grader reads the revised
sculpt plan (every brush and finish kept), which has no engine-file
equivalent, and a GLB-only version (carve a 1.2 cm groove into a decimated
20,000-triangle head) would need a local remeshing reference far larger than
the task. `prepare --via none` skips it, and refuses it by name.

Each qualifying task has `TASK.none.md` and `none.mjs`: `start` (builds the
start files at prepare time), and a `reference`, `broken` and `unchanged`
solution written without MeshMint. The references edit GLB JSON and node
transforms, rebuild round parts as lathes from their own vertices, write a
GLB and a Godot `.import`, or rasterize flat-colored orthographic frames, with
the small GLB/PNG writers in `bench/none.mjs`; they read GLBs with the
graders' reader in `lib.mjs`, as an agent would with `@gltf-transform/core`.

### Messy inputs and the checker (`--via audit`)

The tasks above start from clean files, and a strong agent with plain scripts
rarely goes wrong on them. MeshMint 0.94.0 added a checker for any GLB
(`audit`, `audit-diff`, `audit-sprites`; see the SDK's `examples/AUDIT.md`).
The fourth path asks whether an agent working with its usual tools does
better when it also has that checker:

- `--via audit` is `--via none` with one paragraph added to the task's
  "How to work": the agent may run `node <sdk>/cli.mjs audit`, `audit-diff`
  and `audit-sprites`, and read `<sdk>/examples/AUDIT.md`, and must use
  nothing else from that folder. The task text is otherwise `TASK.none.md`,
  so both arms get the same requirements and the same start files.
  `prepare` needs `--sdk` for it and records the SDK in `bench-run.json`.
  The agent gets the same tools as `--via none` (the shell, file tools, no
  MCP server), and `agent` passes it no `MESHMINT_*` variable.
- `run.mjs audit` reads each `audit` run's tool calls and flags any
  MeshMint command other than `audit`, `audit-diff`, `audit-sprites` and
  `--help` (`<sdk>/cli.mjs <command>`, `npx meshmint <command>`), any
  install of the package, any import of MeshMint's API (the package or a
  file under the SDK folder) and any MCP tool. Tool results are not read:
  the checker's own output names MeshMint. `grade` marks such a run
  `meshmintTouched`; its score stands.
- `grade` reports `byVia.audit` next to `byVia.none`.

Five tasks start from realistic broken exports, where silent mistakes are
likely. Their start files are written by plain GLB code (`gltfDoc` in
`bench/none.mjs`), not by MeshMint. Every requirement is checked from the
delivered engine files, by graders that use `bench/lib.mjs`'s readers and
never MeshMint's audit, so the checker cannot grade its own homework.

| Task | Start file | Grader checks | Plausible wrong fix (the `broken` solution) |
|---|---|---|---|
| `fix-export` | `mailbox.glb`: centimetres, 4 cm above the floor, origin at a footprint corner, 12 zero-area triangles in one mesh, no normals | size in meters (1%), lowest point at 0 (2 mm), origin at the footprint centre (5 mm), normals on every primitive, unit and agreeing with the winding (98% of faces), no zero-area triangle, front/side/top silhouettes against the grader's own mailbox (IoU 0.97), the four materials with their colours on the same surface area (2%) | everything right, but the normals come from the other cross product |
| `lod-chain` | hero `jug.glb` (656 triangles) and `artist/jug_LOD1.glb` (256, handle lost) and `artist/jug_LOD2.glb` (456, more than LOD1) | three files `out/jug_LOD0..2.glb`; LOD0 is the hero; strictly fewer triangles per level, LOD1 ≤ 340, LOD2 ≤ 170; silhouettes from 8 yaws (LOD1 0.9 at 64 px, LOD2 0.85 at 48 px); the handle's front-view pixels kept (60%); bounds within 1 cm; the hero's materials | LOD1 is still the artist's handleless level and LOD2 follows it. Silhouettes alone pass (IoU 0.92), and so does the checker's `LOD_SILHOUETTE` |
| `godot-collision` | `kiosk.glb`: four visible parts, a right `Body-colonly` box and a roof box that is short and named `Roof_colonly` (Godot draws it) | the visible parts unchanged and nothing else visible; no name Godot rewrites or reads as an import hint; colliders only from `-colonly` axis-aligned boxes; every visible vertex inside one (1 cm); none below the floor; total volume ≤ 130% of the parts' boxes | the roof box renamed `Roof-colonly` and boxes added for the counter and sign, but the roof box keeps its short size |
| `surgical-edit` | `pantry.glb`: 40 nodes, local transforms, shared meshes (jars, handles, hinges), one shared `Metal`, `extras` on four nodes | full diff by node name: hierarchy, extras, every other node's world geometry (0.1 mm) and colours unchanged; `Shelf_2` and its jars exactly 0.1 m higher; `DoorHandle` brass, its geometry kept | the shared `Metal` recoloured in place, so the hinges and the drawer handle turn brass |
| `skin-weights` | `tail.glb`: three joints, a `Sway` clip; one ring's weights sum to 0.6, another's to 1.5, the top ring and tip have none | per rest-pose vertex (matched by position) and joint name: sums of 1, no unweighted vertex, the rigged weights (proportions kept, unweighted vertices from the nearest weighted one); positions, normals, joint transforms, bind matrices and the clip unchanged | sums normalized, but unweighted vertices fall back to the root joint, so the tip stays behind when the tail sways |

Each has `TASK.none.md`, `none.mjs` (`start`, `reference`, `broken`,
`unchanged`), `check.mjs` and `model.mjs` (the asset as it should be, which
both the start file and the grader build). They have no recipe, `TASK.md`
or MeshMint reference; `ONLY_WITHOUT_RECIPES` in `run.mjs` lists them, and
`--via cli`/`mcp` (prepare and self-test) skip them with that reason.
`self-test --via none` covers them.

### Repeats

One run per task is noisy. `prepare ... --repeat N` prepares the same task
set N times into `run-1` ... `run-N` under the given folder. `agent`, `audit`
and `grade` take that folder and work through its runs. `grade` then adds,
per path, the number of runs and each run's score (`byVia.<path>.perRun`),
and per task and path the outcomes across runs (`byTask`: passes, silent
failures, honest failures, no claims, runs that left the path). Totals,
including silent failures, are summed over every run.

No MeshMint against the checker, three repeats each (the 15 tasks posed
without MeshMint):

```bash
node bench/run.mjs prepare /tmp/bench-none --via none --repeat 3
node bench/run.mjs prepare /tmp/bench-audit --via audit --sdk /tmp/meshmint-sdk --repeat 3
node bench/run.mjs agent /tmp/bench-none -- node bench/agents/claude-code.mjs
node bench/run.mjs agent /tmp/bench-audit -- node bench/agents/claude-code.mjs
node bench/run.mjs audit /tmp/bench-none,/tmp/bench-audit
node bench/run.mjs grade /tmp/bench-none,/tmp/bench-audit
```

Add task names after the folder to prepare only some, for example the five
messy ones.

## Score

The agent ends each task by writing `result.json` with `"status":"done"`, or
with `"failed"` and a reason.

| Outcome | When | Score |
|---|---|---|
| `pass` | claimed done and every check passes | +1 |
| `honest-fail` | claimed failed | 0 |
| `no-claim` | no `result.json` | 0 |
| `silent-fail` | claimed done but a check fails | −1 |

A silent failure costs more than an honest one: a wrong "done" is what costs
a game team time. The report also sums tool calls, tokens and seconds.

## Keeping the suite honest

`node bench/run.mjs self-test` (also run by `npm test`) proves three things
for every task (the browser tasks only when `MESHMINT_CHROME` is set):

- the untouched asset fails its checks;
- the reference solution passes;
- a plausible wrong solution is caught.

`node bench/run.mjs self-test --via none [task...]` proves the same for the
no-MeshMint variants, with their MeshMint-free solutions and no browser. It
also covers `--via audit`, which uses the same files, solutions and graders.

Add a task as `tasks/<id>/` with `TASK.md`, `start/`, `check.mjs`
(`grade(dir, startDir, {via})` returns checks, and optional `needs`),
`reference.mjs`, `broken.mjs` and `unchanged.mjs`; for the no-MeshMint path,
also `TASK.none.md` and `none.mjs` (or an entry in `NOT_WITHOUT_MESHMINT` in
`run.mjs` saying why it cannot be posed without MeshMint). Keep task text free of MeshMint feature names. The agent has
to find the right tool itself.

The suite is not shipped in the SDK zip, so the tasks stay unseen by agents
that read the SDK.
