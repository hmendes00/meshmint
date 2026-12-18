# Poison variant of the cauldron sprites

`sprites/cauldron-8dir.png` is the shipped eight-direction sprite sheet of
the market cauldron, and `sprites/cauldron-8dir.json` is its metadata. The
sheet was made from `cauldron.json` with the camera the metadata describes.

For the poison event, the game needs a variant where the **brew in the pot
and its bubbles are poison green** (about `#6fd23c`).

Everything else stays exactly as shipped: the pot, its rim, the legs, the
firewood and flames, the banner, its pole and the **purple emblem on the
banner**. Pixels that show only those parts must keep their exact colors.
Pixels on the border between the brew and a neighbouring part may blend.

The variant replaces the shipped sheet in the same slot, so:

- the image has the same size, and every frame stays in the same place;
- every pixel's transparency is identical to the shipped sheet, so outlines
  and hit masks still line up;
- the metadata is the same, except that `image` names the new file.

Deliver `out/cauldron-8dir-poison.png` and `out/cauldron-8dir-poison.json`.
