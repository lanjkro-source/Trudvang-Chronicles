import { renderTemplate } from "../helpers.mjs";
import { EFFECT_ITEM_TYPES } from "../effects.mjs";
import {annotateRuleTestDescription} from "../rule-tests.mjs";
import {SURPRISED_ITEM, applySurprised} from "../combat-effects.mjs";
import {STACKABLE_EFFECT_IDS} from "../rules/effect-stacking.mjs";
import {applyGradedEffect} from "../graded-effects.mjs";
import {prepareItemLocalEffects} from '../rules/item-magic.mjs';

import {isConsumable} from "../consumables.mjs";

const BaseItem = foundry.documents.Item;

export class TrudvangItem extends BaseItem {
  canUserModify(user,action,data){
    if(this.flags?.['trudvang-chronicles']?.inventoryTransfer&&!user?.isGM&&['update','delete'].includes(action))return false;
    return super.canUserModify(user,action,data);
  }
  prepareEmbeddedDocuments() {
    super.prepareEmbeddedDocuments();
    // The system model derives VP after embedded preparation, before the
    // document's prepareDerivedData hook. VI bonuses must already exist then.
    prepareItemLocalEffects(this,'initial');
  }

  prepareDerivedData() {
    super.prepareDerivedData();
    prepareItemLocalEffects(this,'final');
  }

  async delete(options={}){
    if(this.system.sacred?.enabled&&this.parent?.documentName==='Actor'&&!options.trudvangSacredDelete)return (await import('../sacred-objects.mjs')).removeSacredObject(this);
    return super.delete(options);
  }
  async roll() {
    if(this.flags?.['trudvang-chronicles']?.inventoryTransfer)return null;
    if (this.type === "effect") {
      const {applyTransformation} = await import("../transformations.mjs");
      return applyTransformation(this.actor ?? globalThis.canvas?.tokens?.controlled?.find(t=>t.actor?.isOwner)?.actor ?? game.user.character, this.system.catalogId, {source:this});
    }
    if (this.actor && this.actor.type !== "group") return this.actor.rollItem(this);
    return this.toChat();
  }

  async toChat() {
    const content = await renderTemplate("systems/trudvang-chronicles/templates/chat/item-card.hbs", {
      item: this,
      system: this.system,
      canConsume: isConsumable(this),
      canApplyEffects: !isConsumable(this) && (EFFECT_ITEM_TYPES.has(this.type) || this.system.catalogId === SURPRISED_ITEM || STACKABLE_EFFECT_IDS.has(this.system.catalogId)) && this.effects.some(effect => !effect.transfer && !effect.disabled),
      description: annotateRuleTestDescription(
        await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.system.description || "", {async: true}), this)
    });
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({actor: this.actor}),
      content
    });
  }

  async applyEffects(targets = null) {
    if(isConsumable(this)){const {requestSharedConsumption}=await import("../shared-consumption.mjs");return requestSharedConsumption(this);}
    if (this.type === "effect" && (this.system.catalogId === SURPRISED_ITEM || STACKABLE_EFFECT_IDS.has(this.system.catalogId))) {
      const candidates = targets ? Array.from(targets) : Array.from(game.user.targets?.size ? game.user.targets : globalThis.canvas?.tokens?.controlled ?? []);
      if (!candidates.length && this.actor) candidates.push(this.actor);
      const actors = [...new Set(candidates.map(target => target?.actor ?? target).filter(actor => actor?.documentName === "Actor"))];
      if (!actors.length) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.NoEffectTarget"));
      let applied = 0;
      for (const actor of actors) if (await (STACKABLE_EFFECT_IDS.has(this.system.catalogId) ? applyGradedEffect : applySurprised)(actor, this)) applied++;
      if (applied) ui.notifications.info(game.i18n.format("TRUDVANG.Notification.EffectsApplied", {count: applied}));
      return applied;
    }
    if (!EFFECT_ITEM_TYPES.has(this.type)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.NoApplicableEffects"));
    const templates = this.effects.filter(effect => !effect.transfer && !effect.disabled && !effect.duration?.expired);
    if (!templates.length) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.NoApplicableEffects"));
    const candidates = targets ? Array.from(targets) : Array.from(game.user.targets || []);
    if (!candidates.length && this.actor) candidates.push(this.actor);
    const actors = [...new Set(candidates.map(target => target?.actor ?? target).filter(actor => actor?.documentName === "Actor"))];
    if (!actors.length) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.NoEffectTarget"));
    let applied = 0;
    for (const actor of actors) {
      if (!actor.canUserModify(game.user, "update")) continue;
      for (const template of templates) {
        const data = template.toObject();
        delete data._id;
        data.type = "effect";
        data.origin = this.uuid;
        data.transfer = false;
        data.start = null;
        data.duration = {...(data.duration || {}), expired: false};
        data.system ??= {};
        if (!data.system.stackId) data.system.stackId = `${this.uuid}:${template.name}`;
        if (await actor.createTrudvangEffect(data)) applied += 1;
      }
    }
    if (!applied) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.EffectPermission"));
    ui.notifications.info(game.i18n.format("TRUDVANG.Notification.EffectsApplied", {count: applied}));
    return applied;
  }
}
