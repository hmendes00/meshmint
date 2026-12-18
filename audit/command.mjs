// meshmint audit / audit-diff / audit-sprites: check any GLB or sprite sheet, however it was made. See examples/AUDIT.md.
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

const fail=(path,message)=>{const e=Error(message);e.diagnostics=[{code:'AUDIT_INPUT',path,message,severity:'error'}];throw e;};
const VALUE={audit:['--profile','--max-triangles','--max-draw-calls','--max-materials','--max-textures','--max-texture-size','--max-joints','--max-influences','--expect-size','--size-tolerance',
 '--height','--scale-range','--ground','--ground-tolerance','--pivot','--collider-tolerance','--collider-allow','--engine','--lod-min-iou','--options'],
 'audit-diff':['--allow','--tolerance','--min-iou'],'audit-sprites':['--clip','--alpha','--ground-tolerance']};
const BOOL={audit:['--expect-collider','--no-silhouettes','--strict'],'audit-diff':['--no-silhouettes'],'audit-sprites':['--strict']};
function parse(command,argv){
 const files=[],flags=new Map();
 for(let i=0;i<argv.length;i++){
  const a=argv[i];
  if(!a.startsWith('--')){files.push(a);continue;}
  if(BOOL[command].includes(a)){flags.set(a,true);continue;}
  if(!VALUE[command].includes(a))fail('$args.'+a,'Unknown option '+a+' for '+command+'. Options: '+[...VALUE[command],...BOOL[command]].join(' ')+'.');
  if(i+1>=argv.length)fail('$args.'+a,a+' needs a value.');
  const v=argv[++i];
  if(a==='--allow'||a==='--collider-allow')flags.set(a,[...(flags.get(a)??[]),...v.split(',').map(s=>s.trim()).filter(Boolean)]);
  else if(flags.has(a))fail('$args.'+a,'Give '+a+' once.');
  else flags.set(a,v);
 }
 return {files,flags};
}
const num=(flags,k)=>{if(!flags.has(k))return undefined;const v=Number(flags.get(k));if(!Number.isFinite(v))fail('$args.'+k,k+' needs a number.');return v;};
const list=(flags,k,n)=>{if(!flags.has(k))return undefined;const v=String(flags.get(k)).split(',').map(Number);if(v.length!==n||!v.every(Number.isFinite))fail('$args.'+k,k+' needs '+n+' comma-separated numbers.');return v;};
const range=(flags,k,spread)=>{
 if(!flags.has(k))return undefined;const s=String(flags.get(k)),m=s.split('..').map(Number);
 if(m.length===2&&m.every(Number.isFinite))return m;
 if(m.length===1&&Number.isFinite(m[0])&&spread!==undefined)return [m[0]*(1-spread),m[0]*(1+spread)];
 return fail('$args.'+k,k+' needs MIN..MAX'+(spread!==undefined?' or one value (±'+spread*100+'%)':'')+'.');
};
/** Files a .gltf names by relative URI, read from next to it. */
async function resources(file,bytes){
 if(!/\.gltf$/i.test(file))return undefined;
 let g;try{g=JSON.parse(new TextDecoder().decode(bytes));}catch{return undefined;}
 const out={};
 for(const x of [...(g.buffers??[]),...(g.images??[])])if(typeof x?.uri==='string'&&!x.uri.startsWith('data:')&&!out[x.uri]){
  try{out[x.uri]=new Uint8Array(await readFile(join(dirname(file),decodeURIComponent(x.uri))));}catch{}
 }
 return out;
}
const load=async f=>{try{return new Uint8Array(await readFile(f));}catch(e){return fail('$args.file','Cannot read '+f+' ('+(e.code??e.message)+').');}};

