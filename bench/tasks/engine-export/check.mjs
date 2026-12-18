import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {buildFile,check,list,exists,glbTriangles,glbNodes,glbTrianglesByRoot,boundsOf,silhouette,iou} from '../../lib.mjs';
// Godot's scene importer turns these name endings into collision only (the mesh is not kept).
const COLONLY=/[-_$](colonly|convcolonly)\d*$/i,GODOT_SUFFIX=/[-_$](col|convcol|colonly|convcolonly|rigid|vehicle|wheel|navmesh|occ|occonly|noimp)\d*$/i;
const NEAR=8,FAR=20,FAR_BUDGET=120,MIN_IOU=0.85;
/** Godot's `_subresources` value: a JSON-compatible dictionary of per-node import options. */
function importSettings(text){
 const at=text.indexOf('_subresources=');if(at<0)return {nodes:{},text};
 let depth=0,end=-1;const s=text.indexOf('{',at);
 for(let i=s;i<text.length;i++){if(text[i]==='{')depth++;else if(text[i]==='}'&&--depth===0){end=i+1;break;}}
 return {nodes:JSON.parse(text.slice(s,end)).nodes??{},text};
}
export async function grade(dir,start){
 const out=join(dir,'out/godot'),files=await list(out),glbs=files.filter(f=>f.toLowerCase().endsWith('.glb')&&files.includes(f+'.import'));
 if(glbs.length!==1)return [check('files',false,'out/godot holds '+glbs.length+' .glb files with a .import next to them; expected one')];
 let bytes,imp;
 try{bytes=await readFile(join(out,glbs[0]));imp=importSettings(await readFile(join(out,glbs[0]+'.import'),'utf8'));}
 catch(e){return [check('files',false,e.message)];}
 const script=imp.text.match(/^import_script\/path="([^"]*)"/m)?.[1];
 const scriptOk=!script||script.startsWith('res://')||await exists(join(out,script));
 const nodes=glbNodes(bytes),byRoot=glbTrianglesByRoot(bytes).groups;
 const meshNodes=nodes.filter(n=>n.mesh!==undefined),colliders=meshNodes.filter(n=>COLONLY.test(n.name??'')),visible=meshNodes.filter(n=>!GODOT_SUFFIX.test(n.name??''));
 const visibleCollision=meshNodes.filter(n=>GODOT_SUFFIX.test(n.name??'')&&!COLONLY.test(n.name??'')).map(n=>n.name);
 const colliderNames=new Set(colliders.map(n=>n.name));
 // Levels: top-level nodes with visible triangles, most detailed first.
 const levels=[...byRoot].map(([root,tris])=>({root,tris:tris.filter(t=>!GODOT_SUFFIX.test(t.node))})).filter(l=>l.tris.length).sort((a,b)=>b.tris.length-a.tris.length);
 const base=glbTriangles((await buildFile(join(start,'barrel.json'))).asset.glb).tris,bb=boundsOf(base);
 const full=levels[0]?.tris??[],fb=full.length?boundsOf(full):undefined;
 const fullSame=full.length===base.length&&fb&&[0,1,2].every(k=>Math.abs(fb.min[k]-bb.min[k])<0.001&&Math.abs(fb.max[k]-bb.max[k])<0.001);
 // Collision coverage: every body vertex (inside the belly radius, below the lid top) inside the box.
 const col=colliders.length===1?boundsOf(glbTrianglesByRoot(bytes).groups.get(colliders[0].root).filter(t=>t.node===colliders[0].name)):undefined;
 const body=base.flatMap(t=>t.v).filter(v=>Math.hypot(v[0],v[2])<=0.38&&v[1]<=0.97);
 const inside=col?body.filter(v=>v.every((x,k)=>x>=col.min[k]-0.01&&x<=col.max[k]+0.01)).length:0;
 const tooBig=col&&[0,1,2].some(k=>col.size[k]>bb.size[k]*1.1+1e-6),below=col&&col.min[1]<-0.01;
 const colOk=colliders.length===1&&!visibleCollision.length&&inside/body.length>=0.99&&!tooBig&&!below;
 // Visibility ranges as Godot applies them: visible when begin <= d and (end == 0 or d < end); no entry means always visible.
 const range=n=>{const o=imp.nodes['PATH:'+n.path]??{};return [o['mesh_instance/visibility_range_begin']??0,o['mesh_instance/visibility_range_end']??0];};
 const rootOf=new Map(visible.map(n=>[n.path,n.root])),want=d=>d<NEAR?0:d<FAR?1:2,problems=[];
 for(const d of [0.5,4,NEAR-0.05,NEAR+0.05,14,FAR-0.05,FAR+0.05,60,400]){
  const shown=visible.filter(n=>{const [b,e]=range(n);return d>=b&&(e===0||d<e);}),roots=new Set(shown.map(n=>rootOf.get(n.path)));
  const lvl=levels[want(d)];
  if(roots.size!==1||!lvl||[...roots][0]!==lvl.root||shown.length!==visible.filter(n=>n.root===lvl.root).length)
   problems.push(d+' m shows '+(roots.size?[...roots].map(r=>'level of root node '+nodes.find(n=>n.index===r)?.name).join(' + '):'nothing'));
 }
 const far=levels[2]?.tris??[];
 let worst=0,at;
 if(far.length){
  const R=Math.max(...bb.size)/2+0.05,cy=(bb.min[1]+bb.max[1])/2,frame=[(bb.min[0]+bb.max[0])/2-R,cy-R,(bb.min[0]+bb.max[0])/2+R,cy+R];
  const views=[0,45,90,135,180,225,270,315],s=views.map(v=>iou(silhouette(full,'z',frame,48,v),silhouette(far,'z',frame,48,v)));
  worst=Math.min(...s);at=views[s.indexOf(worst)];
 }
 return [
  check('files',scriptOk,scriptOk?undefined:'the .import names a script that is not in out/godot: '+script),
  check('collision',colOk,colliders.length!==1?colliders.length+' collision-only nodes'+(visibleCollision.length?'; collision that keeps a visible mesh: '+visibleCollision.join(', '):''):
   'box '+col.min.map(v=>v.toFixed(3))+' to '+col.max.map(v=>v.toFixed(3))+'; encloses '+inside+' of '+body.length+' body vertices'+(tooBig?'; more than 10% larger than the barrel':'')+(below?'; reaches below the floor':'')+(visibleCollision.length?'; visible collision: '+visibleCollision.join(', '):'')),
  check('full-level-unchanged',fullSame,'full level '+full.length+' triangles, recipe '+base.length),
  check('three-levels',levels.length===3&&levels[0].tris.length>levels[1].tris.length&&levels[1].tris.length>levels[2].tris.length,levels.map(l=>l.tris.length).join(' > ')+' triangles'),
  check('visibility-ranges',!problems.length&&levels.length===3,problems.length?problems.slice(0,4).join('; '):undefined),
  check('far-budget',far.length>0&&far.length<=FAR_BUDGET,far.length+' triangles'),
  check('far-silhouette',far.length>0&&worst>=MIN_IOU,'worst overlap '+worst.toFixed(3)+' at '+at+' degrees'),
 ];
}
