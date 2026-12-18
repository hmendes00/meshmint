import type {Knobs} from './knobs.js';
export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];
export type Q = readonly [number, number, number, number];
export type Transform = {
  /** Local translation in meters. */ at?: V3;
  /** Degrees, first X, then Y, then Z. */ rotate?: V3;
  /** Local positive scale. Negative mirror scales are not supported. */ scale?: V3;
};
export type BooleanOp = 'union' | 'subtract' | 'intersection';
export type SolidOperand = Shape & Transform;
export type FaceEdit = {id:string;face:string;inset?:number;extrude?:number};
export type MeshFace = {id:string;vertices:readonly number[]};
export type FaceSurface = string | {material?:string;uv?:UVOptions};
export type FaceSurfacePatch = string | {material?:string|null;uv?:UVOptions|null} | null;
export type FaceInfo = {id:string;fingerprint:string;normal:V3;bounds:Bounds;area:number;vertices:number;triangles:number;triangleStart:number;finish?:{material:string;uv?:UVOptions}};
export type FacePatch = {part:string; component?:string; put?:readonly (Pick<FaceEdit,'id'>&Partial<Omit<FaceEdit,'id'>>)[]; remove?:readonly string[];surfaces?:Readonly<Record<string,FaceSurfacePatch>>};
/** surface and boundaryEdges appear only on open meshes; closed topology keeps its original shape. */
export type FaceTopology = {vertices:number;edges:number;surface?:'open';boundaryEdges?:number;faces:FaceInfo[]};
export type OutlineLoop=readonly V2[]|string;
export type Shape =
  | { shape:'box'; size:V3; bevel?:number; faceOps?:readonly FaceEdit[] }
  | { shape:'cylinder'; radius:number; height:number; topRadius?:number; sides?:number }
  | { shape:'sphere'; radius:number; sides?:number; rings?:number }
  | { shape:'extrude'; outline:OutlineLoop; holes?: readonly OutlineLoop[]; depth:number; bevel?:number; curveTolerance?:number }
  | { shape:'lathe'; profile:readonly V2[]; sides?:number }
  | { shape:'tube'; path:readonly V3[]; radius:number; innerRadius?:number; sides?:number; steps?:number }
  /** surface "open" allows boundary edges (cards, leaves, banners); "closed" (default) needs a positive-volume shell. */
  | { shape:'mesh'; vertices:readonly V3[]; faces:readonly MeshFace[]; faceOps?:readonly FaceEdit[]; surface?:'closed'|'open' }
  | { shape:'solid'; operation:BooleanOp; operands:readonly SolidOperand[] };
