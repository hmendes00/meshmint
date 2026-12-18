// Restructure so the length is one knob (fixed-pitch repeats plus a separate east-end post and
// support), then let `revise` push the knob as far as the recipe's 2,500-triangle budget allows.
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {SDK,readJSON,writeJSON} from '../../lib.mjs';
const find=(parts,id)=>{for(const p of parts){if(p.id===id)return p;const q=p.parts&&find(p.parts,id);if(q)return q;}};
export async function solve(dir){
 const r=await readJSON(join(dir,'bridge.json'));
 const rails=find(r.parts,'railings'),posts=find(r.parts,'posts'),supports=find(r.parts,'supports');
 posts.repeat.step=[1,0,0];supports.repeat.step=[1.5,0,0];
 rails.parts.push({id:'post-east',use:'post',at:[2.93,0,0.74]});
 r.parts.splice(r.parts.indexOf(supports)+1,0,{id:'support-east',use:'support',at:[2.85,0,0]});
 posts.repeat.count=6;supports.repeat.count=4;
 // count = ceil(span / pitch), written as round(span / pitch + 0.4999).
 r.knobs={length:{range:[6,12],step:0.01,bind:[
  {part:'deck',field:'size.0'},{part:'stringer',field:'size.0'},{part:'rail',field:'size.0'},
  {part:'posts',field:'at.0',scale:-0.5,offset:0.07},{part:'posts',field:'repeat.count',scale:1,offset:-0.14+0.4999,round:true},
  {part:'post-east',field:'at.0',scale:0.5,offset:-0.07},
  {part:'supports',field:'at.0',scale:-0.5,offset:0.15},{part:'supports',field:'repeat.count',scale:1/1.5,offset:-0.3/1.5+0.4999,round:true},
  {part:'support-east',field:'at.0',scale:0.5,offset:-0.15},
  {part:'end-west',field:'at.0',scale:-0.5},{part:'end-east',field:'at.0',scale:0.5}]}};
 await writeJSON(join(dir,'work/bridge.json'),r);
 await writeJSON(join(dir,'work/revise.json'),{change:[{knob:'length',toward:'+'}],keep:{floor:true,bounds:['min.y','max.y','z']},require:{budget:{triangles:2500}}});
 const p=spawnSync(process.execPath,[join(SDK,'cli.mjs'),'revise',join(dir,'work/bridge.json'),join(dir,'work/revise.json'),join(dir,'work/longer')],{encoding:'utf8'});
 if(p.status)throw Error(p.stderr||p.stdout);
 await writeJSON(join(dir,'out/bridge.json'),await readJSON(join(dir,'work/longer/recipe.json')));
 await writeJSON(join(dir,'result.json'),{status:'done'});
}
