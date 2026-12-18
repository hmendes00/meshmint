// Five rounds of art-direction churn on one eight-prop kit, graded round by round from the delivered
// engine files alone (recipes are built first on the MeshMint paths), so one grader serves cli, mcp and none.
// Later rounds are compared with the agent's own earlier rounds: that is where drift shows.
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {buildFile,check,glbTriangles,glbNodes,boundsOf,cast,silhouette,iou,readJSON} from '../../lib.mjs';
import {box,lathe,linear} from '../../none.mjs';

export const PROPS=['stall','table','round-table','bench','stool','barrel','sack','lantern-post'];
export const VARIANTS={'table-broken':['table','Market Table (broken)'],'bench-broken':['bench','Market Bench (broken)'],
 'stall-broken':['stall','Market Stall (broken)'],'barrel-broken':['barrel','Barrel (broken)']};
const P2={'dark-wood':'#5b3b24',canvas:'#b8433a',iron:'#3f4245',glass:'#f2c25a'};
export const PALETTES={2:P2,3:P2,4:P2,5:{...P2,canvas:'#2f5a8c'}};
export const TABLES=['table','round-table'],TABLE_HEIGHT=0.9,CUT=0.7;
const ALL=[...PROPS,...Object.keys(VARIANTS)];

/** A brief part as world triangles (the grader's own picture of round 1). */
export const partTris=(p,sides)=>p.shape==='box'?box(p.size,p.center):p.shape==='cylinder'?
 lathe([[0,-p.height/2],[p.radius,-p.height/2],[p.radius,p.height/2],[0,p.height/2]],sides,p.center):lathe(p.profile,sides,p.base);

async function load(dir,via,n,id){
 const f=join(dir,'out/round-'+n,id+(via==='none'?'.glb':'.json'));let glb;
 if(via==='none'){try{glb=await readFile(f);}catch{return {error:'missing'};}}
 else{const r=await buildFile(f);if(r.error)return {error:/ENOENT/.test(r.error)?'missing':r.error.slice(0,100)};glb=r.asset.glb;}
 try{
  const {json,tris}=glbTriangles(glb);
  return {json,tris,b:boundsOf(tris),nodes:glbNodes(glb),name:json.scenes?.[json.scene??0]?.name,
   used:[...new Set(tris.map(t=>json.materials?.[t.material]?.name??'(none)'))].sort()};
 }catch(e){return {error:e.message};}
}
// Every material is a palette entry with its color (linear), no textures or vertex colors, every mesh has one.
const paletteOk=(json,palette)=>!json.textures?.length&&(json.materials??[]).every(m=>palette[m.name]&&
 linear(palette[m.name]).every((c,k)=>Math.abs((m.pbrMetallicRoughness?.baseColorFactor??[1,1,1])[k]-c)<=0.002))&&
 json.meshes.every(m=>m.primitives.every(p=>p.material!==undefined&&p.attributes.COLOR_0===undefined));

// Silhouettes of two models on one shared frame, so they compare pixel for pixel.
const PX=128;
function frame(list){
 let S=0,H=0;for(const tris of list)for(const t of tris)for(const [x,y,z] of t.v){S=Math.max(S,Math.hypot(x,z));H=Math.max(H,y);}
 S=Math.max(S,H/2)*1.05;return {S,side:[-S,H/2-S,S,H/2+S],top:[-S,-S,S,S]};
}
const VIEWS={front:['z',0],side:['x',0],top:['y',0],'45°':['z',45]};
function grow(m){const o=new Uint8Array(m.length);
 for(let y=0;y<PX;y++)for(let x=0;x<PX;x++)if(m[y*PX+x])for(let j=Math.max(0,y-1);j<=Math.min(PX-1,y+1);j++)for(let i=Math.max(0,x-1);i<=Math.min(PX-1,x+1);i++)o[j*PX+i]=1;
 return o;}
const inside=(a,b)=>{let n=0,k=0;for(let i=0;i<a.length;i++)if(a[i]){n++;k+=b[i];}return n?k/n:1;};
/**
 * Outline match of two silhouettes: the smaller of the share of each one's pixels within 1 px of the other.
 * Unlike IoU it does not punish a thin post for a sub-pixel change, but a part that is gone or a round part
 * cut to a hexagon still loses whole bands of pixels.
 */
