# Eight-direction sprites for the lamplighter cart

`cart.json` is the lamplighter's hand cart. The isometric town map draws it
as a 2D sprite that can face eight ways, so it needs an eight-direction
sprite sheet at the game's fixed camera.

The game camera, the same for every direction:

- orthographic, looking down at **30°** below the horizon;
- **40 pixels per meter**;
- frames of **128 × 128** pixels;
- the origin (0, 0, 0) of the GLB that `cart.json` builds, used as it is,
  drawn at pixel **(64, 104)** of every frame (x to the right, y down, from the frame's
  top-left corner).

Directions: direction 0 looks at the cart's front, the side facing +Z.
Each next direction moves the camera 45° further around the cart toward
its +X side: direction 2 looks at the +X side, direction 4 at the back
(−Z), direction 6 at the −X side; odd directions are the diagonals in
between (direction 1 sees the front and the +X side). The cart itself is
not changed, scaled or turned.

Deliver:

- `out/cart-8dir.png`: one image holding all eight frames, transparent
  wherever the cart is not;
- `out/cart-8dir.json`, which the game's importer reads:

  ```json
  {
    "image": "cart-8dir.png",
    "frameSize": [128, 128],
    "pixelsPerMeter": 40,
    "pivot": [64, 104],
    "frames": [{"direction": 0, "rect": [x, y, 128, 128]}, ...]
  }
  ```

  with one entry per direction 0–7, where `rect` is the frame's
  `[x, y, width, height]` in the image. Frames must not overlap.

Every frame must show the whole cart: nothing cut off at a frame edge.
