# Revise an asset within its constraints

"Widen this doorway as much as the budget allows without moving the floor or
sockets" is one call. Declare the numbers that may change as named **knobs**,
say what must stay and what must hold, and `revise` builds and checks
candidates until it finds the best one. It returns the new recipe and GLB, the
result of every check, and for each knob the requirement that stopped it, as
in `opening 1.6 exceeds the recipe's triangles budget 340 (404)`.

It searches over knob values; it does not edit triangles. Every candidate is
a real, deterministic build, checked by the same code as `mesh-clearance`,
`revision-check` and `kit-check`. The same request gives the same answer.

## Worked example: the kit doorway

[kit-door.json](kit-door.json) is a modular wall piece in the frame of the
[kit-release profile](KIT-RELEASE.md): 2 m wide, mate sockets at x = ±1,
floor at y = 0, a recipe budget of 340 triangles. Its door frame carries
iron studs; a wider door gets more studs, so the budget is what limits the
width. One knob, `opening`, moves the walls, lintel, frame, studs and
colliders together:

```json
"knobs": {
 "opening": {
  "range": [0.8, 1.7], "step": 0.01,
  "bind": [
   {"part": "wall-west", "field": "size.0", "scale": -0.5, "offset": 1},
   {"part": "wall-west", "field": "at.0", "scale": -0.25, "offset": -0.5},
   {"part": "lintel", "field": "size.0"},
   {"part": "jamb-east", "field": "at.0", "scale": 0.5, "offset": -0.04},
   {"part": "studs", "field": "repeat.count", "scale": 3.125, "offset": -0.5, "round": true},
   {"part": "col-west", "field": "collider.box.0", "scale": -0.5, "offset": 1}
  ]
 }
}
```

(Abridged; the file binds all 15 fields.) The request,
[kit-door-revise.json](kit-door-revise.json), keeps the sockets, the floor
and the outer bounds, and requires the kit-release connectors and playable
zone:

```json
{
 "change": [{"knob": "opening", "toward": "+"}],
 "keep": {"sockets": true, "floor": true, "bounds": ["x", "max.y"]},
 "require": {
  "kit": {
   "markers": [{"id": "mate-west", "at": [-1, 0.08, 0], "identityBasis": true},
               {"id": "mate-east", "at": [1, 0.08, 0], "identityBasis": true}],
   "width": [1.98, 2.02], "height": [1.9, 2.15], "depth": [0.3, 0.68],
   "floor": [-0.006, 0.012], "centerX": [-0.01, 0.01],
   "zones": [{"id": "opening", "min": [-0.47, 0.08, -0.72], "max": [0.53, 1.53, 0.72]}]
  }
 },
 "preview": true
}
```

```sh
node cli.mjs revise examples/kit-door.json examples/kit-door-revise.json wider-1 --preview
```

`wider-1/` gets `recipe.json`, `model.glb`, `report.json` and, with
`--preview`, `before.png`, `after.png` and `compare.png` (before on the left,
after on the right, with the same cameras so sizes compare directly). Look at
`compare.png`. The report says:

```json
{"ok": true,
 "best": {"values": {"opening": 1.59}, "triangles": 340},
 "limits": [{"knob": "opening", "goal": "max", "from": 0.9, "to": 1.59,
   "reason": "requirement", "blockedAt": 1.6,
   "failed": [{"check": "recipe-budget.triangles", "message": "exceeds the recipe's triangles budget 340 (404)"}],
   "message": "opening 1.6 exceeds the recipe's triangles budget 340 (404)"}],
 "base": {"values": {"opening": 0.9}, "ok": false,
   "failed": [{"check": "kit.zone.opening", "message": "puts 25 triangles into kit zone opening (first: jamb-east)"}]},
 "search": {"strategy": "scan-then-bisect", "candidates": 10}}
```

The base did not clear the kit's playable zone; 0.9 → 1.59 does, the sockets
and floor did not move, and 1.60 would need a fifth pair of studs. `checked`
lists every check that ran, `diff` lists each changed part with its bounds and
triangles before and after, and `alternatives` lists other passing values.

## Knobs

A knob is a named number with a `range`, an optional `step` and one or more
bindings. Each binding writes `offset + scale × value` into a numeric `field`
of the part or group with id `part` (in `parts`, nested groups or
`components`). Fields are dot paths to an existing number: `size.0`, `at.1`,
`radius`, `sides`, `collider.box.0`, `repeat.count`. `round: true` writes a
whole number, for counts and sides. Use one knob with two bindings of opposite
`scale` to move a pair of jambs by ±w/2.

