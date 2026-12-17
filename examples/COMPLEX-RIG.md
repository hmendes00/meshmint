# Bake a multi-limb performance with complex-rig

Run `node cli.mjs complex-rig examples/starter-reach.json examples/starter-reach-plan.json new-output-dir`. The output contains editable `recipe.json`, standard animated `model.glb`, and `report.json`. No runtime IK engine or Blender session is required to play the baked animation. The TypeScript entry is `await authorComplexRig(recipe, plan)`, which returns the new recipe and report.

Use your existing base clip as the first pass: animate the torso/prop and free arm gestures, then solve the contacts. The command changes the named clip's controlled rotations only. It copies other channels and clips without reauthoring them. An unweighted or released rotation is sampled from the original base; this is not a bit-for-bit preservation guarantee at arbitrary unsampled times within the replaced rotations.

```json
{
  "clip": "open-lock",
  "rate": 24,
  "maxContactError": 0.001,
  "maxOrientationError": 1,
  "chains": [
    {
      "upper": "crew/upper-r",
      "lower": "crew/lower-r",
      "end": "crew/wrist-r",
      "targetNode": "wheel-lever",
      "target": [[0, 0.25, 0, 0]],
      "orient": [[0, 0, 0, 0, 1]],
      "endOffset": [0.049, 0, 0],
      "pole": [[0, 0.63, 1.09, -0.045], [1.1, 0.66, 1.17, 0.015]],
      "weight": [[0, 0], [0.24, 1], [1.64, 1], [1.95, 0]]
    }
  ]
}
```

- **Joint IDs:** Use recipe node IDs (for skinned joints, `rigName/jointName`, not export aliases). Use a direct upper → lower → end hierarchy. Rigid groups and bound joints both work. Chains may not share controlled nodes. Scale and step-interpolated moves/rotations are not supported in the chain or a target ancestor. Acyclic dependencies work: a second chain can follow a first chain's driven socket, even if it appears first in the plan.
- **Position and pole:** `target` and `pole` hold 1–48 rows of `[seconds,x,y,z]`, strictly increasing time and within the base clip. End values hold outside listed keys; XYZ interpolates linearly. Position uses meters. Without `targetNode`, the target is in the compiled scene's world space (after any recipe grounding shift); otherwise the offset follows that node's rotation and position. `pole` is a world point that steers where the middle joint bends. Omit the pole to use the original middle-joint side; author one if you're seeing flips.
- **Wrist and grip:** `orient` rows are `[seconds,x,y,z,w]` unit quaternions, slerped between keys. These are absolute world orientations without `targetNode`, otherwise relative to the target-node rotation. `[0,0,0,1]` follows target axes unchanged; as a key it is `[0,0,0,0,1]`. `endOffset` is the metric grip point in the constrained wrist's own local coordinates; it requires `orient`. Without `orient`, the wrist keeps its base **local** rotation.
- **Roll:** To keep an elbow guard or forearm panel visually in-plane, set `bendPlaneNormal: {"upper":[0,0,1],"lower":[0,0,1]}` as applicable. Supply an explicit pole and choose authored local axes not parallel to their segment; those axes are projected perpendicular to the bones, then pointed along `(target − shoulder) × (pole − shoulder)` (the sign matters). Otherwise aim using the shortest swing from the base orientation.
- **Handoffs:** Each optional `weight` row is `[seconds,value]`, 0 = use the source FK motion, 1 = fully locked. Values between are eased rotations, not claims about hand position between FK and IK. Leave a plateau at 1 when you require contact; repeated plateaus are supported. If the target can't be reached during an engagement/release, alter the target/weight schedule or source pose. Looping source clips must produce matching constrained endpoint poses; this tool does not force the two ends to match.
- **Sampling:** Start with `rate:24` to `30`. The tool retains control/source timestamps and splits intervals whose quarter, half or three-quarter probes miss thresholds, up to 256 keys per channel. Reported distances are meters; `maxSampleError:0.0002` is 0.2 mm. The optional angular threshold is degrees. `checked:0` / null errors mean no full lock was audited, not a verified contact. `worstAt` points at the worst positional probe. Matching probes are not a proof over continuous time. Check the baked motion in the target engine. Engine importers may resample the glTF curves onto a fixed grid. In the Tidewinch bench, Godot 4.8 with its default import settings had 5.7–6.5 mm error at off-grid hold boundaries even though the source glTF passed. Align contact boundaries to your importer sampling grid, add a short full-lock buffer around gameplay cues, or increase the import bake rate and recheck after import.
- **Diagnose misses:** For an unreachable goal, the error gives clip time and viable reach range. Shorten the move or bring the torso closer. For a collinear pole, place it sideways (not in line with the target). If the key budget is exhausted, first check pole continuity and source-pose extremes, then split or shorten the clip, reduce starting rate, or use a tolerance that matches the scale. Check sleeve/guard silhouette, joint deformation and collision in actual animation playback; the metric tests a grip frame, not mesh intersections or a human pose judgment.

Use the existing `grip` command for straightforward single-window holds on skinned joints, `foot-plant` for those dedicated world-foot constraints, and `walk-author` for a contact-timed side-on stride. This command adds a programmable contact envelope and grip frames (not a complete DCC or engine rig). There is no automatic rig generation, retargeting redesign, collision avoidance, muscle/cloth simulation, anatomical joint-limit solver, or general full-body optimization here.
