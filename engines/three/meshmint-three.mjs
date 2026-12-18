/**
 * three.js helper for MeshMint GLBs. GLTFLoader copies glTF node extras into
 * userData, so MeshMint's markers arrive as userData.meshmint.
 *
 *   const gltf = await new GLTFLoader().loadAsync('model.glb');
 *   const {lods, colliders, sockets} = applyMeshMint(THREE, gltf.scene);
 *
 * - Level groups named <asset>_LOD<n> (from `meshmint lod ... --engine three`)
 *   become one THREE.LOD, placed at the asset's bounds center, so levels switch
 *   at the distances MeshMint reported. The renderer updates it on each draw.
 * - colliders: [{object, shape: 'box', size: [x, y, z]}], a box centered on
 *   object in its local space. Hand them to your physics library; nothing is
 *   added to the scene.
 * - sockets: [{object, tag}].
 *
 * THREE is passed in, so this file has no dependency. See examples/ENGINES.md.
 */
export function applyMeshMint(THREE,root){
 const lods=[],colliders=[],sockets=[],levels=new Map();
 root.traverse(o=>{
  const m=o.userData?.meshmint;
  if(!m)return;
  if(m.kind==='collider'&&m.shape==='box')colliders.push({object:o,shape:'box',size:[...m.size]});
  else if(m.kind==='socket')sockets.push({object:o,tag:m.tag});
  else if(m.kind==='lod'&&o.parent){const list=levels.get(o.parent)??[];list.push(o);levels.set(o.parent,list);}
 });
 for(const [parent,list] of levels){
  list.sort((a,b)=>a.userData.meshmint.level-b.userData.meshmint.level);
  // THREE.LOD measures from its own position, so put it at the bounds center.
  parent.updateMatrixWorld(true);
  const box=new THREE.Box3();
  for(const group of list)box.expandByObject(group);
  const center=parent.worldToLocal(box.getCenter(new THREE.Vector3()));
  const lod=new THREE.LOD();
  lod.name=list[0].name.replace(/_LOD\d+$/,'');
  lod.position.copy(center);
  for(const group of list){
   parent.remove(group);
   group.position.sub(center);
   lod.addLevel(group,group.userData.meshmint.begin);
  }
  parent.add(lod);
  lods.push(lod);
 }
 return {lods,colliders,sockets};
}
