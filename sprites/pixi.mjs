import {validateSpriteManifest} from './player.mjs';

const need=(ok,message)=>{if(!ok)throw new TypeError('MeshMint Pixi: '+message);};

/** Prebuild PixiJS 8 texture views from borrowed TextureSources (resolution 1). */
export function createPixiSpriteAtlas({Texture,Rectangle},input,sources){
 const manifest=validateSpriteManifest(input),all=Object.entries(manifest.clips);
 need(typeof Texture==='function'&&typeof Rectangle==='function','pass PixiJS Texture and Rectangle constructors.');
 for(const [id,c] of all){
  const s=sources&&Object.hasOwn(sources,id)?sources[id]:undefined;
  need(s&&!s.destroyed&&s.resolution===1&&s.width===c.sheetSize[0]&&s.height===c.sheetSize[1],
   'source for '+id+' must be alive, resolution 1, and match '+c.sheetSize.join(' × ')+'.');
 }
 const [w,h]=manifest.frameSize,anchor=Object.freeze({x:manifest.pivot[0]/w,y:manifest.pivot[1]/h});
 const views=new Map(),owned=[];
 let disposed=false;
 try{
  for(const [id,c] of all){
   const frames=new Map(),list=[];
   for(const f of c.frames){
    const rect=new Rectangle(...f.rect),orig=new Rectangle(0,0,w,h);
    const trim=f.offset?new Rectangle(f.offset[0],f.offset[1],f.rect[2],f.rect[3]):undefined;
    const texture=new Texture({source:sources[id],frame:rect,orig,trim,defaultAnchor:anchor});
    owned.push(texture);list.push(texture);frames.set(f,texture);
   }
   views.set(id,{list,frames});
  }
 }catch(error){
  for(const t of owned)t.destroy(false);
  throw error;
 }
 const check=()=>need(!disposed,'atlas views have been destroyed.');
 return {
  anchor,
  textureAt(id,index=0){
   check();
   const c=views.get(id);
   need(c&&Number.isInteger(index)&&index>=0&&index<c.list.length,'unknown frame '+id+'/'+index+'.');
   return c.list[index];
  },
  bind(sprite){
   check();
   sprite.anchor.set(anchor.x,anchor.y);
   return step=>{
    check();
    const texture=views.get(step.clip)?.frames.get(step.frame);
    need(texture,'sample the same manifest instance used to create the Pixi atlas.');
    if(sprite.texture!==texture)sprite.texture=texture;
    return texture;
   };
  },
  destroy(){
   if(disposed)return;
   disposed=true;
   // View ownership is local; source ownership stays with the game's loader.
   for(const t of owned)t.destroy(false);
   views.clear();owned.length=0;
  },
 };
}
