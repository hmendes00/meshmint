import {posed,sceneBounds} from './animation.js';
import {bounds} from './geometry.js';
import {compile,RecipeError,type Compiled} from './compile.js';
import {makeGLB} from './glb.js';
import {render,type View} from './preview.js';
import {initSolidKernel,type SolidKernel} from './solid.js';
import {compileAsync} from './compile-async.js';
import {minus} from './geometry.js';
import type {Diagnostic,Recipe,Report,V3} from './types.js';
import {auditColliderCoverage} from './collider-coverage.js';
export {auditColliderCoverage,type ColliderCoverageOptions,type ColliderCoverageReport} from './collider-coverage.js';
export {auditGlb,readGlbModel,imageSize,AUDIT_PROFILES,AuditInputError,type AuditOptions,type AuditReport,type AuditFinding,type AuditSeverity,type AuditBudget,type AuditProfileName,type AuditEngine,type AuditStats,type AuditLod} from './audit.js';
export {diffGlb,type DiffOptions,type DiffReport,type DiffChange,type DiffCategory} from './audit-diff.js';
export {auditSpriteSheet,spriteFrames,type SpriteAuditOptions,type SpriteAuditReport,type SpriteFrame} from './audit-sprites.js';
import {checkEngine,exportForEngine,type Engine,type EngineFile,type EngineReport} from './engine.js';
export {ENGINES,type Engine,type EngineFile,type EngineReport,type EngineCollider,type EngineLOD} from './engine.js';
export {applyFacePatch,diffFaces,diffFinishes} from './face-patch.js';
export {define} from './types.js';
export {VERSION} from './version.js';
export {instanceNodes,type GpuInstance,type InstancingReport} from './instancing.js';
import {instanceNodes} from './instancing.js';
export {outcome,type Outcome,type OutcomeWarning,type Unchecked} from './outcome.js';
export {RecipeError} from './compile.js';
export {views} from './preview.js';
export type {View} from './preview.js';
export {initSolidKernel} from './solid.js';
export type {SolidKernel} from './solid.js';
export type {V2,V3,Transform,Shape,FaceEdit,FaceSurface,FaceSurfacePatch,FacePatch,MeshFace,FaceInfo,FaceTopology,BooleanOp,SolidOperand,UVOptions,Part,Group,Mirror,Use,Socket,Collider,SocketFrame,ColliderFrame,SkinBinding,JointWeight,JointRecipe,RigRecipe,MotionKey,OrientationKey,MotionTrack,MotionClip,NodeRecipe,Material,Budget,PointLightRecipe,Recipe,Bounds,Diagnostic,Report} from './types.js';
export type Asset={glb:Uint8Array;report:Report;preview:(view?:View,width?:number)=>string;
 /** Set when an engine preset was asked for: what it did, and files to write next to the GLB (by GLB file name). */
 engine?:{report:EngineReport;files:(glb:string)=>EngineFile[]};
 posePreview:(clip:string,seconds:number,view?:View,width?:number)=>string;
 storyboard:(clip:string,seconds:readonly number[],view?:View,width?:number)=>string[];
};
/** Compiles locally and deterministically. No browser, renderer, or network needed. */
export type ExportOptions={
 /**
  * 'auto' merges sibling leaf nodes that draw the same mesh into one node with
  * EXT_mesh_gpu_instancing (listed in extensionsRequired). Leave 'off' (default)
  * for engines or tools without that extension.
  */
 instancing?:'off'|'auto';
 /**
  * Name colliders (and, through buildLODs, LOD levels) the way one engine's importer expects.
  * Omit for plain glTF, byte-identical to earlier releases. See examples/ENGINES.md.
  */
 engine?:Engine;
};
export function build(recipe:Recipe,{strict=false,kernel,instancing,engine}:{strict?:boolean;kernel?:SolidKernel}&ExportOptions={}):Asset{
 return asset(compile(recipe,kernel),strict,instancing,engine);
}
/** Build warnings that --strict does not turn into errors: they report a choice the author may have meant. */
export const ADVISORY=new Set(['GROUND_SHIFTED','COLLIDER_PARTIAL','COLLIDER_UNCOVERED','COLLIDER_BELOW_FLOOR','COLLIDER_OVERSIZED','COLLIDER_UNCHECKED']);
function colliderDiagnostics(glb:Uint8Array):Diagnostic[]{
 try{return auditColliderCoverage(glb).warnings.map(w=>({...w,severity:'warning' as const}));}
 catch(e){return [{code:'COLLIDER_UNCHECKED',path:'$colliders',severity:'warning',message:'Collider coverage was not measured: '+(e instanceof Error?e.message:String(e))}];}
}
function asset(s:Compiled,strict:boolean,instancing:ExportOptions['instancing']='off',engine?:Engine):Asset{
 if(instancing!=='off'&&instancing!=='auto')throw new RecipeError([{code:'EXPORT_INSTANCING',path:'$export.instancing',message:'Use off or auto.',severity:'error'}]);
 const preset=engine===undefined?undefined:checkEngine(engine);
 const exported=instancing==='auto'?instanceNodes(s):undefined;
 const forEngine=preset?exportForEngine(exported?.scene??s,preset):undefined;
 const glb=makeGLB(forEngine?.scene??exported?.scene??s),r=s.report,b=s.recipe.budget;r.bytes=glb.byteLength;
 if(exported)r.instancing=exported.report;
 const limits=[['triangles',r.triangles,b?.triangles],['materials',r.materials,b?.materials],['textures',r.textures,b?.textures],['primitives',r.primitives,b?.primitives],['bytes',r.bytes,b?.bytes]] as const;
 for(const [key,actual,limit] of limits)if(limit!==undefined&&actual>limit){
  const detail=key==='materials'
   ?` Exported palette keys: ${s.materials.map(m=>JSON.stringify(m.name)).join(', ')}. Reuse one key for shared finishes, or change budget.materials if the target allows more.`
   :'';
  r.diagnostics.push({code:'BUDGET_'+key.toUpperCase(),path:'$.budget.'+key,message:`Uses ${actual}; limit is ${limit}.`+detail,severity:strict?'error':'warning'});
 }
 if(b?.maxSize)for(let i=0;i<3;i++)if(r.bounds.size[i]>b.maxSize[i]+1e-7)r.diagnostics.push({code:'BUDGET_SIZE',path:'$.budget.maxSize.'+i,message:`Uses ${r.bounds.size[i].toFixed(4)} m; limit is ${b.maxSize[i]} m.`,severity:strict?'error':'warning'});
 // Collider coverage, read back from the exported GLB like any later check would. Built once per GLB.
 if(r.colliders.length&&!r.diagnostics.some(d=>d.code.startsWith('COLLIDER_')))r.diagnostics.push(...colliderDiagnostics(glb));
 // Judgement calls (an origin the author may want, an accessory allowed to stick out) stay warnings under strict.
 if(strict&&r.diagnostics.some(d=>!ADVISORY.has(d.code)))throw new RecipeError([...r.diagnostics.filter(d=>!ADVISORY.has(d.code)),...r.diagnostics.filter(d=>ADVISORY.has(d.code))]);
 const find=(name:string)=>s.clips.find(c=>c.name===name)??(()=>{throw new RecipeError([{code:'ANIMATION_CLIP',path:'$.clips',message:'Unknown clip '+name+'. Use: '+r.animations.map(c=>c.name).join(', ')+'.',severity:'error'}])})();
 const pose=(clip:string,seconds:number)=>{const p=posed(s,find(clip),seconds);return {...p,report:{...p.report,name:p.report.name+' / '+clip+' @ '+seconds+'s'}}};
 return {glb,report:r,...(forEngine?{engine:{report:forEngine.report('model.glb'),files:forEngine.files}}:{}),preview:(view,width)=>render(s,view,width),
  posePreview:(clip,seconds,view,width)=>render(pose(clip,seconds),view,width),
  storyboard:(clip,seconds,view,width)=>{
   if(!seconds.length||seconds.length>12)throw RangeError('Provide one to twelve storyboard times.');
   const frames=seconds.map(time=>pose(clip,time)),frame=bounds(frames.flatMap(p=>{const b=sceneBounds(p);return [b.min,b.max]}));
   return frames.map(p=>render(p,view,width,frame));
  }
 };
}


