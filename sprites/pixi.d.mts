import type {SpriteManifest} from './player.mjs';
import type {SpriteTimelineStep} from './timeline.mjs';

type AtlasSource = {width:number;height:number;resolution:number;destroyed?:boolean};
type TextureView = {destroy(destroySource?:boolean):void};
type ConstructorSet<R,S,T> = {
 Rectangle:new (x:number,y:number,width:number,height:number)=>R;
 Texture:new (options:{source:S;frame:R;orig:R;trim?:R;defaultAnchor:{x:number;y:number}})=>T;
};
export type PixiSpriteAtlas<T> = {
 readonly anchor:Readonly<{x:number;y:number}>;
 textureAt(clip:string,index?:number):T;
 /** Sets the logical pivot once; applying a timeline step only changes the texture. */
 bind(sprite:{anchor:{set(x:number,y:number):unknown}; texture:T}):(step:Pick<SpriteTimelineStep,'clip'|'frame'>)=>T;
 /** Detach bound sprites first. This does not destroy borrowed TextureSources. */
 destroy():void;
};
export function createPixiSpriteAtlas<R,S extends AtlasSource,T extends TextureView>(
 pixi:ConstructorSet<R,S,T>,
 manifest:SpriteManifest,
 sources:Readonly<Record<string,S>>
):PixiSpriteAtlas<T>;
