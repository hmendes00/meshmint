import {RecipeError} from './compile.js';
import type {MotionClip,MotionKey,MotionTrack,V3} from './types.js';

export type LoopRotor={node:string;axis:'x'|'y'|'z';turns:number};
export type LoopPulse={node:string;travel:V3;cycles?:number;phase?:number;edge?:number;minScale?:number};
export type MechanismLoop={name:string;duration:number;rotors?:readonly LoopRotor[];pulses?:readonly LoopPulse[]};
const bad=(p:string,m:string):never=>{throw new RecipeError([{code:'MECHANISM_LOOP',path:'$loop'+p,message:m,severity:'error'}]);};
const num=(v:unknown,a:number,b:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
const id=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=100;
/** Author whole revolutions and repeating shrunken-reset travel pulses on one GLB clock. */
export function mechanismLoop(input:MechanismLoop):MotionClip{
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['name','duration','rotors','pulses'].includes(k)))
  return bad('','Use a mechanism loop settings object.');
 const {name,duration,rotors=[],pulses=[]}=input;
 if(!id(name))return bad('.name','Provide a clip name.');
 if(!num(duration,.1,120))return bad('.duration','Use a duration from 0.1 to 120 seconds.');
 if(!Array.isArray(rotors)||!Array.isArray(pulses)||rotors.length+pulses.length<1||rotors.length+pulses.length>48)
  return bad('.tracks','Use 1–48 rotor or pulse nodes.');
 const names=new Set<string>(),tracks:MotionTrack[]=[];
 const node=(v:unknown,p:string)=>{
  if(!id(v)||names.has(v))return bad(p+'.node','Use a unique animation node.');
  names.add(v);return v;
 };
 for(const [i,r] of rotors.entries()){
  const p='.rotors.'+i;
  if(!r||typeof r!=='object'||Object.keys(r).some(k=>!['node','axis','turns'].includes(k)))return bad(p,'Use {node,axis,turns}.');
  const n=node(r.node,p);
  if(!['x','y','z'].includes(r.axis)||!Number.isInteger(r.turns)||!num(r.turns,-8,8)||r.turns===0)
   return bad(p+'.turns','Use an XYZ axis and 1–8 full signed turns.');
  const count=Math.abs(r.turns)*4,a=['x','y','z'].indexOf(r.axis);
  const turn=Array.from({length:count+1},(_,j):MotionKey=>{
   const d=360*r.turns*j/count;
   return [duration*j/count,a===0?d:0,a===1?d:0,a===2?d:0];
  });
  tracks.push({node:n,turn});
 }
 for(const [i,r] of pulses.entries()){
  const p='.pulses.'+i;
  if(!r||typeof r!=='object'||Object.keys(r).some(k=>!['node','travel','cycles','phase','edge','minScale'].includes(k)))return bad(p,'Use a pulse settings object.');
  const n=node(r.node,p),{travel,cycles=1,phase=0,edge=.18,minScale=.012}=r;
  if(!Array.isArray(travel)||travel.length!==3||[...travel].some(v=>!num(v,-5000,5000)))return bad(p+'.travel','Provide finite [x,y,z] travel within ±5000m.');
  if(!Number.isInteger(cycles)||!num(cycles,1,16)||!num(phase,0,1)||phase===1)return bad(p+'.phase','Use 1–16 full cycles and a phase from 0 up to 1 (exclusive).');
  if(!num(edge,.035,.45)||!num(minScale,.001,.10))return bad(p+'.edge','Use an edge fraction of 0.035–0.45 and minimum scale 0.001–0.10.');
  const reset=.002;const clock=new Map<number,number>([[0,phase],[1,phase]]);
  const key=(u:number,q:number)=>{const t=Math.round(u*1e10)/1e10;if(t>1e-7&&t<1-1e-7)clock.set(t,q);};
  for(let j=0;j<=cycles;j++)for(const q of [0,edge+reset,1-edge-reset,1-reset,1-reset/2]){
   const t=(j+q-phase)/cycles;
   // The tiny shrink plateau contains the translation reset; the loop endpoints always match.
   key(t,q);
  }
  const entries=[...clock].sort(([a],[b])=>a-b);
  const scale=(q:number)=>minScale+(1-minScale)*Math.max(0,Math.min(1,(q-reset)/edge,(1-reset-q)/edge));
  const path=(q:number)=>q<=1-reset?q:Math.max(0,(1-reset)*(1-reset/2-q)/(reset/2));
  tracks.push({node:n,
   move:entries.map(([t,q]):MotionKey=>{const f=path(q);return [Math.min(duration,t*duration),travel[0]*f,travel[1]*f,travel[2]*f];}),
   stretch:entries.map(([t,q]):MotionKey=>{const s=scale(q);return [Math.min(duration,t*duration),s,s,s];})
  });
 }
 return {name,duration,loop:true,tracks};
}
