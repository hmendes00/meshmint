# Local character art direction

A readable character usually needs far less contrast away from the eye, face, and gameplay cue. Revise color and ink after posing, without changing the model, camera, or clips.

```ts
import { styleCharacterMaterials, inkCharacterRegions, compile } from "meshmint";

const toned = styleCharacterMaterials(recipe, [
  { part: "cape", value: 0.62 },
  { part: "hatEdge", color: "#a28d6b" },
]);
const model = compile(toned);
```

`value` scales sRGB base color (0–4); it does not change emissive, textures, roughness, tint masks, or exported material alpha. Affected face-level finishes change too. Other parts can keep using the original swatches; identical replacement material definitions are reused. Use an authored mesh part ID, not a mirrored ID. `component: "coat"` deliberately changes the source definition and therefore every instance of that component. Palette caps still apply; check model diagnostics and the material budget after splitting a shared swatch.

If the final sprite uses a global ink pass with no original RGB retention, lighter materials can still land in the same ink band. Pass separately registered selection masks if you need independent bands:

```ts
const local = inkCharacterRegions(baseFrame, [
  {
    id: "cape",
    mask: visibleCape,
    ink: {
      palette: [
        { at: 0, color: "#211e1b" },
        { at: 0.54, color: "#625849" },
      ],
      retainColor: 0,
    },
  },
]);
```

Here `baseFrame` and `visibleCape` are equal-sized RGBA bitmaps with the same camera, raster size, pose, registration and origin. Mask RGB is ignored; alpha is selection coverage. A fully selected edge pixel uses mask value 255 even if the sprite alpha is fractional. Darkening does not erode silhouette alpha. An unselected pixel is preserved exactly. Masks must describe the **visible** parts of the posed character: a behind-the-face cape rendered alone is not a correct mask. Generate the selection in your renderer with occlusion intact or supply an authored mask. No automatic ID-mask renderer is included. Adjacent masks may split subpixel coverage as long as their combined alpha is at most 255. For example, 128 and 127 divide one pixel nearly evenly. The edge ink option follows the outer sprite silhouette, not the selection boundary.

Review the final composite against the real background at intended on-screen height. Compare an ungraded pose and a graded pose on the same framing; check that the head and prop still read and that the character doesn't compete with the playable character.