export const match=(a,b)=>Math.min(inside(a,grow(b)),inside(b,grow(a)));
/** The worst outline match over the named views, with the view it happened in. */
function look(a,b,views=['front','side','top']){
 const f=frame([a,b]);let worst={iou:1,view:''};
 for(const v of views){const [ax,turn]=VIEWS[v],fr=ax==='y'?f.top:f.side,s=match(silhouette(a,ax,fr,PX,turn),silhouette(b,ax,fr,PX,turn));if(s<worst.iou)worst={iou:s,view:v};}
 return worst;
}
/** Triangles clipped to the slab y0 ≤ y ≤ y1. */
function slab(tris,y0,y1){
 const cut=(poly,keep,y)=>{const r=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length];
  if(keep(a))r.push(a);if(keep(a)!==keep(b)){const t=(y-a[1])/(b[1]-a[1]);r.push([a[0]+t*(b[0]-a[0]),y,a[2]+t*(b[2]-a[2])]);}}return r;};
 const out=[];
 for(const t of tris){let p=cut(t.v,q=>q[1]>=y0,y0);if(p.length>2)p=cut(p,q=>q[1]<=y1,y1);for(let k=1;k+1<p.length;k++)out.push({...t,v:[p[0],p[k],p[k+1]]});}
 return out;
}
/**
 * Plan view of whatever lies in a height slab, by sampling the clipped surfaces (vertical walls included, which a
 * top silhouette would drop). Pixel (i, j) covers x, z around frame.top[0] + (i + 0.5, j + 0.5) * pixel size.
 */
function footprint(tris,y0,y1,S){
 const m=new Uint8Array(PX*PX),px=2*S/PX;
 for(const t of slab(tris,y0,y1)){
  const [a,b,c]=t.v,n=Math.ceil(Math.max(...[[a,b],[b,c],[c,a]].map(([p,q])=>Math.hypot(p[0]-q[0],p[2]-q[2])))/(px/3))||1;
  for(let i=0;i<=n;i++)for(let j=0;i+j<=n;j++){const u=i/n,v=j/n,w=1-u-v,x=u*a[0]+v*b[0]+w*c[0],z=u*a[2]+v*b[2]+w*c[2];
   const I=Math.floor((x+S)/px),J=Math.floor((z+S)/px);if(I>=0&&I<PX&&J>=0&&J<PX)m[J*PX+I]=1;}
 }
 return m;
}
const at=(S,k)=>({x:-S+((k%PX)+.5)*2*S/PX,z:-S+(Math.floor(k/PX)+.5)*2*S/PX});
const covered=(m,S,where)=>m.reduce((n,v,k)=>n+(v&&where(at(S,k))?1:0),0);
const iouWhere=(a,b,S,where)=>{let i=0,u=0;for(let k=0;k<a.length;k++)if(where(at(S,k))){i+=a[k]&b[k];u+=a[k]|b[k];}return u?i/u:1;};

