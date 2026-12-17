import {bakeMaterials} from '../dist/index.js';
import {decodePng,encodePng} from '../atlas/png.mjs';
export const builtinBakeCodec={
 decode:data=>decodePng(Buffer.from(data.buffer,data.byteOffset,data.byteLength)),
 encode:encodePng,
};
export const bake=(recipe,options)=>bakeMaterials(recipe,options,builtinBakeCodec);
