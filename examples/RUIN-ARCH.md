# Ruined masonry with readable radial joints

Use the TypeScript/ES module helper when you want a whole masoned ruin
with a gameplay opening, not just an intact crown. Compose the returned
standard editable parts with scenery, sockets, and other geometry.

~~~js
import {build,ruinArch} from './dist/index.js';

const parts=ruinArch({
  id:'salt-door',opening:[.92,1.46],rise:.34,thickness:.27,depth:.51,
  material:'rock',accent:'crust',
  weather:.85,asymmetry:-.7,seed:19,
  breaks:[{stone:2,amount:.52},{stone:7,amount:.28}]
});
const result=build({
  name:'Salt door',
  palette:{rock:'#807069',crust:'#9e8175'},
  parts
},{strict:true});
~~~

- **Scale in metres.** opening is the nominal clear width and the floor-to-
  springline height. The doorway starts at Y=0, facing +Z. rise sets the
  height of the inner curve above the springline. Use the project-relative
  placement transform, not the path width, to place it in a room.
- **Set the big forms first.** Thickness is the visible radial shell per
  side; depth is front-to-back depth (the front faces are independently
  shaped, so inspect actual bounds). Negative asymmetry biases the left
  shell and lower piers. Change weather and seed for naturally variable
  seams, chipped outer edges, and staggered depth. For natural-looking
  aftermath, choose one dominant shape break before adding tiny damage.
- **Named chips.** The stone index starts at the right springline and
  advances over the crown. amount is a fraction of its outer thickness
  removed at the high-level silhouette notch (0–.58); it leaves the
  nominal aperture side unchanged and doesn't reroll neighbors.
- **Parts and cost.** Defaults are 11 voussoirs and five courses per side,
  typically 774 triangles, no textures. Each stone is still a named part;
  this is not a fused watertight mesh or draw-call optimization. The accent
  colors the narrow highlight facets; leave it identical for neutral-clay
  review. You can reuse the same IDs and replace selected stones manually.
- **Check in the actual scene.** Review from the game camera at game size.
  Audit the translated export with the mesh clearance tool before relying
  on a movement envelope. This helper does not author a collision proxy,
  guaranteed outer footprint, or structurally realistic damage.

The older archCourse is still the lower-level option for an intact ring
only, or for custom piers and a strict exterior shape.
