import {isAutomaticOverload} from "./rules/carrying-load.mjs";
import {deleteEffectOnce} from './effect-deletion.mjs';
import {isSacredInscriptionFailure} from './effects-summary.mjs';
import {equipmentGrantActive} from './rules/granted-equipment.mjs';
import {isVisionBlindnessSuspended} from "./rules/senses.mjs";
import {ACTOR_STATE_STATUSES} from "./rules/actor-status-resolver.mjs";
import {registerPersistentDamageHooks} from './persistent-damage.mjs';
import {effectChangePhase} from "./rules/effect-contributions.mjs";
import {effectChangesSource} from "./rules/effect-source.mjs";
import {processWorldConsequences, registerConsequenceHooks} from "./consequences.mjs";
import {announceEffectExpiration, announceEffectStage} from "./effect-expiration-notice.mjs";
import {editedConsequenceClock} from "./rules/consumable-effects.mjs";

import {renderTemplate} from "./helpers.mjs";
import {annotateRuleTestDescription} from "./rule-tests.mjs";
import {currentRoundExpiry, registerCombatEffectHooks} from "./combat-effects.mjs";
import {normalizeEffectDuration, normalizeEffectStage, effectDurationSeconds, itemEffectRemainingSeconds} from "./rules/effect-duration.mjs";
import {isGradedEffect, isGradedState, effectDegree, gradedEffectName, cumulativeChangeValue, isPermanentMark, isPermanentMarkData, isActorDeleting} from "./rules/effect-stacking.mjs";

const fields = foundry.data.fields;
const BaseActiveEffect = foundry.documents.ActiveEffect;

export const EFFECT_ITEM_TYPES = new Set(["weapon", "armor", "shield", "gear", "potion"]);
/** These item-local effects use the system clock, not Foundry's registry. */
export function isManagedItemTransformation(effect) {
  return !effect?.transfer && effect?.parent?.documentName === "Item"
    && (effect.parent.parent?.documentName === "Actor"||Boolean(effect.parent.flags?.['trudvang-chronicles']?.conjuredConsumable))
    && Boolean(effect.flags?.["trudvang-chronicles"]?.transformation?.resolved);
}

/** Automatic applied effects have one authoritative clock. Native expiry writes
 * can otherwise race their stage updates/deletion, especially on ActorDelta. */
export function isManagedEffectClock(effect) {
  if (effect?.inCompendium || !["base", "effect"].includes(effect?.type)) return false;
  if (isManagedItemTransformation(effect)) return true;
  return effect.parent?.documentName === "Actor" && effect.parent.type !== "effect"
    && Boolean(effect.flags?.["trudvang-chronicles"]?.consequenceClock
      || effect.flags?.["trudvang-chronicles"]?.transformation?.resolved
      || effect.flags?.["trudvang-chronicles"]?.spellZoneRecipient
      || effect.flags?.["trudvang-chronicles"]?.spellZoneStun);
}

const string = (initial = "") => new fields.StringField({required: true, nullable: false, initial});
const integer = (initial = 0, options = {}) => new fields.NumberField({
  required: true,
  nullable: false,
  integer: true,
  initial,
  ...options
});

function stagedChangesField() {
  return foundry.data.ActiveEffectTypeDataModel.defineSchema().changes;
}

/** Trudvang metadata layered on top of Foundry V14's native ActiveEffect changes. */
export class TrudvangEffectData extends foundry.data.ActiveEffectTypeDataModel {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      stackId: string(),
      activation: new fields.StringField({required: true, nullable: false, initial: "equipped", choices: ["equipped", "inventory"]}),
      stacking: new fields.StringField({
        required: true,
        nullable: false,
        initial: "refresh",
        choices: ["stack", "refresh", "replace", "highest"]
      }),
      potency: integer(0),
      degree: new fields.NumberField({required: true, nullable: true, initial: null, min: 0, integer: true}),
      stage: integer(0, {min: 0}),
      stages: new fields.ArrayField(new fields.SchemaField({
        label: string(),
        durationValue: new fields.NumberField({required: true, nullable: false, initial: 0, min: 0}),
        durationUnit: string("rounds"),
        changes: stagedChangesField()
      }))
    };
  }
}