/** Translation to align two already-compiled socket origins; does not rotate. */
export function snapOffset(from:Report,fromId:string,to:Report,toId:string):V3{
 const a=from.sockets.find(s=>s.id===fromId),b=to.sockets.find(s=>s.id===toId);
 if(!a||!b)throw new RecipeError([{code:'SOCKET',path:'$.sockets',message:'Unknown socket '+(!a?fromId:toId)+'.',severity:'error'}]);
 return minus(b.position,a.position);
}

/** Loads the solid kernel only when a recipe uses CSG. */
export async function buildAsync(recipe:Recipe,options:{strict?:boolean}&ExportOptions={}):Promise<Asset>{
 return asset(await compileAsync(recipe),options.strict??false,options.instancing,options.engine);
}

export {createAtlas} from './atlas.js';
export type {AtlasPixels,AtlasTarget,AtlasOptions} from './atlas.js';

export {buildLODs} from './lod.js';
export type {LODLevel, LODOptions} from './lod.js';
export type {LODEdits} from './lod-edits.js';

export {unwrap} from './unwrap.js';
export type {UnwrapOptions} from './unwrap.js';

export {bakeMaterials} from './bake.js';
export type {BakeCodec} from './bake.js';

export {projectNormals} from './project.js';
export type {ProjectionOptions,ProjectionPair} from './project.js';

