# Live room previews with the Three.js runtime

Use `room-runtime` on the same room recipe you build offline. It prepares local PNGs with ordered masks and finishes already applied, trims transparent padding without shifting registration, and exports `runtime/room-runtime.json`. This keeps the browser renderer small. This is a layered WebGL2 room viewer, not a general GLB renderer or a gameplay engine.

```sh
node cli.mjs room-runtime room.json room-preview --strict
```

In your browser module, import the adapter from the SDK and serve the SDK runtime and the generated runtime folder over HTTP:

```js
import { createRoomRenderer } from './meshmint/runtime/room.mjs';
const url = new URL('./room-preview/runtime/room-runtime.json', import.meta.url);
const room = await createRoomRenderer({
  canvas: document.querySelector('canvas'),
  manifest: await (await fetch(url)).json(),
  baseUrl: new URL('.', url)
});
room.render(32, 0, 1.25); // world camera X/Y in pixels, elapsed time in seconds
// Call room.dispose() when leaving the screen.
```

The bundled renderer uses WebGL2 and a half-float color target (requires `EXT_color_buffer_float`). You can pass the `three` namespace from your app instead. Render into the same physical pixel size as the baked room; resize the canvas with CSS rather than changing the asset's logical pixel grid. Camera limits clamp live coordinates, and play/actor layers keep their shared factor. Other layers can have separate X/Y rates. Wide source textures must fit the target GPU; a smaller mobile texture limit still applies. Layers composite in linear light and are then shown in sRGB. Collisions, input, and animation state machines are your game's responsibility.

## Baked animation in a room layer

An image-backed layer can opt into `"runtime":{"fps":8,"images":["idle0.png","idle1.png", "idle2.png"]}`. Every image must live by the recipe and have the same source dimensions. Put the layer's usual image first. Exported sprite poses can be anchored into a registered layer with `sprite-place` before baking; they keep that anchor when trimmed. The runtime plays these frames as a loop, not as unbaked clip blending.

A reflection layer can opt into `"runtime":{"fps":8,"phases":[0,0.125,0.25,0.375,0.5,0.625,0.75,0.875]}`. Put its default phase first. The first frame is the offline reference. Strict room coverage, physics and optical overlap checks apply to the static recipe, not an exhaustive search of every future animation combination. Check motion in your game and include representative poses in reviews.
