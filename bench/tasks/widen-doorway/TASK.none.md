# Widen the dock doorway

`wall.glb` is a modular wall piece with a doorway (meters, Y up, the floor
at Y = 0). Carts need more room: make the doorway at least **1.3 m** clear
wide and keep it at least **2.0 m** clear high, measured between the visible
art, from the floor.

The piece must still snap into the existing kit:

- the module stays 2.4 m wide and 2.6 m high, with the same snap sockets in
  the same places;
- the gameplay colliders must leave the widened opening clear and still cover
  the wall itself.

The game's importer reads sockets and colliders from empty nodes (no mesh)
in the GLB, by their `extras`: a snap socket is `{"kind": "socket", "tag": ...}`
at the node's position; a collider is `{"kind": "collider", "shape": "box",
"size": [x, y, z]}`, a box of that size centered on the node.

Write the revised model to `out/wall.glb`.
