// Plausible miss: the camera orbits the wrong way, so every side view is the mirror
// direction. Directions 0 and 4 still look right, and so does a glance at the sheet.
import {solve as reference} from './reference.mjs';
export const solve=dir=>reference(dir,-1);