/** Transferred effects stay on their source item: native inventory membership
 * adds/removes their contribution, without creating actor-side copies. They
 * require equipment by default, or merely positive inventory quantity when
 * activation is "inventory".
 * Only weapon/armor/shield/gear author transfer:true effects (see
 * TrudvangItemSheet, which gates supportsEffects and effect creation on
 * EFFECT_ITEM_TYPES, and forces potion templates to transfer:false); the
 * applyEffects path copies with transfer:false. A transferred effect parented
 * to any other type (spell/divineFeat/tablet/ability) can only come from
 * foreign or migrated data and has no equipped/active transfer path, so it is
 * intentionally always suppressed. Potion templates are likewise always
 * suppressed because they never transfer. */
export class TrudvangActiveEffect extends BaseActiveEffect {
  get isExpiryTrackable() {
    const actor=this.parent?.documentName==='Actor'?this.parent:this.parent?.parent;
    if((actor?.flags??actor?._source?.flags)?.['trudvang-chronicles']?.resistancePreparation)return false;
    return isManagedEffectClock(this) ? false : super.isExpiryTrackable;
  }
  canUserModify(user, action, data = {}) {
    if (action === "update" && user && (user.isGM
      || (user.id && this.flags?.["trudvang-chronicles"]?.creatorId === user.id))) return true;
    return super.canUserModify(user, action, data);
  }

  prepareBaseData() {
    super.prepareBaseData();
    if (isGradedEffect(this)) this.name = gradedEffectName(this);
    for (const change of this.system?.changes ?? []) {
      change.phase = effectChangePhase(change);
      if (isGradedState(this) && ["system.modifiers.rolls.allActions", "system.modifiers.rolls.initiative"].includes(change.key)) change.value = String(-effectDegree(this));
    }
  }

  static applyChange(targetDoc, change, options = {}) {
    const value = cumulativeChangeValue(change.effect, change, targetDoc, options.replacementData);
    if (value === change.value) return super.applyChange(targetDoc, change, options);
    return super.applyChange(targetDoc, {key: change.key, type: change.type, phase: change.phase, priority: change.priority, effect: change.effect, value}, options);
  }

  async toChat() {
    const description = await foundry.applications.ux.TextEditor.implementation.enrichHTML(this.description || "", {async: true});
    const content = await renderTemplate("systems/trudvang-chronicles/templates/chat/effect-card.hbs", {
      effect: this,
      description: annotateRuleTestDescription(description, this)
    });
    return ChatMessage.create({speaker: ChatMessage.getSpeaker({actor: this.parent?.documentName === "Actor" ? this.parent : null}), content});
  }

  get isSuppressed() {
    if (this.transfer && this.parent?.documentName === "Item" && this.parent.parent?.type === "group") return true;
    if(this.parent?.documentName==='Item'&&!equipmentGrantActive(this.parent))return true;
    if(this.parent?.documentName==='Item'&&this.parent.flags?.['trudvang-chronicles']?.inventoryTransfer)return true;
    if (super.isSuppressed || isVisionBlindnessSuspended(this)) return true;
    if (this.system?.stackId === "trudvang-fatigued" && this.parent?.documentName === "Actor"
      && Array.from(this.parent.effects ?? []).some(effect => !effect.disabled && !effect.duration?.expired
        && effect.flags?.["trudvang-chronicles"]?.consumablePolicy?.ignoreFatigue)) return true;
    if (!this.item || !this.transfer) return false;
    const item = this.item;
    if (!EFFECT_ITEM_TYPES.has(item.type)) return true;
    if (["weapon", "armor", "shield", "gear"].includes(item.type)) {
      if (this.system?.activation === "inventory") return Number(item.system?.quantity ?? 1) <= 0;
      return !item.system.equipped;
    }
    if (item.type === "potion") return true;
    return false;
  }

