import {mkdir,copyFile} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
const dest=process.argv[2]?pathToFileURL(resolve(process.argv[2])+sep):new URL('../dist/',import.meta.url);
const folder=new URL('vendor/',dest);await mkdir(folder,{recursive:true});
for(const name of ['manifold.js','manifold.wasm'])await copyFile(new URL('../node_modules/manifold-3d/'+name,import.meta.url),new URL(name,folder));
await copyFile(new URL('../node_modules/three/examples/jsm/libs/meshopt_simplifier.module.js',import.meta.url),new URL('meshopt_simplifier.mjs',folder));
const three=new URL('../node_modules/three/',import.meta.url), render=new URL('render/',folder);
for(const path of ['build/','examples/jsm/loaders/','examples/jsm/utils/','examples/jsm/environments/'])await mkdir(new URL(path,render),{recursive:true});
for(const path of ['build/three.module.js','build/three.core.js','examples/jsm/loaders/GLTFLoader.js','examples/jsm/utils/BufferGeometryUtils.js','examples/jsm/utils/SkeletonUtils.js','examples/jsm/environments/RoomEnvironment.js'])
 await copyFile(new URL(path,three),new URL(path,render));
const xa=new URL('xatlas/',folder);await mkdir(xa,{recursive:true});
for(const f of ['index.mjs','xatlas.wasm'])await copyFile(new URL('../node_modules/xatlas-wasm/dist/'+f,import.meta.url),new URL(f,xa));
