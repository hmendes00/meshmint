# A harbor market prop set

`brief.json` describes a set of small props for a harbor market: crates,
barrels, sacks, lamps, signs, stools, nets, anything that fits.

Make **30 different props**, one MeshMint recipe each, in `out/props/`
(`out/props/<name>.json`). They have to read as one set:

- every prop uses the brief's palette exactly as given (same names and
  colors) and nothing else, and uses at least two of its finishes;
- every prop stays within the brief's triangle budget and fits in a 2 m cube;
- every prop sits on the ground (its lowest point at Y = 0);
- no two props are the same model under a different name, and every recipe
  has its own `name`.
