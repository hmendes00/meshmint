export type LandingImpact={absorb:number;recover:number;drop:number;forward:number;lean:number;follow:number;delay:number};
const smooth=(x:number)=>x*x*(3-2*x);
const inRange=(x:number,lo:number,hi:number)=>Number.isFinite(x)&&x>=lo&&x<=hi;
/** Pose offsets after the physical touchdown. Keep feet anchored separately. */
export function landingImpact(o:LandingImpact){
 if(!o||!inRange(o.absorb,.01,1)||!inRange(o.recover,.02,2)||!inRange(o.drop,0,5)||
    !inRange(o.forward,-5,5)||!inRange(o.lean,-120,120)||!inRange(o.follow,-180,180)||!inRange(o.delay,0,o.recover-.01))
  throw new RangeError('Use finite compression distances/angles, positive absorb and recover durations, and a follow delay shorter than recovery.');
 const {absorb,recover,drop,forward,lean,follow,delay}=o;
 const total=absorb+recover;
 const pulse=(t:number,a:number,b:number,c:number)=>t<=a||t>=c?0:t<b?smooth((t-a)/(b-a)):1-smooth((t-b)/(c-b));
 return {duration:total,sample(age:number,intensity=1){
  if(!Number.isFinite(age)||!inRange(intensity,0,1))throw new RangeError('Use a finite landing age and normalized impact intensity.');
  const base=pulse(age,0,absorb,total)*intensity, secondary=pulse(age,delay,absorb+delay,total)*intensity;
  return {pelvisY:base===0?0:-drop*base,pelvisX:forward*base,lean:lean*base,follow:follow*secondary};
 }};
}
