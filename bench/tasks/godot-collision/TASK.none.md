# Make the kiosk Godot-ready

`kiosk.glb` is a market kiosk for a Godot 4 game. Godot builds collision
from the glTF file itself: a mesh node whose name ends in `-colonly` (Godot also accepts
`_colonly`, in any case) becomes a static collision shape and is not drawn. The artist started on the
colliders, but playtesters still walk through parts of the kiosk.

Write `out/kiosk.glb` so that, imported into Godot:

- The kiosk looks exactly as it does now: the same visible parts (node
  names, geometry and materials) and nothing else visible.
- Collision comes only from such `-colonly` nodes whose meshes are axis-aligned
  boxes.
- Together the boxes contain every vertex of every visible part (within
  1 cm), none reaches below the floor (Y = 0), and they stay tight: their
  total volume is at most 30% more than the total volume of the visible
  parts' bounding boxes.
