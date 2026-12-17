import type {Compiled,Node} from './compile.js';
import type {Q,V3} from './types.js';

export type GpuInstance={name:string;translation:V3;rotation:Q;scale:V3};
export type InstancingReport={groups:number;instancedNodes:number;drawCallsSaved:number};

/**
 * Collapse sibling nodes that draw the same mesh into one node carrying
 * EXT_mesh_gpu_instancing transforms. Only plain leaves are merged: no
 * children, skin, socket or collider metadata, and no animation or joint
 * role. Each instance keeps its node name in extras.meshmint.instances, and
 * its transform stays relative to the shared parent, so world placement is
 * unchanged.
 */
export function instanceNodes(s:Compiled,minInstances=2):{scene:Compiled;report:InstancingReport}{
 const pinned=new Set<number>();
 for(const c of s.clips)for(const ch of c.channels)pinned.add(ch.node);
 for(const k of s.skins){pinned.add(k.skeleton);for(const j of k.joints)pinned.add(j);}
 const parent=new Map<number,number>();
 s.nodes.forEach((n,i)=>n.children.forEach(c=>parent.set(c,i)));
 const eligible=(n:Node,i:number)=>n.mesh!==undefined&&n.skin===undefined&&!n.children.length&&!n.extras&&!pinned.has(i);
 const groups=new Map<string,number[]>();
 s.nodes.forEach((n,i)=>{
  if(!eligible(n,i))return;
  const key=(parent.get(i)??-1)+':'+n.mesh;
  groups.set(key,[...groups.get(key)??[],i]);
 });
 const merged=[...groups.values()].filter(g=>g.length>=minInstances);
 if(!merged.length)return {scene:s,report:{groups:0,instancedNodes:0,drawCallsSaved:0}};
 // The first node of each group carries the instances; the rest are removed and indices compacted.
 const lead=new Map<number,number[]>(),removed=new Set<number>();
 for(const g of merged){lead.set(g[0],g);for(const i of g.slice(1))removed.add(i);}
 const remap=new Map<number,number>();
 s.nodes.forEach((_,i)=>{if(!removed.has(i))remap.set(i,remap.size);});
 const at=(i:number)=>remap.get(i)!;
 const nodes:Node[]=[];
 s.nodes.forEach((n,i)=>{
  if(removed.has(i))return;
  const group=lead.get(i);
  const children=n.children.filter(c=>!removed.has(c)).map(at);
  if(!group){nodes.push({...n,children});return;}
  const instances:GpuInstance[]=group.map(j=>{const m=s.nodes[j];return {name:m.exportName??m.name,translation:m.translation,rotation:m.rotation,scale:m.scale};});
  nodes.push({...n,children,translation:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1],gpuInstances:instances,
   extras:{meshmint:{kind:'gpu-instances',instances:instances.map(x=>x.name)}}});
 });
 const primitives=(i:number)=>{const m=s.meshes[s.nodes[i].mesh!];return new Set(m.triangleMaterials??[m.material]).size;};
 const scene:Compiled={...s,nodes,roots:s.roots.filter(r=>!removed.has(r)).map(at),
  clips:s.clips.map(c=>({...c,channels:c.channels.map(ch=>({...ch,node:at(ch.node)}))})),
  skins:s.skins.map(k=>({...k,skeleton:at(k.skeleton),joints:k.joints.map(at)}))};
 return {scene,report:{groups:merged.length,instancedNodes:merged.reduce((n,g)=>n+g.length,0),
  drawCallsSaved:merged.reduce((n,g)=>n+(g.length-1)*primitives(g[0]),0)}};
}
