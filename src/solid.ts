import type {Manifold} from 'manifold-3d';
import type {BooleanOp,V3} from './types.js';
import type {Triangle} from './geometry.js';
export type SolidKernel = (op:BooleanOp,meshes:readonly Triangle[][])=>Triangle[];
let loading:Promise<SolidKernel>|undefined;

/** Load the optional bundled Manifold WASM once per process. */
export function initSolidKernel():Promise<SolidKernel>{
 if(loading)return loading;
 loading=(async()=>{
  const url=new URL('./vendor/manifold.js',import.meta.url).href;
  const vendor=await import(url) as typeof import('manifold-3d');
  const module=await vendor.default();module.setup();
  return (op:BooleanOp,solids:readonly Triangle[][]):Triangle[]=>{
   const M=module.Manifold,owned:Manifold[]=[];
   try{
    for(let i=0;i<solids.length;i++){
     const pos:number[]=[],idx:number[]=[],map=new Map<string,number>();
     for(const face of solids[i])for(const v of face){
      const key=v.map(n=>Math.round(n*1e8)).join(',');
      let n=map.get(key);if(n===undefined){n=map.size;map.set(key,n);pos.push(...v)}idx.push(n);
     }
     const m=new M(new module.Mesh64({numProp:3,vertProperties:new Float64Array(pos),triVerts:new Uint32Array(idx)}));owned.push(m);
     if(m.status()!=='NoError'||m.isEmpty())throw new Error('Operand '+i+' is not a closed solid: '+m.status()+'.');
    }
    const result=op==='union'?M.union(owned):op==='subtract'?M.difference(owned):M.intersection(owned);owned.push(result);
    const status=result.status();if(status!=='NoError')throw new Error('Solid operation failed: '+status+'.');
    if(result.isEmpty())throw new Error('The result is empty. Check operand positions and operation.');
    const mesh=result.getMesh64(),faces:Triangle[]=[];
    if(mesh.triVerts.length/3>200000)throw new Error('Solid result exceeds 200,000 triangles.');
    const v=(i:number):V3=>[mesh.vertProperties[i*mesh.numProp],mesh.vertProperties[i*mesh.numProp+1],mesh.vertProperties[i*mesh.numProp+2]];
    for(let i=0;i<mesh.triVerts.length;i+=3)faces.push([v(mesh.triVerts[i]),v(mesh.triVerts[i+1]),v(mesh.triVerts[i+2])]);
    return faces;
   }finally{for(const m of owned.reverse())m.delete()}
  };
 })().catch(e=>{loading=undefined;throw e});
 return loading;
}
