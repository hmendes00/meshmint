export declare const MAX_SPRITE_CLIP_FRAMES: 144;
export type SpriteFrame = {
 readonly time: number;
 readonly rect: readonly [x: number, y: number, width: number, height: number];
 /** For trimmed atlases: top-left of rect inside the original untrimmed frame. */
 readonly offset?: readonly [x: number, y: number];
 readonly alphaBounds?: readonly [x: number, y: number, width: number, height: number];
};
export type SpriteEvent = {readonly name: string; readonly time: number; readonly frame: number;};
export type SpriteClip = {
 readonly image: string;
 readonly sheetSize: readonly [width: number, height: number];
 readonly duration: number;
 readonly loop: boolean;
 readonly frames: readonly SpriteFrame[];
 readonly events?: readonly SpriteEvent[];
};
export type SpriteManifest = {
 readonly format: 'meshmint.sprite.v1';
 readonly packing?: 'alpha-trim-v1';
 /** Logical pose size before atlas trimming. */
 readonly frameSize: readonly [width: number, height: number];
 readonly pivot: readonly [x: number, y: number];
 readonly pixelsPerMeter?: number;
 readonly clips: Readonly<Record<string,SpriteClip>>;
};
export type SpriteAtlasImage = HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
export type SpriteSheet = {
 readonly manifest: SpriteManifest;
 readonly images: Readonly<Record<string,SpriteAtlasImage>>;
};
export function validateSpriteManifest(manifest: unknown): SpriteManifest;
/** Samples elapsed seconds; loops wrap, one-shots hold their last frame. */
export function sampleSpriteFrame(manifest: SpriteManifest,id: string,seconds: number): SpriteFrame;
export function loadSpriteSheet(url: string | URL, options?: {
 readonly imageOverrides?: Readonly<Record<string,SpriteAtlasImage>>;
}): Promise<SpriteSheet>;
/** Draws at a world origin in Canvas pixels rather than at the image's top-left corner. */
export function drawSpriteFrame(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
 sheet: SpriteSheet,id: string,seconds: number,x: number,y: number,
 options?: {readonly scale?: number; readonly flipX?: boolean;}): SpriteFrame;
