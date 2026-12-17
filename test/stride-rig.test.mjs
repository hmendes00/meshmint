import {test} from 'node:test';
import assert from 'node:assert/strict';
import {strideLegTracks,createStride,build} from '../dist/index.js';
const stride={duration:.8,reach:.27,stance:.15,scale:.5,ankleY:.06,swingLift:.23};
const leg=(p)=>({hip:p+'hip',knee:p+'knee',ankle:p+'ankle',anchor:[0,.5],upper:.28,lower:.27,bend:-1});
const spec={stride,legs:{left:leg('l'),right:leg('r')},pelvisAt:t=>[0,.004*Math.sin(t/.8*2*Math.PI)],rate:100};
test('stride leg targets survive FK and native GLB compilation',()=>{
 const track=strideLegTracks(spec),g=createStride(stride),rad=Math.PI/180;
 for(let side=0;side<2;side++){
  const legTrack=track.slice(side*3,side*3+3),n=legTrack[0].turn.length;
  for(let i=0;i<n;i++){
   const [t,,,h]=legTrack[0].turn[i],k=legTrack[1].turn[i][3],a=legTrack[2].turn[i][3];
   const v=g.sample(t,side?'right':'left');
   const x=.28*Math.sin(rad*h)+.27*Math.sin(rad*(h+k));
   const y=.5+spec.pelvisAt(t)[1]-.28*Math.cos(rad*h)-.27*Math.cos(rad*(h+k));
   assert.ok(Math.abs(v.x-x)<1e-8&&Math.abs(v.y-y)<1e-8&&Math.abs(v.angle-a-h-k)<1e-8);
  }
 }
 const part=id=>({id,shape:'box',size:[.1,.1,.1],material:'base'});
 const root=p=>({id:p+'hip',parts:[part(p+'top'),{id:p+'knee',at:[0,-.28,0],parts:[part(p+'leg'),{id:p+'ankle',at:[0,-.27,0],parts:[part(p+'shoe')]}]}]});
 const r=build({name:'sample rig',palette:{base:'#aaaabb'},parts:[root('l'),root('r')],clips:[{name:'Run',duration:.8,loop:true,tracks:track}]},{strict:true});
 assert.equal(r.report.animations[0].channels,6);
});
test('unreachable stance and shared IDs have repairable diagnostics',()=>{
 const peaked={...spec,pelvisAt:()=>[0,.3]};
 assert.throws(()=>strideLegTracks(peaked),e=>e.diagnostics?.[0].path==='$strideRig.legs.left.reach'&&e.message.includes('0.0000s'));
 assert.throws(()=>strideLegTracks({...spec,legs:{left:leg('l'),right:leg('l')}}),e=>e.diagnostics?.[0].path==='$strideRig.legs.right.hip');
});
