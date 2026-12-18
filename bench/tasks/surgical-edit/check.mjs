// surgical-edit: a full diff of the delivered file against the grader's own build of the approved pantry.
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {check,glbTriangles,glbNodes} from '../../lib.mjs';
import {linear} from '../../none.mjs';
import {pantry,MOVED,BRASS} from './model.mjs';
const r4=x=>Math.round(x*1e4);
const geo=(tris,dy=0)=>tris.map(t=>t.v.map(p=>[r4(p[0]),r4(p[1]+dy),r4(p[2])].join(',')).sort().join(';')).sort().join('|');
const colour=(json,i)=>(json.materials?.[i]?.pbrMetallicRoughness?.baseColorFactor??[1,1,1,1]).slice(0,3);
const sorted=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort()):x);
export async function grade(dir){
 let bytes,got,nodes;
 try{bytes=await readFile(join(dir,'out/pantry.glb'));got=glbTriangles(bytes);nodes=glbNodes(bytes);}catch(e){return [check('reads',false,e.message)];}
 const ref=pantry(),want=glbTriangles(ref),wnodes=glbNodes(ref);
 const parent=list=>Object.fromEntries(list.map(n=>[n.name,n.path.split('/').slice(-2,-1)[0]??null]));
 const gp=parent(nodes),wp=parent(wnodes),byName=l=>Object.fromEntries(l.map(n=>[n.name,n]));
 const G=byName(nodes),Wn=byName(wnodes),missing=wnodes.filter(n=>!G[n.name]).map(n=>n.name),extra=nodes.filter(n=>!Wn[n.name]).map(n=>n.name??'(unnamed)');
 const moved=wnodes.filter(n=>gp[n.name]!==undefined&&gp[n.name]!==wp[n.name]).map(n=>n.name);
 const extras=wnodes.filter(n=>G[n.name]&&sorted(G[n.name].extras??null)!==sorted(n.extras??null)).map(n=>n.name);
 const tri=(set,n)=>set.tris.filter(t=>t.node===n),changed=[],shelf=[];
 for(const n of wnodes){
  if(!G[n.name]||n.name==='DoorHandle')continue;
  const dy=MOVED(n.name)?0.1:0,a=tri(got,n.name),b=tri(want,n.name),list=dy?shelf:changed;
  if(geo(a)!==geo(b,dy)||Math.abs(G[n.name].position[1]-n.position[1]-dy)>1e-4||[0,2].some(k=>Math.abs(G[n.name].position[k]-n.position[k])>1e-4)){list.push(n.name+(dy?' not moved up 0.1 m':' moved or reshaped'));continue;}
  const ca=[...new Set(a.map(t=>colour(got.json,t.material).map(r4).join()))].sort().join(' '),cb=[...new Set(b.map(t=>colour(want.json,t.material).map(r4).join()))].sort().join(' ');
  if(ca!==cb)list.push(n.name+' colour changed');
 }
 const h=tri(got,'DoorHandle'),hex=c=>'#'+c.map(x=>Math.round(255*(x<=0.0031308?x*12.92:1.055*x**(1/2.4)-0.055)).toString(16).padStart(2,'0')).join('');
 const hc=[...new Set(h.map(t=>colour(got.json,t.material).join()))].map(c=>c.split(',').map(Number));
 const brass=hc.length===1&&linear(BRASS).every((x,k)=>Math.abs(x-hc[0][k])<=0.003);
 return [
  check('reads',true),
  check('nodes-kept',!missing.length&&!extra.length&&!moved.length,[missing.length&&'missing: '+missing.join(', '),extra.length&&'added: '+extra.join(', '),moved.length&&'re-parented: '+moved.join(', ')].filter(Boolean).join('; ')||undefined),
  check('extras-kept',!extras.length,extras.length?'extras changed on '+extras.join(', '):undefined),
  check('others-unchanged',!changed.length,changed.length?changed.length+' nodes: '+changed.slice(0,6).join(', ')+(changed.length>6?', ...':''):undefined),
  check('shelf-moved',!shelf.length,shelf.join(', ')||undefined),
  check('handle-brass',brass&&geo(h)===geo(tri(want,'DoorHandle')),h.length?'DoorHandle colour '+hc.map(hex).join(' | ')+' (want '+BRASS+')'+', geometry '+(geo(h)===geo(tri(want,'DoorHandle'))?'kept':'changed'):'DoorHandle draws nothing'),
 ];
}
