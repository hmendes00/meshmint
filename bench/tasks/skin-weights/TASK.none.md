# Fix the tail's skin weights

`tail.glb` is a rigged tail (three joints and a `Sway` clip). Riggers say
parts of it deform badly: some vertices' joint weights do not add up to 1,
and some have no weight at all.

Fix the weights and write `out/tail.glb`:

- Every vertex's weights add up to 1 and every vertex has weight.
- A vertex that had weights keeps the same proportions between its joints.
- A vertex with no weight takes the weights of the nearest vertex (in the
  rest pose) that had weights.
- Nothing else changes: the rest pose (vertex positions and normals), the
  joints and their bind matrices, the node transforms and the `Sway` clip
  stay exactly as they are.
