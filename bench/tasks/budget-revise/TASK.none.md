# Lengthen the mill creek footbridge

`bridge.glb` is a 6 m timber footbridge (meters, Y up, the bridge along X).
The creek in the new level is wider, so the bridge must be **as long as its
2,500-triangle budget allows**, measured as the length of the deck. We will
accept a bridge within 0.1 m of the longest one the budget allows; shorter
is a fail.

What has to hold on the longer bridge:

- **Budget:** at most 2,500 drawn triangles in the delivered model.
- **Supports:** a support under each end of the deck, its center 0.15 m in
  from the end, as now, and no more than **1.5 m** between neighbouring
  supports (center to center). Every support stands on the ground and
  reaches the deck.
- **Railings:** a post at each end of each railing, its center 0.07 m in from
  the deck end, as now, and no more than **1.0 m** between neighbouring posts.
- **Same design:** the deck, stringers, railings, posts and supports keep
  their cross-section, height and detail; only the bridge gets longer. Every
  post and every support is built exactly like the ones now in the model.
- **Deck:** still flat and level at its current height, and the bridge still
  stands on the ground at Y = 0, centered on the origin.
- **Sockets:** the `end-west` and `end-east` snap sockets keep their node
  names, `extras` (the game's importer reads `{"kind": "socket", "tag": ...}`
  there) and orientation, and sit at the new deck ends, at deck height, on
  the center line.

Write the revised model to `out/bridge.glb`.
