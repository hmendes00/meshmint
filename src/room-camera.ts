import type {V2} from './types.js';
export type RoomView={x:number;y:number};
export type ViewTarget={x:number;y:number;vx?:number;vy?:number};
export type RoomCamera={
 viewport:V2;
 bounds:readonly [left:number,top:number,right:number,bottom:number];
 anchor?:V2;deadZone?:V2;lookAhead?:V2;speed?:number;
};
const clamp=(v:number,a:number,b:number)=>Math.min(b,Math.max(a,v));
const finite=(x:number)=>Number.isFinite(x);
function tuple(v:readonly number[],n:number){return Array.isArray(v)&&v.length===n&&v.every(finite);}
export function followRoomCamera(current:RoomView,target:ViewTarget,options:RoomCamera,dt:number):RoomView{
 const {viewport,bounds,anchor=[.48,.63],deadZone=[28,16],lookAhead=[.15,0],speed=8}=options;
 if(!tuple(viewport,2)||!tuple(bounds,4)||!tuple(anchor,2)||!tuple(deadZone,2)||!tuple(lookAhead,2)||
  viewport.some(v=>v<=0)||bounds[2]<=bounds[0]||bounds[3]<=bounds[1]||
  anchor.some(v=>v<0||v>1)||deadZone.some(v=>v<0)||lookAhead.some(v=>v<0||v>5)||
  !finite(dt)||dt<0||!finite(speed)||speed<=0||speed>120||
  ![current.x,current.y,target.x,target.y,target.vx??0,target.vy??0].every(finite))
  throw RangeError('Use positive camera bounds, finite target/speed, valid anchor/dead zone, and non-negative seconds.');
 const step=(value:number,goal:number,vel:number,axis:0|1)=>{
  const low=bounds[axis],high=Math.max(low,bounds[axis+2]-viewport[axis]);
  const start=clamp(value,low,high);
  const at=goal+clamp(vel*lookAhead[axis],-viewport[axis]*.25,viewport[axis]*.25)-viewport[axis]*anchor[axis];
  const delta=at-start,signed=Math.sign(delta)*Math.max(0,Math.abs(delta)-deadZone[axis]);
  const next=clamp(start+signed,low,high);
  return start+(next-start)*(-Math.expm1(-speed*dt));
 };
 return {x:step(current.x,target.x,target.vx??0,0),y:step(current.y,target.y,target.vy??0,1)};
}
/** Move a registered layer by a fraction of the independent camera offset. */
export function roomLayerOrigin(camera:RoomView,rate:V2,origin:V2=[0,0]):RoomView{
 if(!tuple(rate,2)||!tuple(origin,2)||!finite(camera.x)||!finite(camera.y))throw RangeError('Use finite camera, layer rate, and origin.');
 return {x:origin[0]-camera.x*rate[0],y:origin[1]-camera.y*rate[1]};
}
