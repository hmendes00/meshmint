# Build a set of assets in one call

A set is many related assets that must read as one: 30 market props on one
palette and budget, a crate in eight sizes, a row of fence variants. With the
MCP server, `build_set` builds and checks the whole set in one call and
`preview` with `set` shows it on one sheet, so the loop is:

1. **One batch call.** `build_set` with every item and the set's rules in
   `checks`, into a new `out` directory.
2. **One sheet.** `preview` with `set: ["<out>"]`, or `preview: true` on the
   `build_set` call itself. Look at every thumbnail.
3. **Fix** the items that warn or look wrong: edit their recipes, bases or
   knob values.
4. **Re-run** `build_set` into a new `out` (`props-2`, `props-3`, ...).

## Items

Each item is one of:

| Item | Writes |
|---|---|
| `{"recipe": "props/stool.json"}` | `stool.glb` |
| `{"name": "sack", "recipeJson": {...}}` | `sack.glb`, `sack.json` |
| `{"name": "crate-07", "base": "crate", "knobs": {"width": 0.8}}` | `crate-07.glb`, `crate-07.json` |

`bases` holds recipes that several items share, once:
`{"crate": {"recipe": "crate.json"}}` or `{"crate": {"recipeJson": {...}}}`.
`knobs` gives values for the recipe's own `knobs` block; for a recipe without
one, add `defineKnobs` to the base (or the item) in the same form as
`revise`'s `request.knobs`:

```json
{
  "bases": {"crate": {"recipe": "crate.json", "defineKnobs": {
    "width": {"range": [0.3, 1.5], "bind": [{"part": "body", "field": "size.0"}]},
    "height": {"range": [0.2, 1.5], "bind": [{"part": "body", "field": "size.1"}]}}}},
  "items": [
    {"name": "crate-small", "base": "crate", "knobs": {"width": 0.4, "height": 0.3}},
    {"name": "crate-long", "base": "crate", "knobs": {"width": 1.2, "height": 0.4}},
    {"name": "lamp", "recipe": "lamp.json"}
  ],
  "checks": {"palette": {"wood": "#7a5a3c", "iron": "#3f4245"}, "maxTriangles": 600, "maxSize": 2},
  "out": "props-1"
}
```

A knob variant is its own asset: its saved recipe takes the item name as its
`name`. Names default to the recipe file stem or recipe name; base and knob
items add their item number (`crate-7`). Names use letters, digits, `-` and
`_`, and each must be unique in the set. Up to 64 items per call.

Leave `out` out for a dry run: the set is compiled and checked, and nothing
is written. Use it to check a set of recipe files without writing outputs.

## Report

Per item: `ok`, `name`, `source`, `files`, `triangles`, `bounds`, `grounded`
(lowest point at y 0, within 1 mm), `materials` (names in the GLB) and
`diagnostics`. One bad item does not stop the others: it has `ok: false` and
its diagnostics (with JSON paths into its recipe, or into `$args.items.N`),
and the set is `ok: false`. `summary` counts items, built, failed, triangles
and warnings.

## Set checks

Every failing check is one warning whose `path` is the item
(`$args.items.N`):

| Check | Warning | Runs |
|---|---|---|
| Same triangles once centered on the ground, to the millimeter (materials, names and part order ignored) | `SET_DUPLICATE` | always |
| Two items with the same recipe `name` | `SET_DUPLICATE_NAME` | always |
| Palette entries not in `checks.palette`, or with other values; with `exactPalette`, also entries it lacks | `SET_PALETTE` | with `checks.palette` |
| More triangles than `checks.maxTriangles` | `SET_OVER_BUDGET` | with `maxTriangles` |
| The whole set over `checks.totalTriangles` (path `$args.checks.totalTriangles`) | `SET_TOTAL_OVER_BUDGET` | with `totalTriangles` |
| Larger than `checks.maxSize` meters on any axis | `SET_TOO_LARGE` | with `maxSize` |
| Lowest point not at y 0 | `SET_NOT_GROUNDED` | unless `checks.grounded` is false |

Each item's own build warnings (such as a recipe budget overrun) are listed
as warnings at its item path too. Warnings leave `ok` true; `strict` makes
any warning fail the set and fails items on their own budget overruns.
`checked` names the checks that ran.

## The set sheet

`preview` with `set` takes recipe paths, GLB paths and directories (every
`.glb` inside, sorted by name) and returns one image: a grid of iso
thumbnails labeled by name, left to right, top to bottom. By default every
thumbnail uses one scale and stands on one baseline, so sizes compare;
`frame: "each"` fills every cell instead. `views` with one view picks another
angle. Thumbnails are 160 px for up to 4 items, 128 px up to 12, 96 px up to
36 and 72 px beyond; `size` overrides it. A 30-item sheet of 96 px
thumbnails is 590 x 492 px: about 16–30 KB of base64 at a shared scale and
up to about 45 KB with `frame: "each"`, which fills more pixels. The report
gives `sheet.bytes` and `sheet.base64Bytes`. A recipe in the set
that does not build is skipped with `PREVIEW_SET_SKIPPED`. Give `out` to
also save `sheet.png` and `report.json`.

The sheet shows one side of each item. Preview single items with `orbit: 8`
before calling them done.
