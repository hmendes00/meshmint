import {projectNormals} from '../dist/index.js';
import {builtinBakeCodec} from '../bake/command.mjs';
export const project=(high,low,options)=>projectNormals(high,low,options,builtinBakeCodec);
