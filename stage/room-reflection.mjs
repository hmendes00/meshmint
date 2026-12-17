const fail=(path,message)=>{throw Object.assign(new Error(message),{diagnostics:[{path,message,code:'ROOM_REFLECTION',severity:'error'}]});};
const num=(v,min,max,p,integer=false)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!integer||Number.isInteger(v))?v:fail(p,'Expected '+(integer?'an integer':'a number')+' from '+min+' to '+max+'.');
const lin=Float64Array.from({length:256},(_,i)=>i/255<=.04045?i/255/12.92:((i/255+.055)/1.055)**2.4);
const srgb=x=>Math.round(255*Math.min(1,Math.max(0,x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055)));
function hash(seed,n){
 let p=Math.imul(n,0x9e3779b1)^seed;
 p=Math.imul(p^(p>>>16),0x7feb352d);p=Math.imul(p^(p>>>15),0x846ca68b);
 return ((p^(p>>>16))>>>0)/4294967296;
}
/** Bake an orthographic reflected patch anchored to room coordinates. */
export function bakeRoomReflection(spec,{layers,origin=[0,0],factor=1,path='$room.reflection'}){
 const allowed=['width','height','waterline','band','sources','opacity','fade','distortion','seed','phase','tint'];
 if(!spec||typeof spec!=='object'||Array.isArray(spec))fail(path,'Use a reflection object.');
 for(const key of Object.keys(spec))if(!allowed.includes(key))fail(path+'.'+key,'Unknown reflection field.');
 const width=num(spec.width,2,4096,path+'.width',true),height=num(spec.height,2,4096,path+'.height',true);
 if(width*height>8_400_000)fail(path,'Reflection exceeds 8.4 million pixels.');
 const line=num(spec.waterline,-100000,104096,path+'.waterline',true);
 const band=num(spec.band,1,512,path+'.band',true);
 const opacity=num(spec.opacity??.55,0,1,path+'.opacity');
 const fade=num(spec.fade??1.8,.01,8,path+'.fade'),distort=num(spec.distortion??1.5,0,12,path+'.distortion');
 const seed=num(spec.seed??0,0,2147483647,path+'.seed',true),phase=num(spec.phase??0,0,1,path+'.phase');
 if(!Array.isArray(spec.sources)||!spec.sources.length||spec.sources.length>8)fail(path+'.sources','Name 1–8 earlier layers.');
 const ids=new Set();
 spec.sources.forEach((id,i)=>{
  const p=path+'.sources.'+i, layer=layers.find(x=>x.id===id&&x.bitmap);
  if(typeof id!=='string'||ids.has(id)||!layer)fail(p,'Choose a unique, named earlier layer.');
  if([0,1].some(i=>(Array.isArray(layer.factor)?layer.factor[i]:layer.factor)!==(Array.isArray(factor)?factor[i]:factor)))fail(p,'Reflected source and water must have the same camera factor.');
  ids.add(id);
 });
 const sources=layers.filter(x=>ids.has(x.id));
 const tint=spec.tint===undefined?null:typeof spec.tint==='string'&&/^#[0-9a-f]{6}$/i.test(spec.tint)?
  [1,3,5].map(i=>lin[parseInt(spec.tint.slice(i,i+2),16)]):fail(path+'.tint','Use #RRGGBB.');
 const rgba=new Uint8Array(width*height*4),[ox,oy]=origin;
 const start=Math.max(0,line-oy),end=Math.min(height,line+band-oy);
 const angle=(phase===1?0:phase)*2*Math.PI;
 for(let y=start;y<end;y++){
  const depth=oy+y-line,mirrorY=line-depth-1;
  const offset=distort*Math.min(1,depth/3)*Math.sin(angle+depth*.77+hash(seed,depth)*2*Math.PI);
  const strength=opacity*(1-depth/band)**fade;
  for(let x=0;x<width;x++){
   const wx=ox+x, cell=Math.floor(wx/9), f=wx/9-cell, seam=f*f*(3-2*f);
   const a=hash(seed^Math.imul(depth,87),cell),b=hash(seed^Math.imul(depth,87),cell+1);
   const ripple=distort===0?1:.33+.67*(a+(b-a)*seam);
   const sx=Math.floor(wx+.5+offset);
   let rr=0,gg=0,bb=0,alpha=0;
   for(const l of sources){
    const [lx,ly]=l.origin,ix=sx-lx,iy=mirrorY-ly,img=l.bitmap;
    if(ix<0||iy<0||ix>=img.width||iy>=img.height)continue;
    const k=(iy*img.width+ix)*4,z=img.rgba,sa=z[k+3]/255*(l.opacity??1);
    if(!sa)continue;
    rr=lin[z[k]]*sa+rr*(1-sa);gg=lin[z[k+1]]*sa+gg*(1-sa);bb=lin[z[k+2]]*sa+bb*(1-sa);
    alpha=sa+alpha*(1-sa);
   }
   const outAlpha=Math.round(alpha*strength*ripple*255);
   if(!outAlpha)continue;
   const q=(y*width+x)*4;
   rgba[q]=srgb(tint?.length?(rr/alpha)*.72+tint[0]*.28:rr/alpha);
   rgba[q+1]=srgb(tint?.length?(gg/alpha)*.72+tint[1]*.28:gg/alpha);
   rgba[q+2]=srgb(tint?.length?(bb/alpha)*.72+tint[2]*.28:bb/alpha);
   rgba[q+3]=outAlpha;
  }
 }
 return {width,height,rgba};
}
