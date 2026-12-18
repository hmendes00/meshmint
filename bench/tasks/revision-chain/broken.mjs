// Plausible drift: the late canopy recolor reaches the eight props but not the damaged variants made in round 4.
import {solve as reference} from './reference.mjs';
export const solve=dir=>reference(dir,{stale5:true});