export {transferWeights} from './weight-transfer.js';
export type {WeightTransferOptions,WeightTransferPair} from './weight-transfer.js';

export {plantFeet,solveTwoBone} from './ik.js';
export type {FootPlantOptions,FootChain} from './ik.js';

export {retargetMotion} from './retarget.js';
export type {RetargetOptions} from './retarget.js';

export {boxes,boxSeries,opening,anchors} from './layout.js';
export type {BoxRow,BoxSeries,OpeningOptions,AnchorRow} from './layout.js';

export {batchMeshes} from './batch.js';
export type {AtlasCodec} from './mapped-atlas.js';
export type {BatchOptions} from './batch.js';

export {buildBeatClip} from './beats.js';
export type {BeatPlan,MotionBeat,BeatPose,BeatEase,BeatJoin} from './beats.js';

export {reviewMotion} from './motion-review.js';
export type {MotionReview} from './motion-review.js';

export {adorn,adornWithReport} from './adorn.js';
export type {PartDetail} from './adorn.js';

export {profileStrip} from './profile-strip.js';
export type {StripProfile,ProfileRow} from './profile-strip.js';

export {directGaze} from './gaze.js';
export type {GazeOptions,GazeWindow} from './gaze.js';

export {followGrips} from './moving-grip.js';
export type {MovingGripOptions,MovingGripChain,GripWindow} from './moving-grip.js';

export {preflightShip,shipBuild,ShipError} from './ship.js';
export type {ShipPlan,ShipDiagnostic,ShipStage} from './ship.js';
export {bridgePoses} from './pose-bridge.js';
export type {PoseBridge} from './pose-bridge.js';
export {paintFrame} from './paint.js';
export type {PaintBitmap,DepthGrade,PaintLayer,PaintWash,PaintStroke,PaintContact,PaintReflection,PaintWaterline,PaintPlan} from './paint.js';

export type {BrushKnot,BrushPath} from './brush.js';

