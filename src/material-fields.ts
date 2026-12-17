import type {Material, Part, V3} from './types.js';

export type MaterialField = {
  /** Ellipsoid in the same authoring space as the input parts. */
  at: V3;
  radii: V3;
  tint: string;
  strength: number;
  /** Only parts using these source swatches can be recolored. */
  materials: readonly string[];
};

const rgb=(s:string)=>{
  if(!/^#[0-9a-f]{6}$/i.test(s))throw new Error('Material field colors must be #RRGGBB.');
  return [1,3,5].map(i=>parseInt(s.slice(i,i+2),16)/255);
};
const linear=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const encode=(v:number)=>Math.round(255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055)).toString(16).padStart(2,'0');
const vec=(v:V3)=>v.length===3&&v.every(Number.isFinite);
const sample=(p:Part):V3=>p.at??(p.shape==='tube'&&p.path.length
  ?[0,1,2].map(i=>p.path.reduce((a,q)=>a+q[i],0)/p.path.length) as unknown as V3
  :[0,0,0]);

/** Art-direct local material variation without new topology or textures.
 *  Each flat part uses the strongest applicable field; peak weight is discretized
 *  so many pieces can reuse each swatch. Does not change glTF lights or surface
 *  overrides. Apply to flat parts already in a common space, before instancing.
 */
export function materialFields<P extends Part>(
  parts:readonly P[], source:Readonly<Record<string,Material>>, fields:readonly MaterialField[],
  {steps=3,maxSwatches=64}:{steps?:number;maxSwatches?:number}={}
){
  if(!Number.isInteger(maxSwatches)||maxSwatches<1||maxSwatches>64||Object.keys(source).length>maxSwatches)
    throw new Error('Material field swatch budget must fit the 1–64 palette limit.');
  if(!Number.isInteger(steps)||steps<1||steps>16)throw new Error('Material field steps must be an integer from 1 to 16.');
  const palette:Record<string,Material>={...source}, keys=new Map<string,string>();
  const prepared=fields.map(f=>{
    if(!vec(f.at)||!vec(f.radii)||f.radii.some(x=>x<=0)||!Number.isFinite(f.strength)||f.strength<0||f.strength>1)
      throw new Error('Material fields need finite centers, positive radii and strength in [0,1].');
    for(const m of f.materials)if(!Object.hasOwn(source,m))throw new Error('Unknown material field swatch: '+m);
    return {...f,mask:new Set(f.materials),color:rgb(f.tint).map(linear)};
  });
  const revised=parts.map(p=>{
    const q=sample(p);
    if(!vec(q))return p;
    let w=0,which=-1;
    for(let i=0;i<prepared.length;i++){
      const f=prepared[i];
      if(!f.mask.has(p.material))continue;
      const t=Math.max(0,1-Math.hypot(...q.map((v,j)=>(v-f.at[j])/f.radii[j])));
      const weight=t*t*(3-2*t)*f.strength;
      if(weight>w){w=weight;which=i;}
    }
    if(which<0)return p;
    const f=prepared[which], original=source[p.material], bucket=Math.round(w/f.strength*steps);
    if(!bucket)return p;
    const k=JSON.stringify([p.material,which,bucket]);
    let name=keys.get(k);
    if(name===undefined){
      if(Object.keys(palette).length>=maxSwatches)
        throw new Error('Material fields exceed swatch budget; lower steps or restrict the included materials.');
      const style=typeof original==='string'?{color:original}:original;
      const weight=bucket/steps*f.strength;
      const color='#'+rgb(style.color).map((v,i)=>encode(linear(v)*(1-weight)+f.color[i]*weight)).join('');
      name='field-'+keys.size;
      while(Object.hasOwn(palette,name))name+='-';
      palette[name]={...style,color};
      keys.set(k,name);
    }
    return {...p,material:name};
  });
  return {parts:revised,palette,generatedSwatches:keys.size};
}
