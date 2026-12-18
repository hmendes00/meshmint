# Godot-ready brine barrel with collision and LODs

`barrel.glb` is the brine barrel for the harbor level (meters, Y up). It goes
into the Godot 4 project as is: the level designers drop the files into a folder and
place the barrel, with no fix-up in the editor.

Deliver the files to copy into the Godot project in `out/godot/`: the
`.glb` that holds every detail level, its Godot `.import` settings file next
to it (named `<file>.glb.import`), and any file those settings refer to.
Only that one `.glb` may have a `.import` file; other files are ignored.

Requirements, as Godot will read them on import:

- **Collision:** exactly one box-shaped collision shape that Godot imports
  as collision only (no visible box). It must enclose the barrel's body from
  the floor to the top of the lid handle, the whole belly included; the tap and the rope loop
  may stick out. It must not reach below the floor or be more than 10%
  larger than the barrel in any direction.
- **Three detail levels**, switched by Godot's per-mesh visibility ranges:
  the full barrel, exactly as in `barrel.glb`, closer than **8 m**;
  a reduced level from 8 m to **20 m**; the far level beyond 20 m. At any
  distance exactly one whole level is visible.
- **Far level budget:** at most **120 triangles**.
- **Still reads as the barrel at 20 m:** from every side, the far level's
  outline must still match the full barrel (graded as silhouette overlap of
  at least 0.85 from side views all the way around, at about 48 pixels for
  the whole barrel, without lighting or color).