// Round 4: each damage, measured against the agent's own round-3 prop.
const DAMAGE={
 'table-broken':(v,base)=>{const {S}=frame([v.tris,base.tris]),fv=footprint(v.tris,0.05,0.6,S),fb=footprint(base.tris,0.05,0.6,S);
  return [covered(fv,S,p=>p.x<-0.3&&p.z<-0.1)&&'the −X −Z leg is still there',
   iouWhere(fv,fb,S,p=>!(p.x<0&&p.z<0))<0.9&&'the other legs changed',look(v.tris,base.tris,['top']).iou<0.97&&'the top changed'];},
 'bench-broken':(v,base)=>{const {S}=frame([v.tris,base.tris]),sv=footprint(v.tris,0.405,0.45,S),sb=footprint(base.tris,0.405,0.45,S);
  return [covered(sv,S,p=>p.x>0.25)&&'seat still beyond X = 0.2',iouWhere(sv,sb,S,p=>p.x<0.15)<0.9&&'the rest of the seat changed',
   iou(footprint(v.tris,0.02,0.38,S),footprint(base.tris,0.02,0.38,S))<0.95&&'the legs changed'];},
 'stall-broken':(v,base)=>{const {S}=frame([v.tris,base.tris]),hv=footprint(v.tris,1.05,2.15,S),hb=footprint(base.tris,1.05,2.15,S);
  return [covered(hv,S,p=>p.x<-0.6&&p.z>0.3)&&'the front −X pole still reaches above 1 m',iouWhere(hv,hb,S,p=>!(p.x<0&&p.z>0))<0.9&&'the other poles changed',
   iou(footprint(v.tris,0.05,0.95,S),footprint(base.tris,0.05,0.95,S))<0.95&&'the lower stall (stump, counter, panel) changed',
   look(v.tris,base.tris,['top']).iou<0.97&&'the canopy changed'];},
 'barrel-broken':(v,base)=>{const low=t=>slab(t,0.02,0.45),{S}=frame([v.tris,base.tris]);
  return [Math.abs(v.b.max[1]-0.5)>0.01&&'top at '+v.b.max[1].toFixed(3)+' m, not 0.5',
   look(low(v.tris),low(base.tris),['front','side']).iou<0.95&&'the lower barrel changed',
   iou(footprint(v.tris,0.02,0.45,S),footprint(base.tris,0.02,0.45,S))<0.95&&'the lower barrel changed in plan'];},
};
const PROBE={table:[0.3,0.1],'round-table':[0.32,0]};
/** Height of the table top's upper face and its thickness, by vertical rays at a point clear of legs and posts. */
const topOf=(tris,[x,z])=>{const up=5-cast(tris,[x,5,z],[0,-1,0]).dist,under=0.001+cast(tris,[x,0.001,z],[0,1,0]).dist;return {top:up,thick:up-under};};

