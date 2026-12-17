import {RecipeError} from './compile.js';

type Accessor={bufferView:number;byteOffset?:number;count:number;type:string;componentType:number;normalized?:boolean;min?:number[];max?:number[]};
type Primitive={mode?:number;indices?:number;material?:number;attributes:Record<string,number>};
type Part={name:string;children?:number[];mesh?:number;translation?:number[];rotation?:number[];scale?:number[];extras?:unknown};
type Export={nodes:Part[];scenes:{nodes:number[]}[];scene:number;meshes:{primitives:Primitive[]}[];materials:unknown[];accessors:Accessor[];
 bufferViews:{buffer:number;byteOffset?:number;byteLength:number;byteStride?:number}[];textures?:unknown[];animations?:unknown[];skins?:unknown[];extensions?:unknown};
type Leaf={layout:string;bytes:Uint8Array[]};
type NodeRow={layout:string;leaves:Leaf[];mesh:boolean};
const fail=(path:string,message:string):never=>{throw new RecipeError([{code:'FORM_REVISION',path,message,severity:'error'}]);};
type JsonObject=Record<string,unknown>;
const object=(v:unknown):v is JsonObject=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const text=(v:unknown)=>JSON.stringify(canonical(v));

function exportedParts(bytes:Uint8Array){
 const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
 // Only called on freshly compiled MeshMint exports, not on arbitrary GLBs.
 const jsonLength=dv.getUint32(12,true), binStart=jsonLength+28;
 const g:Export=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+jsonLength)));
 if(g.textures?.length||g.animations?.length||g.skins?.length||g.extensions)return fail('$.forms','Named revision locks currently cover static, untextured forms with no authored lights.');
 const read=(i:number)=>{
  const a=g.accessors[i], v=g.bufferViews[a.bufferView], start=(v.byteOffset??0)+binStart;
  if(v.buffer!==0||v.byteStride!==undefined)return fail('$.forms','Unexpected vertex storage in the form export.');
  const {bufferView:_,...layout}=a;
  return {layout,bytes:bytes.subarray(start,start+v.byteLength)};
 };
 const nodes=new Map<string,NodeRow>(), hierarchy:string[]=[];
 const visit=(i:number,parent:string)=>{
  const {name,children,mesh,...frame}=g.nodes[i];
  if(!name||nodes.has(name))return fail('$.forms','Export names must be unique for named revisions: '+name);
  const leaves:Leaf[]=[];
  for(const p of mesh===undefined?[]:g.meshes[mesh].primitives){
   const entries=Object.entries(p.attributes).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,a])=>[k,read(a)] as const);
   const index=p.indices===undefined?undefined:read(p.indices);
   leaves.push({layout:text({mode:p.mode??4,material:p.material===undefined?null:g.materials[p.material],attributes:entries.map(([k,v])=>[k,v.layout]),indices:index?.layout}),bytes:[...entries.map(([,v])=>v.bytes),...(index?[index.bytes]:[])]});
  }
  hierarchy.push(name);
  const layout=text([parent,frame]);
  nodes.set(name,{layout,leaves,mesh:mesh!==undefined});
  for(const child of children??[])visit(child,name);
 };
 for(const i of g.scenes[g.scene].nodes)visit(i,'');
 return {nodes,hierarchy};
}

const sameBytes=(a:Uint8Array,b:Uint8Array)=>a.byteLength===b.byteLength&&a.every((v,i)=>v===b[i]);
const sameMesh=(a:NodeRow,b:NodeRow)=>a.mesh===b.mesh&&a.leaves.length===b.leaves.length&&a.leaves.every((p,i)=>{
 const q=b.leaves[i];
 return p.layout===q.layout&&p.bytes.length===q.bytes.length&&p.bytes.every((field,j)=>sameBytes(field,q.bytes[j]));
});

/** Verify an edit on exports freshly built by the stock form compiler. */
export function checkFormRevision(before:Uint8Array,next:Uint8Array,contract:unknown){
 if(!object(contract)||Object.keys(contract).some(k=>k!=='edit')||!Array.isArray(contract.edit)||
   contract.edit.length<1||contract.edit.length>48||contract.edit.some(v=>typeof v!=='string'||!v||v.length>256)||
   new Set(contract.edit).size!==contract.edit.length)return fail('$.edit','Provide 1–48 unique exact exported mesh names in edit.');
 const {nodes:a,hierarchy:ha}=exportedParts(before), {nodes:b,hierarchy:hb}=exportedParts(next);
 const edits=new Set<string>(contract.edit), diagnostics:{code:string;path:string;message:string;severity:'error'}[]=[];
 const add=(path:string,message:string)=>diagnostics.push({code:'FORM_REVISION',path,message,severity:'error'});
 if(text(ha)!==text(hb))add('$.forms','Scene order or named nodes changed. This mode cannot add, remove or reorder nodes.');
 for(const id of edits)if(!a.get(id)?.mesh||!b.get(id)?.mesh)add('$.edit','Not a mesh in both exports: '+id);
 const changed:string[]=[], exact:string[]=[];
 for(const [id,old] of a){
  const n=b.get(id);
  if(!n){add(id,'Exported node disappeared.');continue;}
  if(old.layout!==n.layout)add(id,'Node parent, transform or metadata changed; the edit only permits mesh changes.');
  if(sameMesh(old,n)){
   if(old.mesh)exact.push(id);
  }else{
   changed.push(id);
   if(!edits.has(id))add(id,'Exported mesh changed outside the edit list.');
  }
 }
 if(!changed.some(id=>edits.has(id)))add('$.edit','No declared mesh actually changed.');
 if(diagnostics.length)throw new RecipeError(diagnostics);
 return {ok:true as const,changed,exact,exactMeshes:exact.length};
}
