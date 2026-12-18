# Fix the jug's LOD chain

`jug.glb` is the approved hero model of a jug. An artist made two lower
levels of detail for it, `artist/jug_LOD1.glb` and `artist/jug_LOD2.glb`,
and they are not right. Deliver a working chain as three files that the
engine loads as one LOD group:

- `out/jug_LOD0.glb`: the hero, unchanged.
- `out/jug_LOD1.glb`: at most 340 triangles.
- `out/jug_LOD2.glb`: at most 170 triangles.

Each level has fewer triangles than the level before it. Each level must
still read as the same jug from every side (the same outline, handle
included), at the same size and place (standing on the floor where the hero
stands), with the hero's materials (names and colours). Reuse the artist's
files or make your own levels, as you see fit.
