import type {V2} from './types.js';
import {RecipeError} from './compile.js';

export type StoneCourse={
 id:string; from:V2; to:V2; count:number; height:number; gap:number;
 seed?:number; variation?:number; widths?:readonly number[];
};
export type CourseStone={
 id:string; span:V2; center:V2; body:V2[]; face:V2[]; rim:V2[]; tone:number;
};
const fail=(field:string,message:string):never=>{
 throw new RecipeError([{code:'STONE_COURSE',path:'$course.'+field,message,severity:'error'}]);
};
const between=(a:V2,b:V2,t:number):V2=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
const number=(x:unknown,min:number,max:number,field:string):number=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max
 ?x:fail(field,`Expected a finite number from ${min} to ${max}.`);
const integer=(x:unknown,min:number,max:number,field:string)=>{
 const q=number(x,min,max,field);return Number.isInteger(q)?q:fail(field,'Use a whole number.');
};
const pair=(x:unknown,field:string):V2=>Array.isArray(x)&&x.length===2?
 [number(x[0],-10000,10000,field+'.0'),number(x[1],-10000,10000,field+'.1')]:fail(field,'Use a local [x,y] point.');
function hash(i:number){
 i=Math.imul(i^(i>>>16),0x7feb352d);i=Math.imul(i^(i>>>15),0x846ca68b);
 return ((i^(i>>>16))>>>0)/0x100000000;
}
/** Local 2D stones with independent, named geometry for base, face and edge.
 * All span bounds are measured along from→to. Adjacent bodies never cross seams. */
export function stoneCourse(options:StoneCourse):CourseStone[]{
 const {id}=options;
 if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,67}$/.test(id))return fail('id','Use a stable ID containing letters, numbers, dots, dashes or underscores.');
 const a=pair(options.from,'from'),b=pair(options.to,'to'),count=integer(options.count,1,128,'count');
 const height=number(options.height,.01,2000,'height'),seed=integer(options.seed??0,0,0x7fffffff,'seed');
 const variation=number(options.variation??.57,0,1,'variation'),gap=number(options.gap,0,1000,'gap');
 const x=b[0]-a[0],y=b[1]-a[1],len=Math.hypot(x,y),usable=len-gap*(count-1);
 if(usable/count<.01)return fail('gap','The endpoint span must leave at least 0.01 units per stone after seams.');
 const ux=x/len,uy=y/len,nx=-uy,ny=ux;
 if(options.widths!==undefined&&(!Array.isArray(options.widths)||options.widths.length!==count))return fail('widths','Match one positive width weight to every stone.');
 const weights=Array.from({length:count},(_,i)=>options.widths===undefined?
  1+variation*(hash(seed^Math.imul(i+1,11329))*2-1)*.64:number(options.widths[i],.15,5,'widths.'+i));
 const total=weights.reduce((z,w)=>z+w,0);
 if(usable*Math.min(...weights)/total<.01)return fail('widths','Some stones are under 0.01 units wide; use less variation or a longer span.');
 const world=([u,v]:V2):V2=>[a[0]+ux*u+nx*v,a[1]+uy*u+ny*v];
 let cursor=0;
 return weights.map((weight,i)=>{
  const start=cursor,end=i===count-1?len:start+weight/total*usable,w=end-start;
  cursor=end+gap;
  const rnd=(k:number)=>hash(seed^Math.imul(i+1,453157)^Math.imul(k+1,710989));
  const hr=height*(.5+variation*(rnd(1)-.5)*.22),rise=height*(rnd(11)-.5)*variation*.25;
  const y0=-hr+rise,y1=hr+rise;
  const sh=(n:number)=>variation*(rnd(n)-.5);
  const outline:V2[]=[
   [0,rise+hr*.02],[w*(.075+sh(2)*.08),y0+hr*(.39+sh(3)*.48)],
   [w*(.24+sh(4)*.13),y0+hr*(.03+sh(5)*.22)], [w*(.67+sh(6)*.27),y0+hr*(.08+sh(7)*.45)],
   [w*(.90+sh(8)*.10),y0+hr*(.40+sh(9)*.43)], [w,rise+hr*(.02+sh(10)*.4)],
   [w*(.87+sh(12)*.14),y1-hr*(.32+sh(13)*.4)],[w*(.57+sh(14)*.26),y1-hr*(.08+sh(15)*.28)],
   [w*(.15+sh(16)*.15),y1-hr*(.19+sh(17)*.32)]
  ];
  const c:V2=[w*.5,rise],rounded:V2[]=[],n=outline.length;
  // Modest corner rounding leaves broad flats and never exits the allocated span.
  for(let j=0;j<n;j++){
   const v=outline[j],factor=.18+sh(j+30)*.12;
   const p=between(v,outline[(j+n-1)%n],factor),q=between(v,outline[(j+1)%n],factor);
   rounded.push(p,q);
  }
  const place=(v:V2)=>world([v[0]+start,v[1]]),outer=rounded.map(place);
  const face=rounded.map(v=>place(between(v,c,.13+variation*rnd(20)*.12)));
  // Deliberately broken short rim, no uniform highlight around the entire rock.
  const r0=1+(rnd(22)>.8?1:0),r1=7+(rnd(23)>.48?2:0),segment=rounded.slice(r0,r1);
  const rim=[...segment.map((v,k)=>place(between(v,c,.13+.06*(k%3===1?1:0)))),
   ...segment.slice().reverse().map((v,k)=>place(between(v,c,.23+.11*Math.sin(Math.PI*(k+1)/(segment.length+1)))))];
  return {id:id+'-'+(i+1).toString().padStart(2,'0'),span:[start,end],center:place(c),body:outer,face,rim,tone:rnd(24)} as const;
 });
}
