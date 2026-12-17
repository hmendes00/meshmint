import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {join} from 'node:path';

// The demo is local and self-contained. Wait for its own proof marker instead of using virtual clock deadlines.
export async function waitForRelay(browser,file,scratch,options={}){
 const p=spawn(browser,['--headless','--remote-debugging-pipe','--window-size=1200,900','--no-first-run',
  '--disable-background-networking','--disable-dev-shm-usage','--allow-file-access-from-files','--no-proxy-server','--host-resolver-rules=EXCLUDE 127.0.0.1, MAP * ~NOTFOUND',
  '--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--user-data-dir='+join(scratch,'profile'),'about:blank'],{
  stdio:['ignore','ignore','pipe','pipe','pipe'],env:{...process.env,XDG_CACHE_HOME:join(scratch,'cache')},
 });
 const to=p.stdio[3],from=p.stdio[4],calls=new Map();
 let now=0,buf='',errorLog='',closed,exited;
 const stop=e=>{
  closed=e;
  for(const {reject,timer} of calls.values()){clearTimeout(timer);reject(e);}
  calls.clear();
 };
 p.stderr.setEncoding('utf8').on('data',s=>errorLog=(errorLog+s).slice(-5000));
 p.on('error',stop);
 p.on('exit',(code)=>stop(Error('Chromium exited ('+code+'). '+errorLog.split('\n').filter(s=>s.includes('FATAL')).slice(-2).join(' '))));
 exited=new Promise(r=>p.once('close',r));
 to.on('error',stop);
 from.setEncoding('utf8').on('data',s=>{
  buf+=s;
  for(let cut=buf.indexOf('\0');cut>=0;cut=buf.indexOf('\0')){
   let msg;
   try{msg=JSON.parse(buf.slice(0,cut));}catch(e){stop(e);}
   buf=buf.slice(cut+1);
   const call=msg&&calls.get(msg.id);if(!call)continue;
   calls.delete(msg.id);clearTimeout(call.timer);
   if(msg.error)call.reject(Error(msg.error.message));else call.resolve(msg.result);
  }
 });
 const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
  if(closed)return reject(closed);
  const id=++now;
  const timer=setTimeout(()=>{calls.delete(id);reject(Error('Chromium command timed out: '+method));},12000);
  calls.set(id,{resolve,reject,timer});to.write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0');
 });
 try{
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  if(options.device){
   const {width,height,touch=false}=options.device;
   if(!Number.isInteger(width)||!Number.isInteger(height)||width<200||width>2400||height<200||height>2400||typeof touch!=='boolean')
    throw Error('Invalid browser proof device viewport.');
   await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:touch},sessionId);
   if(touch)await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:3},sessionId);
  }
  const nav=await send('Page.navigate',{url:file},sessionId);
  if(nav.errorText)throw Error('Could not load browser fixture: '+nav.errorText);
  const timeoutMs=options.timeoutMs??65000,pollMs=options.pollMs??200;
  if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>660000||!Number.isInteger(pollMs)||pollMs<50||pollMs>2000)throw Error('Invalid proof deadline or poll interval.');
  const until=Date.now()+timeoutMs;
  while(Date.now()<until){
   try{
    const r=await send('Runtime.evaluate',{expression:"document.getElementById('relay-result')?.textContent",returnByValue:true},sessionId);
    if(r.result.value){
     const receipt=JSON.parse(r.result.value);
     return options.onResult?await options.onResult(receipt,(method,params)=>send(method,params,sessionId)):receipt;
    }
   }catch(e){if(!/context|navigat/i.test(e.message))throw e;}
   await delay(pollMs);
  }
  throw Error('Browser fixture did not emit proof within '+timeoutMs+'ms.');
 }finally{
  if(p.exitCode===null&&p.signalCode===null)p.kill('SIGTERM');
  await Promise.race([exited,delay(1500)]);
  if(p.exitCode===null&&p.signalCode===null)p.kill('SIGKILL');
 }
}