export {outlinePath} from './outline-path.js';
export type {OutlineLoop} from './types.js';
export {stoneCourse} from './stone-course.js';
export type {StoneCourse,CourseStone} from './stone-course.js';
export {contourBands} from './contour-bands.js';
export type {BandStation,BandRegion,ContourBands,FilledContour} from './contour-bands.js';
export {followRoomCamera,roomLayerOrigin} from './room-camera.js';
export type {RoomView,ViewTarget,RoomCamera} from './room-camera.js';
export {facetRelief} from './facet-relief.js';
export type {FacetRelief,ReliefRing} from './facet-relief.js';
export {landingLip} from './landing-lip.js';
export type {LandingSpan,LandingProfile,LandingLipOptions} from './landing-lip.js';
export {axialStack} from './axial-stack.js';
export type {AxialStack,AxisStage} from './axial-stack.js';
export {archCourse} from './arch-course.js';
export type {ArchCourse,ArchBlock} from './arch-course.js';
export {mechanismLoop} from './mechanism-loop.js';
export type {MechanismLoop,LoopRotor,LoopPulse} from './mechanism-loop.js';
export {hoistCycle} from './hoist-cycle.js';
export type {HoistCycle,HoistEnd} from './hoist-cycle.js';
export {routeStage} from './route-stage.js';
export type {RouteStage,ProtectedLanding,StageLight} from './route-stage.js';
export {routeContrast} from './route-contrast.js';
export type {RouteContrastOptions} from './route-contrast.js';
export {gateHeadroom,gateCanDescend,sweepGate} from './gate-passage.js';
export type {GateActor,GateSpan} from './gate-passage.js';
export {reviewGrounding} from './ground-review.js';
export type {GroundFrame,GroundWindow,GroundReview} from './ground-review.js';
export {jumpPoseClock,soleCurve} from './locomotion-clock.js';
export type {JumpBeats,JumpPhase,SoleSample} from './locomotion-clock.js';
export {createStride,reviewStrideContact} from './stride.js';
export type {StridePlan,PlantPoint,PlantFrame,PlantLimits} from './stride.js';
export {strideLegTracks} from './stride-rig.js';
export type {PlanarLeg,StrideRig} from './stride-rig.js';
export {landingImpact} from './landing-impact.js';
export type {LandingImpact} from './landing-impact.js';
export {snapshotRevision,checkRevision,revisionProfiles} from './revision-contract.js';
export type {RevisionBudget,RevisionOptions,RevisionContract,RevisionProfile} from './revision-contract.js';
export {reviewScreenSeparation,type PoseScreenCamera,type PoseScreenFrame,type PoseScreenPair} from './screen-separation.js';
export {materialFields} from './material-fields.js';
export type {MaterialField} from './material-fields.js';
export {fitSoleTrack,type SoleFitWindow,type SoleFitOptions} from './sole-fit.js';
export {wovenSwatch,type WovenSwatchOptions} from './woven-swatch.js';
export {weatherStrokes,type WeatherStroke} from './weather-strokes.js';
export {solvePlanarReach,rotatePlanar,nearestPlanarAngle,type PlanarReachOptions} from './planar-reach.js';
export {premiumGate,premiumDimensions,type PremiumReview,type PremiumProof,type PremiumDimension} from './premium-gate.js';
export {solveGroundContact,xyConvexHull,type ContactRig,type ContactGoal} from './contact-ground.js';
export {solveGroundAnkle,type AnkleContactRig} from './contact-ground.js';
export {inkSprite,type InkSpriteOptions,type InkBand} from './ink-sprite.js';

export {auditPalette} from './palette-audit.js';
export {reviseCharacter,type CharacterEdit} from './character-revision.js';
export {reviewCharacterMotion,type CharacterMotionReview} from './character-motion-review.js';
export {styleCharacterMaterials,inkCharacterRegions,type CharacterMaterialStyle,type CharacterInkRegion} from './character-art.js';
export {reviewCharacterSilhouette,type SilhouetteFrame,type SilhouetteOptions} from './character-silhouette.js';
export {buildCharacterWardrobe,type WardrobePlan} from './character-wardrobe.js';

export {walkAuthor,type WalkPlan} from './walk-author.js';

export {buildHeroSculpt,buildHeroSculptAsync,type HeroSculptPlan,type SculptBrush,type SculptFinish,type SculptBrushEffect,type HeroSculptReport} from './hero-sculpt.js';
export {textureHeroSculpt,type SculptTextureRequest} from './sculpt-texture.js';
export {authorComplexRig,type ComplexRigPlan,type ReachChain} from './complex-rig.js';

export {auditMeshClearance,inspectStaticGeometry,type MeshClearancePlan} from './mesh-clearance.js';
export {reviseSculpt,type SculptRevisionPlan} from './sculpt-revision.js';

export {fitStaticAsset,type AssetFitPlan} from './asset-fit.js';

export {ruinArch,type RuinArchPlan} from './ruin-arch.js';
export {coralGrowth,type CoralGrowthOptions,type CoralRoot,type CoralFork,type CoralSprigs} from './coral-growth.js';
export {coralBranch} from './coral-branch.js';
export {composeGameForm,type GameFormPlan,type FormEntry} from './game-form.js';
export {fuseCoralForm,type CoralFusionSettings} from './coral-fuse.js';
export {planExport,type ExportStrategy,type StrategyCost} from './optimize.js';
export {renderPreview,renderPreviewSet,rasterize,readRasterScene,previewViews,fixedCamera,FIXED_CAMERA_DISTANCE,type FixedCamera,type FixedCameraOptions,type PreviewOptions,type PreviewSetOptions,type PreviewSetItem,type PreviewView,type PreviewCamera,type PreviewImage,type RasterCamera,type RasterOptions,type RasterScene} from './raster.js';
export {reviseAsset,reviseSummary,applyKnobs,type ReviseRequest,type ReviseChange,type ReviseKeep,type ReviseRequire,type ReviseZone,type ReviseKit,type ReviseBudget,type ReviseSearch,type ReviseCheck} from './revise.js';
export type {Knob,Knobs,KnobBinding} from './knobs.js';
export {regionTriangles} from './mesh-clearance.js';
