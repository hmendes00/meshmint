# MeshMint agent benchmark

Ten unseen asset tasks of the kind a game team asks for every week. Each is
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
| `sculpt-detail` | Carve a 1.2 cm-deep scar into a sculpted idol within 20,000 triangles | Brush added at the shipped grid: reported visible, but the groove is mostly under 1 cm deep |

## Run

Agents must not see this directory, which holds the reference solutions.
Point them at an extracted release instead:

```bash
npm run release:zip && unzip -q ../MeshMint-v0.91.0-SDK.zip -d /tmp/meshmint-sdk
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
graded task carries `via`, and the report's `byVia` scores `cli` and `mcp`
separately. `grade` takes several run directories separated by commas.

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

Add a task as `tasks/<id>/` with `TASK.md`, `start/`, `check.mjs`
(`grade(dir, startDir)` returns checks, and optional `needs`),
`reference.mjs`, `broken.mjs` and `unchanged.mjs`. Keep task text free of MeshMint feature names. The agent has
to find the right tool itself.

The suite is not shipped in the SDK zip, so the tasks stay unseen by agents
that read the SDK.
