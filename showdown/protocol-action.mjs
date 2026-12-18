// Engine-confirmed holder-first cant events: pokemon-showdown/data/abilities.ts
// Armor Tail, Dazzling and Queenly Majesty name the denied move user in [of].
const holderCantAbilities=new Set(['ability: Armor Tail','ability: Dazzling','ability: Queenly Majesty']);
const activeActor=value=>typeof value==='string'&&/^p[1-4][ab]: .+$/u.test(value);

export const UNRECONCILED_ROOM_HISTORY = 'Room rename histories could not be reconciled; previously observed battle state was retained. Inspect fresh server state.';
export const openingHistoryReconciled = (warnings = []) => Array.isArray(warnings) && !warnings.includes(UNRECONCILED_ROOM_HISTORY);

const unsafeObservedText=/(?:https?:\/\/|(?:battle|game-bestof3)-[a-z0-9-]+-[a-z0-9]+pw\b|\b(?:sk|sess)-[A-Za-z0-9_-]{12,}|(?:password|api[_ -]?key|credential|assertion|control[_ -]?lease|read[_ -]?receipt)\s*[:=]|[\u0000-\u001f\u007f])/iu;
export const safeObservedText=(value,max=64)=>typeof value==='string'&&!unsafeObservedText.test(value)&&Buffer.byteLength(value)<=max?value:undefined;

/** Attribute only known protocol shapes; retain unknown ability events as unknown.
 * Ordinary cant source tags keep their meaning. Raw protocol is never modified.
 */
export function cantActionAttribution(parts) {
  const [holder,reason,move]=Array.isArray(parts)?parts:[];
  if(holderCantAbilities.has(reason)){
    const sources=parts.slice(3).filter(value=>typeof value==='string'&&value.startsWith('[of] '));
    const actor=sources.length===1?sources[0].slice(5):null;
    return activeActor(holder)&&activeActor(actor)&&holder.slice(0,2)!==actor.slice(0,2)&&typeof move==='string'&&move?
      {kind:'blocked-user',actor,holder,reason,move}:{kind:'unknown-ability',actor:null,holder,reason,move};
  }
  if(typeof reason==='string'&&reason.startsWith('ability:'))return {kind:'unknown-ability',actor:null,holder,reason,move};
  return {kind:'ordinary',actor:holder,reason,move};
}

/** A called action or animation-suppressed announcement is no ordinary execution proof. */
export function ordinaryMoveExecution(parts) {
  return Array.isArray(parts)&&!parts.some(part=>typeof part==='string'&&(part.startsWith('[from]')||part==='[still]'));
}