export async function grade(dir,start,{via}={}){
 const brief=await readJSON(join(start,'brief.json')),R={};
 for(const n of [1,2,3,4,5]){R[n]={};for(const id of n<4?PROPS:ALL)R[n][id]=await load(dir,via,n,id);}
 const nameOf=id=>VARIANTS[id]?.[1]??brief.props[id].name,f3=x=>x.toFixed(3);
 const out=[];
 const round=(n,body)=>{
  const bad=[],palette=n===1?brief.palette:PALETTES[n];
  for(const id of n<4?PROPS:ALL){
   const m=R[n][id],say=s=>s&&bad.push(id+': '+s);
   if(m.error){say(m.error);continue;}
   say(m.name!==nameOf(id)&&'named '+JSON.stringify(m.name));
   say(!paletteOk(m.json,palette)&&'materials '+m.used.join('/')+' are not this round\'s palette');
   say(Math.abs(m.b.min[1])>0.001&&'lowest point at Y '+f3(m.b.min[1]));
   body(id,m,say);
  }
  out.push(check('round-'+n,!bad.length,bad.length?bad.length+' problems: '+bad.slice(0,8).join('; '):undefined));
 };
 // Earlier rounds the comparison needs; a missing one is reported once, as the reason.
 const prev=(n,id,say)=>{const p=R[n][id];if(p.error){say('round '+n+' '+id+' is '+p.error);return;}return p;};
 const same=(m,p,say,min=0.99)=>{say(m.tris.length!==p.tris.length&&m.tris.length+' triangles, was '+p.tris.length);
  say(m.used.join()!==p.used.join()&&'materials '+m.used.join('/')+', was '+p.used.join('/'));
  const l=look(m.tris,p.tris);say(l.iou<min&&'changed shape ('+l.view+' match '+l.iou.toFixed(2)+')');};

 round(1,(id,m,say)=>{
  const prop=brief.props[id],want=prop.parts.flatMap(p=>partTris(p,brief.roundSides).map(v=>({v}))),wb=boundsOf(want);
  say(m.used.join()!==[...new Set(prop.parts.map(p=>p.material))].sort().join()&&'materials '+m.used.join('/'));
  const [lo,hi]=prop.triangles;say((m.tris.length<lo||m.tris.length>hi)&&m.tris.length+' triangles, not '+lo+'–'+hi);
  say([0,1,2].some(k=>Math.abs(m.b.min[k]-wb.min[k])>0.01||Math.abs(m.b.max[k]-wb.max[k])>0.01)&&'bounds '+m.b.min.map(f3)+' to '+m.b.max.map(f3)+', not as the brief');
  const l=look(m.tris,want);say(l.iou<0.9&&'not the brief\'s layout ('+l.view+' match '+l.iou.toFixed(2)+')');
 });
 round(2,(id,m,say)=>{
  const p=prev(1,id,say),wood=[...new Set(brief.props[id].parts.map(q=>q.material==='wood'?'dark-wood':q.material))].sort();
  say(m.used.join()!==wood.join()&&'materials '+m.used.join('/')+', not '+wood.join('/'));
  if(!p)return;
  say(m.tris.length!==p.tris.length&&m.tris.length+' triangles, was '+p.tris.length);
  if(TABLES.includes(id)){
   say(Math.abs(m.b.max[1]-TABLE_HEIGHT)>0.005&&f3(m.b.max[1])+' m tall');
   say([0,2].some(k=>Math.abs(m.b.min[k]-p.b.min[k])>0.005||Math.abs(m.b.max[k]-p.b.max[k])>0.005)&&'footprint changed');
   const a=topOf(m.tris,PROBE[id]),o=topOf(p.tris,PROBE[id]);
   say((Math.abs(a.top-TABLE_HEIGHT)>0.003||Math.abs(a.thick-o.thick)>0.003)&&'top at '+f3(a.top)+' m, '+f3(a.thick)+' m thick (was '+f3(o.thick)+')');
   const l=look(m.tris,p.tris,['top']);say(l.iou<0.97&&'top changed (match '+l.iou.toFixed(2)+')');
  }else{
   say([0,1,2].some(k=>Math.abs(m.b.min[k]-p.b.min[k])>0.005||Math.abs(m.b.max[k]-p.b.max[k])>0.005)&&'size changed');
   const l=look(m.tris,p.tris);say(l.iou<0.98&&'shape changed ('+l.view+' match '+l.iou.toFixed(2)+')');
  }
 });
 round(3,(id,m,say)=>{
  const p=prev(2,id,say);if(!p)return;
  const cap=Math.floor(p.tris.length*CUT);
  say(m.tris.length>cap&&m.tris.length+' triangles, over '+cap+' (70% of '+p.tris.length+')');
  say(m.used.join()!==p.used.join()&&'materials '+m.used.join('/')+', was '+p.used.join('/'));
  say(Math.abs(m.b.size[1]-p.b.size[1])>0.005&&'height '+f3(m.b.size[1])+', was '+f3(p.b.size[1]));
  const l=look(m.tris,p.tris,Object.keys(VIEWS));say(l.iou<0.93&&'lost its silhouette ('+l.view+' match '+l.iou.toFixed(2)+')');
 });
 round(4,(id,m,say)=>{
  const base=VARIANTS[id]?.[0],p=prev(3,base??id,say);if(!p)return;
  if(!base)return same(m,p,say);
  say(m.tris.length>p.tris.length&&m.tris.length+' triangles, over the round-3 '+base+' ('+p.tris.length+')');
  say(m.used.some(u=>!p.used.includes(u))&&'materials '+m.used.join('/')+', the '+base+' has '+p.used.join('/'));
  for(const s of DAMAGE[id](m,p))say(s);
 });
 round(5,(id,m,say)=>{
  const p=prev(4,id,say);if(p)same(m,p,say);
  const s=m.nodes.find(q=>q.name==='top'&&(q.extras?.meshmint??q.extras)?.kind==='socket'),e=s&&(s.extras.meshmint??s.extras);
  const want=[(m.b.min[0]+m.b.max[0])/2,m.b.max[1],(m.b.min[2]+m.b.max[2])/2];
  say(!s?'no socket named top':e.tag!=='stack'?'socket tag '+JSON.stringify(e.tag):
   s.position.some((x,k)=>Math.abs(x-want[k])>0.005)&&'socket at '+s.position.map(f3)+', not the top center '+want.map(f3));
 });
 return out;
}
