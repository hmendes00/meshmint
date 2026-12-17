# Compose game forms from JSON

Use a detailed silhouette that has purposeful big forms before adding lots
of small detail. The CLI understands two forms with a game-oriented
starting point: [ruined masonry](RUIN-ARCH.md) and [rooted coral](CORAL-GROWTH.md).
No user code is run. A plan is a normal MeshMint recipe with an additional
forms array. Put special structural parts, sockets, lights, etc. in the
usual fields. Both included starter plans can be built directly.

~~~sh
node cli.mjs form-build examples/starter-ruin-form.json ruined-door
node cli.mjs form-build examples/starter-coral-form.json coastal-coral
~~~

Each member of forms holds kind, options, and optional at / rotate / scale.
The helper's options.id becomes a stable group; shape names below it are
authorable. Reserve IDs so those groups do not collide with normal root
parts. All positions are world meters in the root frame, with +Y up and +Z
front; the helper options are local to the form group.

Keep the compact form source for future generation. Output recipe.json is
an ordinary editable MeshMint recipe, model.glb is the shipping candidate,
and report.json and the orthographic SVGs are previews and evidence. Editing
the expanded recipe does not write backwards into the higher-level form.
CLI compilation uses strict budgets. An invalid shape or over-budget
asset is rejected before creating the output folder.

Use the released .glb and a fixed game-scale camera to check readability
before adding more detail. Check a ruin's playable opening with
[mesh clearance](MESH-CLEARANCE.md); a model fit and a controller test are
different things. These helpers are starting points under agent control,
not automatic art approval or a replacement for reference and taste.

## Change one part without accidentally changing the rest

Keep the approved plan as `before.json`. Copy it to `next.json` and make
the intended shape edit there (for example, shorten a particular coral
fork). Use names from the original GLB or the form documentation, not
names inferred from a screenshot. A lock file lists the meshes allowed
to change:

~~~json
{"edit":["reef-lead-outer-wing"]}
~~~

~~~sh
node cli.mjs form-revise before.json next.json lock.json coastal-coral-revised
~~~

On success the output includes the updated plan, expanded recipe, GLB
and report. The report identifies changed meshes and the meshes that
stayed exact. The command rebuilds both plans with the **same SDK**, keeps
the original budget, and compares actual exported geometry, indices,
materials and node transforms. That catches edits with hidden effects,
such as a changed random seed, an ancestor affecting a descendant, or
automatic grounding shifting the whole model. An error lists the
unexpected names and leaves the destination untouched. A named descendant
may need to be added to the permission list if you intend it to follow.

This is for static, untextured forms without authored lights, not generic
external GLBs. Use exact unique names. Mesh attributes and materials can
change only on allowed meshes; parentage, scene order, node transforms and
the set of nodes are locked. To change topology within a mesh, keep its
node name; to add or remove a branch or move the whole prop, make a new
`form-build` and review it as a wider change. This doesn't judge art or
guarantee that a changed part won't block another one from the camera.
