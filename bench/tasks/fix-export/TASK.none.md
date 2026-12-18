# Make the mailbox export game-ready

`mailbox.glb` came straight out of an artist's exporter and does not drop
into the game as it is. Fix it and write the game-ready file to
`out/mailbox.glb`:

- Meters with Y up, as glTF expects. The mailbox is about 1.25 m tall.
- It stands on the floor: its lowest point is at Y = 0.
- Its origin is at the centre of its footprint (the middle of its X/Z
  bounding box), on the floor.
- Every mesh has normals that agree with its triangle winding (pointing
  out of the surface).
- No zero-area triangles.
- It looks the same: the same parts, shapes and proportions, with the same
  materials (names and colours) on the same parts.
