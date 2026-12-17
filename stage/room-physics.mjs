const root='$room.physics';
function fail(path,message){
 throw Object.assign(new Error(message),{diagnostics:[{code:'ROOM_PHYSICS',path,message,severity:'error'}]});
}
function shape(v,keys,p){
 if(!v||typeof v!=='object'||Array.isArray(v))fail(p,'Expected an object.');
 for(const k of Object.keys(v))if(!keys.includes(k))fail(p+'.'+k,'Unknown field.');
}
function number(v,lo,hi,p,integer=false){
 if(!Number.isFinite(v)||v<lo||v>hi||(integer&&!Number.isInteger(v)))fail(p,`Expected ${integer?'an integer':'a number'} from ${lo} to ${hi}.`);
 return v;
}
function id(v,p){
 if(typeof v!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(v))fail(p,'Use a portable identifier beginning with a letter.');
 return v;
}
function coords(v,n,p){
 if(!Array.isArray(v)||v.length!==n)fail(p,n===4?'Use [x,y,width,height].':'Use [x,y].');
 return v.map((q,i)=>number(q,i<2?-100000:1,100000,p+'.'+i,true));
}
export function auditRoomPhysics(raw,layers,masks=new Map()){
 shape(raw,['pixelsPerMeter','solids','platforms','triggers','interactions'],root);
 const m=new Map(layers.map(l=>[l.id,l])),used=new Set(),issues=[],checks=[];
 let work=0;
 const pixelsPerMeter=number(raw.pixelsPerMeter??64,1,4096,root+'.pixelsPerMeter');
 const manifest={format:'meshmint.room-physics.v1',units:'pixel',origin:'room-top-left',axes:{x:'right',y:'down'},pixelsPerMeter,solids:[],platforms:[],triggers:[],interactions:[],checks};
 for(const kind of ['solids','platforms','triggers','interactions']){
  const rows=raw[kind]??[],p=root+'.'+kind,geometry=kind==='solids'||kind==='platforms';
  if(!Array.isArray(rows)||rows.length>128)fail(p,'Expected an array of at most 128 entries.');
  manifest[kind]=rows.map((r,i)=>{
   const at=p+'.'+i;
   shape(r,geometry?['id','rect','verify']:kind==='triggers'?['id','rect','event']:['id','at','event'],at);
   const name=id(r.id,at+'.id');
   if(used.has(name.toLowerCase()))fail(at+'.id','Duplicate physics ID.');
   used.add(name.toLowerCase());
   if(kind==='interactions')return {id:name,at:coords(r.at,2,at+'.at'),event:id(r.event,at+'.event')};
   const rect=coords(r.rect,4,at+'.rect');
   if(kind==='triggers')return {id:name,rect,event:id(r.event,at+'.event')};
   const entry={id:name,rect,...(kind==='platforms'?{oneWay:'top'}:{})};
   if(r.verify!==undefined){
    const dest=at+'.verify',v=r.verify;shape(v,['layer','tolerance','minCoverage','minAlpha','maxEdgeGap','maxArtOverhang','guideMask','ignoreEdges','artGapTolerance'],dest);
    const l=m.get(id(v.layer,dest+'.layer'));
    if(l?.role!=='play'||!(l.factor===1||Array.isArray(l.factor)&&l.factor.length===2&&l.factor.every(q=>q===1)))
     fail(dest+'.layer','Use a registered play layer locked to gameplay (factor 1 on both axes).');
    const guideId=v.guideMask===undefined?null:id(v.guideMask,dest+'.guideMask'),guide=guideId===null?null:masks.get(guideId);
    if(guideId!==null&&(!guide||guide.width!==l.bitmap.width||guide.height!==l.bitmap.height))
     fail(dest+'.guideMask','Use a named room mask registered to the '+l.bitmap.width+'×'+l.bitmap.height+' play layer.');
    const ignored=v.ignoreEdges===undefined?[]:v.ignoreEdges;
    if(!Array.isArray(ignored)||ignored.length>2||new Set(ignored).size!==ignored.length||ignored.some(edge=>edge!=='left'&&edge!=='right'))
     fail(dest+'.ignoreEdges','List left and/or right once each.');
    const edge=e=>!ignored.includes(e);
    const tolerance=number(v.tolerance??1,0,32,dest+'.tolerance',true),minCoverage=number(v.minCoverage??.95,0,1,dest+'.minCoverage'),
     minAlpha=number(v.minAlpha??128,1,255,dest+'.minAlpha',true);
    const maxEdgeGap=v.maxEdgeGap===undefined?null:number(v.maxEdgeGap,0,100000,dest+'.maxEdgeGap',true);
    const maxArtOverhang=v.maxArtOverhang===undefined?null:number(v.maxArtOverhang,0,100000,dest+'.maxArtOverhang',true);
    const artGapTolerance=number(v.artGapTolerance??1,0,32,dest+'.artGapTolerance',true);
    if(v.artGapTolerance!==undefined&&maxArtOverhang===null)fail(dest+'.artGapTolerance','Set maxArtOverhang to enable overhang scanning.');
    const bm=guide??l.bitmap,[ox,oy]=l.origin, opacity=guide?1:(l.opacity??1),w=rect[2];
    const x0=rect[0]-ox,y0=rect[1]-oy;
    // Charge for probes actually made. A wide source strip is cheap to check
    // when the first empty columns end an overhang scan.
    const charge=()=>{if(++work>5_000_000)fail(dest,'Surface checks exceed the pixel work budget.');};
    const alpha=(x,y)=>{
     charge();
     return x>=0&&x<bm.width&&y>=0&&y<bm.height?Math.round(bm.rgba[(y*bm.width+x)*4+3]*opacity):0;
    };
    let matched=0,firstHit=w,lastHit=-1,firstMissing,minOffset=Infinity,maxOffset=-Infinity;
    function nearestTop(x){
     if(x<0||x>=bm.width){charge();return null;}
     const isTop=d=>alpha(x,y0+d)>=minAlpha&&alpha(x,y0+d-1)<minAlpha;
     if(isTop(0))return 0;
     for(let a=1;a<=tolerance;a++){
      if(isTop(-a))return -a;
      if(isTop(a))return a;
     }
     return null;
    }
    for(let i=0;i<w;i++){
     const hit=nearestTop(x0+i);
     if(hit===null){firstMissing??=rect[0]+i;continue;}
     matched++;firstHit=Math.min(firstHit,i);lastHit=i;minOffset=Math.min(minOffset,hit);maxOffset=Math.max(maxOffset,hit);
    }
    const coverage=matched/w,edgeGaps={left:edge('left')?firstHit:null,right:edge('right')?w-1-lastHit:null};
    let artOverhang;
    if(maxArtOverhang!==null){
     // Only measure continuations of a matched lip. Count the distance to the
     // farthest matching column, not the number of solid columns, so gaps
     // cannot hide unsupported extent past the collider.
     function scan(x,step,gap){
      if(gap===null)return null;
      let extent=0;
      if(!matched||gap>artGapTolerance)return extent;
      for(let distance=1;x>=0&&x<bm.width;x+=step,distance++){
       if(nearestTop(x)!==null){extent=distance;gap=0;}
       else if(++gap>artGapTolerance)break;
      }
      return extent;
     }
     artOverhang={left:scan(x0-1,-1,edgeGaps.left),right:scan(x0+w,1,edgeGaps.right)};
    }
    const within=(row,limit)=>limit===null||Object.values(row).every(q=>q===null||q<=limit);
    const pass=coverage+1e-12>=minCoverage&&within(edgeGaps,maxEdgeGap)&&(!artOverhang||within(artOverhang,maxArtOverhang));
    checks.push({id:name,layer:l.id,pass,matchedColumns:matched,totalColumns:w,coverage,
      minCoverage,tolerance,minAlpha,edgeGaps,...(guideId===null?{}:{guideMask:guideId}),...(ignored.length?{ignoreEdges:ignored}:{}),...(maxEdgeGap===null?{}:{maxEdgeGap}),...(artOverhang?{artOverhang,maxArtOverhang,artGapTolerance}:{}),offsetRange:matched?[minOffset,maxOffset]:null,...(firstMissing===undefined?{}:{firstMissingWorldX:firstMissing})});
    if(!pass){
     const offsets=firstMissing===undefined?'':' First missing world x='+firstMissing+'.';
     const fmt=(q)=>q===null?'ignored':q+' px';
     const end=artOverhang?' Visible art extends left '+fmt(artOverhang.left)+' and right '+fmt(artOverhang.right)+' past collider.':'';
     issues.push({code:'ROOM_PHYSICS_ALIGNMENT',path:dest,message:'"'+name+'" has matching top art in '+matched+'/'+w+' columns on "'+l.id+'" (within '+tolerance+' px of world y='+rect[1]+'); unmatched edge lengths: left '+fmt(edgeGaps.left)+', right '+fmt(edgeGaps.right)+'.'+offsets+end,severity:'error',layer:l.id,
      ...(firstMissing===undefined?{}:{firstMissingWorldX:firstMissing}),...(artOverhang?{artOverhang}:{}),matchedColumns:matched,totalColumns:w});
    }
   }
   return entry;
  });
 }
 return {manifest,issues};
}
