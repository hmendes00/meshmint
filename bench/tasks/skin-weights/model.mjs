// The tail: a 12-sided tube on a three-joint chain with a sway clip. `tail(true)` is the broken export (two rings
// whose weights do not sum to 1, the top ring and tip with no weight); `intended(y)` is what each vertex should carry.
import {gltfDoc} from '../../none.mjs';
const SIDES=12,R=0.06,RINGS=[...Array(10).keys()].map(i=>i/10),TIP=0.97;
export const JOINTS=['Root','Mid','Tip'];
/** Joint weights by name for a vertex at height y, as rigged. */
export function intended(y){
 if(y<=0.2)return {Root:1};if(y<0.4)return {Root:(0.4-y)/0.2,Mid:(y-0.2)/0.2};if(y<=0.5)return {Mid:1};
 if(y<0.7)return {Mid:(0.7-y)/0.2,Tip:(y-0.5)/0.2};return {Tip:1};
}
export function tail(broken=true){
 const d=gltfDoc(),P=[],N=[],J=[],Wt=[],I=[];
 const vert=(p,n)=>{const w=Object.entries(intended(p[1]));let s=1;
  if(broken&&Math.abs(p[1]-0.3)<1e-9)s=0.6;if(broken&&Math.abs(p[1]-0.6)<1e-9)s=1.5;if(broken&&p[1]>0.85)s=0;
  P.push(...p);N.push(...n);J.push(...[0,1,2,3].map(k=>w[k]?JOINTS.indexOf(w[k][0]):0));Wt.push(...[0,1,2,3].map(k=>w[k]?w[k][1]*s:0));return P.length/3-1;};
 const bottom=vert([0,0,0],[0,-1,0]),rings=RINGS.map(y=>[...Array(SIDES).keys()].map(k=>{const a=2*Math.PI*k/SIDES;return vert([R*Math.sin(a),y,R*Math.cos(a)],[Math.sin(a),0,Math.cos(a)]);})),tip=vert([0,TIP,0],[0,1,0]);
 for(let k=0;k<SIDES;k++){const k1=(k+1)%SIDES;
  I.push(bottom,rings[0][k1],rings[0][k]);
  for(let r=0;r+1<rings.length;r++)I.push(rings[r][k],rings[r][k1],rings[r+1][k1],rings[r][k],rings[r+1][k1],rings[r+1][k]);
  I.push(rings.at(-1)[k],rings.at(-1)[k1],tip);}
 const mat=d.material('Scales','#5f8f3a');
 const mesh=d.mesh('Tail',[d.prim({positions:P,indices:I,normals:N,joints:J,weights:Wt,material:mat})]);
 const tipJ=d.node({name:'Tip',translation:[0,0.3,0]}),mid=d.node({name:'Mid',translation:[0,0.3,0],children:[tipJ]}),root=d.node({name:'Root',children:[mid]});
 const ibm=d.accessor([0,0.3,0.6].flatMap(y=>[1,0,0,0,0,1,0,0,0,0,1,0,0,-y,0,1]),'MAT4');
 d.json.skins=[{name:'TailRig',joints:[root,mid,tipJ],inverseBindMatrices:ibm,skeleton:root}];
 const skinned=d.node({name:'TailMesh',mesh,skin:0});
 const q=deg=>[0,0,Math.sin(deg*Math.PI/360),Math.cos(deg*Math.PI/360)],times=d.accessor([0,0.5,1],'SCALAR',5126,{minmax:true});
 d.json.animations=[{name:'Sway',samplers:[{input:times,output:d.accessor([0,20,0].flatMap(q),'VEC4')},{input:times,output:d.accessor([0,30,0].flatMap(q),'VEC4')}],
  channels:[{sampler:0,target:{node:mid,path:'rotation'}},{sampler:1,target:{node:tipJ,path:'rotation'}}]}];
 return d.roots(d.node({name:'Tail',children:[root,skinned]})).glb();
}
