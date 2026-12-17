// Deterministic, non-rotating shelf pack for independently cropped poses.
export function placeTrimmed(parts,maxSheet,padding,legacyGrid,legacyCell){
 const boxes=parts.map((tile,index)=>({index,w:tile.w+padding*2,h:tile.h+padding*2}));
 const order=[...boxes].sort((a,b)=>b.h-a.h||b.w-a.w||a.index-b.index);
 const minimum=Math.max(...boxes.map(b=>b.w));
 let best=legacyGrid?{width:legacyGrid.width,height:legacyGrid.height,positions:boxes.map(({index})=>
  [index%legacyGrid.cols*legacyCell[0],Math.floor(index/legacyGrid.cols)*legacyCell[1]])}:null;
 const area=boxes.reduce((sum,b)=>sum+b.w*b.h,0);
 for(let page=minimum;page<=maxSheet;page++){
  if(page*maxSheet<area)continue;
  const positions=[],shelves=[];
  let width=0,height=0;
  for(const {index,w,h} of order){
   let pick;
   for(const shelf of shelves){
    if(shelf.x+w<=page&&(!pick||shelf.x>pick.x))pick=shelf;
   }
   if(!pick){
    if(height+h>maxSheet){height=Infinity;break;}
    pick={x:0,y:height};shelves.push(pick);height+=h;
   }
   positions[index]=[pick.x,pick.y];
   pick.x+=w;width=Math.max(width,pick.x);
  }
  if(!Number.isFinite(height))continue;
  const score=width*height,old=best?best.width*best.height:Infinity;
  if(score<old||score===old&&Math.max(width,height)<Math.max(best.width,best.height)){
   best={width,height,positions};
  }
 }
 return best;
}
