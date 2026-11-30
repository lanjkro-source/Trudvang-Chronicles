import {OVERLOAD_ID,isAutomaticOverload} from "./rules/carrying-load.mjs";
import {effectDegree} from "./rules/effect-stacking.mjs";
import {effectSource} from "./rules/effect-source.mjs";

export async function applyGradedEffect(actor, source) {
  if (!actor?.canUserModify(game.user, "update")) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.EffectPermission"));
  const template = source?.documentName === "ActiveEffect" ? source : Array.from(source?.effects ?? []).find(effect => !effect.disabled);
  if (!template) return null;
  if (template.system?.stackId === OVERLOAD_ID) {
    if (actor.type === "group") return null;
    const automatic = actor.effects?.find(isAutomaticOverload);
    if (automatic) return automatic;
  }
  const data = foundry.utils.deepClone(effectSource(template));
  delete data._id;
  data.origin = source.uuid ?? null;
  data.transfer = false;
  data.start = null;
  data.duration = {...data.duration, expired: false};
  data.system.degree = effectDegree(data);
  return actor.createTrudvangEffect(data);
}
