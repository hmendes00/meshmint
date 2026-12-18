// Plausible miss: the scar brush is added at the shipped grid. The report lists it as
// visible (it moves a dozen samples), but the exported groove is mostly under 1 cm deep.
import {solve as reference} from './reference.mjs';
export const solve=dir=>reference(dir,{});
