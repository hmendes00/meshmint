import {outcome} from './outcome.js';
export const premiumDimensions=['artDirection','materials','hero','motion','readability'] as const;
export type PremiumDimension=typeof premiumDimensions[number];
export type PremiumReview={
 reviewer:string; scores:Record<PremiumDimension,number>;
 /** True only if the reviewer inspected time-ordered continuous game motion. */
 motionSeen:boolean; shipBlockers:readonly string[];
};
export type PremiumProof={assetBudget:boolean;interfaceStable:boolean;validateGLB:boolean;engineImport:boolean;gameplayReplay:boolean};
/** Gate for a named benchmark slice, not a classification of an entire game. */
export function premiumGate(reviews:readonly PremiumReview[],proof:PremiumProof){
 const rids=new Set<string>();
 const issues:string[]=[];
 if(reviews.length<2)issues.push('Need at least two independent reviews.');
 const scores=reviews.map(({reviewer,scores,motionSeen,shipBlockers})=>{
  if(typeof reviewer!=='string'||!reviewer.trim()||rids.has(reviewer.trim()))throw new Error('Each independent reviewer needs a distinct ID.');
  rids.add(reviewer.trim());
  if(typeof motionSeen!=='boolean'||!Array.isArray(shipBlockers)||shipBlockers.some(x=>typeof x!=='string'||!x.trim())||
   Object.keys(scores).length!==premiumDimensions.length||premiumDimensions.some(k=>!Number.isInteger(scores[k])||scores[k]<1||scores[k]>5))
   throw new Error('Use all five integer scores from 1–5, motionSeen, and an explicit blocker list.');
  const total=premiumDimensions.reduce((a,k)=>a+scores[k],0), below=premiumDimensions.filter(k=>scores[k]<4);
  if(!motionSeen)issues.push(reviewer+': motion was not reviewed continuously.');
  if(total<22)issues.push(reviewer+': total score is below 22/25.');
  if(below.length)issues.push(reviewer+': below premium in '+below.join(', ')+'.');
  for(const blocker of shipBlockers)issues.push(reviewer+': '+blocker);
  return {reviewer,total,below};
 });
 for(const k of ['assetBudget','interfaceStable','validateGLB','engineImport','gameplayReplay'] as const)
  if(proof[k]!==true)issues.push('Missing technical proof: '+k+'.');
 return {pass:issues.length===0,...outcome({ok:issues.length===0,checked:['review-count','score-thresholds','proof-flags-present'],
  unchecked:[{area:'evidence',reason:'Reviewer independence and the proof flags are recorded as supplied by the caller, not verified by MeshMint.'}]}),scores,issues};
}
