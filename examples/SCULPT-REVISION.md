# Guard an agent's late sculpt edit

Use `sculpt-revise` when a sculpt's plan is already approved and an agent
should change existing brushes without touching nearby features. Give the agent
a small patch and name the surfaces that must survive. Use the original
[hero-sculpt workflow](HERO-SCULPT.md) for unconstrained first passes.

For example, save this as `brow-edit.json` for a plan that defines an ellipsoid
brush named `brow-left`:

```json
{
  "patches": [
    {"id": "brow-left", "set": {"at": [-0.28, 1.41, 0.38], "radii": [0.24, 0.095, 0.12]}}
  ],
  "protect": [
    {"id": "right-eye", "min": [0.07, 1.10, 0.13], "max": [0.56, 1.62, 0.61]},
    {"id": "base", "min": [-0.93, -0.035, -0.50], "max": [0.93, 0.19, 0.50]}
  ]
}
```

```sh
node cli.mjs sculpt-revise approved-sculpt.json brow-edit.json fresh-output-dir
```

Or call `await reviseSculpt(basePlan, patchPlan)` in TypeScript. It returns an
editable `plan`, a validated candidate `glb`, and a `report`.

- **Patch existing brush IDs.** `set` is a shallow replacement of specified
  brush fields only. For instance, `set.points` replaces the entire point
  list; `set.mask` replaces the entire mask. A patch cannot add, drop,
  reorder, rename or re-type brushes or edit the top-level fields, material
  setup, grid levels, or triangle budget. For a tapered stroke, use
  `{"id":"highest-rib","scaleStrokeRadii":1.25}` instead of `set` to thicken
  every radius by 25% without reauthoring the stroke’s centerline.
- **Protect named 3D boxes.** Coordinates are the static GLB's +Y-up,
  +Z-front world meters. A guard with no source surface is an error, not
  a pass. Include enough padding to protect the whole related feature.
- **Probe with the actual bake.** A triangle is selected if its world AABB
  overlaps the protected box, including boundaries. The check compares
  exact oriented triangle multisets independent of vertex IDs, grouping
  and triangle order. It compares position, normal, vertex color when used,
  and assigned material. A triangle whose bounding box touches the guard
  can fail even if the triangle proper does not intersect it.
- **Fail before publish.** A protected-region error names the damaged guard
  and reports added/removed face counts. An edit that changes no baked
  triangle geometry is also an error; it may be buried or sub-grid.
  The result's geometry delta includes retessellated triangles and is not
  a measured feature-size or visual-improvement score.

Protect only the parts that matter to the user and review any other changes
in the actual gameplay camera. The tool does not synthesize a patch or
reconcile changes. A fixed grid tier and a masked brush are good starting
points. With decimation, predeclare `decimate.protect` **before** approving
the baseline, so those vertices can be locked in both bakes. A lock is a
preparation step, not a substitute for the guard. Automatic tier changes
or global decimation can still change protected
triangulation on an otherwise visually identical surface, which this strict
check will correctly reject. It does not assert anything about unguarded
regions, inferred collision, or aesthetic quality.
