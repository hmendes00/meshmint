/** Offset soft coverage, using only the source alpha; no scene or RGB dependency. */
export function contactMask(alpha:Uint8Array,w:number,h:number,dx:number,dy:number,radius:number){
 const mask=new Float32Array(w*h),ax=Math.floor(-dx),ay=Math.floor(-dy),fx=-dx-ax,fy=-dy-ay;
 const read=(x:number,y:number)=>x>=0&&y>=0&&x<w&&y<h?alpha[(y*w+x)*4+3]/255:0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const xx=x+ax,yy=y+ay;
  mask[y*w+x]=(read(xx,yy)*(1-fx)+read(xx+1,yy)*fx)*(1-fy)+(read(xx,yy+1)*(1-fx)+read(xx+1,yy+1)*fx)*fy;
 }
 if(!radius)return mask;
 const scratch=new Float32Array(mask.length);
 const blur=(v:Float32Array,z:Float32Array,length:number,rows:number,step:number,stride:number,r:number)=>{
  const div=1/(2*r+1);
  for(let row=0;row<rows;row++){
   const off=row*stride;
   let acc=0;
   for(let i=0;i<=Math.min(r,length-1);i++)acc+=v[off+i*step];
   for(let j=0;j<length;j++){
    z[off+j*step]=Math.max(0,Math.min(1,acc*div));
    if(j-r>=0)acc-=v[off+(j-r)*step];
    if(j+r+1<length)acc+=v[off+(j+r+1)*step];
   }
  }
 };
 // Two boxes yield a triangular/smoothed falloff, with exactly radius pixels of support.
 for(const r of [Math.ceil(radius/2),Math.floor(radius/2)])if(r){
  blur(mask,scratch,w,h,1,w,r);blur(scratch,mask,h,w,w,1,r);
 }
 return mask;
}