export type UVOptions = {
  mode?:'auto'|'xy'|'xz'|'yz'|'cylindrical'|'face';
  repeat?:V2;
  offset?:V2;
  rotate?:number;
  /** U/V bounds in an authored atlas, using image top-left coordinates. */
  region?:readonly [u0:number,v0:number,u1:number,v1:number];
};
export type JointWeight = readonly [joint:string,weight:number];
export type SkinBinding = {rig:string} & ({joint:string}|{weights:readonly (readonly JointWeight[])[]}|{axis:'x'|'y'|'z';space?:'local'|'bind';blend:readonly (readonly [coordinate:number,joint:string])[]});
export type JointRecipe = {id:string;exportName?:string;parent?:string;at?:V3;rotate?:V3;sockets?:readonly Socket[]};
export type RigRecipe = {joints:readonly JointRecipe[]};
export type Part = Transform & { id:string; material:string; shade?:'flat'|'smooth'; crease?:number; uv?:UVOptions; skin?:SkinBinding; surfaces?:Readonly<Record<string,FaceSurface>> } & Shape;
/** Copy the group’s children across a plane in that group’s local coordinates. */
export type Mirror = {axis:'x'|'y'|'z'; at?:number};
export type Group = Transform & { id:string; parts:readonly NodeRecipe[]; mirror?:Mirror; /** Local rotation/scale anchor relative to the authored origin. */ pivot?: V3 };
export type Use = Transform & { id:string; use:string; repeat?: { count:number; step:V3 } };
export type Socket = Transform & { id:string; socket:string };
export type Collider = Transform & { id:string; collider:{ box:V3 } };
export type NodeRecipe = Part | Group | Use | Socket | Collider;
export type Material = string | {
  color:string; roughness?:number; metallic?:number; texture?:string; uvTile?:number;
  normal?:string; normalScale?:number; orm?:string; occlusionStrength?:number;
  emissive?:string; emissiveMap?:string;
  alphaMode?:'OPAQUE'|'MASK'|'BLEND'; alphaCutoff?:number; opacity?:number; doubleSided?:boolean;
};
export type Budget = { triangles?:number; materials?:number; bytes?:number; textures?:number; primitives?:number; maxSize?:V3 };
export type MotionKey = readonly [seconds:number, x:number, y:number, z:number];
export type OrientationKey = readonly [seconds:number, x:number, y:number, z:number, w:number];
export type MotionTrack = {
  node:string; interpolation?:'linear'|'step';
  /** Local offsets in meters, relative to the authored rest position. */ move?:readonly MotionKey[];
  /** Local Euler offsets in degrees, composed after the rest rotation. */ turn?:readonly MotionKey[];
  /** Local quaternion offset composed after rest orientation. */ orient?:readonly OrientationKey[];
  /** Positive multipliers of the authored rest scale. */ stretch?:readonly MotionKey[];
};
export type MotionClip = {name:string;duration:number;loop?:boolean;tracks:readonly MotionTrack[]};
/** A portable, inverse-square point light; intensity in candela, range in meters. */
export type PointLightRecipe={id:string;at:V3;color:string;intensity:number;range:number};
export type Recipe = {
  name:string;
  palette:Readonly<Record<string,Material>>;
  parts:readonly NodeRecipe[];
  components?:Readonly<Record<string,readonly NodeRecipe[]>>;
  /** Embedded PNG data URIs, referenced by palette entries. */
  images?:Readonly<Record<string,string>>;
  clips?:readonly MotionClip[];
  lights?:readonly PointLightRecipe[];
  rigs?:Readonly<Record<string,RigRecipe>>;
  /** Shift exported roots so the center of the footprint sits at [0,0,0]. */
  ground?:boolean;
  budget?:Budget;
  /** Named numeric parameters for reviseAsset. Validated against the parts they write; never read for geometry. */
  knobs?:Knobs;
};
export type Bounds = {min:V3; max:V3; size:V3};
export type Diagnostic = {code:string; path:string; message:string; severity:'error'|'warning'};
export type SocketFrame = { id:string; tag:string; position:V3; right:V3; up:V3; front:V3 };
export type ColliderFrame = { id:string; size:V3; corners:V3[]; bounds:Bounds };
export type Report = {
  name:string; units:'m'; up:'+Y'; front:'+Z'; bounds:Bounds;
  triangles:number; uniqueTriangles:number; vertices:number;
  meshInstances:number; uniqueMeshes:number; materials:number; bytes:number; textures:number; uvMeshes:number; primitives:number; uniquePrimitives:number;
  /** Present when the GLB was exported with instancing:'auto'. */
  instancing?:{groups:number;instancedNodes:number;drawCallsSaved:number};
  parts:{id:string; triangles:number; bounds:Bounds; topology?:FaceTopology}[]; diagnostics:Diagnostic[];
  /** Part instances built with surface "open". Absent when every part is closed. */
  openParts?:number;
  sockets:SocketFrame[]; colliders:ColliderFrame[];
  lights?:readonly PointLightRecipe[];
  animations:{name:string;duration:number;loop:boolean;channels:number;keys:number;targets:string[]}[];
  rigs:{name:string;joints:string[];parts:string[];vertices:number;blendedVertices:number;maxInfluences:number}[];
};
export const define = <const R extends Recipe>(recipe:R):R=>recipe;
