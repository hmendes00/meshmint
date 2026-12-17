import type {SpriteFrame,SpriteManifest} from './player.mjs';

export type SpriteCue = Readonly<{
 clip:string;
 name:string;
 /** Authored seconds inside the source clip. */
 time:number;
 /** Time on the caller's clock at which the cue was due. */
 at:number;
}>;
export type SpriteTimelineStep = Readonly<{
 clip:string;
 /** Seconds in the active clip (wrapped for loops). */
 elapsed:number;
 frame:SpriteFrame;
 /** Newest due cues, in chronological order. Consume once. */
 cues:readonly SpriteCue[];
 /** Number of older cues discarded by the cap in this step. */
 dropped:number;
 /** Non-loop completion, reported once even when the clip hands off. */
 completed:Readonly<{clip:string;at:number}>|null;
 /** True while holding a one-shot's final pose with no handoff. */
 finished:boolean;
}>;
export type SpriteTimeline = Readonly<{
 /** Advance on a nondecreasing caller-owned clock in seconds. */
 advance(at:number):SpriteTimelineStep;
 /** Restart a clip, canceling undispatched cues from the interrupted clip.
  * A one-shot may hand off to a named loop; excess time carries forward. */
 play(clip:string,at:number,options?:{readonly then?:string}):SpriteTimelineStep;
}>;
export function createSpriteTimeline(manifest:SpriteManifest,initial:string,
 options?:{readonly at?:number;readonly maxCues?:number}):SpriteTimeline;
