import {sampleSpriteFrame,validateSpriteManifest} from './player.mjs';

// Sprite manifests write seconds to eight decimal places. Compare crossings
// at the same precision so a .47 s cue isn't delayed by floating-point sums.
const TICKS=100_000_000, MAX=Number.MAX_SAFE_INTEGER;
const assert=(ok,message)=>{if(!ok)throw new RangeError('MeshMint timeline: '+message);};
const ticks=(seconds,label)=>{
 const message=label+' must be non-negative finite seconds within the clock range.';
 assert(typeof seconds==='number'&&seconds>=0,message);
 const n=Math.round(seconds*TICKS);assert(Number.isSafeInteger(n),message);
 return n;
};
const seconds=n=>n/TICKS;

function readClips(manifest){
 return new Map(Object.entries(manifest.clips).map(([name,clip])=>{
  const duration=ticks(clip.duration,name+' duration'), events=clip.events??[];
  assert(duration>0,'clip duration is below timeline precision: '+name+'.');
  assert(Array.isArray(events)&&events.length<=64,'expected at most 64 cues for '+name+'.');
  const seen=new Set(),cues=events.map(e=>{
   assert(typeof e?.name==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(e.name),'invalid cue name on '+name+'.');
   const time=ticks(e.time,'cue time');
   assert(clip.loop?time<duration:time<=duration,'cue is outside '+name+'; put a loop seam cue at time zero.');
   const key=time+':'+e.name;
   assert(!seen.has(key),'duplicate cue on '+name+': '+e.name+'.');
   seen.add(key);return {name:e.name,time};
  }).sort((a,b)=>a.time-b.time);
  return [name,{name,loop:clip.loop,duration,cues}];
 }));
}

// Only examine populated cue series. Walk newest-to-oldest for the retained
// output without iterating through empty frames or discarded loop cycles.
function crossings(clip,from,to,start,limit){
 const cursors=[];
 let total=0;
 for(const cue of clip.cues){
  const first=clip.loop?Math.max(0,Math.floor((from-cue.time)/clip.duration)+1):0;
  const last=clip.loop?Math.floor((to-cue.time)/clip.duration):0;
  const at=cue.time+last*clip.duration;
  if(last>=first&&at>from&&at<=to){
   total=Math.min(MAX,total+(last-first+1));
   cursors.push({cue,first,last,at});
  }
 }
 const latest=[];
 while(latest.length<limit&&cursors.length){
  let top=0;
  for(let i=1;i<cursors.length;i++)if(cursors[i].at>=cursors[top].at)top=i;
  const c=cursors[top];
  latest.push({clip:clip.name,name:c.cue.name,time:seconds(c.cue.time),at:seconds(c.at+start)});
  if(c.last===c.first)cursors.splice(top,1);
  else {c.last--;c.at-=clip.duration;}
 }
 return {cues:latest.reverse(),dropped:total-latest.length};
}

/** Optional clock for authored atlas cues. It never calls gameplay code. */
export function createSpriteTimeline(input,initial,{at=0,maxCues=32}={}){
 const manifest=validateSpriteManifest(input),clips=readClips(manifest);
 assert(Number.isInteger(maxCues)&&maxCues>=1&&maxCues<=256,'maxCues must be 1–256.');
 const lookup=name=>{
  const clip=clips.get(name);assert(clip,'unknown clip '+String(name)+'.');return clip;
 };
 let clip=lookup(initial),start=ticks(at,'initial time'),clock=start,processed=-1,next=null,done=false;
 const time=at=>{
  const n=ticks(at,'clock time');assert(n>=clock,'clock must not move backward.');return n;
 };
 const advanceTo=now=>{
  clock=now;
  let elapsed=now-start;
  let {cues,dropped}=crossings(clip,processed,clip.loop?elapsed:Math.min(elapsed,clip.duration),start,maxCues);
  let completed=null;
  if(!clip.loop&&!done&&elapsed>=clip.duration){
   const end=start+clip.duration;
   completed={clip:clip.name,at:seconds(end)};
   done=true;
   if(next){
    clip=next;next=null;start=end;done=false;elapsed=now-start;
    const more=crossings(clip,-1,elapsed,start,maxCues);
    cues.push(...more.cues);
    const excess=Math.max(0,cues.length-maxCues);
    if(excess)cues.splice(0,excess);
    dropped=Math.min(MAX,dropped+more.dropped+excess);
   }
  }
  processed=clip.loop?elapsed:Math.min(elapsed,clip.duration);
  const local=seconds(clip.loop?elapsed%clip.duration:processed);
  return {clip:clip.name,elapsed:local,frame:sampleSpriteFrame(manifest,clip.name,local),cues,dropped,completed,finished:done};
 };
 return {
  advance(at){return advanceTo(time(at));},
  play(name,at,{then}={}){
   const n=time(at),target=lookup(name);
   const successor=then===undefined?null:lookup(then);
   assert(!successor||(!target.loop&&successor.loop),'handoff requires a one-shot clip and a looping destination.');
   clip=target;next=successor;start=n;processed=-1;done=false;
   return advanceTo(n);
  }
 };
}
