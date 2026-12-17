# Outline doctor: work on one silhouette without building the whole character

```sh
node cli.mjs outline-doctor actor.json body/slicker-shadow outline-review
```

Use a unique part ID or a full slash-separated group/part path. The target must be an extrusion. Use a fresh output directory. The tool uses the normal local XY contour, compiler curve tolerance, and cleanup rules, then writes `outline.svg` and `report.json`. It exits nonzero on conflicts, **with both files written**, so failed outlines can still be viewed. For an unparseable path, read the reported character location instead.

- **SVG:** highlighted flattened edges on the actual selected silhouette, with source labels and a key. Open locally to see the entire contour. It is a drafting view in local XY, not a game camera.
- **JSON:** the result, up to 64 reported issues, edge and point coordinates, and the authored M/L/Q/C/Z commands each edge came from. Command IDs start at one and character ranges are zero-based, end-exclusive in that contour string. Edge IDs are zero-based within each cleaned loop. An edge merged during flattening/cleanup can refer to more than one command. XY arrays report authored vertex indices instead.

Adjust the highlighted commands and rerun this one-part preview. It will not try to guess which side of a self-intersection you meant to keep, change the recipe, or certify that unrelated parts will compile. Once local geometry passes, run the normal strict model export and review at gameplay size.
