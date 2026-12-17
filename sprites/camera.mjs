const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const unit=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);};
const cross=([ax,ay,az],[bx,by,bz])=>[ay*bz-az*by,az*bx-ax*bz,ax*by-ay*bx];
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);

export function projectSpritePivot(width,height,ppm,origin,target,back){
 // Keep this up-axis fallback in sync with capture/page.mjs.
 const z=unit(back);
 const right=unit(cross(Math.abs(z[1])>.999?[0,0,-1]:[0,1,0],z)),up=cross(z,right),delta=sub(origin,target);
 return [width/2+dot(delta,right)*ppm,height/2-dot(delta,up)*ppm];
}
