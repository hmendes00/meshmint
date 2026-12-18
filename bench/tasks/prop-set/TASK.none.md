# A harbor market prop set

`brief.json` describes a set of small props for a harbor market: crates,
barrels, sacks, lamps, signs, stools, nets, anything that fits.

Make **30 different props**, one GLB file each, in `out/props/`
(`out/props/<name>.glb`; meters, Y up). They have to read as one set:

- every prop uses the brief's palette exactly as given and nothing else:
  each of its materials is named after a palette entry and has that color as
  its `baseColorFactor` (glTF stores linear values; the brief's colors are
  sRGB), with no textures or vertex colors, and every mesh has a material;
  every prop uses at least two of the palette's materials;
- every prop stays within the brief's triangle budget and fits in a 2 m cube;
- every prop sits on the ground (its lowest point at Y = 0);
- no two props are the same model under a different name, and every file's
  scene has its own `name`.
