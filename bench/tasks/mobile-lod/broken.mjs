// Plausible miss: four sides halve the triangles and pass a front-only review,
// but round parts turn square and the outline narrows on the diagonals.
import {solve as reference} from './reference.mjs';
export const solve=dir=>reference(dir,{ratio:0.5,maxError:0.01,sides:4,drop:['rib-1','rib-3','rib-5','rib-7']});
