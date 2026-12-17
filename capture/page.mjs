import * as THREE from 'three';
import {createMasks} from './mask.mjs';
import {GLTFLoader} from 'three-render/examples/jsm/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three-render/examples/jsm/environments/RoomEnvironment.js';

const result=(value)=>{document.body.replaceChildren();const p=document.createElement('pre');p.id='meshmint-result';p.textContent=JSON.stringify(value);document.body.append(p);};
const vec=a=>new THREE.Vector3(...a);
const input=document.getElementById('meshmint-input'),data=JSON.parse(input.textContent);
input.remove(); // Do not echo embedded GLB bytes into Chromium's dump-DOM stdout.
const {shot}=data;
const onPng=c=>c.toDataURL('image/png').split(',')[1];
const buf=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer;

async function run(){
 const renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
 const limits=renderer.getContext(),viewport=limits.getParameter(limits.MAX_VIEWPORT_DIMS);
 const maxSide=Math.min(limits.getParameter(limits.MAX_RENDERBUFFER_SIZE),limits.getParameter(limits.MAX_TEXTURE_SIZE));
 if(shot.width>Math.min(maxSide,viewport[0])||shot.height>Math.min(maxSide,viewport[1])){
  renderer.dispose();throw new Error('This WebGL2 device cannot render '+shot.width+'×'+shot.height+'. Device limit: '+Math.min(maxSide,viewport[0])+'×'+Math.min(maxSide,viewport[1])+'. Reduce the frame or run on another renderer.');
 }
 renderer.setPixelRatio(1);renderer.setSize(shot.width,shot.height,false);
 renderer.shadowMap.enabled=shot.shadows;renderer.shadowMap.type=THREE.PCFShadowMap;
 renderer.outputColorSpace=THREE.SRGBColorSpace;
 renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=shot.exposure;
 const canvas=document.createElement('canvas');canvas.width=shot.width;canvas.height=shot.height;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 const sc=new THREE.Scene(), env=shot.lighting==='pbr'?new RoomEnvironment():undefined, pmrem=env?new THREE.PMREMGenerator(renderer):undefined;
 const room=env?pmrem.fromScene(env,.04):undefined;if(room){sc.environment=room.texture;sc.environmentIntensity=shot.environment;}
 const key=new THREE.DirectionalLight(shot.keyColor,shot.keyIntensity);
 key.position.copy(vec(shot.keyAt));sc.add(key);
 const loader=new GLTFLoader();
 const assets=await Promise.all(data.assets.map(s=>loader.parseAsync(buf(s),'')));
 const objects=assets.map(a=>a.scene),mixers=objects.map(obj=>new THREE.AnimationMixer(obj));
 // Resolve once by source glTF index; toggling a group hides its descendants
 // without affecting animation, skinning, or the exported glTF asset.
 const byIndex=assets.map(asset=>{
  const out=new Map();
  asset.scene.traverse(node=>{
   const index=asset.parser.associations.get(node)?.nodes;
   if(index!==undefined)out.set(index,node);
  });
  return out;
 });
 const changed=objects.map(()=>[]);
 function seek(v){
  for(const [i,m] of mixers.entries()){
   for(const [node,visible] of changed[i])node.visible=visible;
   changed[i].length=0;
   m.stopAllAction();m.setTime(0);
   if(!v.pose)continue;
   const clip=assets[i].animations.find(c=>c.name===v.pose.clip);
   if(!clip||v.pose.time>clip.duration+1e-5)throw Error('View '+v.id+': missing clip or time outside its duration: '+v.pose.clip+' ('+v.pose.time+'s)');
   const a=m.clipAction(clip);a.reset();a.setLoop(THREE.LoopOnce,1);a.clampWhenFinished=true;a.play();
   m.setTime(Math.min(v.pose.time,clip.duration));objects[i].updateMatrixWorld(true);
   for(const index of v.pose.hiddenNodes??[]){
    const node=byIndex[i].get(index);
    if(!node)throw Error('View '+v.id+': missing hidden node index '+index+' in the default scene.');
    changed[i].push([node,node.visible]);node.visible=false;
   }
  }
 }
 const flatMaterials=new Map();
 function unlit(original){
  if(flatMaterials.has(original))return flatMaterials.get(original);
  const mat=new THREE.MeshBasicMaterial({color:original.color,map:original.map,alphaMap:original.alphaMap,
   alphaTest:original.alphaTest,opacity:original.opacity,transparent:original.transparent,side:original.side,
   vertexColors:original.vertexColors,depthWrite:original.depthWrite,toneMapped:false});
  flatMaterials.set(original,mat);return mat;
 }
 function normal(original){
  if(flatMaterials.has(original))return flatMaterials.get(original);
  if(original.alphaTest>0||original.transparent||original.opacity<.9999)throw Error('Normal capture supports opaque materials only. Capture the opaque surface separately.');
  const mat=new THREE.MeshNormalMaterial({side:original.side,flatShading:original.flatShading??false,toneMapped:false});
  flatMaterials.set(original,mat);return mat;
 }
 for(const obj of objects){
  const lights=[];obj.traverse(n=>{if(n.isLight&&!shot.assetLights)lights.push(n);if(n.isSkinnedMesh)n.frustumCulled=false;
   if(n.isMesh&&shot.lighting!=='pbr'){
    const make=shot.lighting==='normal'?normal:unlit;n.material=Array.isArray(n.material)?n.material.map(make):make(n.material);
   }
  });for(const n of lights)n.removeFromParent();
 }
 const a=new THREE.Box3().setFromObject(objects[0],true), center=a.getCenter(new THREE.Vector3());
 const size=a.getSize(new THREE.Vector3()),radius=Math.max(.001,size.length()/2);
 if(shot.shadows){
  key.target.position.copy(center);sc.add(key.target);
  key.position.copy(center).addScaledVector(vec(shot.keyAt).normalize(),radius*4);
  key.castShadow=true;key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-radius*1.8,right:radius*1.8,top:radius*1.8,bottom:-radius*1.8,near:radius*.1,far:radius*9});
  key.shadow.bias=-.0003;key.shadow.normalBias=radius*.007;
  for(const obj of objects)obj.traverse(n=>{if(n.isMesh){n.castShadow=true;n.receiveShadow=true;}});
 }
 const plane=new THREE.Mesh(new THREE.PlaneGeometry(radius*18,radius*18),new THREE.MeshStandardMaterial({color:shot.floorColor,roughness:.9,metalness:0}));
 plane.position.set(center.x,a.min.y-radius*.002,center.z);plane.rotation.x=-Math.PI/2;plane.receiveShadow=shot.shadows;sc.add(plane);
 function cameraFor(v){
  const target=v.target?vec(v.target):center;
  const pos=v.position?vec(v.position):target.clone().addScaledVector(vec(v.direction).normalize(),(radius/Math.sin(THREE.MathUtils.degToRad(v.fov/2)))*1.18*Math.max(1,shot.height/shot.width));
  const range=Math.max(radius*.01,pos.distanceTo(target)),near=v.near??Math.max(1e-5,range/1000),far=v.far??range+radius*32;
  const ratio=shot.width/shot.height,half=v.orthoHeight===undefined?undefined:v.orthoHeight/2;
  const camera=half===undefined?new THREE.PerspectiveCamera(v.fov,ratio,near,far):
   new THREE.OrthographicCamera(-half*ratio,half*ratio,half,-half,near,far);
  camera.position.copy(pos);if(Math.abs(pos.clone().sub(target).normalize().y)>.999)camera.up.set(0,0,-1);
  camera.lookAt(target);
  return {camera,framing:{position:pos.toArray(),target:target.toArray(),near,far,...(half===undefined?{fov:v.fov}:{orthoHeight:v.orthoHeight,pixelsPerMeter:shot.height/v.orthoHeight})}};
 }
 function render(obj,camera){
  sc.add(obj);sc.background=null;plane.visible=false;renderer.setClearColor(0,0);
  const shadows=renderer.shadowMap.enabled;renderer.shadowMap.enabled=false;
  renderer.render(sc,camera);
  const assetDrawCalls=renderer.info.render.calls,assetDrawTriangles=renderer.info.render.triangles;
  renderer.shadowMap.enabled=shadows;
  ctx.clearRect(0,0,shot.width,shot.height);ctx.drawImage(renderer.domElement,0,0);
  const mask=ctx.getImageData(0,0,shot.width,shot.height).data;
  if(shot.stage==='silhouette'){
   const flat=ctx.createImageData(shot.width,shot.height);
   for(let i=0;i<mask.length;i+=4){
    const a=mask[i+3]/255;
    flat.data.set([Math.round(25+a*216),Math.round(33+a*203),Math.round(33+a*184),255],i);
   }
   ctx.putImageData(flat,0,0);
  }else if(shot.stage!=='transparent'||shadows){
   sc.background=shot.stage==='transparent'?null:new THREE.Color(shot.background);plane.visible=shot.stage==='grounded';
   renderer.render(sc,camera);
   ctx.clearRect(0,0,shot.width,shot.height);ctx.drawImage(renderer.domElement,0,0);
  }
  const pixels=ctx.getImageData(0,0,shot.width,shot.height).data, png=onPng(ctx.canvas);
  sc.remove(obj);
  let foreground=0,edge=0;const sides={left:0,right:0,top:0,bottom:0};
  for(let i=3;i<mask.length;i+=4)if(mask[i]>16){
   foreground++;
   const p=(i-3)/4,x=p%shot.width,y=Math.floor(p/shot.width);
   if(x===0)sides.left++;
   if(x===shot.width-1)sides.right++;
   if(y===0)sides.top++;
   if(y===shot.height-1)sides.bottom++;
   if(x===0||x===shot.width-1||y===0||y===shot.height-1)edge++;
  }
  return {pixels,mask,png,foreground,edge,sides,assetDrawCalls,assetDrawTriangles};
 }
 function contrast(a,b){
  const im=ctx.createImageData(shot.width,shot.height);
  let changed=0,union=0,intersection=0,difference=0;
  for(let i=0;i<a.pixels.length;i+=4){
   const pa=a.mask[i+3]>16,pb=b.mask[i+3]>16;
   if(pa||pb)union++;if(pa&&pb)intersection++;
   const d=Math.max(Math.abs(a.pixels[i]-b.pixels[i]),Math.abs(a.pixels[i+1]-b.pixels[i+1]),Math.abs(a.pixels[i+2]-b.pixels[i+2]),Math.abs(a.pixels[i+3]-b.pixels[i+3]));
   if(pa||pb){if(d>shot.pixelThreshold)changed++;difference+=d;}
   im.data[i]=Math.min(255,13+3*d);im.data[i+1]=Math.min(255,20+d);im.data[i+2]=Math.max(0,35-d);im.data[i+3]=255;
  }
  ctx.putImageData(im,0,0);
  return {png:onPng(ctx.canvas),changedPercent:union?100*changed/union:100,avgChannelDelta:union?difference/union:null,silhouetteIoU:union?intersection/union:0};
 }
 const maskRenderer=shot.masks?.length?createMasks(renderer,shot.width,shot.height):null;
 function partMasks(v,camera,i){
  if(!maskRenderer)return [];
  const asset=assets[i],nodes=asset.parser.json.nodes??[];
  plane.visible=false;
  return shot.masks.map(({id,mode,nodes:selectors})=>{
   const indices=selectors.map(q=>{
    if(Number.isInteger(q)){if(byIndex[i].has(q))return q;throw Error('View '+v.id+': mask '+id+' has unavailable node '+q+'.');}
    const hits=nodes.flatMap((n,j)=>n.name===q&&byIndex[i].has(j)?[j]:[]);
    if(hits.length!==1)throw Error('View '+v.id+': mask '+id+' node "'+q+'" must resolve uniquely in the default scene; found '+hits.length+'.');
    return hits[0];
   });
   return {id,mode,asset:objects.length===1?'single':i?'revision':'base',nodes:indices,
    ...maskRenderer.bake(sc,objects[i],camera,indices.map(j=>byIndex[i].get(j)),mode==='isolated')};
  });
 }
 const views=[];
 for(const v of shot.views){
  seek(v);
  const {camera,framing}=cameraFor(v);const base=render(objects[0],camera);
  const metrics={id:v.id,framing,...(v.pose?{pose:v.pose}:{}),foreground:base.foreground,edgePixels:base.edge,edgeHits:base.sides,assetDrawCalls:base.assetDrawCalls,assetDrawTriangles:base.assetDrawTriangles};
  if(objects.length===1){views.push({...metrics,png:base.png,...(maskRenderer?{masks:partMasks(v,camera,0)}:{})});continue;}
  const next=render(objects[1],camera),diff=contrast(base,next);
  views.push({...metrics,revisionForeground:next.foreground,revisionEdgePixels:next.edge,revisionEdgeHits:next.sides,revisionDrawCalls:next.assetDrawCalls,revisionDrawTriangles:next.assetDrawTriangles,base:base.png,revision:next.png,diff:diff.png,
   ...(maskRenderer?{masks:[...partMasks(v,camera,0),...partMasks(v,camera,1)]}:{}),changedPercent:diff.changedPercent,avgChannelDelta:diff.avgChannelDelta,silhouetteIoU:diff.silhouetteIoU});
 }
 const gl=renderer.getContext(),info=gl.getExtension('WEBGL_debug_renderer_info');
 const graphics=info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
 result({ok:true,renderer:'Three.js '+THREE.REVISION+' / WebGL2',graphics,restBounds:{min:a.min.toArray(),max:a.max.toArray()},views});
 for(const mat of flatMaterials.values())mat.dispose();
 maskRenderer?.dispose();renderer.dispose();room?.dispose();pmrem?.dispose();env?.dispose();
}
run().catch(e=>result({ok:false,error:String(e?.stack??e)}));
