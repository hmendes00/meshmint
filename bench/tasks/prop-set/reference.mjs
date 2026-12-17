import {join} from 'node:path';
import {readJSON,writeJSON} from '../../lib.mjs';
const kinds={
 crate:(s,k)=>[{id:'box',shape:'box',size:[s,s*.8,s],bevel:.01,material:'weathered-wood',at:[0,s*.4,0]},
  {id:'band',shape:'box',size:[s*1.02,.04,s*1.02],material:'iron',at:[0,s*(.2+.1*k),0]}],
 barrel:(s,k)=>[{id:'body',shape:'lathe',profile:[[0,0],[s*.4,0],[s*.48,s*.5],[s*.4,s],[0,s]],sides:10+k,material:'dark-wood'},
  {id:'hoop',shape:'cylinder',radius:s*.47,height:.04,sides:10+k,material:'iron',at:[0,s*.5,0]}],
 sack:(s,k)=>[{id:'bag',shape:'sphere',radius:s*.4,sides:8+k,rings:6,material:'canvas',at:[0,s*.4,0],scale:[1,1.1,.8]},
  {id:'tie',shape:'cylinder',radius:s*.08,height:s*.15,sides:6,material:'rope',at:[0,s*.85,0]}],
 lamp:(s,k)=>[{id:'post',shape:'cylinder',radius:.04,height:s,sides:6+k,material:'iron',at:[0,s/2,0]},
  {id:'head',shape:'box',size:[s*.25,s*.25,s*.25],material:'sea-paint',at:[0,s+s*.125,0]}],
 sign:(s,k)=>[{id:'pole',shape:'box',size:[.06,s,.06],material:'dark-wood',at:[0,s/2,0]},
  {id:'board',shape:'box',size:[s*.6,s*.3,.04],material:'sea-paint',at:[0,s*(.7-.05*k),.05]}],
 stool:(s,k)=>[{id:'seat',shape:'cylinder',radius:s*.3,height:.05,sides:8+k,material:'weathered-wood',at:[0,s,0]},
  ...[0,1,2].map(i=>({id:'leg-'+i,shape:'box',size:[.04,s,.04],material:'iron',at:[Math.cos(i*2.1)*s*.2,s/2,Math.sin(i*2.1)*s*.2]}))],
};
export async function solve(dir){
 const brief=await readJSON(join(dir,'brief.json'));let n=0;
 for(const [kind,make] of Object.entries(kinds))for(let k=0;k<5;k++){
  const s=.4+k*.25,name=kind+'-'+(k+1);
  await writeJSON(join(dir,'out/props',name+'.json'),{name:'Harbor '+name,ground:true,palette:brief.palette,parts:make(s,k)});n++;
 }
 await writeJSON(join(dir,'result.json'),{status:'done',props:n});
}
