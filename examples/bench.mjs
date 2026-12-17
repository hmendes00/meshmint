import {performance} from 'node:perf_hooks';
import {build} from '../dist/index.js';
import {recipes} from './recipes.mjs';
const median=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
const p95=a=>[...a].sort((x,y)=>x-y)[Math.floor(a.length*.95)];
console.log(process.version,process.arch,process.platform,'300 runs/asset after 40 warmups; in-memory only');
for(const [name,r] of Object.entries(recipes)){
 for(let i=0;i<40;i++)build(r).preview();
 const b=[],p=[];
 for(let i=0;i<300;i++){const t=performance.now(),v=build(r),middle=performance.now();v.preview();b.push(middle-t);p.push(performance.now()-middle)}
 console.log(name, JSON.stringify({buildMedianMs:median(b).toFixed(3),buildP95Ms:p95(b).toFixed(3),isoMedianMs:median(p).toFixed(3),isoP95Ms:p95(p).toFixed(3)}));
}
