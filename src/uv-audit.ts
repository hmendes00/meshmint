import type {V2} from './types.js';
export type UVTriangle=readonly [V2,V2,V2];
const cr=(a:V2,b:V2,c:V2)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
export function uvArea(t:UVTriangle){return Math.abs(cr(t[0],t[1],t[2]))*.5;}
function overlap(a:UVTriangle,b:UVTriangle){
 let p:readonly V2[]=a;
 const dir=cr(b[0],b[1],b[2])>=0?1:-1;
 for(let i=0;i<3&&p.length;i++){
  const u=b[i],v=b[(i+1)%3],next:V2[]=[];
  for(let j=0;j<p.length;j++){
   const x=p[j],y=p[(j+1)%p.length],s=dir*cr(u,v,x),t=dir*cr(u,v,y);
   if(s>=0)next.push(x);
   if((s>=0)!==(t>=0)){
    const k=s/(s-t);next.push([x[0]+k*(y[0]-x[0]),x[1]+k*(y[1]-x[1])]);
   }
  }
  p=next;
 }
 let sum=0;
 for(let i=1;i+1<p.length;i++)sum+=cr(p[0],p[i],p[i+1]);
 return Math.abs(sum)*.5;
}
export function auditUV(faces:readonly UVTriangle[]){
 const bins=new Map<number,number[]>(),N=64,cell=(n:number)=>Math.max(0,Math.min(N-1,Math.floor(n*N)));
 let area=0,overlaps=0,degenerate=0,outOfBounds=0,pairs=0;
 for(const [i,t] of faces.entries()){
  if(t.some(v=>v.some(x=>!Number.isFinite(x)||x<0||x>1))){outOfBounds++;continue;}
  const d=uvArea(t);
  if(d<1e-12){degenerate++;continue;}area+=d;
  const x=t.map(p=>p[0]),y=t.map(p=>p[1]),candidates=new Set<number>();
  for(let j=cell(Math.min(...x));j<=cell(Math.max(...x));j++)for(let k=cell(Math.min(...y));k<=cell(Math.max(...y));k++){
   const key=j*N+k,b=bins.get(key)??[];for(const index of b)candidates.add(index);b.push(i);bins.set(key,b);
  }
  for(const j of candidates){
   if(++pairs>2_000_000)throw RangeError('UV audit exceeded its triangle comparison budget. Split the job into smaller pages.');
   if(overlap(t,faces[j])>1e-10)overlaps++;
  }
 }
 return {triangles:faces.length,area,overlaps,degenerate,outOfBounds,pairs};
}