- Bindings name parts by id, so knobs survive edits that reorder parts.
  Renaming or removing a bound part, or its field, is a build error
  (`KNOB_PART`, `KNOB_FIELD`, `KNOB_FIELD_TYPE`) with the binding's path.
- The knob's current value is read back from the recipe through its first
  exact binding. Bindings that disagree with it give `KNOB_BASE_MISMATCH`.
- The compiler validates knobs and never reads them for geometry: a recipe
  builds the same GLB bytes with or without its `knobs` block.
- Without a `step`, values snap to a power of ten near 1/100 of the range.
- For a recipe you did not author, pass the same block as `knobs` in the
  request instead. `applyKnobs(recipe, {opening: 1.2})` writes values directly.

## The request

| Key | Meaning |
|---|---|
| `change` | 1–4 knobs, most important first. `toward: "+"` or `"-"` goes as far as every check allows; add `until: "pass"` to move only as far as needed. `target: v` gets as close to `v` as allowed. `min`/`max` narrow the range. |
| `keep.sockets` | `true` or socket ids/globs: position and axes must not change. |
| `keep.floor` | The ground contact (bounds min y) must not move. |
| `keep.bounds` | `"x"` (min and max), `"min.y"`, `"max.z"`, `"size.x"`, ... |
| `keep.parts` | Part ids or globs whose bounds and triangle counts must not change. |
| `keep.regions` | Boxes `{id,min,max}`: every triangle touching one must stay exactly the same, as with sculpt `protect`. |
| `keep.profile` | A [revision-check](ASSET-ASSURANCE.md) profile against the base GLB: `art-only`, `materials-only`, `animation-only`. `art-only` also keeps colliders, so leave it out when a knob moves them. |
| `require.clearance` | Zones `{id,min,max}` no visible triangle may enter, as in [mesh clearance](MESH-CLEARANCE.md). `colliders: true` also keeps collider boxes out. |
| `require.budget` | `triangles`, `draws` (or `primitives`), `materials`, `bytes`, `textures`. The recipe's own `budget` always applies too. |
| `require.kit` | A [kit-release](KIT-RELEASE.md) profile without `openingFit`: `markers`, `triangles`/`width`/`height`/`depth`/`floor`/`centerX` bands, `zones`, `keepTriangleCount`, `boundsTolerance`. |
| `knobs` | Ad-hoc knobs, as above. |
| `search` | `samples` (5), `maxCandidates` (96), `rounds` (4), `alternatives` (3). |
| `preview` | `true` or `{views, size}` for a before/after render (CPU, no browser). |
| `base` | CLI: a GLB path relative to the request; compared by `keep.profile`, `keep.regions` and the kit baseline. Default: the build of the recipe. |

## How the search works

For one knob, `revise` builds `samples` evenly spaced values plus the current
one, then bisects between the best passing sample and its failing neighbor
down to one `step`. For 2–4 knobs it runs that search on each knob in turn
(coordinate descent) until no knob moves. If no single knob can reach a
passing build, it first tries a coarse joint grid. Earlier `change` entries
win ties between goals. Candidates are cached, built one at a time in a fixed
order, and capped by `maxCandidates`, so the result never depends on timing.
The doorway takes 10 builds, about 40 ms.

Bisection assumes each check flips once between neighboring samples; the
result's `unchecked` says so. Raise `samples` or narrow `min`/`max` when a
requirement can pass, fail and pass again across the range.

## When nothing passes

`ok` is `false`, nothing is written but `report.json` (the CLI exits 1), and
`blocking` names each check that failed with the knob values where it fails
and passes. For one knob these are narrowed to one step:

```text
No candidate passes every check (11 built).
clearance.wide-cart fails at opening 0.8–1.61 and passes at 1.62–1.7; ...
recipe-budget.triangles fails at opening 1.6–1.7 and passes at 0.8–1.59; ...
```

Here the cart needs at least 1.62 and the budget allows at most 1.59: raise
the budget, use fewer studs, or ask for less.

## From an agent

The MCP `revise` tool takes the same request inline (`request`) or as a file
(`requestFile`), with `recipe` or `recipeJson`, and returns the before/after
image inline with `preview: true`. Without `out`, the new recipe comes back
in the result. See [MCP setup](MCP.md).

## Limits

- Knobs write numbers into recipes. Sculpt plans (`hero-sculpt`) are not
  revised here; use [sculpt revision](SCULPT-REVISION.md) for those.
- Checks run on the exported static GLB and the build report. Animation is
  compared only through `keep.profile`.
- Collider clearance tests each collider's world bounding box.
- Candidates build one at a time; a small asset takes a few milliseconds per
  candidate.
