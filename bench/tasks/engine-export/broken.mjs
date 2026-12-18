// Plausible miss: everything right except the switch distances, which stay at the
// size-based defaults (under 2 m and 4 m), so the far level shows from a few steps away.
import {solve as reference,LEVELS} from './reference.mjs';
export const solve=dir=>reference(dir,{levels:LEVELS.map(({distance,...l})=>l)});
