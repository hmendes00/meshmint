/** A small palette and a few repeatable parts go further than raw vertex lists. */
const box=(id,material,size,at,rotate)=>({id,material,shape:'box',size,at,...(rotate?{rotate}:{})});
const cyl=(id,material,radius,height,at,extra={})=>({id,material,shape:'cylinder',radius,height,at,...extra});
const lathe=(id,material,profile,at,sides=12)=>({id,material,shape:'lathe',profile,at,sides});
const ext=(id,material,outline,depth,at)=>({id,material,shape:'extrude',outline,depth,at});
export const crate = {
 name:'Courier Crate',ground:true,budget:{triangles:500,materials:5,bytes:28000,maxSize:[1.3,1.1,1.2]},
 palette:{dark:'#50372a',wood:'#b77842',pale:'#d7a367',metal:{color:'#496964',metallic:.24},paint:'#d9894b'},
 parts:[
  box('body','dark',[1.06,.82,.9],[0,.41,0]),
  ...[-1,1].flatMap(side=>Array.from({length:4},(_,i)=>box('plank-'+side+'-'+i,i%2?'wood':'pale',[1.04,.188,.044],[0,.116+.195*i,.451*side]))),
  ...[-1,1].flatMap(x=>[-1,1].map(z=>box('corner-'+x+'-'+z,'pale',[.106,.91,.082],[.495*x,.45,.45*z]))),
  ...[-1,1].map(x=>box('side-brace-'+x,'wood',[.068,.075,.92],[.535*x,.43,0])),
  box('lid','wood',[1.105,.075,.982],[0,.865,0]),
  ...[-1,1].flatMap(z=>[.16,.75].map(y=>box('binding-'+z+'-'+y,'metal',[1.115,.07,.05],[0,y,.475*z]))),
  {id:'latch-pivot',at:[0,.62,.503],parts:[box('latch','metal',[.17,.23,.062],[0,0,0]),box('inlay','paint',[.06,.072,.015],[0,-.02,.039])]}
 ]
};
export const lantern = {
 name:'Waylight Beacon',ground:true,budget:{triangles:800,materials:5,bytes:38000,maxSize:[1,1.7,1]},
 palette:{iron:'#37504d',jade:'#578b73',ochre:'#ffc26c',ivory:'#ffe1a4',shadow:'#243b37'},
 parts:[
  lathe('pedestal','iron',[[0,0],[.34,0],[.34,.08],[.29,.13],[.24,.14],[.24,.26],[.33,.34],[0,.34]],[0,0,0],8),
  cyl('lower-trim','jade',.351,.08,[0,.38,0],{sides:8}),
  lathe('amber-core','ochre',[[0,0],[.235,0],[.27,.13],[.27,.42],[.21,.6],[0,.6]],[0,.40,0],8),
  lathe('light-cap','ivory',[[0,0],[.14,0],[.1,.14],[0,.22]],[0,1.0,0],8),
  ...Array.from({length:8},(_,i)=>({id:'strut-'+i,rotate:[0,i*45,0],parts:[box('rib-'+i,'iron',[.062,.56,.067],[0,.69,.288],[5,0,0])]})),
  lathe('roof','jade',[[0,0],[.38,0],[.38,.065],[.29,.135],[.16,.235],[.071,.285],[0,.285]],[0,.95,0],8),
  cyl('finial','iron',.076,.09,[0,1.25,0],{topRadius:.025,sides:8}),
  box('front-mask','shadow',[.149,.171,.028],[0,.61,.329])
 ]
};
export const portal = {
 name:'Mossgate',ground:true,budget:{triangles:700,materials:6,bytes:34000,maxSize:[2.7,2.9,1.1]},
 palette:{stone:'#6c8277',light:'#a0ac8d',base:'#475f58',jade:'#58a68b',ochre:'#dfbf70'},
 parts:[
  box('plinth','base',[2.42,.2,.86],[0,.1,0]),
  ...[-1,1].flatMap(s=>[
   box('foot-'+s,'light',[.52,.18,.68],[.85*s,.24,0]),
   ...Array.from({length:3},(_,i)=>box('drum-'+s+'-'+i,i%2?'light':'stone',[.423,.41,.54],[.86*s,.51+i*.42,0])),
   box('capital-'+s,'light',[.55,.18,.63],[.86*s,1.65,0]),
   box('jade-trim-'+s,'jade',[.083,.95,.03],[.86*s,.975,.283]),
   box('cap-gold-'+s,'ochre',[.19,.075,.04],[.86*s,1.67,.329])
  ]),
  ext('clay-arch','stone',[[-1.07,1.73],[-.96,2.12],[-.63,2.47],[0,2.72],[.63,2.47],[.96,2.12],[1.07,1.73],[.61,1.73],[.55,1.93],[.32,2.13],[0,2.27],[-.32,2.13],[-.55,1.93],[-.61,1.73]],.52,[0,0,0]),
  ext('keystone','ochre',[[-.12,2.64],[.12,2.64],[.16,2.45],[0,2.32],[-.16,2.45]],.07,[0,0,.264]),
  box('step','stone',[1.15,.092,.29],[0,.05,.51])
 ]
};
export const recipes={crate,lantern,portal};
