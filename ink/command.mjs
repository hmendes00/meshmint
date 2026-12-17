import {mkdir,readFile,stat,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {decodePng,encodePng} from '../atlas/png.mjs';
import {inkSprite,inkBitmapLimits} from '../dist/ink-sprite.js';

export async function inkCommand(input,settings,out){
 const [i,s]=await Promise.all([stat(input),stat(settings)]);
 if(!i.isFile()||i.size>36*1024*1024||!s.isFile()||s.size>32768)
  throw RangeError('Use a PNG no larger than 36 MiB and an ink recipe no larger than 32 KiB.');
 const raw=await readFile(input);
 if(!raw.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||
   raw.length<24||raw.readUInt32BE(16)>inkBitmapLimits.side||raw.readUInt32BE(20)>inkBitmapLimits.side||
   raw.readUInt32BE(16)*raw.readUInt32BE(20)>inkBitmapLimits.pixels)
   throw RangeError('Ink input must be a PNG at most 4096 px per side and 8.4 million pixels.');
 const cfg=JSON.parse(await readFile(settings,'utf8'));
 const bitmap=inkSprite(decodePng(raw),cfg),bytes=encodePng(bitmap);
 const report={width:bitmap.width,height:bitmap.height,coverage:'source-alpha',
  sha256:createHash('sha256').update(bytes).digest('hex')};
 await mkdir(out);
 await writeFile(resolve(out,'ink.png'),bytes,{flag:'wx'});
 await writeFile(resolve(out,'ink-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 return report;
}

if(import.meta.url===pathToFileURL(resolve(process.argv[1]??'')).href){
 try{
  if(process.argv.length!==5)throw Error('Usage: node ink/command.mjs input.png ink.json out');
  console.log(JSON.stringify(await inkCommand(...process.argv.slice(2))));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
