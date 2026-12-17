import {mkdir,writeFile} from 'node:fs/promises';
import {build,views} from '../dist/index.js';
import {recipes} from './recipes.mjs';
for(const [key,recipe] of Object.entries(recipes)){
 const dir=new URL('./output/'+key+'/',import.meta.url);
 await mkdir(dir,{recursive:true});
 const a=build(recipe,{strict:true});
 await Promise.all([
  writeFile(new URL('model.glb',dir),a.glb),
  writeFile(new URL('recipe.json',dir),JSON.stringify(recipe,null,2)+'\n'),
  writeFile(new URL('report.json',dir),JSON.stringify(a.report,null,2)+'\n'),
  ...views.map(v=>writeFile(new URL(v+'.svg',dir),a.preview(v))),
 ]);
 console.log(key, a.report.triangles, 'triangles,', a.report.bytes, 'B GLB');
}
