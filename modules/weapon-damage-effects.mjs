import {TRANSFORMATION_TEMPLATES} from './transformation-data.mjs';
import {normalizeEffectDuration} from './rules/effect-duration.mjs';
const S='trudvang-chronicles';
/** The GM calls this after reserving body damage. Per-rider progress travels
 * with that result, so retries neither deal damage twice nor restart an effect.
 * Duration starts when this recipient receives damage, after any defense. */
export async function applyWeaponDamageEffects(message,actor,row){
 const effects=message.getFlag(S,'weaponDamageEffects')??[];
 if(!effects.length)return;
 row.weaponEffectsApplied??=[];
 row.weaponEffectStart??=foundry.documents.ActiveEffect.implementation.getEffectStart();
 for(const entry of effects){
  if(row.weaponEffectsApplied.includes(entry.key))continue;
  if(entry.key==="BloodTaste"){
   if (row.impactDamage>5&&entry.combatId&&game.combat?.id===entry.combatId) {
    const source=await foundry.utils.fromUuid(entry.casterUuid);
    const weapons=Array.from(source?.items??[]).filter(item=>item.type==="weapon");
    if (source?.isInActiveCombat&&weapons.length) {
     const previous=source.getFlag(S,"bloodTaste");
     const state=previous?.combatId===entry.combatId?structuredClone(previous):{combatId:entry.combatId,next:0,bonuses:{},attacks:[]};
     const key=message.getFlag(S,"damageContext")?.sourceMessageId||message.id;
     if(!state.attacks.includes(key)){
      const weapon=weapons[state.next%weapons.length].id;
      state.bonuses[weapon]=(state.bonuses[weapon]??0)+1;
      state.next++;
      state.attacks.push(key);
      await source.setFlag(S,"bloodTaste",state);
     }
    }
   }
   row.weaponEffectsApplied.push(entry.key);
   continue;
  }
  if(entry.key==="DragonRosePoison"){
   if (row.impactDamage>0) {
    const {useExtract}=await import("./extract-roll.mjs");
    await useExtract({type:"potion",name:game.i18n.localize("TRUDVANG.Content.Item.DragonRosePoison.Name"),
     img:"icons/svg/poison.svg",system:{consequenceId:entry.key,strength:0,duration:game.i18n.localize("TRUDVANG.Content.Item.DragonRosePoison.Duration")}},
    actor,{traitKey:"constitution",applicationId:message.id});
   }
   row.weaponEffectsApplied.push(entry.key);
   continue;
  }
  const template=TRANSFORMATION_TEMPLATES[entry.key],tier=entry.tier;
  if(!template?.weaponHitOnly||template.sourceId!==entry.sourceId||!tier||!Number.isInteger(entry.runeLevel)||entry.runeLevel<1||entry.runeLevel>5)throw Error('Invalid damage effect snapshot');
  const applicationId=message.id+':'+entry.key;
  if(!Array.from(actor.effects??[]).some(e=>e.flags?.[S]?.transformation?.damageApplicationId===applicationId)){
   const duration=tier.duration.match(/^(\d+) rounds$/);if(!duration)throw Error('Invalid damage effect duration');
   const context={kind:'rune',sourceId:entry.sourceId,casterUuid:entry.casterUuid,runeLevel:entry.runeLevel,runeObjectUuid:entry.runeObjectUuid,weaponHit:true};
   const result=await actor.createTrudvangEffect({name:game.i18n.localize(`TRUDVANG.Content.Transformation.${entry.key}.Name`),type:'effect',img:template.icon,origin:entry.sourceUuid,
    start:structuredClone(row.weaponEffectStart),transfer:false,duration:normalizeEffectDuration({value:Number(duration[1]),units:'rounds'}),statuses:tier.statuses??[],
    description:game.i18n.localize(tier.descriptionKey),system:{stackId:entry.key,stacking:'replace',changes:structuredClone(tier.changes)},
    flags:{[S]:{transformation:{key:entry.key,sourceId:entry.sourceId,resolved:true,editableChanges:true,summaryResolved:true,summary:game.i18n.localize(tier.summaryKey),runeLevel:entry.runeLevel,
     appliedAt:row.weaponEffectStart.time,damageApplicationId:applicationId,ruleTestContext:context}}}});
   if(!result)throw Error('Failed to apply weapon damage effect');
  }
  row.weaponEffectsApplied.push(entry.key);
 }
}
