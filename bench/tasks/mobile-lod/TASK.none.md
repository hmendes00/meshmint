# Mobile LOD for the market lantern

`lantern.glb` is a 444-triangle lantern (meters, Y up). The mobile build
needs a lower detail version that players will see from any side as they
walk around it.

Deliver `out/lantern-lod.glb`:

- at most **300** drawn triangles;
- the same height, ground contact and center as the full lantern (within
  2%), and no larger;
- from every side, at gameplay distance, its outline must still read as the
  same lantern: no part going missing, no round part going visibly flat.
  (It is graded as silhouette overlap of at least 0.88 from side views all
  the way around, without lighting or color.)