/** Run one audit command. Returns the report; the caller prints it. */
export async function auditCommand(command,argv){
 try{return await run(command,argv);}
 catch(e){if(e?.name==='AuditInputError')fail(e.path,e.message);throw e;}
}
async function run(command,argv){
 const {files,flags}=parse(command,argv);
 const lib=await import('../dist/index.js');
 if(command==='audit'){
  if(!files.length)fail('$args','Give the GLB to audit: meshmint audit <file.glb> [lod1.glb ...] [options].');
  const [main,...lods]=files,bytes=await load(main);
  const base=flags.has('--options')?JSON.parse(await readFile(flags.get('--options'),'utf8')):{};
  const res=await resources(main,bytes);
  const o={...base,
   ...(flags.has('--profile')?{profile:flags.get('--profile')}:{}),
   ...Object.fromEntries([['--max-triangles','maxTriangles'],['--max-draw-calls','maxDrawCalls'],['--max-materials','maxMaterials'],['--max-textures','maxTextures'],['--max-texture-size','maxTextureSize'],['--max-joints','maxJoints'],['--max-influences','maxInfluences'],
    ['--size-tolerance','sizeTolerance'],['--ground-tolerance','groundTolerance'],['--collider-tolerance','colliderTolerance'],['--lod-min-iou','lodMinIoU']].filter(([k])=>flags.has(k)).map(([k,v])=>[v,num(flags,k)])),
   ...(flags.has('--expect-size')?{expectSize:list(flags,'--expect-size',3)}:{}),
   ...(flags.has('--height')?{height:range(flags,'--height',0.1)}:{}),
   ...(flags.has('--scale-range')?{scaleRange:range(flags,'--scale-range')}:{}),
   ...(flags.has('--ground')?{ground:flags.get('--ground')}:{}),
   ...(flags.has('--pivot')?{pivot:flags.get('--pivot')}:{}),
   ...(flags.has('--engine')?{engine:flags.get('--engine')}:{}),
   ...(flags.has('--collider-allow')?{colliderAllow:flags.get('--collider-allow')}:{}),
   ...(flags.get('--expect-collider')?{expectCollider:true}:{}),
   ...(flags.get('--no-silhouettes')?{silhouettes:false}:{}),
   ...(flags.get('--strict')?{strict:true}:{}),
   ...(lods.length?{lods:await Promise.all(lods.map(load))}:{}),
   ...(res?{resources:res}:{})};
  return {file:main,...(lods.length?{lodFiles:lods}:{}),...lib.auditGlb(bytes,o)};
 }
 if(command==='audit-diff'){
  if(files.length!==2)fail('$args','Give two files: meshmint audit-diff <before.glb> <after.glb> [--allow ...].');
  const [a,b]=await Promise.all(files.map(load));
  const res={...(await resources(files[0],a)??{}),...(await resources(files[1],b)??{})};
  return {before:files[0],after:files[1],...lib.diffGlb(a,b,{...(flags.has('--allow')?{allow:flags.get('--allow')}:{}),...(flags.has('--tolerance')?{tolerance:num(flags,'--tolerance')}:{}),
   ...(flags.has('--min-iou')?{minIoU:num(flags,'--min-iou')}:{}),...(flags.get('--no-silhouettes')?{silhouettes:false}:{}),...(Object.keys(res).length?{resources:res}:{})})};
 }
 if(files.length!==2)fail('$args','Give the sheet and its manifest: meshmint audit-sprites <sheet.png> <manifest.json>.');
 const {decodePng}=await import('../atlas/png.mjs');
 let pixels;try{pixels=decodePng(Buffer.from(await load(files[0])),{maxSide:8192,maxPixels:16_777_216});}catch(e){fail('$args.sheet',files[0]+' is not a readable PNG: '+e.message);}
 let manifest;try{manifest=JSON.parse(await readFile(files[1],'utf8'));}catch(e){fail('$args.manifest',files[1]+' is not readable JSON: '+e.message);}
 return {sheet:files[0],manifest:files[1],...lib.auditSpriteSheet(pixels,manifest,{...(flags.has('--clip')?{clip:flags.get('--clip')}:{}),...(flags.has('--alpha')?{alpha:num(flags,'--alpha')}:{}),
  ...(flags.has('--ground-tolerance')?{groundTolerance:num(flags,'--ground-tolerance')}:{}),...(flags.get('--strict')?{strict:true}:{})})};
}
