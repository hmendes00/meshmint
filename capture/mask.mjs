import * as THREE from 'three';

/** Render a registered selection with opaque coverage/alpha cutoff and normal depth occlusion. */
export function createMasks(renderer,width,height){
 const target=new THREE.WebGLRenderTarget(width,height,{depthBuffer:true,stencilBuffer:false});
 target.samples=Math.min(4,renderer.capabilities.maxSamples);
 const cache=new Map(),bytes=new Uint8Array(width*height*4);
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const ctx=canvas.getContext('2d'), image=ctx.createImageData(width,height);
 function material(source,selected){
  let pair=cache.get(source);if(!pair){pair=[];cache.set(source,pair);}
  const n=+selected;if(pair[n])return pair[n];
  const m=new THREE.MeshBasicMaterial({
   map:source.map,alphaMap:source.alphaMap,alphaTest:source.transparent?Math.max(.5,source.alphaTest):source.alphaTest,
   opacity:source.opacity,side:source.side,depthWrite:true,depthTest:true,
   polygonOffset:source.polygonOffset,polygonOffsetFactor:source.polygonOffsetFactor,polygonOffsetUnits:source.polygonOffsetUnits,
   transparent:false,blending:THREE.NoBlending,toneMapped:false
  });
  m.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',
   'outgoingLight = vec3('+ (selected?'1.0':'0.0') +');\n#include <opaque_fragment>');};
  m.customProgramCacheKey=()=>selected?'mask-white':'mask-black';
  pair[n]=m;return m;
 }
 function bake(scene,obj,camera,selection,isolated){
  const selected=new Set();for(const n of selection)n.traverse(o=>selected.add(o));
  const undo=[],oldTarget=renderer.getRenderTarget(),oldBackground=scene.background;
  const oldAlpha=renderer.getClearAlpha(),oldClear=renderer.getClearColor(new THREE.Color());
  const shadows=renderer.shadowMap.enabled;
  try{
   obj.traverse(o=>{
    if(!o.isMesh)return;
    const yes=selected.has(o);undo.push([o,o.material,o.layers.mask]);
    if(isolated&&!yes)o.layers.mask=0;
    else o.material=Array.isArray(o.material)?o.material.map(m=>material(m,yes)):material(o.material,yes);
   });
   scene.add(obj);scene.background=null;renderer.shadowMap.enabled=false;
   renderer.setRenderTarget(target);renderer.setClearColor(0,0);
   renderer.render(scene,camera);renderer.readRenderTargetPixels(target,0,0,width,height,bytes);
  }finally{
   scene.remove(obj);scene.background=oldBackground;renderer.shadowMap.enabled=shadows;
   renderer.setRenderTarget(oldTarget);renderer.setClearColor(oldClear,oldAlpha);
   for(const [o,m,l] of undo){o.material=m;o.layers.mask=l;}
  }
  let coverage=0,minX=width,minY=height,maxX=-1,maxY=-1;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const raw=bytes[((height-1-y)*width+x)*4],p=(y*width+x)*4;
   // Round fractional coverage conservatively: separately selected adjacent
   // MSAA samples must not make 128+128 overflow the regional ink budget.
   const a=raw===0||raw===255?raw:raw-1;
   image.data[p]=image.data[p+1]=image.data[p+2]=a?255:0;image.data[p+3]=a;
   if(a){coverage+=a;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
  }
  ctx.putImageData(image,0,0);
  return {png:canvas.toDataURL('image/png').split(',')[1],coveredEquivalentPixels:coverage/255,
   bounds:maxX<0?null:[minX,minY,maxX-minX+1,maxY-minY+1]};
 }
 return {bake,dispose(){target.dispose();for(const pair of cache.values())for(const m of pair)m?.dispose();}};
}
