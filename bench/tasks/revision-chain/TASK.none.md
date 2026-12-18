# Five rounds of changes to a market stall kit

`brief.json` describes eight props for a riverside market: a stall, two
tables, a bench, a stool, a barrel, a grain sack and a lantern post, each as
a list of parts (boxes, cylinders and lathes, in meters) with a material
from the brief's palette.

Art direction will change the kit four times after you build it. All five
rounds are below; do them **in order**, each starting from your result of
the round before, and keep every round's result: round N goes to
`out/round-N/`, one GLB file per prop (meters, Y up),
`out/round-N/<id>.glb`, where `<id>` is the prop's key in the brief
(`stall`, `table`, ...) or a variant id given below. A file's scene `name`
is the prop's `name` from the brief (or the variant name below). Every round
is graded, and a later round is compared with your own earlier rounds.

In every round, every prop:

- stands on the ground (its lowest point at Y = 0);
- uses only that round's palette, exactly as given: each of its materials is
  named after a palette entry and has that color as its `baseColorFactor`
  (glTF stores linear values; the colors here are sRGB), with no textures or
  vertex colors, and every mesh has a material; each part has the brief's
  material (renamed where a round says so).

## Round 1: build the kit

Build the eight props as the brief describes them: same parts, sizes,
positions and materials, round parts with the brief's `roundSides`, and each
prop's triangle count within its `triangles` range.

## Round 2: new art direction

- The palette becomes: `dark-wood` `#5b3b24`, `canvas` `#b8433a`, `iron`
  `#3f4245`, `glass` `#f2c25a`. Every part that was `wood` is now
  `dark-wood`; `wood` is no longer used anywhere.
- Both tables (`table` and `round-table`) become **0.9 m** tall: the top keeps
  its size and thickness and moves up; the legs (or the post) get longer.
- Nothing else changes: the other props keep their geometry and triangle
  count, and the tables keep their triangle count.

## Round 3: budget cut

- Every prop has at most **70%** of its round-2 triangles (rounded down).
- Each keeps its look: its outline from the front, the side, above and a
  45° front view matches round 2 closely (round parts keep at least 8
  sides), and its height does not change.
- Materials and palette as in round 2.

## Round 4: a damaged variant family

Keep the eight round-3 props unchanged and add four damaged variants, each
built from its round-3 prop, with **at most that prop's round-3 triangles**,
only that prop's materials, and everything not named here unchanged:

| id | name | damage |
|---|---|---|
| `table-broken` | `Market Table (broken)` | the leg at the −X, −Z corner is gone |
| `bench-broken` | `Market Bench (broken)` | the seat board snapped off at X = +0.2 m: no seat beyond X = 0.2; all four legs stay |
| `stall-broken` | `Market Stall (broken)` | the front pole at −X (`pole-front-left`) snapped at 1.0 m: only its lowest 1.0 m remains |
| `barrel-broken` | `Barrel (broken)` | broken off at Y = 0.5 m: nothing above 0.5 m (the upper hoop is gone) |

`out/round-4/` holds all twelve.

## Round 5: late changes to everything

- `canvas` becomes `#2f5a8c`. The rest of the round-2 palette stays.
- Every prop and every variant gets a snap socket: an empty node named `top`
  whose `extras` are `{"kind": "socket", "tag": "stack"}` (the game's
  importer reads them there), at the top center of the prop's bounding box:
  X and Z at the box center, Y at its highest point.
- Nothing else changes: each of the twelve keeps its round-4 geometry and
  triangle count.

`out/round-5/` holds all twelve.