  async _preCreate(data, options, user) {
    const allowed = await super._preCreate(data, options, user);
    if (allowed === false) return false;
    // A copied template belongs to the user creating this instance, not its
    // original author. Never infer authorship from lastModifiedBy.
    if (user?.id) this.updateSource({"flags.trudvang-chronicles.creatorId": user.id});
    if (isGradedEffect(this)) this.updateSource({showIcon: foundry.CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS, "system.degree": effectDegree(this)});
    // A permanent mark applied to an actor never expires, whatever the
    // reference template it was copied from carried.
    if (isPermanentMarkData(this, data)) this.updateSource({duration: {value: null, units: "rounds", expiry: null, expired: false}});
    else this.updateSource({duration: normalizeEffectDuration(data.duration ?? {value: null, units: "rounds"})});
    if (data.system?.stages) this.updateSource({"system.stages": data.system.stages.map(normalizeEffectStage)});
    if (this.parent?.documentName === "Actor" && data.flags?.["trudvang-chronicles"]?.untilRoundEnd) {
      const expiry = currentRoundExpiry();
      if (!expiry) {ui.notifications.warn(game.i18n.localize("TRUDVANG.Status.SurprisedNeedsCombat")); return false;}
      this.updateSource({"flags.trudvang-chronicles.combatRoundExpiry": expiry,
        showIcon: foundry.CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS});
    }
    const stages = Array.from(this.system.stages || []);
    if (stages.length && !this.system.changes.length) {
      const first = stages[0];
      this.updateSource({
        "system.stage": 0,
        "system.changes": effectChangesSource(first.changes),
        duration: normalizeEffectDuration({value: Number(first.durationValue || 0), units: first.durationUnit || "rounds", expired: false})
      });
    }
    return allowed;
  }

  async _preUpdate(data, options, user) {
    if (isAutomaticOverload(this) && !options?.trudvangStatusSync) return false;
    if(isSacredInscriptionFailure(this)){
      if(data.disabled===true||data.transfer===true)ui.notifications.warn(game.i18n.localize('TRUDVANG.Sacred.FailurePermanent'));
      delete data.disabled;delete data.transfer;
      if(data.duration!==undefined||Object.keys(data).some(key=>key.startsWith('duration.'))){for(const key of Object.keys(data))if(key.startsWith('duration.'))delete data[key];data.duration={value:null,units:'rounds',expiry:null,expired:false};}
    }
    if (!options?.trudvangStageTransition) {
      const clock = editedConsequenceClock(this, data);
      if (clock !== undefined) data["flags.trudvang-chronicles.consequenceClock"] = clock;
    }
    // Managed clocks process every elapsed tick and stage before deleting the
    // instance. Native expiry must not suppress its changes halfway through a
    // multi-stage catch-up; updateWorldTime drives the authoritative clock.
    if (this.flags?.["trudvang-chronicles"]?.consequenceClock && !options?.trudvangStageTransition) {
      if (data.duration?.expired === true) data.duration.expired = false;
      if (data["duration.expired"] === true) data["duration.expired"] = false;
    }
    // Permanent religion marks can neither be disabled nor allowed to expire.
    if (isPermanentMark(this)) {
      if (data.disabled === true) {
        ui.notifications.warn(game.i18n.localize("TRUDVANG.Effect.PermanentCannotDisable"));
        delete data.disabled;
      }
      // An indefinite duration is part of the permanent contract: a finite one
      // would let the effect expire and erase the mark it records.
      const touchesDuration = data.duration !== undefined
        || ["duration.value", "duration.units", "duration.expiry", "duration.expired"].some(key => key in data);
      if (touchesDuration) {
        data.duration = {value: null, units: "rounds", expiry: null, expired: false};
        delete data["duration.value"];
        delete data["duration.units"];
        delete data["duration.expiry"];
        delete data["duration.expired"];
      }
      // These marks are graded: their degree is the whole record, so a refresh
      // or replacement rule would silently reset the oaths they carry.
      if (data.system?.stacking !== undefined) data.system.stacking = "stack";
      if (data["system.stacking"] !== undefined) data["system.stacking"] = "stack";
    }
    // The three GM states always keep at least one degree; only the permanent
    // religion marks applied to an actor may sit at degree 0.
    if (isGradedEffect(this) && !isPermanentMark(this)) {
      const degree = data.system?.degree ?? data["system.degree"];
      if (degree !== undefined && Number(degree) < 1) {
        if (data.system?.degree !== undefined) data.system.degree = 1;
        if (data["system.degree"] !== undefined) data["system.degree"] = 1;
      }
    }
    // The editable header displays the prepared name, including its degree.
    // Keep that display suffix out of the stored base name on ordinary saves.
    if (isGradedEffect(this) && data.name === this.name && this._source.name !== this.name) data.name = this._source.name;
    if (data.duration) data.duration = normalizeEffectDuration({...this._source.duration, ...data.duration});
    if (Array.isArray(data.system?.stages)) data.system.stages = data.system.stages.map(normalizeEffectStage);
    return super._preUpdate(data, options, user);
  }

