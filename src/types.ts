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
  /**
   * A 2D profile swept along a path (the general form of tube). Give an extrude-style
   * profile (points or an SVG path) or a radius for a circle. Frames are rotation-minimizing,
   * so the profile never flips; its Y axis starts along `up` (default +Y).
   */
  | { shape:'sweep'; path:readonly V3[]; curve?:'linear'|'catmull-rom'|'bezier'; steps?:number; closed?:boolean;
      profile?:readonly V2[]; holes?:readonly (readonly V2[])[]; radius?:number; innerRadius?:number; sides?:number;
      /** Degrees of profile rotation from start to end. */ twist?:number;
      /** Profile scale at the start and end of the path. */ taper?:readonly [number,number];
      caps?:boolean; up?:V3; curveTolerance?:number }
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
/** One part or one component use, placed by an operator. The operator sets its id and transform. */
type DistributiveOmit<T,K extends PropertyKey>=T extends unknown?Omit<T,K>:never;
export type OperatorItem = DistributiveOmit<Part,'id'|'at'|'rotate'|'scale'|'skin'> | {use:string};
export type BoxRegion = {min:V3;max:V3};
/** Seeded placement of copies of an item on a part's surface or inside a box. */
export type Scatter = Transform & { id:string; scatter:{
  item:OperatorItem;
  /** Id of a part to scatter on (its surface, in this node's frame). Or use region. */ on?:string;
  /** A box to scatter inside; copies stand on +Y. */ region?:BoxRegion;
  count?:number; /** Copies per square meter of eligible surface (or of the region's XZ footprint). */ density?:number;
  /** Minimum distance between copies in meters (Poisson-disk). */ spacing?:number;
  seed?:number; /** Align each copy's +Y to the surface normal (default true). */ align?:boolean;
  /** Degrees about the normal [min,max] (default [0,360]). */ yaw?:readonly [number,number];
  /** Uniform scale [min,max] (default [1,1]). */ scale?:readonly [number,number];
  /** Degrees away from the normal [min,max] (default [0,0]). */ tilt?:readonly [number,number];
  /** Meters along the normal; negative sinks copies in. */ offset?:number;
  mask?:{box?:BoxRegion;facing?:{direction:V3;maxAngle:number}};
}};
export type FracturePlane = {at:V3;normal:V3};
/** Seeded planar cuts through a closed solid. Pieces are named `<id>.piece-N`. */
export type Fracture = Transform & { id:string; fracture:{
  /** The solid to break, as a part without id (shape, material, shade, ...). */ source:OperatorItem;
  cuts?:number; planes?:readonly FracturePlane[]; seed?:number;
  /** 0–1: how far from the center random cuts may pass (default 0.6). */ spread?:number;
  /** Keep seeded cut normals within maxAngle degrees of direction (default: any direction). */ orient?:{direction:V3;maxAngle:number};
  /** Crack width in meters: each side of every cut is moved back by half of it. */ gap?:number;
  /** Move each piece this many meters away from the source center. */ explode?:number;
  /** Drop pieces whose center lies above or below a height or inside a box. */ remove?:{above?:number;below?:number;inside?:BoxRegion};
  /** Add a box collider around each kept piece. */ colliders?:boolean;
}};
/** Place one item on another part's surface: on a named face at a face coordinate, or where a ray from a direction hits. */
export type Attach = { id:string; attach:{
  to:string; item:OperatorItem;
  face?:string; /** 0–1 across the face's chart, as face UV projection uses it (default [0.5,0.5]). */ uv?:V2;
  /** Look at the part from this direction; the item goes where that ray first meets the surface. */ direction?:V3;
  /** The point the ray aims at (default: the part's bounds center). */ through?:V3;
  align?:boolean; /** Degrees about the normal. */ spin?:number;
  /** Meters along the normal. */ offset?:number;
  /** Sink the item's lowest point (local -Y) this deep below the surface. */ embed?:number;
  /** Uniform item scale. */ scale?:number;
}};
export type NodeRecipe = Part | Group | Use | Socket | Collider | Scatter | Fracture | Attach;
/** What an operator did: requested vs placed copies, fracture pieces and volumes, attach contact. */
export type OperatorReport =
  | {id:string;kind:'scatter';requested:number;placed:number;spacing:number;candidates:number;area:number}
  | {id:string;kind:'fracture';cuts:number;sourceVolume:number;keptVolume:number;
     pieces:{id:string;volume:number;center:V3}[];removed:{volume:number;center:V3;reason:'above'|'below'|'inside'|'sliver'}[]}
  | {id:string;kind:'attach';to:string;point:V3;normal:V3;gap:number;penetration:number};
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
  /** Present when the recipe uses scatter, fracture or attach nodes. */
  operators?:OperatorReport[];
  lights?:readonly PointLightRecipe[];
  animations:{name:string;duration:number;loop:boolean;channels:number;keys:number;targets:string[]}[];
  rigs:{name:string;joints:string[];parts:string[];vertices:number;blendedVertices:number;maxInfluences:number}[];
};
export const define = <const R extends Recipe>(recipe:R):R=>recipe;
