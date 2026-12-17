import type { Part, V2, V3 } from './types.js';
export type WeatherStroke = {
 id:string; material:string; points:readonly V2[]; widths:readonly number[];
 at?:V3; depth?:number;
};
/** Cheap, individually editable tapered facets for stone strata and woven detail.
 * Produces convex strips, one per segment, with shared edges at joints.
 */
export function weatherStrokes({id,material,points,widths,at=[0,0,0],depth=.014}:WeatherStroke):Part[]{
 if(points.length<2||points.length>128||widths.length!==points.length||
    points.some(p=>p.length!==2||p.some(v=>!Number.isFinite(v)))||
    widths.some(x=>!Number.isFinite(x)||x<.0001)||
    !Number.isFinite(depth)||depth<.0001||at.length!==3||at.some(x=>!Number.isFinite(x)))
  throw Error('Weather stroke needs finite points, positive width at each point and positive depth.');
 // Restrict this low-cost helper to monotone X so sections have no overlaps and
 // geometry meets exactly even across large width changes.
 for(let i=1;i<points.length;i++)if(points[i][0]-points[i-1][0]<.0001)
  throw Error('Weather stroke points must increase in X.');
 return points.slice(1).map(([x1,y1],i)=>{
  const [x0,y0]=points[i],w0=widths[i]/2,w1=widths[i+1]/2;
  return {id:id+'-'+i,material,shape:'extrude',at,depth,outline:[[x0,y0-w0],[x1,y1-w1],[x1,y1+w1],[x0,y0+w0]]};
 });
}
