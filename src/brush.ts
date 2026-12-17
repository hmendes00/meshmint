/** Sparse brush coverage for one group. Overlapping segments combine by max,
 * not alpha addition, so changing control point density does not darken joints. */
export type BrushKnot=readonly [x:number,y:number,radius:number];
export type BrushPath=readonly BrushKnot[];
type Bounds={x0:number;y0:number;x1:number;y1:number};
type Segment=Bounds&{a:BrushKnot;b:BrushKnot};
type Tile=Bounds&{segments:Segment[]};
const area=({x0,x1,y0,y1}:Bounds)=>(x1-x0)*(y1-y0);
const cover=(a:Bounds,b:Bounds)=>{
 a.x0=Math.min(a.x0,b.x0);a.y0=Math.min(a.y0,b.y0);
 a.x1=Math.max(a.x1,b.x1);a.y1=Math.max(a.y1,b.y1);
};
export function prepareBrush(paths:readonly BrushPath[],w:number,h:number,maxWork=Infinity){
 const segments:Segment[]=[],bounds={x0:w,y0:h,x1:0,y1:0};let work=0;
 for(const path of paths)for(let i=0;i<path.length-1;i++){
  const p=path[Math.max(0,i-1)],a=path[i],b=path[i+1],q=path[Math.min(path.length-1,i+2)];
  const steps=Math.max(1,Math.min(16,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/5)));
  let prev=a;
  for(let n=1;n<=steps;n++){
   const t=n/steps, t2=t*t, t3=t2*t;
   const curve=(k:0|1)=>.5*((2*a[k])+(-p[k]+b[k])*t+(2*p[k]-5*a[k]+4*b[k]-q[k])*t2+(-p[k]+3*a[k]-3*b[k]+q[k])*t3);
   const end:BrushKnot=n===steps?b:[curve(0),curve(1),a[2]+(b[2]-a[2])*t];
   const r=Math.max(prev[2],end[2])+1,x0=Math.max(0,Math.floor(Math.min(prev[0],end[0])-r)),
    y0=Math.max(0,Math.floor(Math.min(prev[1],end[1])-r)),x1=Math.min(w,Math.ceil(Math.max(prev[0],end[0])+r)),
    y1=Math.min(h,Math.ceil(Math.max(prev[1],end[1])+r));
   if(x0<x1&&y0<y1){
    const s={a:prev,b:end,x0,y0,x1,y1};
    work+=area(s);
    if(work>maxWork)return {tiles:[],work};
    cover(bounds,s);segments.push(s);
   }
   prev=end;
  }
 }
 if(!segments.length)return {tiles:[],work};
 const tileSize=128;
 if(area(bounds)<=tileSize**2)return {tiles:[{...bounds,segments}],work:work+area(bounds)};
 // Keep sparse marks sparse. Each pixel is visited once per stroke group and
 // max coverage is still resolved before alpha, even at a tile boundary.
 const index=new Map<number,Tile>(),columns=Math.ceil(w/tileSize);
 for(const s of segments){
  for(let y=Math.floor(s.y0/tileSize);y*tileSize<s.y1;y++)
   for(let x=Math.floor(s.x0/tileSize);x*tileSize<s.x1;x++){
    const key=y*columns+x,clip={a:s.a,b:s.b,x0:Math.max(s.x0,x*tileSize),y0:Math.max(s.y0,y*tileSize),
     x1:Math.min(s.x1,(x+1)*tileSize),y1:Math.min(s.y1,(y+1)*tileSize)};
    const tile=index.get(key);
    if(!tile){index.set(key,{...clip,segments:[clip]});continue;}
    cover(tile,clip);tile.segments.push(clip);
   }
 }
 const tiles=[...index.values()];
 for(const tile of tiles)work+=area(tile);
 return {tiles,work};
}
const clamp=(x:number)=>Math.min(1,Math.max(0,x));
const smooth=(t:number)=>t*t*(3-2*t);
function hash(i:number){i=Math.imul(i^(i>>>16),0x7feb352d);i=Math.imul(i^(i>>>15),0x846ca68b);return ((i^(i>>>16))>>>0)/0xffffffff;}
function noise(x:number,y:number,period:number,seed:number){
 x/=period;y/=period;
 const ix=Math.floor(x),iy=Math.floor(y),tx=smooth(x-ix),ty=smooth(y-iy);
 const g=(a:number,b:number)=>hash((Math.imul(a,73856093)^Math.imul(b,19349663))^seed);
 const m=g(ix,iy)*(1-tx)+g(ix+1,iy)*tx,n=g(ix,iy+1)*(1-tx)+g(ix+1,iy+1)*tx;
 return m*(1-ty)+n*ty;
}
export function drawBrush(tiles:readonly Tile[],w:number,feather:number,roughness:number,seed:number,
 visit:(index:number,coverage:number)=>void){
 for(const tile of tiles)drawBrushTile(tile,w,feather,roughness,seed,visit);
}
function drawBrushTile({segments,x0,x1,y0,y1}:Tile,w:number,feather:number,roughness:number,seed:number,
 visit:(index:number,coverage:number)=>void){
 const stride=x1-x0;
 const field=new Float32Array(stride*(y1-y0));
 const grit=roughness?Float32Array.from(field,(_,i)=>{
  const x=x0+i%stride,y=y0+Math.floor(i/stride);
  return .6*noise(x,y,11,seed)+.3*noise(x,y,3,seed^3907)+.1*hash((y*w+x)^seed);
 }):undefined;
 for(const s of segments){
  const [ax,ay,ar]=s.a,[bx,by,br]=s.b,dx=bx-ax,dy=by-ay,len=dx*dx+dy*dy;
  for(let y=s.y0;y<s.y1;y++)for(let x=s.x0;x<s.x1;x++){
   const px=x+.5-ax,py=y+.5-ay,t=len?clamp((px*dx+py*dy)/len):+(br>ar),i=(y-y0)*stride+x-x0;
   const rr=(ar+(br-ar)*t)*(1-roughness*(grit?.[i]??0)*.65);
   const d=Math.hypot(px-dx*t,py-dy*t);
   const a=smooth(clamp((rr+.5-d)/(Math.max(1,rr*feather))));
   if(a>field[i])field[i]=a;
  }
 }
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
  const i=(y-y0)*stride+x-x0;
  if(field[i])visit(y*w+x,field[i]*(1-roughness*(grit?.[i]??0)*.8));
 }
}
