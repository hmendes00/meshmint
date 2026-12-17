export type WovenSwatchOptions={
 size?:number;threads?:number;seed?:number;contrast?:number;
 /** Normalized authored graphic trim around the lower/side edges. */
 trim?:{color:string;lower?:number;side?:number;stitches?:number};
};
/** Deterministic tile-space weave and optional embroidered trim. Pixels are
 * RGBA; the data is neutral except trim, so a PBR material can tint it. */
export function wovenSwatch({size=64,threads=8,seed=0,contrast=.09,trim}:WovenSwatchOptions={}){
 if(!Number.isInteger(size)||size<16||size>256||!Number.isInteger(threads)||threads<2||threads>size/2||
  !Number.isInteger(seed)||!Number.isFinite(contrast)||contrast<0||contrast>.5)throw new Error('Invalid woven swatch dimensions, thread count, seed or contrast.');
 const lower=trim?.lower??0,side=trim?.side??0,stitches=trim?.stitches??8;
 if(trim&&(!/^#[0-9a-f]{6}$/i.test(trim.color)||!Number.isFinite(lower)||lower<0||lower>.4||
  !Number.isFinite(side)||side<0||side>.4||!Number.isInteger(stitches)||stitches<2||stitches>32))
  throw new Error('Woven trim requires #RRGGBB, 0–0.4 edge widths and 2–32 stitches.');
 const tint=trim?[1,3,5].map(i=>parseInt(trim.color.slice(i,i+2),16)):null;
 const clamp=(x:number)=>Math.round(Math.min(255,Math.max(0,x)));
 const mod=(x:number,n:number)=>(x%n+n)%n;
 const rgba=new Uint8Array(size*size*4),orm=new Uint8Array(rgba.length);
 function hash(i:number,j:number){let z=Math.imul(i+37,374761393)^Math.imul(j+53,668265263)^seed; z=Math.imul(z^(z>>>13),1274126177);return (z>>>0)/4294967295}
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const u=(x+.5)/size,v=(y+.5)/size, p=u*threads,q=v*threads,ix=Math.floor(p),iy=Math.floor(q),
   warp=Math.sin(2*Math.PI*p),weft=Math.sin(2*Math.PI*q),upper=(ix+iy)%2===0,
   fleck=hash(mod(ix,threads),mod(iy,threads))-.5,
   cloth=1-contrast*(.45+.22*(upper?warp:weft)+.12*(upper?weft:warp)+.36*fleck);
  const below=lower>0&&v>1-lower,lateral=side>0&&Math.min(u,1-u)<side;
  const across=below?u:v,through=below?(v-1+lower)/lower:Math.min(u,1-u)/side,
    edge=(below||lateral)&&through>.14&&through<.82,
    stitch=edge&&Math.abs(mod(across*stitches,1)-.5)<.2&&Math.abs(through-.47)<.26;
  const t=(y*size+x)*4;
  for(let c=0;c<3;c++)rgba[t+c]=clamp(stitch&&tint?tint[c]*cloth:255*cloth*(edge?.81:1));
  rgba[t+3]=255;orm[t]=255;orm[t+1]=stitch?230:clamp(255-contrast*(5+51*(1-warp*weft)));orm[t+2]=255;orm[t+3]=255;
 }
 return {width:size,height:size,rgba,orm};
}
