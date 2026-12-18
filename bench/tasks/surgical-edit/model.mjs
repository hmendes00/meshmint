// The pantry: 40 nodes with local transforms, shared meshes (jars, lids, hinges, handles), one shared metal
// material and custom extras, as an artist's export would have. Shared by the start file and the grader.
import {box,gltfDoc} from '../../none.mjs';
export const COLORS={Wood:'#9c6b3f',Paint:'#d9d4c7',Metal:'#7d7f82',Glass:'#a8d0d8',Lid:'#b03a2e',Label:'#f2efe6'};
export const BRASS='#c9a227';
const W=0.8,H=1.8,D=0.4,T=0.02;
export function pantry(){
 const d=gltfDoc(),m=Object.fromEntries(Object.entries(COLORS).map(([n,c])=>[n,d.material(n,c)]));
 const mesh=(name,mat,size,at=[0,0,0])=>d.mesh(name,[d.trisPrim(box(size,at),m[mat],{normals:'flat'})]);
 const jar=mesh('Jar','Glass',[0.08,0.12,0.08],[0,0.06,0]),lid=mesh('Lid','Lid',[0.085,0.02,0.085],[0,0.01,0]);
 const handle=mesh('Handle','Metal',[0.02,0.15,0.03]),hinge=mesh('Hinge','Metal',[0.02,0.08,0.03]),carton=mesh('Carton','Label',[0.12,0.2,0.08],[0,0.1,0]);
 const n=(name,o={})=>d.node({name,...o});
 const part=(name,mat,size,translation,o={})=>n(name,{mesh:mesh(name,mat,size),translation,...o});
 const items=(row,list,make)=>list.map((x,i)=>make('_'+row+'abcd'[i],[x,T/2,0.02]));
 const jars=(row)=>items(row,[-0.27,-0.09,0.09,0.27],(s,t)=>n('Jar'+s,{mesh:jar,translation:t,children:[n('Jar'+s+'_Lid',{mesh:lid,translation:[0,0.12,0]})]}));
 const shelf=(row,y,kids)=>part('Shelf_'+row,'Wood',[W-2*T,T,D-0.02],[0,y,0],{children:kids});
 const root=n('Pantry',{extras:{sku:'PANTRY-02',author:'props-team'},children:[
  n('Carcass',{children:[part('Side_L','Wood',[T,H,D],[-W/2+T/2,H/2,0]),part('Side_R','Wood',[T,H,D],[W/2-T/2,H/2,0]),
   part('Top','Wood',[W,T,D],[0,H-T/2,0]),part('Bottom','Wood',[W,T,D],[0,0.1+T/2,0]),part('Back','Wood',[W,H,0.01],[0,H/2,-D/2+0.005])]}),
  part('Plinth','Paint',[W-0.04,0.1,D-0.04],[0,0.05,0]),part('Crown','Paint',[W+0.04,0.04,D+0.04],[0,H+0.02,0]),
  shelf(1,0.55,jars(1)),shelf(2,0.95,jars(2)),shelf(3,1.35,items(3,[-0.2,0,0.2],(s,t)=>n('Carton'+s,{mesh:carton,translation:t}))),
  n('Door',{translation:[-W/2,0,D/2+0.01],extras:{interact:'open',hinge:'left'},children:[
   part('DoorPanel','Paint',[W,H-0.32,0.02],[W/2,0.3+(H-0.32)/2,0]),n('DoorHandle',{mesh:handle,translation:[W-0.06,1.0,0.025]}),
   n('Hinge_Top',{mesh:hinge,translation:[0,1.6,0]}),n('Hinge_Bottom',{mesh:hinge,translation:[0,0.5,0]})]}),
  n('Drawer',{translation:[0,0.2,D/2+0.01],extras:{interact:'pull'},children:[part('DrawerFront','Paint',[W,0.18,0.02],[0,0,0]),
   n('DrawerHandle',{mesh:handle,translation:[0,0,0.025],rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2]})]}),
  n('Socket_Top',{translation:[0,H+0.04,0],extras:{socket:'top',tag:'stack'}}),
 ]});
 return d.roots(root).glb();
}
/** The nodes that move with the shelf. */
export const MOVED=n=>n==='Shelf_2'||/^Jar_2/.test(n);