  async _preDelete(options, user) {
    const allowed = await super._preDelete(options, user);
    if (allowed === false) return false;
    // A permanent mark on a world actor can never be removed. Deleting the
    // owning actor removes its effects with it, and the world reference item
    // keeps a deletable copy of the rule.
    if(isSacredInscriptionFailure(this)&&!options?.trudvangSacredDelete){ui.notifications.warn(game.i18n.localize('TRUDVANG.Sacred.FailurePermanent'));return false;}
    const parent = this.parent;
    if (isAutomaticOverload(this) && !options?.trudvangStatusSync && !isActorDeleting(parent)) return false;
    const ownedByActor = parent?.documentName === "Actor" && !parent?.isToken;
    if (isPermanentMark(this) && ownedByActor && !isActorDeleting(parent)) {
      ui.notifications.warn(game.i18n.localize("TRUDVANG.Effect.PermanentCannotDelete"));
      return false;
    }
    return true;
  }
}

export const INCAPACITATING_STATUSES = new Set(["dead", "unconscious", "sleep", "stun", "paralysis"]);
export const IMMOBILIZING_STATUSES = new Set([...INCAPACITATING_STATUSES, "restrain"]);
const TOKEN_HUD_HIDDEN_STATUSES = ["shock", "corrode", "regen", "degen", "fireShield", "coldShield", "holyShield"];

export function configureEffects() {
  CONFIG.ActiveEffect.documentClass = TrudvangActiveEffect;
  CONFIG.ActiveEffect.dataModels.effect = TrudvangEffectData;
  // Native status effects keep their base type and gain the same editing schema.
  CONFIG.ActiveEffect.dataModels.base = TrudvangEffectData;
  CONFIG.ActiveEffect.defaultType = "effect";
  CONFIG.ActiveEffect.typeLabels.effect = "TYPES.ActiveEffect.effect";
  CONFIG.ActiveEffect.typeIcons.effect = "fa-solid fa-person-rays";
  // Persist native expiry so our hook can advance a stage or delete the final
  // applied instance. Direct native deletion would skip intermediate stages.
  CONFIG.ActiveEffect.expiryAction = "update";
  CONFIG.time.roundTime = 5;

  // Hide only the manual Token HUD shortcuts. Keep the status definitions so
  // ActiveEffects can still apply them and display their icons on actors/tokens.
  for (const id of TOKEN_HUD_HIDDEN_STATUSES) {
    const status = CONFIG.statusEffects[id];
    if (status) status.hud = false;
  }
  for (const status of ACTOR_STATE_STATUSES) CONFIG.statusEffects[status.id] = {...status};
}

