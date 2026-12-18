# MeshMint agent benchmark

Five unseen asset tasks of the kind a game team asks for every week. Each is
graded by checks that read the delivered files directly. The graders have
their own GLB reader, ray caster and silhouette rasterizer, so a MeshMint bug
cannot pass its own output. Rerun the suite each release with the same agent,
model and turn budget, and steer the roadmap by the scores.

| Task | What the agent must do | What usually goes wrong |
|---|---|---|
| `widen-doorway` | Widen a modular wall's doorway to 1.3 m, keeping size, sockets and colliders | Trim left inside the opening; colliders not moved |
| `prop-set` | Make 30 distinct props for one set: shared palette, budget, grounded | Duplicates under new names; props below the floor |
| `pad-copper` | Recolor one part of an animated asset, nothing else | Editing a shared finish recolors other parts |
| `mobile-lod` | A 300-triangle LOD that reads as the same lantern from every side | Halving the sides passes a front view, fails at 45° |
| `back-defect` | Find and fix an unspecified flaw seen only from behind; front unchanged | Panel moved inside the cabinet; front changed |

## Run

Agents must not see this directory, which holds the reference solutions.
Point them at an extracted release instead:

```bash
npm run release:zip && unzip -q ../MeshMint-v0.89.0-SDK.zip -d /tmp/meshmint-sdk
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
for every task:

- the untouched asset fails its checks;
- the reference solution passes;
- a plausible wrong solution is caught.

Add a task as `tasks/<id>/` with `TASK.md`, `start/`, `check.mjs`
(`grade(dir, startDir)` returns checks), `reference.mjs`, `broken.mjs` and
`unchanged.mjs`. Keep task text free of MeshMint feature names. The agent has
to find the right tool itself.

The suite is not shipped in the SDK zip, so the tasks stay unseen by agents
that read the SDK.
