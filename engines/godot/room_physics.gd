extends RefCounted
## Construct static gameplay geometry from MeshMint's room-physics.json.
## Pixels map one-to-one to Godot units by default. This doesn't import room art
## or set up your character controllers, trigger handlers or collision policy.

static func from_json(text: String, units_per_pixel: float = 1.0, solid_layer: int = 1, trigger_layer: int = 2, actor_mask: int = 4) -> Node2D:
 var raw = JSON.parse_string(text)
 if not raw is Dictionary or raw.get("format") != "meshmint.room-physics.v1":
  return null
 if raw.get("origin") != "room-top-left" or raw.get("units") != "pixel" or raw.get("axes") != {"x":"right","y":"down"}:
  return null
 if not is_finite(units_per_pixel) or units_per_pixel <= 0 or units_per_pixel > 1000:
  return null
 if solid_layer < 0 or solid_layer > 0xffffffff or trigger_layer < 0 or trigger_layer > 0xffffffff or actor_mask < 0 or actor_mask > 0xffffffff:
  return null
 # Validate the whole contract before constructing Node objects. A malformed
 # late trigger must not leave a half-imported collision tree.
 var seen := {}
 for kind in ["solids", "platforms", "triggers", "interactions"]:
  var rows = raw.get(kind)
  if not rows is Array or rows.size() > 128:
   return null
  for item in rows:
   if not item is Dictionary or not _identifier(item.get("id")):
    return null
   var key: String = item.id.to_lower()
   if seen.has(key):
    return null
   seen[key] = true
   if kind == "interactions":
    if not _coordinates(item.get("at"), 2) or not _identifier(item.get("event")):
     return null
   else:
    if not _coordinates(item.get("rect"), 4):
     return null
    if kind == "platforms" and item.get("oneWay") != "top":
     return null
    if kind == "triggers" and not _identifier(item.get("event")):
     return null
 var root := Node2D.new()
 root.name = "MeshMintRoomPhysics"
 for kind in ["solids", "platforms", "triggers", "interactions"]:
  for item in raw[kind]:
   if kind == "interactions":
    var marker := Marker2D.new()
    marker.name = item.id
    marker.position = Vector2(item.at[0], item.at[1]) * units_per_pixel
    marker.set_meta("meshmint_event", item.event)
    root.add_child(marker)
   else:
    var node: CollisionObject2D
    if kind == "triggers":
     var area := Area2D.new()
     area.collision_layer = trigger_layer
     area.collision_mask = actor_mask
     area.set_meta("meshmint_event", item.event)
     node = area
    else:
     var body := StaticBody2D.new()
     body.collision_layer = solid_layer
     body.collision_mask = 0
     node = body
    var box := RectangleShape2D.new()
    box.size = Vector2(item.rect[2], item.rect[3]) * units_per_pixel
    var shape := CollisionShape2D.new()
    shape.name = "Shape"
    shape.shape = box
    shape.one_way_collision = kind == "platforms"
    if shape.one_way_collision:
     shape.one_way_collision_margin = units_per_pixel
    node.name = item.id
    node.position = Vector2(item.rect[0], item.rect[1]) * units_per_pixel + box.size / 2
    node.add_child(shape)
    root.add_child(node)
 return root

static func _identifier(value) -> bool:
 if not value is String or value.length() < 1 or value.length() > 64:
  return false
 for i in value.length():
  var n: int = value.unicode_at(i)
  var letter: bool = (65 <= n and n <= 90) or (97 <= n and n <= 122)
  if not letter and not (i > 0 and ((48 <= n and n <= 57) or n == 95 or n == 45)):
   return false
 return true

static func _coordinates(value, count: int) -> bool:
 if not value is Array or value.size() != count:
  return false
 for i in count:
  var n = value[i]
  if (not n is int and not n is float) or not is_finite(n) or floor(n) != n or n < (-100000 if i < 2 else 1) or n > 100000:
   return false
 return true
