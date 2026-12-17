# Turn one room recipe into a gameplay handoff

MeshMint 0.69 extends the existing Node-only `room` command:

```sh
node cli.mjs room room.json output --strict
```

It produces a PNG for each named camera, `room-report.json`, and (when requested) `room-physics.json`. Author a room outside the real game first. The PNGs and reports are previews. None of these features runs the game's player controller.

## Gameplay geometry in world pixels

```json
{
  "physics": {
    "pixelsPerMeter": 64,
    "solids": [{"id":"porchDeck","rect":[0,412,513,22],
      "verify":{"layer":"walkablePorch","tolerance":0,"minCoverage":0.95,
                "maxEdgeGap":0,"maxArtOverhang":0}}],
    "platforms": [{"id":"eastLanding","rect":[897,412,63,12]}],
    "triggers": [{"id":"marshWater","rect":[513,438,384,64],"event":"water_enter"}],
    "interactions": [{"id":"easel","at":[192,412],"event":"rest"}]
  }
}
```

Coordinates are room-local pixels, X right and Y down, with top-left plus width/height for rectangles. Platforms are one-way from the top. Triggers are deliberately areas, not solids; event names are tags up to your own game. With verification, give a registered `play` layer locked to gameplay. By default the test finds the leading alpha transition per column near the specified world Y. If the ledge is backed by an opaque wall or ornament, add a named PNG under `masks` and set `"guideMask":"lip"` in the verify object. This guide is the same dimensions and origin as the play plate; paint the playable surface opaque and everything else transparent. The guide is only for the check, not multiplied into the visible layer; it can go stale if the art changes.

`maxEdgeGap` catches invisible collider overhang even when aggregate alignment looks good. `maxArtOverhang` catches the opposite: a visual lip extending beyond the collider, measured to the farthest connected matching column. The scan bridges one missing column by default (set `"artGapTolerance":0` for only contiguous columns, or up to 32 to bridge intentional small gaps). A thick outline on a rounded corner may still look like consecutive top transitions within `tolerance`; use a guide mask that stops at the actual walkable lip, tighten `tolerance`, or set `artGapTolerance:0` if the false continuation crosses a gap. A wall join can use `"ignoreEdges":["left"]` to skip edge-gap and overhang checks only at that end. The report marks skipped ends as `null`; overall `minCoverage` still covers the whole collider. These are art checks, not automatic collision generation.

Godot 4: copy `engines/godot/room_physics.gd` to your project, then use
`preload("res://room_physics.gd").from_json(FileAccess.get_file_as_string("res://room-physics.json"))`
and add the returned Node2D. It creates StaticBody2D rectangles, one-way CollisionShape2D platforms, Area2D triggers and Marker2D interactions. Null means invalid input. Optionally pass units-per-pixel, solids layer, trigger layer, and actor collision mask in that order (defaults 1, 1, 2, 4); connect tagged triggers in your own game. The portrait PNG or props are not inserted by this script.

## Camera travel and per-layer screen coverage

```json
{"cameraLimits":{"min":[0,0],"max":[92,0]}}
```

Attach `requireCoverage:true` to plates that must be opaque by themselves at all legal camera locations. If another plate fills deliberate cutouts, use combined coverage (see [layered rooms](LAYERED-ROOM.md)). Or give a particular layer `"screen":{"cover":[x,y,width,height]}` to require only a fixed viewport rectangle. An unmarked decorative layer may crop. The report inspects the swept source area using exactly the renderer's rounded crop coordinates, rather than testing only named shots. It distinguishes outside-image gaps (side and pixels, plus suggested larger size and origin) from translucent holes in existing art. For holes, `alphaBounds` gives the whole affected source rectangle, `alphaRunCount` counts all affected row spans, and `alphaRuns` gives bounded examples as [x,y,width], including the last when truncated. Screen requirements do not automatically crop or stretch artwork.

## Layer materials and named reflections

On an image or procedural layer:

```json
{"material":{"preset":"dampWood","strength":0.5,"grain":0.7,"seed":21,"mask":"wornWood"}}
```

Available presets: `dampWood`, `dryStraw`, `inkGlass`, `blackWater`. Use a preset string for defaults or override strength, grain, scale, tint, seed and mask in an object. It runs before the usual ordered finishes; roles, alpha, and RGB outside the mask are unchanged. Wood looking wet does not make it slippery.

Use a reflection **instead of** an image or inline paint, and reference only earlier named layers at the same numerical scroll factor on both axes:

```json
{
 "id":"postReflections","role":"scenery","mask":"water",
 "reflection":{"width":960,"height":540,"waterline":438,"band":13,
  "sources":["posts"],"opacity":0.53,"fade":1.65,"distortion":2.7,"phase":0.25}
}
```

Waterline is a world-space pixel boundary. Use a water coverage alpha mask so nothing leaks past the bank. A short fade and low distortion preserve a side-on read. Nonzero distortion gives broken horizontal motion; phase 0 and 1 yield the same frame. You may render multiple phases for motion, but the previews are baked. Characters never appear unless explicitly named and ordered as sources.
