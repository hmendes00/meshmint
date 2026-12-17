export function chartSVG(triangles,ids){
 const S=800;
 const lines=triangles.map((face,i)=>{
  const color='hsl('+((ids[i]*137.508)%360).toFixed(2)+',59%,58%)';
  const points=face.map(([x,y])=>(x*S).toFixed(3)+','+(y*S).toFixed(3)).join(' ');
  return '<polygon points="'+points+'" fill="'+color+'" stroke="#15242e" stroke-width=".35"/>';
 });
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800"><rect width="800" height="800" fill="#15242e"/>'+lines.join('')+'</svg>\n';
}