const expirationJobs = new WeakMap();
/** Keep intermediate stages, delete applied effects when their final duration ends.
 * Library references are never consumed by expiration on a character. */
export function finishExpiredEffect(effect, options = {}) {
  if (expirationJobs.has(effect)) return expirationJobs.get(effect);
  const job = (async () => {
    if (options?.trudvangStageTransition) return;
    // isExpiryTrackable is a registration predicate, not an ownership check:
    // Foundry may unregister an effect as soon as it has expired. Determine
    // whether this is an applied instance from its document ancestry instead.
    const parent = effect.parent;
    const applied = parent?.documentName === "Actor"
      || (parent?.documentName === "Item" && (parent.parent?.documentName === "Actor"||Boolean(parent.flags?.['trudvang-chronicles']?.conjuredConsumable))
        && (effect.transfer || effect.flags?.["trudvang-chronicles"]?.transformation?.resolved));
    if (!game.users?.activeGM?.isSelf || !["base", "effect"].includes(effect.type)
      || !applied || parent?.type === "effect" || effect.inCompendium) return;
    if(effect.flags?.["trudvang-chronicles"]?.huvfurwurmHibernation){
      const {finishHuvfurwurmHibernation}=await import("./huvfurwurm-head.mjs");
      return finishHuvfurwurmHibernation(effect);
    }
    if (effect.flags?.["trudvang-chronicles"]?.consequenceClock) {
      return processWorldConsequences();
    }
    const stages = Array.from(effect.system.stages || []);
    let nextIndex = Number(effect.system.stage || 0) + 1;
    const sourceStart = effect._source?.start ?? effect.start;
    const seconds = effectDurationSeconds(effect._source?.duration ?? effect.duration);
    let stageStart = Number.isFinite(sourceStart?.time) && seconds !== null ? sourceStart.time + seconds : null;
    const now = Number(game.time?.worldTime);
    const implementation = foundry.documents.ActiveEffect.implementation;
    // Preserve elapsed overflow across ordinary, manually authored stages too.
    // Starting each stage at "now" would lose all excess time in a large jump.
    while (true) {
      const next = stages[nextIndex];
      if (!next) {await deleteEffectOnce(effect,{trudvangExpired: true}); return;}
      const duration = normalizeEffectDuration({value: Number(next.durationValue || 0), units: next.durationUnit || "rounds", expiry: null, expired: false});
      const start = implementation.getEffectStart();
      await effect.update({"system.stage": nextIndex, "system.changes": effectChangesSource(next.changes), duration,
        disabled: false, start: stageStart === null ? start : {...start, time: stageStart}
      }, {trudvangStageTransition: true});
      await announceEffectStage(effect, {stage: next.label || String(nextIndex + 1)});
      const nextSeconds = effectDurationSeconds(duration);
      if (stageStart !== null && nextSeconds !== null && Number.isFinite(now) && stageStart + nextSeconds <= now) {
        stageStart += nextSeconds; nextIndex++; continue;
      }
      return;
    }
  })().finally(() => expirationJobs.delete(effect));
  expirationJobs.set(effect, job);
  return job;
}

