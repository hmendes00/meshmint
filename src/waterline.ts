/** Orthographic ink bands. Coordinates and mark density are screen-space:
 * nothing widens, rises toward a horizon, or gets closer to the viewer. */
const unit=(n:number)=>Math.max(0,Math.min(1,n));
const hash=(seed:number,mark:number,field:number)=>{
 let n=seed^Math.imul(mark,0x9e3779b9)^Math.imul(field,0x85ebca6b);
 n=Math.imul(n^(n>>>16),0x7feb352d);n=Math.imul(n^(n>>>15),0x846ca68b);
 return ((n^(n>>>16))>>>0)/0x100000000;
};
export function waterRipples(width:number,height:number,line:number,band:number,spacing:number,seed:number,phase:number,originX:number){
 const rowStart=Math.floor(line),rows=Math.min(height-rowStart,Math.ceil(line+band)-rowStart);
 const marks=new Float32Array(band&&rows>0?width*rows:0);
 if(!marks.length)return {rowStart,marks};
 const angle=(phase===1?0:phase)*Math.PI*2;
 const lanes=Math.max(1,Math.ceil(band/3.7));
 for(let lane=0;lane<lanes;lane++){
  const localY=(lane+.25)*band/lanes;
  const fade=(1-localY/band)**1.55;
  // Key the cell to shared plate coordinates, even when only a camera crop
  // is being painted. Neighboring crops include overlapping long dashes.
  for(let cell=Math.floor(originX/spacing)-2;cell<Math.ceil((originX+width)/spacing)+2;cell++){
   const mark=lane*3311+cell;
   if(hash(seed,mark,0)>(lane===0?.82:.68))continue;
   const swing=angle+hash(seed,mark,4)*Math.PI*2;
   const x=(cell+.22+hash(seed,mark,1)*.55)*spacing+Math.sin(swing)*spacing*.12-originX;
   const span=(.19+hash(seed,mark,2)*.53)*spacing;
   const y=line+localY+(hash(seed,mark,3)-.5)*Math.min(.9,band*.18);
   const half=.38+hash(seed,mark,5)*.37;
   const weight=fade*(.35+hash(seed,mark,6)*.65)*(.81+Math.cos(swing)*.19);
   for(let yy=Math.max(rowStart,Math.floor(y-half-.5));yy<Math.min(height,Math.ceil(y+half+.5),rowStart+rows);yy++){
    const yyCoverage=unit(half+.5-Math.abs(yy+.5-y));
    if(!yyCoverage||yy+.5<line||yy+.5>=line+band)continue;
    for(let xx=Math.max(0,Math.floor(x));xx<Math.min(width,Math.ceil(x+span));xx++){
     const d=(xx+.5-x)/span, taper=unit(Math.min(d,1-d)*span/1.7);
     const coverage=weight*taper*yyCoverage*(.7+.3*hash(seed,mark,7+Math.floor((xx-x)*.75)));
     const i=(yy-rowStart)*width+xx;
     marks[i]=Math.max(coverage,marks[i]);
    }
   }
  }
 }
 return {rowStart,marks};
}
