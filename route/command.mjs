import {readFile,realpath,stat} from 'node:fs/promises';
import {resolve,dirname,sep} from 'node:path';
import {decodePng} from '../atlas/png.mjs';
import {routeContrast} from '../dist/index.js';
export async function routeCheck(file){
 const dir=await realpath(dirname(resolve(file)));
 const {frames,...opts}=JSON.parse(await readFile(file,'utf8'));
 if(!Array.isArray(frames)||!frames.length||frames.length>120)throw new RangeError('Provide 1–120 relative frame PNGs.');
 const result=[];
 let size=0;
 for(const f of frames){
  if(typeof f!=='string'||!f.endsWith('.png')||f.includes('\\')||f.startsWith('/')||f.includes(':')||f.split('/').includes('..'))throw new RangeError('Use relative PNGs within the settings directory.');
  const p=await realpath(resolve(dir,f));
  if(!p.startsWith(dir+sep)||(await stat(p)).size>8*1024*1024)throw new RangeError('Frame is outside the settings directory or exceeds 8 MiB.');
  const b=await readFile(p);
  if(b.length<24)throw new RangeError('Truncated PNG.');
  size+=b.readUInt32BE(16)*b.readUInt32BE(20);
  if(size>40e6)throw new RangeError('Audit at most 40 million pixels in one invocation.');
  result.push(decodePng(b));
 }
 return routeContrast(opts,result);
}
