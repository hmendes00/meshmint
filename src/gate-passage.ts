/**
 * A vertical sliding gate in a 2.5D lane. Render and physics read the same
 * sampled lower edge; the caller supplies the actual animated height.
 */
export type GateSpan={x0:number;x1:number;bottom:number};
export type GateActor={x:number;feet:number;height:number;radius:number};
const finite=(values:number[])=>values.every(Number.isFinite);
function valid(g:GateSpan,a:GateActor){
 if(!g||!a||!finite([g.x0,g.x1,g.bottom,a.x,a.feet,a.height,a.radius])||g.x1<=g.x0||a.height<=0||a.radius<=0)
  throw new RangeError('Provide a finite gate span and a positive actor height and radius.');
}
export function gateHeadroom(g:GateSpan,a:GateActor){
 valid(g,a);
 return g.bottom-a.feet-a.height;
}
/** Stops a descending gate before hitting an actor beneath its slab. */
export function gateCanDescend(g:GateSpan,a:GateActor,lowerEdge:number){
 valid(g,a);
 if(!Number.isFinite(lowerEdge)||lowerEdge>g.bottom+1e-6)throw new RangeError('Supply a prospective lower edge at or below the current edge.');
 return a.x+a.radius<=g.x0||a.x-a.radius>=g.x1||lowerEdge>=a.feet+a.height;
}
/** Sweep horizontally instead of testing the end pose, so fast actors cannot tunnel. */
export function sweepGate(g:GateSpan,a:GateActor,nextX:number){
 const clearance=gateHeadroom(g,a);
 if(!Number.isFinite(nextX))throw new RangeError('Supply a finite target X.');
 const l=g.x0-a.radius,r=g.x1+a.radius;
 let x=nextX;
 if(clearance<0){
  if(a.x<=l&&nextX>l)x=l;
  else if(a.x>=r&&nextX<r)x=r;
  else if(a.x>l&&a.x<r&&nextX>l&&nextX<r)x=a.x;
 }
 return {x,blocked:x!==nextX,clearance};
}
