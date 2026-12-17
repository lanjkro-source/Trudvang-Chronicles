import {resolveEffectNote} from './effect-note.mjs';
import {TRANSFORMATION_TEMPLATES} from "../transformation-data.mjs";

/** Resolve a conditional bonus from the effect's frozen casting, never from
 * the caster's latest invocation. This also supports effects already applied. */
export function conditionalSituationBonuses(effect) {
 if(effect?.disabled || effect?.isSuppressed || effect?.duration?.expired)return [];
 if(effect.flags?.["trudvang-chronicles"]?.initialResistance&&!effect.flags["trudvang-chronicles"].initialResistance.resolved)return [];
 const flags=effect?.flags?.["trudvang-chronicles"];
 const notice=flags?.consumablePolicy?.notice;
 if(notice>0)return [{skillChoice:true,skillOnly:true,restrictedSkill:"shadowArts",automatic:false,value:notice,conditionLabel:"TRUDVANG.Content.Item.Draugvatten.Notice"}];
 const meta=flags?.transformation;
 const template=TRANSFORMATION_TEMPLATES[meta?.key];
 if(!template || meta?.sourceId!==template.sourceId)return [];
 const context=meta.ruleTestContext??{};
 return (template.parameters??[]).filter(p=>p.target==="note"&&(!p.tooltip||p.skill||p.ability||p.skillChoice||p.allActions)).map(p=>({
  labelKey:p.labelKey,
  ...(p.allActions?{allActions:true}:{}),
  skill:p.skill ?? "",
  ability:p.ability ?? "",
  skillChoice:p.skillChoice === true,
  automatic:p.automatic === true,
  skillOnly:p.skillOnly === true,
  consumeOnUse:p.consumeOnUse === true,
  restrictedSkill:p.restrictedSkill ?? "",
  restrictedDiscipline:p.restrictedDiscipline ?? "",
  requiresInput:p.requiresInput === true,
  value:resolveEffectNote(p,context,meta.powerLevel)
 }));
}

/** Optional modifiers whose relevance must be decided by the player. */
export function conditionalSkillModifiers(actor,skillKey="",ability=null,excludeEffectId="",{automatic=false}={}) {
 return Array.from(actor?.allApplicableEffects?.() ?? actor?.effects ?? []).filter(effect=>!excludeEffectId||effect.id!==excludeEffectId).flatMap(effect =>
  conditionalSituationBonuses(effect).filter(row => {
   const meta=effect.flags?.["trudvang-chronicles"]?.transformation;
   const input=String(meta?.input??"").trim();
   const entry=ability && actor.getCatalogEntry?.(ability.system?.catalogId);
   return row.skillChoice && row.automatic===automatic && (!row.restrictedSkill || row.restrictedSkill===skillKey)
    && (!row.restrictedDiscipline || (ability?.system?.kind==="discipline"&&ability?.system?.catalogId===row.restrictedDiscipline) || (ability?.system?.kind==="specialty" && entry?.parentCatalogId===row.restrictedDiscipline))
    // TEMPORARY WORLD MIGRATION — 0.151 effects recorded the specialty name only.
    && (!row.requiresInput || (meta?.inputId ? meta.inputId===ability?.system?.catalogId : input && input.localeCompare(String(ability?.name??"").trim(),undefined,{sensitivity:"base"})===0));
  }).map(row => ({label:[effect.name,effect.flags?.["trudvang-chronicles"]?.transformation?.input, row.conditionLabel ? game.i18n.localize(row.conditionLabel) : ""].filter(Boolean).join(" — "),value:row.value,...(row.consumeOnUse?{consumeEffectId:effect.id}:{})})));
}

const oneUseQueues=new WeakMap();
/** Serialize rolls that consume an effect so two open dialogs cannot reuse it. */
export async function withConditionalEffectConsumption(actor,rows,roll){
 const ids=[...new Set(rows.flatMap(row=>row.consumeEffectId?[row.consumeEffectId]:[]))];
 if(!ids.length)return roll();
 const previous=oneUseQueues.get(actor)??Promise.resolve();
 const job=previous.catch(()=>{}).then(async()=>{
  const effects=Array.from(actor.effects??[]);
  const selected=ids.map(id=>effects.find(effect=>effect.id===id&&!effect.disabled&&!effect.isSuppressed&&!effect.duration?.expired));
  if(selected.some(effect=>!effect)){ui.notifications.warn(game.i18n.localize("TRUDVANG.Transformation.SingleUseUnavailable"));return null;}
  const result=await roll();
  if(result)for(const effect of selected)await effect.delete();
  return result;
 }).finally(()=>{if(oneUseQueues.get(actor)===job)oneUseQueues.delete(actor);});
 oneUseQueues.set(actor,job);return job;
}