export function registerEffectHooks() {
  Hooks.on("updateActor", (actor,changes) => {
    if(!game.users?.activeGM?.isSelf || (changes.system?.survivalRounds??changes["system.survivalRounds"])!==0) return;
    void import("./huvfurwurm-head.mjs").then(({resolveHuvfurwurmDeath})=>resolveHuvfurwurmDeath(actor))
      .catch(error=>console.error("Trudvang | Huvfurwurm death resolution failed",error));
  });
  Hooks.on("deleteActiveEffect", announceEffectExpiration);
  registerPersistentDamageHooks({effects:appliedWorldEffects,expireEffects:expireAppliedEffects});
  registerConsequenceHooks(appliedWorldEffects);
  registerCombatEffectHooks();
  Hooks.on("updateActiveEffect", (effect, changed, options) => {
    if (changed.duration?.expired === true || changed["duration.expired"] === true) return finishExpiredEffect(effect, options);
  });
  Hooks.on("ready", () => {
    const registry=foundry.documents.ActiveEffect.implementation.registry;
    for(const effect of appliedWorldEffects())if(isManagedEffectClock(effect))registry?.delete?.(effect);
    return expireAppliedEffects({time:Number(game.time?.worldTime), combat:game.combat});
  });
  // Automatic actor effects and item enchantments deliberately bypass native
  // expiry writes. Their shared clock covers world time and combat rounds.
  Hooks.on("updateWorldTime", time => expireAppliedEffects({time:Number(time), managedClocksOnly:true}));
  Hooks.on("combatTurnChange", combat => expireAppliedEffects({time:Number(game.time?.worldTime), combat, managedClocksOnly:true}));
  Hooks.on("updateCombat", combat => expireAppliedEffects({time:Number(game.time?.worldTime), combat, managedClocksOnly:true}));
}

/** Include unlinked tokens on inactive scenes, without duplicating linked actors. */
export function appliedWorldEffects() {
  const actors = new Set(Array.from(game.actors ?? []));
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (token.actor) actors.add(token.actor);
  const effects = new Set();
  for(const item of game.items??[])if(item.flags?.['trudvang-chronicles']?.conjuredConsumable)for(const effect of item.effects??[])effects.add(effect);
  for (const actor of actors) {
    // Prepared applicable lists can omit suppressed/expired entries. Include
    // the stored collections so previously greyed-out instances are removed.
    for (const effect of actor.effects ?? []) effects.add(effect);
    for (const effect of actor.allApplicableEffects?.() ?? []) effects.add(effect);
    for (const item of actor.items ?? []) for (const effect of item.effects ?? []) {
      if (effect.transfer || effect.flags?.["trudvang-chronicles"]?.transformation?.resolved) effects.add(effect);
    }
  }
  return effects;
}

/** Complete pending expiry on world actors and unlinked tokens on every scene. */
export async function expireAppliedEffects({time = null, combat = null, itemTransformationsOnly = false, managedClocksOnly = false} = {}) {
  for (const effect of appliedWorldEffects()) {
    if (managedClocksOnly && !isManagedEffectClock(effect)) continue;
    if (itemTransformationsOnly && !(effect.parent?.documentName === "Item" && effect.flags?.["trudvang-chronicles"]?.transformation?.resolved)) continue;
    const pending = expirationJobs.get(effect);
    if (pending) await pending;
    else {
      const start = effect._source?.start ?? effect.start;
      const seconds = effectDurationSeconds(effect._source?.duration ?? effect.duration);
      // An explicit world-time jump also consumes round-based durations even
      // if the native combat registry has not advanced its round counter.
      const isItemTransformation=effect.parent?.documentName === "Item" && effect.flags?.["trudvang-chronicles"]?.transformation?.resolved;
      const elapsed = isItemTransformation || combat ? itemEffectRemainingSeconds(effect,{time,combat})===0
        : Number.isFinite(time) && Number.isFinite(start?.time) && seconds !== null && start.time + seconds <= time;
      if (effect.duration?.expired || elapsed) await finishExpiredEffect(effect);
    }
  }
}

export function isIncapacitated(actor) {
  for (const status of INCAPACITATING_STATUSES) {
    if (actor.statuses.has(status)) return true;
  }
  return false;
}

export function isImmobilized(actor) {
  for (const status of IMMOBILIZING_STATUSES) {
    if (actor.statuses.has(status)) return true;
  }
  return false;
}

// Summary helpers live in effects-summary.mjs so the combat dock (a Foundry-free
// test environment) can import them without dragging the ActiveEffect schema along.
export {effectChangeSummary, effectTooltipSummary} from "./effects-summary.mjs";
