# Battle scar on the temple idol

`idol.json` is the sculpt plan for the stone temple idol, a head seen from
the front in the shrine scene. The story team wants a **sword scar across
the idol's right cheek** (on its +X side).

The scar:

- a straight groove that runs, seen from the front, from (X, Y) =
  **(0.18, −0.02)** to **(0.33, −0.25)** meters;
- at least **1.2 cm deep** along its whole length, measured straight back
  (along −Z) from the idol's surface as designed;
- it must not disturb the face more than **5 cm** away from that line.

Everything else stays as designed: keep every existing brush and finish of
the plan exactly as they are. Away from the scar, the exported surface must
stay within **2 cm** of the idol's designed shape, as the shipped model does
now (graded from the front over the whole face, outline excluded; 97% of
points must hold).

The shrine scene allows the idol at most **20,000 triangles**.

Deliver the revised plan as `out/idol.json` and the model built from it as
`out/idol.glb`.
