// Plausible miss: the panel is raised to the right height but pushed inside the cabinet,
// so the open back still shows from behind.
import {solve as reference} from './reference.mjs';
export const solve=dir=>reference(dir,[0,0.6,-0.1]);
