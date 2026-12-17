import { inkSprite, inkBitmapLimits } from './ink-sprite.js';
import type { InkSpriteOptions } from './ink-sprite.js';
import type { PaintBitmap } from './paint.js';
import type { FaceSurface, Material, NodeRecipe, Recipe } from './types.js';

export type CharacterMaterialStyle = {
  /** Authored mesh part ID or group/part path, not a generated instance ID. */
  part: string;
  /** Target a definition here only if every use should inherit the change. */
  component?: string;
  /** Replace the base color of every material used by this part. */
  color?: string;
  /** Multiply RGB channel values in sRGB space after an optional color override. */
  value?: number;
};

const hex=/^#[0-9a-f]{6}$/i;
const fail=(message:string):never=>{throw new RangeError('Character art: '+message)};
const bounded=(x:number,min:number,max:number,label:string)=>{
  if (!Number.isFinite(x)||x<min||x>max) fail(label+' must be within '+min+'–'+max+'.');
  return x;
};

/** Edit only a part's material bindings. Geometry, UVs, rigs, animation and shared source colors are kept. */
export function styleCharacterMaterials(recipe:Recipe,styles:readonly CharacterMaterialStyle[]):Recipe {
  if(!Array.isArray(styles)||styles.length>256||styles.some(v=>!v||typeof v!=='object'||Array.isArray(v)))fail('Use an array of at most 256 style objects.');
  const palette={...recipe.palette};
  const known=new Map(Object.entries(palette).map(([id,m])=>[JSON.stringify(m),id]));
  const seen=new Set<string>();
  let parts=recipe.parts, components=recipe.components;
  for(const {part,component,color,value} of styles){
    if(typeof part!=='string'||!part.length||component!==undefined&&(typeof component!=='string'||!component.length))fail('Provide an authored part ID and optional component ID.');
    const label=component?component+'/'+part:part;
    const scoped=part.includes('/');
    if(color===undefined&&value===undefined) fail(label+': set color or value.');
    if(color!==undefined&&!hex.test(color)) fail(label+': use a six-digit hex color.');
    const ratio=bounded(value??1,0,4,label+' value');
    const roots=component===undefined?parts:components&&Object.hasOwn(components,component)?components[component]:undefined;
    if(!roots) return fail('Unknown component '+component+'.');
    let hits=0;
    const finish=(key:string):string=>{
      if(!Object.hasOwn(palette,key)) fail(label+': unknown palette key '+key+'.');
      const old=palette[key], source=color??(typeof old==='string'?old:old.color);
      if(!hex.test(source)) fail(label+': material '+key+' needs a six-digit hex color.');
      const next='#'+[1,3,5].map(i=>Math.round(Math.min(255,parseInt(source.slice(i,i+2),16)*ratio)).toString(16).padStart(2,'0')).join('');
      if(next.toLowerCase()===(typeof old==='string'?old:old.color).toLowerCase()) return key;
      const material:Material=typeof old==='string'?next:{...old,color:next};
      const signature=JSON.stringify(material),existing=known.get(signature);
      if(existing!==undefined) return existing;
      if(Object.keys(palette).length>=64) fail(label+': styling exceeds the 64-color palette limit. Reuse an existing finish or free an unused entry.');
      let i=0,id:string;
      do { id='characterFinish'+(++i); } while(Object.hasOwn(palette,id));
      palette[id]=material;
      known.set(signature,id);
      return id;
    };
    const walk=(nodes:readonly NodeRecipe[],parent=''):NodeRecipe[]=>nodes.map(n=>{
      const path=parent+n.id;
      if(scoped?path===part:n.id===part){
        const canonical=JSON.stringify([component,path]);
        if(seen.has(canonical))fail('Repeated part '+label+'. Combine its styles.');
        seen.add(canonical);
        if(!('material' in n)) return fail(label+' is not a mesh part.');
        hits++;
        const material=finish(n.material);
        const surfaces=n.surfaces&&Object.fromEntries(Object.entries(n.surfaces).map(([face,s]):[string,FaceSurface]=>[
          face,typeof s==='string'?finish(s):s.material===undefined?s:{...s,material:finish(s.material)},
        ]));
        return {...n,material,...(surfaces===undefined?{}:{surfaces})};
      }
      if(!('parts' in n)) return n;
      const children=walk(n.parts,path+'/');
      return children.every((child,i)=>child===n.parts[i])?n:{...n,parts:children};
    });
    const out=walk(roots);
    if(hits!==1) fail(label+': expected exactly one authored mesh part; found '+hits+'.');
    if(component===undefined) parts=out; else components={...components,[component]:out};
  }
  return styles.length?{...recipe,palette,parts,...(components===undefined?{}:{components})}:recipe;
}

export type CharacterInkRegion = {
  id:string;
  /** Registered visible selection. Alpha is per-pixel mix coverage, independent of sprite alpha. RGB is ignored. */
  mask:PaintBitmap;
  ink:InkSpriteOptions;
  strength?:number;
};

/** Apply mutually exclusive visible part finishes. Keep the original alpha and every unselected pixel.
 * Subpixel coverage can be shared across masks, but its sum must never exceed 255.
 * Edge ink follows the whole sprite silhouette, not the mask boundary.
 */
export function inkCharacterRegions(bitmap:PaintBitmap,regions:readonly CharacterInkRegion[]):PaintBitmap {
  const {width,height,rgba}=bitmap;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||width>inkBitmapLimits.side||
     height>inkBitmapLimits.side||width*height>inkBitmapLimits.pixels||
     !(rgba instanceof Uint8Array)||rgba.length!==4*width*height) fail('Invalid source bitmap.');
  if(!Array.isArray(regions)||regions.some(r=>!r||!r.mask||!r.ink))fail('Use an array of mask and ink settings.');
  if(regions.length>16) fail('Use at most 16 ink regions per frame.');
  const ids=new Set<string>(), coverage=new Uint16Array(width*height);
  for(const {id,mask,strength} of regions){
    if(!id||ids.has(id)) fail('Use a unique nonempty region ID: '+id+'.'); ids.add(id);
    bounded(strength??1,0,1,id+' strength');
    if(mask.width!==width||mask.height!==height||!(mask.rgba instanceof Uint8Array)||mask.rgba.length!==rgba.length)
      fail(id+': mask dimensions must match source '+width+'×'+height+'.');
    for(let p=0;p<coverage.length;p++){
      const a=mask.rgba[p*4+3];
      if(a&&rgba[p*4+3]&&(coverage[p]+=a)>255)
        fail(id+': visible masks overlap above 255 coverage at '+(p%width)+','+Math.floor(p/width)+'.');
    }
  }
  // Fixed-point weights make accumulation independent of region order and halve buffer memory.
  const scale=16384, offsets=new Int32Array(width*height*3);
  for(const {mask,ink,strength=1} of regions){
    const toned=inkSprite(bitmap,ink), fixedStrength=Math.round(strength*scale);
    for(let p=0;p<coverage.length;p++){
      const offset=p*4,weight=mask.rgba[offset+3]*fixedStrength;
      if(weight&&rgba[offset+3]) for(let c=0;c<3;c++) offsets[p*3+c]+=(toned.rgba[offset+c]-rgba[offset+c])*weight;
    }
  }
  const out=Uint8Array.from(rgba);
  for(let p=0;p<coverage.length;p++) if(coverage[p]) for(let c=0;c<3;c++)
    out[p*4+c]=Math.round(Math.max(0,Math.min(255,rgba[p*4+c]+offsets[p*3+c]/(255*scale))));
  return {width,height,rgba:out};
}
