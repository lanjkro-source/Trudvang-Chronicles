import {npcCombatProcedure,npcCombatProcedureId} from "../npc-combat-procedures.mjs";
import {createActorRollMessage,isNpcRoll,renderRollCard} from "../chat-roll-privacy.mjs";
import {weaponUseLocked} from '../rules/transformation-profile.mjs';
import {actorForResistance} from '../resistance-actor.mjs';
import {waterMovementBudget} from "../rules/water-movement.mjs";
import {quagmireMovement,quagmireTravelBudget} from "../rules/quagmire.mjs";
import {ignoresSpellFog} from "../rules/weather-wards.mjs";
import {sacredBalance,sacredObjects} from '../rules/sacred-objects.mjs';
import {roundEffectValue} from "../rules/effect-rule-changes.mjs";
import {nidBlessingRestriction} from "../rules/nid-blessings.mjs";
import {conditionalSkillModifiers,withConditionalEffectConsumption} from "../rules/effect-conditional-tests.mjs";
import {effectStackId, isGradedEffect, effectDegree, markActorDeleting} from "../rules/effect-stacking.mjs";
import {CUSTOM_SPECIALTY_PREFIX, customSpecialtyMetadata, isCustomSpecialty, canDeleteCustomSpecialty} from "../rules/custom-specialties.mjs";
import { ARCHETYPE_CREATION_BONUS, TRUDVANG } from "../config.mjs";
import {naturalWeaponQualification} from "../rules/damage-qualifications.mjs";
import { combatPointDialog, concentrationDialog, fearFactorDialog, fixedAttackDialog, initiativeDialog, magicDialog, perfectSuccessDialog, modifierDialog, openD10, openDice, rollDamage, rollModifierFlavor, rollUnder, traitRollDialog } from "../dice.mjs";
import {resolveFixedAttackTargets} from "../rules/fixed-attack.mjs";
import { fatalRollFormula, fatalTableId } from "../rules/fatal-table.mjs";
import { resolveVitnerSacrifice, spentMagicPoints } from "../rules/magic-power-resolver.mjs";
import {activeSpellInstances, activeSpellRecords, fatalActiveSpellCost} from "../rules/active-spell-resolver.mjs";
import {POWER_DETAILS_BY_ID} from "../power-catalog-data.mjs";
import {requestEndMaintainedSpell} from "../maintained-spell-tracking.mjs";
import {canBindSpell} from "../magic-seal.mjs";
import { escapeHtml } from "../helpers.mjs";
import { powerItemData, TABLET_BY_ID, TABLET_CATALOG, tabletItemData } from "../tablet-catalog.mjs";
import { divinePowerId } from "../rules/divine-failure.mjs";
import {fatalAbsence, fatalAmnesia, fatalRecoveryBlocked, fatalVitnerState, storedVitnerForCurrent} from "../rules/fatal-magic.mjs";
import { holyTabletCapacity } from "../rules/tablet-learning.mjs";
import { isIncapacitated, isImmobilized } from "../effects.mjs";
import { resolveArmorProfile, resolveCombatActionModifier, resolveEquipment, resolveWeaponRange } from "../rules/equipment-resolver.mjs";
import { defaultConcentrationType } from "../rules/concentration-resolver.mjs";
import { actorParticipatesInCombat, extraWeaponActionReady, isExtraWeaponAction, canThrowWeapon, combatPointSpendingUpdates, combatPoolsAreFull, isDesignedForThrowing, isThrowingWeapon, normalizeCombatAllocation, readiedHandConflicts, resolveCombatPools, suggestCombatAllocation, weaponForUsage, weaponType } from "../rules/combat-pool-resolver.mjs";
import { parseFearFactor, resolveFearStatus, resolveInsanityState, effectiveFearPenalty } from "../rules/fear-resolver.mjs";
import {ignoresWoundPenalties, npcBookSkillRows, npcCombatMovementModes, npcHealthRange, npcMovementRows} from "../rules/npc-summary.mjs";
import {creatureTokenDimensions} from "../rules/creature-token-size.mjs";
import {spellAvailability} from "../rules/spell-availability.mjs";
import {nextNpcCombatCycle} from "../rules/npc-combat-cycle.mjs";
import {resolveNpcPreparedAction} from "../rules/npc-prepared-actions.mjs";
import {creatureMagicTraits, magicCapacities} from "../rules/magic-capacity.mjs";
import {postActorEvent} from "../actor-event-chat.mjs";
import {actorStateRollModifiers, rollModifierTotal} from "../rules/roll-state-resolver.mjs";
import {creatureConditionalBonuses,matchingCreatureBonus} from "../rules/creature-conditional-bonus.mjs";
import {mountedCombatValues, mountedCombatCost, isMounted} from "../rules/mounted-combat.mjs";
import {applyMounted, currentRoundExpiry} from "../combat-effects.mjs";
import {carryingMovementBudget, overloadedMovement} from "../rules/carrying-load.mjs";
import {effectContributions, effectContributionText, rollEffectKeys} from "../rules/effect-contributions.mjs";
import {useCreatureAbility} from "../rule-use.mjs";
import {attackSizeTargets, allocatedCombatVC} from "../rules/attack-size.mjs";
import {darknessCombatRow} from "../rules/jorn-darkness.mjs";
import {transformationProfile, movementDetails, transformationRollRows, temporaryHealthState, effectRules, remainingStoneIntegrity} from "../rules/transformation-profile.mjs";
import {transformationItemActive,transformationKeys} from "../transformations.mjs";
import {TRANSFORMATION_TEMPLATES} from "../transformation-data.mjs";
import {auraCasterToken} from "../aura.mjs";
import {resolveBodyHealth,bodyHealthUpdate,maximumOnlyHealth} from "../rules/body-health.mjs";
import {effectSource} from "../rules/effect-source.mjs";
import {consumeInventoryItem, isConsumable} from "../consumables.mjs";
import {spendTimedDivinity,timedDivinityPoints} from "../rules/timed-divinity.mjs";
import {consumablePolicy} from "../rules/consumable-effects.mjs";

import {applyRandomTokenName} from "../token-names.mjs";
import {tokenPrototypeDefaults} from "../token-prototype-defaults.mjs";
import {DEFAULT_NPC_TOKEN} from "../npc-token-art.mjs";

const BaseActor = foundry.documents.Actor;
const effectApplicationJobs = new WeakMap();
const SEPARATE_HAND_SPECIALTIES = new Set(["oneHandedLightWeapons", "oneHandedHeavyWeapons", "throwingWeapons"]);

function getDamageStatus(bodyMax, bodyCurrent) {
  const max = Math.max(1, Number(bodyMax || 1));
  const current = Number(bodyCurrent || 0);
  const taken = Math.max(0, max - current);
  const baseRange = Math.floor(max / 4);
  const remainder = max % 4;
  const thresholds = Array.from({length: 4}, (_, index) => baseRange + (index < remainder ? 1 : 0))
    .reduce((ranges, range) => [...ranges, range + (ranges.at(-1) || 0)], []);
  if (taken === 0) return {taken, penalty: 0, level: "unhurt", thresholds};
  // A character at or below zero Body Points is dying. The sheet keeps its
  // meter bounded, while this prepared value preserves the negative total.
  if (current <= 0) return {taken, penalty: -7, level: "dying", thresholds};
  const stage = Math.min(3, thresholds.findIndex(threshold => taken <= threshold));
  const levels = ["light", "injured", "serious", "critical"];
  const penalties = [0, -1, -3, -7];
  return {taken, penalty: penalties[stage], level: levels[stage], thresholds};
}

function getHealthRecovery(constitution) {
  if (constitution >= 4) return {amount: 4, days: 1};
  if (constitution >= 2) return {amount: 3, days: 1};
  if (constitution >= 1) return {amount: 2, days: 1};
  if (constitution <= -2) return {amount: 1, days: 2};
  return {amount: 1, days: 1};
}

export class TrudvangActor extends BaseActor {
  async _preCreate(data, options, user) {
    const allowed = await super._preCreate(data, options, user);
    if (allowed === false) return false;
    if (this.type === "character") {
      this.updateSource({prototypeToken: tokenPrototypeDefaults({
        actorLink: true, disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY
      })});
      return;
    }
    if (this.type === "group") this.updateSource({"prototypeToken.actorLink": true});
    if (this.type !== "npc") return;
    const dimensions = creatureTokenDimensions(this.system.details?.size);
    const defaultArtwork = [data.img, data.prototypeToken?.texture?.src]
      .every(path => !path || path === "icons/svg/mystery-man.svg");
    this.updateSource({"prototypeToken.actorLink": data.prototypeToken?.actorLink ?? false,
      ...(defaultArtwork ? {"prototypeToken.texture.src": DEFAULT_NPC_TOKEN} : {}),
      ...(dimensions ? {"prototypeToken.width": dimensions.width, "prototypeToken.height": dimensions.height} : {})});
  }

  /** Mark the actor as deleting so its permanent effects (Serment de sang /
   * Parjure) are removed with it instead of blocking the deletion. */
  async _preDelete(options, user) {
    markActorDeleting(this);
    return super._preDelete(options, user);
  }

  /** Size newly generated creature tokens without changing already placed tokens. */
  async getTokenDocument(data = {}, options = {}) {
    const dimensions = this.type === "npc" ? creatureTokenDimensions(this.system.details?.size) : null;
    // Explicit dimensions supplied by a caller take precedence over auto-sizing.
    // Foundry's ActorDelta stores each unlinked NPC token's edits independently.
    const token = await super.getTokenDocument(this.type === "npc"
      ? {actorLink: this.prototypeToken?.actorLink ?? false, ...dimensions, ...data}
      : data, options);
    return applyRandomTokenName(this, token, data, options.parent);
  }

  get isInActiveCombat() {
    return actorParticipatesInCombat(this, game.combat);
  }

  async _preUpdate(changed, options, userId) {
    await super._preUpdate(changed, options, userId);
    const fear = changed["system.resources.fear.value"] ?? changed.system?.resources?.fear?.value;
    if (fear !== undefined) {
      const insane = resolveInsanityState({fear, insane: this._source.system.fearInsane});
      if (insane !== Boolean(this._source.system.fearInsane)) changed["system.fearInsane"] = insane;
    }
    const body = changed["system.resources.body.value"] ?? changed.system?.resources?.body?.value;
    const explicitBasis=changed["system.resources.body.maxAtValue"]??changed.system?.resources?.body?.maxAtValue;
    if(body!==undefined&&explicitBasis===undefined&&!options?.trudvangHealthSync&&Number(body)!==Number(this._source.system.resources?.body?.value)){
      // An explicit HP edit wins over automatic gains, including a simultaneous NPC
      // maximum edit. Clone only for structural edits; ordinary damage is cheap.
      const structural=changed.system?.traits||changed.system?.details||changed.system?.resources?.body?.max!==undefined
        ||Object.keys(changed).some(k=>k.startsWith("system.traits.")||k.startsWith("system.details.")||k==="system.resources.body.max");
      const projected=structural&&this.clone?await this.clone(changed,{keepId:true}):this;
      const maximum=Number(projected.system.resources?.body?.max);
      if(maximum>0){changed["system.resources.body.maxAtValue"]=maximum;changed["system.resources.body.modifierAtValue"]=Number(projected.system.modifiers?.bodyValue||0);changed["system.resources.body.maximumOnlyAtValue"]=maximumOnlyHealth(projected,maximum);}
    }
    if (body !== undefined && Number(body) > 0) changed["system.survivalRounds"] = -1;
  }

  /** Keep Body Points unbounded below when they are changed from a token bar. */
  async modifyTokenAttribute(attribute, value, isDelta = false, isBar = true) {
    if (attribute === "resources.vitner" && isBar && (this.fatalVitnerState?.withheld || this.fatalVitnerState?.depleted)) {
      const {current, max} = this.system.resources.vitner;
      const next = isDelta ? current + Number(value) : Number(value);
      return this.update({"system.resources.vitner.value": storedVitnerForCurrent(this, Math.max(0, Math.min(max, next)))});
    }
    if (attribute !== "resources.body" || !isBar) return super.modifyTokenAttribute(attribute, value, isDelta, isBar);
    const body = this.system.resources.body;
    const current = Number(body.value || 0);
    const update = isDelta ? current + Number(value || 0) : Number(value || 0);
    if (update === current) return this;
    const updates = {"system.resources.body.value": update};
    const allowed = Hooks.call("modifyTokenAttribute", {attribute, value, isDelta, isBar}, updates, this);
    if (allowed === false) return this;
    if (update < current && temporaryHealthState(this).current>0) {
      const {applyDamageToActor} = await import("../damage-application.mjs");
      await applyDamageToActor({actor: this, damage: current - update, ignoreArmor: true});
      return this;
    }
    if(updates["system.resources.body.value"]!==undefined)Object.assign(updates,bodyHealthUpdate(this,updates["system.resources.body.value"]));
    const updated = await this.update(updates);
    const after = Number(this.system.resources.body.value || 0);
    if (updated && after < current) await postActorEvent({actor: this, kind: "damage", amount: current - after});
    return updated;
  }

  prepareDerivedData() {
    super.prepareDerivedData();
    const system = this.system;
    if (!system.resources) return;
    this.transformationProfile = transformationProfile(this);
    Object.assign(system.effective.traits, this.transformationProfile.traits);

    const maximumEffects=Array.from(this.allApplicableEffects?.()??this.effects??[]).filter(e=>!e.disabled&&!e.isSuppressed&&!e.duration?.expired)
      .flatMap(effect=>Array.from(effect.system?.changes??[]).filter(c=>c.key==="system.resources.body.max"&&c.type==="override").map(change=>({effect,priority:Number(change.priority??50)})))
      .sort((a,b)=>a.priority-b.priority);
    const maximumEffect=maximumEffects.at(-1)?.effect;
    const traitHealth=this.transformationProfile.preserveHP?0:["strength","constitution"].reduce((sum,key)=>{
      const row=maximumEffect?.system.changes.find(c=>c.key===`system.effective.traits.${key}`&&c.type==="override");
      const base=row?Number(row.value):Number(this._source.system.traitCurrent?.[key]??this._source.system.traits?.[key]??0);
      return sum+this.getTraitValue(key)-base;
    },0);

    if (this.type === "character") {
      const race = TRUDVANG.races[system.details?.race] ?? TRUDVANG.races.human;
      system.resources.body.max = Math.max(1, (maximumEffect?Number(system.resources.body.max)+traitHealth:race.body + this.getTraitValue("constitution") + this.getTraitValue("strength")) + Number(system.modifiers.bodyMax || 0));
      system.movement.current = Math.max(0, race.movement + this.getTraitValue("dexterity") + this.equippedMovementModifier + Number(system.modifiers.movement || 0));
      system.persistenceInWild = this.calculatePersistenceInWild();
    } else {
      system.resources.body.max = Math.max(1, Number(system.resources.body.max || 1) + traitHealth + Number(system.modifiers.bodyMax || 0));
      system.movement.current = Math.max(0, Number(system.movement.base || 0) + Number(system.modifiers.movement || 0));
    }
    if (this.transformationProfile.preserveHP && this.type === "character"&&!maximumEffect) {
      const race = TRUDVANG.races[system.details?.race] ?? TRUDVANG.races.human;
      system.resources.body.max = Math.max(1, race.body + Number(this._source.system.traits.constitution || 0) + Number(this._source.system.traits.strength || 0) + Number(system.modifiers.bodyMax || 0));
    }
    const movement = movementDetails(system.movement.current, this._source?.system?.details?.move, this.transformationProfile.movements, Number(system.modifiers.movement||0));
    const overload = Number(system.modifiers.overloadMovement || 0);
    if (overload < 0) for (const row of Object.values(movement)) row.max = overloadedMovement(row.max, overload);
    this.quagmireMovement = quagmireMovement(movement.land,this.effects);
    if (this.quagmireMovement) movement.land = this.quagmireMovement.land;
    this.transformationMovement = Object.fromEntries(Object.entries(movement).map(([mode,row])=>[mode,row.max]));
    const movementModified=this.quagmireMovement||this.transformationProfile.movements.length||Number(system.modifiers.movement||0)||overload;
    this.transformationMovementRows = movementModified || this.type === "character" ? Object.entries(movement).map(([mode,row]) => ({
      id: mode, mode, label: game.i18n.localize(`TRUDVANG.Transformation.Modes.${mode}`), metersPerTwo: row.metersPerTwo, distance: `${row.metersPerTwo} m`, max: `${row.max} m`
    })) : [];
    if (movementModified) system.movement.current = this.transformationMovement.land ?? 0;
    if (isImmobilized(this)) system.movement.current = 0;

    const capacities = magicCapacities({skill: key => this.getSkillValue(key),
      level: id => Number(this.findRuleKnowledge(id)?.system.level || 0),
      hasReligion: Boolean(this.selectedReligion),
      vitnerBonus: this.type === "npc" ? creatureMagicTraits(this.items).vitnerBonus : 0});
    for (const resource of ["vitner", "divinity"]) {
      const base = capacities[resource] ?? (this.type === "npc" ? Number(system.resources[resource].max || 0) : 0);
      system.resources[resource].max = Math.max(0, base + Number(system.modifiers[`${resource}Max`] || 0));
    }
    this.fatalVitnerState = fatalVitnerState(this, system.resources.vitner.max);
    system.resources.vitner.max = this.fatalVitnerState.max;

    const combatPools = resolveCombatPools({actor: this});
    for (const pool of combatPools.pools) {
      if (!system.combatPools[pool.id]) continue; // Natural reserves live on their weapon profiles.
      system.combatPools[pool.id].spent = pool.spent;
      system.combatPools[pool.id].max = pool.max;
      system.combatPools[pool.id].current = pool.current;
    }
    system.resources.combat.max = combatPools.totalMax;
    system.resources.combat.value = combatPools.totalTrackerCurrent;
    system.resources.combat.current = combatPools.totalTrackerCurrent;

    // Resource values are persisted as their unmodified base. Active Effects alter only
    // the prepared value/current, so an expiring effect never destroys spent points.
    for (const [key, resource] of Object.entries(system.resources)) {
      if (key === "combat") continue;
      const modifier = Number(system.modifiers?.[`${key}Value`] || 0);
      if(key==="body"){
        const source=this._source?.system?.resources?.body??resource;
        // Existing actors establish their baseline on first preparation. This
        // preserves their current health when loading an already active effect.
        const maximumOnly=maximumOnlyHealth(this,resource.max);
        this._initialBodyBasis??={maximum:Number(resource.max),modifier,maximumOnly};
        const initialized=Number(source.maxAtValue)>0;
        // TEMPORARY WORLD MIGRATION — initialize the additional baseline for
        // pre-0.103 worlds without retroactively changing an active effect's HP.
        const referenceMaximumOnly=source.maximumOnlyAtValue??(!initialized?this._initialBodyBasis.maximumOnly:
          Number(source.maxAtValue)===Number(resource.max)&&Number(source.modifierAtValue)===modifier?maximumOnly:Number(source.maxAtValue)-Number(source.modifierAtValue||0));
        this.bodyHealthState=resolveBodyHealth({value:resource.value,modifier,maximum:resource.max,maximumOnly,referenceMaximumOnly,
          referenceMaximum:initialized?source.maxAtValue:this._initialBodyBasis.maximum,
          referenceModifier:initialized?source.modifierAtValue:this._initialBodyBasis.modifier});
        resource.current=resource.value=this.bodyHealthState.current;
        continue;
      }
      const value = Number(resource.value || 0) + modifier - (key === "vitner" ? this.fatalVitnerState.withheld : 0);
      const current = key === "body"
        ? Math.min(Number(resource.max || 0), value)
        : key === "fear"
          ? Math.max(0, value)
          : Math.max(0, Math.min(Number(resource.max || 0), value));
      resource.current = current;
      resource.value = current;
    }

    if(this.selectedReligion?.id==='thuuldom'||sacredObjects(this).length){const balance=sacredBalance(this);system.resources.divinity.current=system.resources.divinity.value=balance.free;}
    this.temporaryHealthState = temporaryHealthState(this);
    system.resources.body.temporary = this.temporaryHealthState.current;
    system.resources.body.temporaryMax = this.temporaryHealthState.maximum;
    system.damage = getDamageStatus(system.resources.body.max, system.resources.body.current);
    if (ignoresWoundPenalties(this) || this.transformationProfile.ignoreWounds) system.damage.penalty = 0;
    system.healthRecovery = getHealthRecovery(this.getTraitValue("constitution"));
    if (system.healthRecovery.days === 1) system.healthRecovery.amount += Number(system.modifiers.recovery || 0);
    else system.healthRecovery.bonusDaily = Number(system.modifiers.recovery || 0);
    const fear = Number(system.resources.fear.current || 0);
    const fearStatus = resolveFearStatus({fear, insane: system.fearInsane});
    system.fearFactorModifier = -this.getTraitValue("psyche") + Number(system.modifiers.fearFactor || 0);
    system.fearPenalty = effectiveFearPenalty(fearStatus, fear, this.transformationProfile);
    const beInit = Number(this.findKnowledgeItem("battleExperience")?.system.level || 0);
    const crInit = Number(this.findKnowledgeItem("combatReaction")?.system.level || 0) * 2;
    system.initiative.current = Number(system.initiative.base || 0) + this.getTraitValue("dexterity") + this.equippedInitiativeModifier + system.damage.penalty + system.fearPenalty + beInit + crInit + Number(system.modifiers.rolls?.initiative || 0);
    system.protection = Number(system.details?.naturalArmor || 0) + this.equippedProtection + Number(system.modifiers.protection || 0);
    if (this.transformationProfile.naturalArmor !== undefined) system.protection += this.transformationProfile.naturalArmor - Number(system.details?.naturalArmor || 0);
    for (const effect of this.transformationProfile.effects) {
      const rules = effectRules(effect);
      if (rules.statueIntegrity) system.protection += Math.ceil(remainingStoneIntegrity(effect) / 10) - rules.statueIntegrity / 10;
    }
    system.armorVCPenalty = -this.equippedItems.filter(item => item.type === "armor")
      .reduce((sum, item) => sum + resolveArmorProfile({item, actor: this}).combatActionModifier.value, 0);
    system.buildCost = this.calculateBuildCost();
  }

  getTraitValue(traitKey) {
    return Number(this.system.effective?.traits?.[traitKey] ?? this.system.traits?.[traitKey] ?? 0);
  }

  getSkillValue(skillKey) {
    const prepared = this.system.effective?.skills?.[skillKey];
    if (this.type === "npc" && this.system.skillTree?.length) {
      const row = npcBookSkillRows(this.system.skillTree, {skills: TRUDVANG.skills, knowledgeTree: TRUDVANG.knowledgeTree,
        localize: key => game.i18n.localize(key)}).find(row => row.kind === "skill" && row.skillKey === skillKey);
      if (row) return row.value + (prepared !== undefined ? Number(prepared) - Number(this.system.skills?.[skillKey]?.value || 0) : Number(this.system.skills?.[skillKey]?.bonus || 0));
    }
    if (prepared !== undefined) return Number(prepared || 0);
    const skill = this.system.skills?.[skillKey];
    return Number(skill?.value || 0) + Number(skill?.bonus || 0);
  }

  getRollModifier({kind = "", skillKey = "", traitKey = "", movement = false, includeState = true} = {}) {
    const modifiers = this.system.modifiers?.rolls || {};
    let total = Number(modifiers.allActions || 0);
    if(["attack","parry","ability","magic","skill","dodge"].includes(kind))total+=Number(modifiers.visibility||0);
    const combatKinds = new Set(["attack", "parry", "ability", "magic"]);
    if (["attack", "parry"].includes(kind) || (this.isInCombatActive() && ["ability", "magic", "skill"].includes(kind))) total += Number(modifiers.combatActions || 0);
    if (["attack", "parry", "dodge"].includes(kind) || (this.isInCombatActive() && ["ability", "magic", "skill"].includes(kind))) {
      if (!ignoresSpellFog(this)) total += Number(modifiers.fogCombat || 0);
      total += darknessCombatRow(this)?.value ?? 0;
    }
    if (movement) total += Number(modifiers.movementActions || 0);
    if (["attack", "parry", "magic"].includes(kind)) total += Number(modifiers[kind] || 0);
    if (skillKey) total += Number(modifiers.skills?.[skillKey] || 0);
    if (traitKey) total += Number(modifiers.traits?.[traitKey] || 0);
    if (includeState) total += rollModifierTotal(actorStateRollModifiers(this, {combat: combatKinds.has(kind) || this.isInCombatActive()}));
    return total;
  }

  rollEffectRows(options = {}) {
    const keys = rollEffectKeys(this,options);
    const darkness = keys.includes("system.modifiers.rolls.fogCombat") ? darknessCombatRow(this) : null;
    return [...keys.filter(key=>key!=="system.modifiers.rolls.fogCombat"||!ignoresSpellFog(this)).flatMap(key => effectContributions(this,key)),...(darkness ? [darkness] : [])];
  }

  skillEffectRows(skillKey) {
    const skill = this.system.skills?.[skillKey];
    return effectContributions(this, `system.effective.skills.${skillKey}`, {
      base: Number(skill?.value || 0), total: this.system.effective?.skills?.[skillKey] ?? Number(skill?.value || 0) + Number(skill?.bonus || 0)
    });
  }

  traitEffectRows(traitKey) {
    return effectContributions(this, `system.effective.traits.${traitKey}`, {
      base: Number(this.system.traitCurrent?.[traitKey] ?? this.system.traits?.[traitKey] ?? 0), total: this.getTraitValue(traitKey)
    });
  }

  skillValueLabel(skillKey) {
    const value = this.getSkillValue(skillKey);
    const rows = this.skillEffectRows(skillKey);
    return rows.length ? `${value} (${value - rollModifierTotal(rows)} · ${effectContributionText(rows)})` : value;
  }

  canPerformAction({movement = false, skill = false} = {}) {
    if (fatalAbsence(this)) return false;
    if (isIncapacitated(this) || consumablePolicy(this).forbidActions) return false;
    if (skill && fatalAmnesia(this)) return false;
    if (movement && isImmobilized(this)) return false;
    return true;
  }

  warnCannotAct({skill = false} = {}) {
    return ui.notifications.warn(game.i18n.localize(skill && fatalAmnesia(this) ? "TRUDVANG.FatalMagic.AmnesiaRule" : "TRUDVANG.Warning.CannotAct"));
  }

  get selectedVitnerType() {
    for (const [id, config] of Object.entries(TRUDVANG.vitnerTypes)) {
      const level = Number(this.findRuleKnowledge(id)?.system.level || 0);
      if (level > 0) return {id, level, ...config};
    }
    return null;
  }

  get unlimitedVitner() {
    return !this.fatalVitnerState?.depleted && this.type === "npc"
      && (this.system.magic?.unlimitedVitner === true || creatureMagicTraits(this.items).unlimitedVitner);
  }

  get activeSpellLimit() {
    // Innate casters without a published vitner specialty have no documented
    // simultaneous-spell limit; do not invent a rank or block them at rank zero.
    const innateTarget = this.system.magic?.castingTarget;
    return Number(this.selectedVitnerType?.level || 0) || (this.type === "npc"
      && (this.unlimitedVitner || (innateTarget !== null && innateTarget !== undefined)) ? Infinity : 0);
  }

  async restoreVitner() {
    if (!this.isOwner || this.unlimitedVitner) return null;
    if (fatalRecoveryBlocked(this)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.FatalMagic.RecoveryBlocked"));
    const {max, current} = this.system.resources.vitner;
    if (current >= max) return null;
    return this.update({"system.resources.vitner.value": storedVitnerForCurrent(this, max)});
  }

  get selectedReligion() {
    for (const [id, religion] of Object.entries(TRUDVANG.religions)) {
      if (Number(this.findRuleKnowledge(religion.specialty)?.system.level || 0) > 0) return {id, ...religion};
    }
    const configured = this.system.details?.religion;
    if (TRUDVANG.religions[configured]) return {id: configured, ...TRUDVANG.religions[configured]};
    return null;
  }

  get allowedReligionIds() {
    if (this.type === "npc") return Object.keys(TRUDVANG.religions);
    const raceReligions = TRUDVANG.raceReligions[this.system.details?.race] ?? [];
    // Culture-scoped religions (Joaring Faith) are additive: a faith tied to one culture is
    // never granted through raceReligions, so a Mittlander or Virann of the same race stays
    // locked out of it. Race order is preserved and culture extras are appended.
    const cultureReligions = TRUDVANG.cultureReligions[this.system.details?.culture] ?? [];
    return [...new Set([...raceReligions, ...cultureReligions])];
  }

  getReligionForSpecialty(catalogId) {
    const found = Object.entries(TRUDVANG.religions).find(([, religion]) => religion.specialty === catalogId);
    return found ? {id: found[0], ...found[1]} : null;
  }

  canChooseCatalogKnowledge(catalogId) {
    if (TRUDVANG.vitnerTypes[catalogId]) {
      const selected = this.selectedVitnerType;
      return !selected || selected.id === catalogId;
    }
    const religion = this.getReligionForSpecialty(catalogId);
    if (!religion) return true;
    if (!this.allowedReligionIds.includes(religion.id)) return false;
    const selectedReligion = this.selectedReligion;
    return Boolean(selectedReligion) && selectedReligion.id === religion.id;
  }

  catalogKnowledgeRestriction(catalogId) {
    const custom = this.items?.find(item => item.system?.catalogId === catalogId && isCustomSpecialty(item));
    const sourceId = customSpecialtyMetadata(custom)?.sourceCatalogId;
    if (sourceId && sourceId !== catalogId) return this.catalogKnowledgeRestriction(sourceId);
    if (TRUDVANG.vitnerTypes[catalogId]) {
      const selected = this.selectedVitnerType;
      return selected && selected.id !== catalogId ? "TRUDVANG.Warning.VitnerExclusive" : null;
    }
    const religion = this.getReligionForSpecialty(catalogId);
    if (!religion) return null;
    if (!this.allowedReligionIds.includes(religion.id)) return "TRUDVANG.Warning.ReligionIncompatible";
    const selectedReligion = this.selectedReligion;
    if (!selectedReligion) return "TRUDVANG.Warning.ReligionRequired";
    if (!this.allowedReligionIds.includes(selectedReligion.id)) return "TRUDVANG.Warning.ReligionIncompatible";
    if (selectedReligion.id !== religion.id) return "TRUDVANG.Warning.ReligionExclusive";
    return null;
  }

  get equippedItems() {
    return this.items.filter(item => item.system.equipped && transformationItemActive(item)
      && (!this.transformationProfile?.suspendEquipment || item.flags?.["trudvang-chronicles"]?.transformationGrant));
  }

  calculatePersistenceInWild() {
    const survival = this.findKnowledgeItem("survival");
    const weathered = this.findKnowledgeItem("weathered");
    return Math.max(0, 10 + this.getTraitValue("psyche") + Number(survival?.system.level || 0) + (2 * Number(weathered?.system.level || 0)));
  }

  get equippedInitiativeModifier() {
    // Weapons and shields are conditional choices in the initiative dialog; armor is permanent.
    return this.equippedItems.filter(item => item.type === "armor").reduce((sum, item) => sum + resolveArmorProfile({item, actor: this}).initiativeModifier.value, 0);
  }

  getTabletCompatibility(tablet) {
    if (!tablet) return {ok: false, reason: "TRUDVANG.Warning.UnknownTablet"};
    if (this.items.some(item => item.type === "tablet" && (item.system.catalogId === tablet.id || item.getFlag("trudvang-chronicles", "catalogId") === tablet.id))) return {ok: false, reason: "TRUDVANG.Warning.TabletAlreadyKnown"};
    const skillKey = tablet.tabletType === "holy" ? "faith" : "vitnerCraft";
    if (!(this.type === "npc" && this.unlimitedVitner && tablet.tabletType === "vitner")
      && this.getSkillValue(skillKey) < this.getRequiredSkillValue(1)) return {ok: false, reason: "TRUDVANG.Warning.TabletSkillRequirement"};
    if (tablet.tabletType === "vitner") {
      if (!this.selectedVitnerType && !this.unlimitedVitner) return {ok: false, reason: "TRUDVANG.Warning.VitnerRequired"};
      if (Number(this.findRuleKnowledge("vitnerShaping")?.system.level || 0) < 1 && !this.unlimitedVitner) return {ok: false, reason: "TRUDVANG.Warning.TabletKnowledgeRequired"};
    }
    if (tablet.tabletType === "holy") {
      const selected = this.selectedReligion;
      if (!selected) return {ok: false, reason: "TRUDVANG.Warning.ReligionRequired"};
      if (!this.allowedReligionIds.includes(selected.id) || selected.id !== tablet.religion) return {ok: false, reason: "TRUDVANG.Warning.TabletReligionMismatch"};
      if (Number(this.findRuleKnowledge(selected.specialty)?.system.level || 0) < 1) return {ok: false, reason: "TRUDVANG.Warning.TabletKnowledgeRequired"};
      if (this.holyTabletCapacity.full) return {ok: false, reason: "TRUDVANG.Warning.HolyTabletLimit", data: this.holyTabletCapacity};
    }
    return {ok: true, reason: ""};
  }

  get compatibleTablets() {
    return TABLET_CATALOG.filter(tablet => this.getTabletCompatibility(tablet).ok);
  }

  get holyTabletCapacity() {
    const source = this._source?.system ?? this.system;
    const bookFaith = this.type === "npc" ? npcBookSkillRows(source.skillTree, {skills: TRUDVANG.skills,
      knowledgeTree: TRUDVANG.knowledgeTree, localize: key => game.i18n.localize(key)})
      .find(row => row.kind === "skill" && row.skillKey === "faith")?.value : undefined;
    // Learning uses the acquired skill rank; temporary roll bonuses cannot grant permanent tablets.
    return holyTabletCapacity({items: this.items, faith: bookFaith ?? source.skills?.faith?.value ?? 0});
  }

  async createEmbeddedDocuments(embeddedName, data, operation = {}) {
    if (embeddedName === "Item" && data.some(item => item.type === "tablet" && item.system?.tabletType === "holy")) {
      const capacity = this.holyTabletCapacity;
      const projected = holyTabletCapacity({items: [...this.items, ...data], faith: capacity.max});
      // Check the entire batch so multiple dropped/imported tablets cannot bypass the learning limit.
      if (projected.exceeded && projected.current > capacity.current) {
        ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.HolyTabletBatchLimit", {...capacity, added: projected.current - capacity.current}));
        return [];
      }
    }
    return super.createEmbeddedDocuments(embeddedName, data, operation);
  }

  async addTabletFromCatalog(catalogId) {
    const tablet = TABLET_BY_ID.get(catalogId);
    const compatibility = this.getTabletCompatibility(tablet);
    if (!compatibility.ok) return ui.notifications.warn(compatibility.data
      ? game.i18n.format(compatibility.reason, compatibility.data) : game.i18n.localize(compatibility.reason));
    const documents = [tabletItemData(tablet), ...tablet.powers.map(power => powerItemData(power, tablet))];
    const paid = this.type === "character" && !this.system.experience?.creationMode;
    const cost = paid ? this.getKnowledgeLevelCost(documents[0], 1) : 0;
    const available = Number(this.system.experience?.adventureAvailable || 0);
    if (paid && available < cost) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.NotEnoughExperience", {cost}));
    const created = await this.createEmbeddedDocuments("Item", documents);
    if (!created?.length || !created.some(item => item.type === "tablet")) return created;
    if (paid) {
      await this.update({"system.experience.adventureAvailable": available - cost, "system.experience.adventureSpent": Number(this.system.experience.adventureSpent || 0) + cost});
      await this._queueAdvancement({kind: "item", itemId: created.find(item => item.type === "tablet").id, itemIds: created.map(item => item.id), field: "level", from: 0, to: 1, cost, created: true});
    }
    return created;
  }

  get equippedMovementModifier() {
    return this.equippedItems.reduce((sum, item) => sum + (item.type === "armor" ? resolveArmorProfile({item, actor: this}).movementModifier.value : Number(item.system.movementModifier || 0)), 0);
  }

  get equippedProtection() {
    return this.equippedItems.filter(item => item.type === "armor")
      .reduce((sum, item) => sum + resolveArmorProfile({item, actor: this}).protection.value, 0);
  }

  isInCombatActive() {
    if (typeof this.inCombat === "boolean") return this.inCombat;
    const combat = game.combat ?? game.combats?.active;
    if (!combat) return false;
    if (typeof combat.getCombatantByActor === "function") return Boolean(combat.getCombatantByActor(this.id));
    return combat.combatants.some(c => c.actorId === this.id || (c.tokenId && this.getActiveTokens(true, true).some(t => t.id === c.tokenId)));
  }

  calculateBuildCost() {
    return this.calculateCreationCosts().total;
  }

  get creationBudget() {
    return Number(this.system.experience?.creationTotal || 0) + Number(this.system.experience?.adventureSpent || 0);
  }

  calculateCreationCosts() {
    if (this.type !== "character") return {traitCost: 0, regular: 0, coreEligible: 0, coreBonusTotal: 0, coreBonusUsed: 0, coreBonusRemaining: 0, total: 0};
    const traitCost = Object.values(this.system.traits || {}).reduce((sum, value) => sum + Number(value || 0) * 15, 0);
    const archetype = TRUDVANG.archetypes[this.system.details?.archetype];
    const coreSkills = new Set(archetype?.core || []);
    let coreEligible = 0;
    let regular = 0;
    for (const [skillKey, skill] of Object.entries(this.system.skills || {})) {
      const value = Math.max(1, Number(skill.value || 1));
      const cost = ((value * (value + 1)) / 2 - 1);
      if (coreSkills.has(skillKey)) coreEligible += cost;
      else regular += cost;
    }
    for (const item of this.items.filter(item => ["ability", "tablet"].includes(item.type))) {
      const levels = [
        {level: Math.max(0, Number(item.system.level || 0)), free: Number(item.system.freeLevels || 0)},
        ...(SEPARATE_HAND_SPECIALTIES.has(item.system.catalogId) ? [{level: Math.max(0, Number(item.system.offHandLevel || 0)), free: 0}] : [])
      ];
      let cost = 0;
      for (const track of levels) {
        const freeLevels = Math.min(track.level, track.free);
        for (let rank = freeLevels + 1; rank <= track.level; rank += 1) cost += this.getKnowledgeLevelCost(item, rank);
      }
      if (coreSkills.has(this.getKnowledgeSkillKey(item))) coreEligible += cost;
      else regular += cost;
    }
    const coreBonusTotal = archetype ? ARCHETYPE_CREATION_BONUS : 0;
    const coreBonusUsed = Math.min(coreBonusTotal, coreEligible);
    return {traitCost, regular, coreEligible, coreBonusTotal, coreBonusUsed, coreBonusRemaining: coreBonusTotal - coreBonusUsed, total: traitCost + regular + coreEligible - coreBonusUsed};
  }

  getCatalogEntry(catalogId) {
    const custom = this.items?.find(item => item.system?.catalogId === catalogId && isCustomSpecialty(item));
    if (custom) return {id: catalogId, label: custom.name, name: custom.name, kind: "specialty",
      skillKey: custom.system.parentSkill, parentDiscipline: custom.system.parentDiscipline,
      parentCatalogId: customSpecialtyMetadata(custom).parentCatalogId, rollBonus: Number(custom.system.rollBonus || 2)};
    for (const [skillKey, disciplines] of Object.entries(TRUDVANG.knowledgeTree)) {
      for (const discipline of disciplines) {
        if (discipline.id === catalogId) return {...discipline, skillKey, kind: "discipline", parentDiscipline: "", rollBonus: 1};
        const specialty = discipline.specialties.find(entry => entry.id === catalogId);
        if (specialty) return {...specialty, skillKey, kind: "specialty", parentDiscipline: discipline.name, parentCatalogId: discipline.id, rollBonus: 2};
      }
    }
    return null;
  }

  findKnowledgeItem(catalogId) {
    const entry = this.getCatalogEntry(catalogId);
    return this.items.find(item => item.type === "ability" && (item.system.catalogId === catalogId
      || (entry && !isCustomSpecialty(item) && item.system.parentSkill === entry.skillKey && item.system.kind === entry.kind && String(item.name).trim().toLocaleLowerCase() === entry.name.toLocaleLowerCase())));
  }

  async duplicateSpecialty(id) {
    if (!this.canUserModify(game.user, "update")) return null;
    const source = this.items.get(id) ?? this.findKnowledgeItem(id);
    const entry = this.getCatalogEntry(source?.system.catalogId || id);
    if (source?.system.kind !== "specialty" && entry?.kind !== "specialty") return null;
    const metadata = customSpecialtyMetadata(source);
    const sourceCatalogId = metadata?.sourceCatalogId || source?.system.catalogId || entry?.id || "";
    const system = foundry.utils.deepClone(source?.toObject?.().system ?? source?.system ?? {});
    system.kind = "specialty";
    system.parentSkill = system.parentSkill || entry?.skillKey || "";
    system.parentDiscipline = system.parentDiscipline || entry?.parentDiscipline || "";
    system.rollBonus = Number(system.rollBonus || entry?.rollBonus || 2);
    system.costTrait = this.getKnowledgeCostTrait({name: source?.name || entry.name, type: "ability", system: {...system, catalogId: sourceCatalogId}}) || "";
    system.description ||= this.catalogText(sourceCatalogId, "Description");
    system.summary ||= this.catalogText(sourceCatalogId, "Summary");
    system.catalogId = CUSTOM_SPECIALTY_PREFIX + foundry.utils.randomID();
    system.level = 0; system.offHandLevel = 0; system.freeLevels = 0;
    const [created] = await this.createEmbeddedDocuments("Item", [{
      name: game.i18n.format("TRUDVANG.CustomSpecialty.CopyName", {name: source?.name || game.i18n.localize(entry.label)}),
      img: source?.img || "icons/svg/book.svg", type: "ability", system,
      flags: {"trudvang-chronicles": {customSpecialty: {added: true, sourceCatalogId,
        parentCatalogId: entry?.parentCatalogId || metadata?.parentCatalogId || this.findParentDiscipline(source ?? {system})?.system.catalogId || ""}}}
    }]);
    created?.sheet.render({force: true});
    return created;
  }

  async deleteCustomSpecialty(id) {
    const item = this.items.get(id);
    if (!this.canUserModify(game.user, "update") || !canDeleteCustomSpecialty(item)) return null;
    return item.delete();
  }

  /** Book knowledge participates in rules without inventing embedded ability items. */
  findRuleKnowledge(catalogId) {
    const embedded = this.findKnowledgeItem(catalogId);
    if(embedded||this.type!=="npc")return embedded;
    const row = npcBookSkillRows(this.system.skillTree, {skills: TRUDVANG.skills, knowledgeTree: TRUDVANG.knowledgeTree,
      localize: key => game.i18n.localize(key)}).find(row => row.catalogId === catalogId);
    if(!row)return null;
    // Effect VC bonuses are not learned ranks: they must not grant permanent
    // knowledge or inflate combat-point reserves and other rank-based benefits.
    return {name:row.name,uuid:"",type:"ability",system:{catalogId,kind:row.kind,parentSkill:row.skillKey,level:row.value,offHandLevel:0}};
  }

  catalogText(catalogId, suffix) {
    const key = `TRUDVANG.Content.Ability.${catalogId}.${suffix}`;
    const text = game.i18n.localize(key);
    return text === key ? "" : text;
  }

  getAbilityBreakdown(item, {hand = "weapon", skillValue = null, disciplineLevel = null} = {}) {
    const skill = skillValue == null ? this.getSkillValue(item.system.parentSkill) : Number(skillValue);
    const level = hand === "offHand" && SEPARATE_HAND_SPECIALTIES.has(item.system.catalogId)
      ? Number(item.system.offHandLevel || 0)
      : Number(item.system.level??0);
    const own = level * Number(item.system.rollBonus || (item.system.kind === "specialty" ? 2 : 1))
      + Number(this.transformationProfile?.knowledge?.[item.system.catalogId] || 0);
    const parent = item.system.kind === "specialty" ? this.findParentDiscipline(item) : null;
    const parentId=item.system.kind==="specialty"?(this.getCatalogEntry(item.system.catalogId)?.parentCatalogId??parent?.system.catalogId):null;
    const ruleParent=parentId?this.findRuleKnowledge(parentId):parent;
    const parentBonus=Number(this.transformationProfile?.knowledge?.[parentId]||0);
    const discipline = item.system.kind === "specialty" && disciplineLevel != null ? Number(disciplineLevel)
      +parentBonus:ruleParent?Number(ruleParent.system.level??0)*Number(ruleParent.system.rollBonus||1)+parentBonus:parentBonus;
    const modifierRows = this.skillRollModifierRows(item.system.parentSkill, {kind: "ability"});
    modifierRows.push(...this.knowledgeEffectRows(item.system.catalogId,parentId));
    const base = skill + discipline + own;
    const modifier = rollModifierTotal(modifierRows);
    return {skill, skillLabel: this.skillValueLabel(item.system.parentSkill), discipline, specialty: item.system.kind === "specialty" ? own : 0, own, base, modifier, modifierRows, total: base + modifier};
  }

  knowledgeEffectRows(...catalogIds){
    return (this.transformationProfile?.effects??[]).flatMap(effect=>{
      const knowledge=effectRules(effect).knowledge??{};
      const value=[...new Set(catalogIds.filter(Boolean))].reduce((sum,id)=>sum+Number(knowledge[id]||0),0);
      return value?[{label:effect.name,value,included:true}]:[];
    });
  }

  async alignCreationOrigins() {
    if (this.type !== "character") return false;
    const details = this.system.details ?? {};
    const allowedCultures = TRUDVANG.raceCultures[details.race] ?? Object.keys(TRUDVANG.cultures);
    const changes = {};
    if (!allowedCultures.includes(details.culture)) changes["system.details.culture"] = allowedCultures[0];
    const cultureId = changes["system.details.culture"] ?? details.culture;
    const allowedLanguages = TRUDVANG.cultureLanguages[cultureId] ?? Object.keys(TRUDVANG.nativeLanguages);
    if (!allowedLanguages.includes(details.nativeLanguage)) changes["system.details.nativeLanguage"] = allowedLanguages[0];
    // Joaring Faith is culture-scoped, so an origin change can invalidate the chosen religion
    // even when the race is unchanged (a stormlander who becomes a mittlander, for instance).
    const raceId = changes["system.details.race"] ?? details.race;
    const allowedReligions = [...new Set([...(TRUDVANG.raceReligions[raceId] ?? []), ...(TRUDVANG.cultureReligions[cultureId] ?? [])])];
    if (details.religion && !allowedReligions.includes(details.religion)) changes["system.details.religion"] = "";
    if (Object.keys(changes).length) {
      await this.update(changes);
      await this.syncCreationDefaults();
      return true;
    }
    return false;
  }

  async syncCreationDefaults() {
    if (this.type !== "character") return;
    const allowedLanguages = TRUDVANG.cultureLanguages[this.system.details?.culture] ?? Object.keys(TRUDVANG.nativeLanguages);
    const current = this.system.details?.nativeLanguage;
    const language = allowedLanguages.includes(current) ? current : allowedLanguages[0] ?? "rona";
    const defaults = [
      {catalogId: "cultureKnowledge", level: 1},
      {catalogId: "language", level: 1},
      {catalogId: "motherTongue", level: 3, suffix: game.i18n.localize(TRUDVANG.nativeLanguages[language])}
    ];
    for (const definition of defaults) {
      const entry = this.getCatalogEntry(definition.catalogId);
      const existing = this.findKnowledgeItem(definition.catalogId);
      const name = definition.suffix ? `${game.i18n.localize(entry.label)} (${definition.suffix})` : game.i18n.localize(entry.label);
      if (!existing) {
        await this.createEmbeddedDocuments("Item", [{name, type: "ability", system: {catalogId: entry.id, kind: entry.kind, parentSkill: entry.skillKey, parentDiscipline: entry.parentDiscipline, level: definition.level, freeLevels: definition.level, rollBonus: entry.rollBonus, description: this.catalogText(entry.id, "Description"), summary: this.catalogText(entry.id, "Summary")}}]);
      } else {
        const changes = {name, "system.catalogId": entry.id, "system.freeLevels": definition.level};
        if (Number(existing.system.level || 0) < definition.level) changes["system.level"] = definition.level;
        await existing.update(changes);
      }
    }
  }

  getKnowledgeCostTrait(item) {
    if (item.system.costTrait) return item.system.costTrait;
    const catalogId = item.system.catalogId;
    const catalogEntry = catalogId ? this.getCatalogEntry(catalogId) : null;
    const skill = item.type === "tablet"
      ? (item.system.tabletType === "holy" ? "faith" : "vitnerCraft")
      : item.system.parentSkill;
    if (skill === "agility") return "dexterity";
    if (["knowledge", "faith", "vitnerCraft"].includes(skill)) return "intelligence";
    if (skill === "entertainment") return "charisma";
    if (catalogId === "tradesman" || catalogEntry?.parentCatalogId === "tradesman") return "charisma";
    if (["findingSpotting", "thiefSigns", "tracker", "weatherman", "wildernessSigns", "orienteeringCartography", "navigation", "extractsPotions"].includes(catalogId)) return "perception";
    if (["pathwalker", "terrainExperience", "weathered"].includes(catalogId)) return "psyche";
    const name = `${item.name || ""} ${item.system.parentDiscipline || ""}`.replace(/&/g, "and").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z]/g, "");
    if (name.includes("tradesman")) return "charisma";
    if (["findingandspotting", "thiefsigns", "tracker", "weatherman", "wildernesssigns", "orienteeringandcartography", "navigation", "extractsandpotions"].some(value => name.includes(value))) return "perception";
    if (["pathwalker", "terrainexperience", "weathered"].some(value => name.includes(value))) return "psyche";
    return null;
  }

  getKnowledgeLevelCost(item, level) {
    const base = Number(TRUDVANG.disciplineCosts[level] || 0);
    const trait = this.getKnowledgeCostTrait(item);
    return Math.max(0, base - Number(this.system.traits?.[trait] || 0));
  }

  getKnowledgeSkillKey(item) {
    return item.type === "tablet"
      ? (item.system.tabletType === "holy" ? "faith" : "vitnerCraft")
      : item.system.parentSkill;
  }

  getRequiredSkillValue(level) {
    return ({1: 4, 2: 7, 3: 7, 4: 10, 5: 10})[level] ?? 10;
  }

  findParentDiscipline(item) {
    const entry = item.system.catalogId ? this.getCatalogEntry(item.system.catalogId) : null;
    if (entry?.parentCatalogId) return this.findKnowledgeItem(entry.parentCatalogId);
    const wanted = String(item.system.parentDiscipline || "").trim().toLocaleLowerCase();
    return this.items.find(candidate => candidate.type === "ability"
      && candidate.system.kind === "discipline"
      && candidate.system.parentSkill === item.system.parentSkill
      && String(candidate.name || "").trim().toLocaleLowerCase() === wanted);
  }

  canLowerSkill(skillKey, nextValue) {
    if (skillKey === "faith" && this.holyTabletCapacity.current > nextValue) return false;
    return !this.items.some(item => ["ability", "tablet"].includes(item.type)
      && this.getKnowledgeSkillKey(item) === skillKey
      && Math.max(Number(item.system.level || 0), Number(item.system.offHandLevel || 0)) > Number(item.system.freeLevels || 0)
      && this.getRequiredSkillValue(Math.max(Number(item.system.level || 0), Number(item.system.offHandLevel || 0))) > nextValue);
  }

  async adjustTrait(traitKey, direction) {
    if (!this.system.experience?.creationMode) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.CreationModeRequired"));
    const choices = TRUDVANG.traitChoices;
    const current = Number(this.system.traits?.[traitKey] || 0);
    const index = choices.indexOf(current);
    const next = choices[index + Math.sign(direction)];
    if (next === undefined) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.TraitLimit"));
    return this.update({[`system.traits.${traitKey}`]: next});
  }

  async adjustSkill(skillKey, direction) {
    if (!this.system.experience?.creationMode) {
      if (direction < 0) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.CreationModeRequired"));
      return this.advanceSkill(skillKey);
    }
    const current = Number(this.system.skills?.[skillKey]?.value || 1);
    const next = current + Math.sign(direction);
    if (next < 1 || next > 10) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.SkillLimit"));
    if (next < current && !this.canLowerSkill(skillKey, next)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.SkillSupportsKnowledge"));
    return this.update({[`system.skills.${skillKey}.value`]: next});
  }

  async adjustItemLevel(item, direction) {
    // NPC knowledge/capacity edits are GM fiat: direct level changes with the
    // same hierarchy gates as PCs, but never any XP/adventure-point payment.
    if (this.type === "npc") return this.adjustNpcItemLevel(item, direction);
    if (!this.system.experience?.creationMode) {
      if (direction < 0) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.CreationModeRequired"));
      return this.advanceItem(item);
    }
    if (!["ability", "tablet"].includes(item.type)) return;
    const current = Number(item.system.level ?? 1);
    const next = current + Math.sign(direction);
    const minimum = Number(item.system.freeLevels || 0);
    if (next < Math.max(isCustomSpecialty(item) ? 0 : 1, minimum) || next > 5) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.KnowledgeLimit"));
    if (direction > 0) {
      const restriction = item.system.catalogId ? this.catalogKnowledgeRestriction(item.system.catalogId) : null;
      if (restriction) return ui.notifications.warn(game.i18n.localize(restriction));
      const skillKey = this.getKnowledgeSkillKey(item);
      const requirement = this.getRequiredSkillValue(next);
      if (Number(this.system.skills?.[skillKey]?.value || 1) < requirement) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.SkillRequirement", {sv: requirement}));
      if (item.type === "ability" && item.system.kind === "specialty") {
        const parent = this.findParentDiscipline(item);
        if (!parent || Number(parent.system.level || 0) < 1) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ParentDisciplineRequired"));
      }
    }
    return item.update({"system.level": next});
  }

  async adjustCatalogKnowledge(catalogId, direction, hand = "weapon") {
    // NPC knowledge/capacity edits are GM fiat: direct level changes with the
    // same hierarchy gates as PCs, but never any XP/adventure-point payment.
    // Embedded ability items stay the source of truth; system.skillTree book
    // rows are never edited by the UI.
    if (this.type === "npc") return this.adjustNpcCatalogKnowledge(catalogId, direction, hand);
    const entry = this.getCatalogEntry(catalogId);
    if (!entry) return;
    let item = this.findKnowledgeItem(catalogId);
    const levelField = hand === "offHand" && SEPARATE_HAND_SPECIALTIES.has(catalogId) ? "offHandLevel" : "level";
    const current = Number(item?.system?.[levelField] || 0);
    if (direction < 0) {
      if (!this.system.experience?.creationMode) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.CreationModeRequired"));
      const minimum = levelField === "level" ? Number(item?.system.freeLevels || 0) : 0;
      if (!item || current <= minimum) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.KnowledgeLimit"));
      if (entry.kind === "discipline") {
        const hasSpecialties = entry.specialties.some(specialty => {
          const specialtyItem = this.findKnowledgeItem(specialty.id);
          return Math.max(Number(specialtyItem?.system.level || 0), Number(specialtyItem?.system.offHandLevel || 0)) > 0;
        }) || this.items.some(child => isCustomSpecialty(child) && this.getCatalogEntry(child.system.catalogId)?.parentCatalogId === catalogId
          && Math.max(Number(child.system.level || 0), Number(child.system.offHandLevel || 0)) > 0);
        if (current === 1 && hasSpecialties) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.DisciplineSupportsSpecialty"));
      }
      if (current === 1 && Number(item.system[levelField === "level" ? "offHandLevel" : "level"] || 0) === 0 && !isCustomSpecialty(item)) return item.delete();
      return item.update({[`system.${levelField}`]: current - 1});
    }
    if (current >= 5) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.LevelMaximum"));
    if (direction > 0) {
      const restriction = this.catalogKnowledgeRestriction(catalogId);
      if (restriction) return ui.notifications.warn(game.i18n.localize(restriction));
    }
    const next = current + 1;
    const requirement = this.getRequiredSkillValue(next);
    if (Number(this.system.skills?.[entry.skillKey]?.value || 1) < requirement) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.SkillRequirement", {sv: requirement}));
    if (entry.kind === "specialty" && Number(this.findKnowledgeItem(entry.parentCatalogId)?.system.level || 0) < 1) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ParentDisciplineRequired"));
    if (item && levelField === "level") return this.adjustItemLevel(item, 1);
    if (item) return this.advanceKnowledgeTrack(item, levelField);
    const name = game.i18n.localize(entry.label);
    const discipline = entry.parentCatalogId ? this.getCatalogEntry(entry.parentCatalogId) : null;
    const topics = entry.kind === "discipline" ? new Intl.ListFormat(game.i18n.lang, {style: "long", type: "conjunction"}).format(entry.specialties.map(specialty => game.i18n.localize(specialty.label))) : "";
    const description = this.catalogText(catalogId, "Description") || (TRUDVANG.knowledgeDescriptions[entry.id] ? game.i18n.localize(TRUDVANG.knowledgeDescriptions[entry.id]) : entry.kind === "discipline"
      ? game.i18n.format("TRUDVANG.Description.DisciplineSummary", {name, topics})
      : game.i18n.format("TRUDVANG.Description.SpecialtySummary", {name, discipline: discipline ? game.i18n.localize(discipline.label) : entry.parentDiscipline}));
    const summary = this.catalogText(catalogId, "Summary") || description;
    const data = {name, type: "ability", system: {description, summary, catalogId, kind: entry.kind, parentSkill: entry.skillKey, parentDiscipline: entry.parentDiscipline, level: levelField === "level" ? 1 : 0, offHandLevel: levelField === "offHandLevel" ? 1 : 0, rollBonus: entry.rollBonus}};
    const religion = this.getReligionForSpecialty(catalogId);
    if (this.system.experience?.creationMode) {
      const created = await this.createEmbeddedDocuments("Item", [data]);
      if (religion) await this.update({"system.details.religion": religion.id});
      return created;
    }
    const costProbe = {name: entry.name, type: "ability", system: data.system};
    const cost = this.getKnowledgeLevelCost(costProbe, 1);
    const available = Number(this.system.experience?.adventureAvailable || 0);
    if (available < cost) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.NotEnoughExperience", {cost}));
    [item] = await this.createEmbeddedDocuments("Item", [data]);
    if (religion) await this.update({"system.details.religion": religion.id});
    await this.update({"system.experience.adventureAvailable": available - cost, "system.experience.adventureSpent": Number(this.system.experience.adventureSpent || 0) + cost});
    return this._queueAdvancement({kind: "item", itemId: item.id, field: levelField, from: 0, to: 1, cost, created: true});
  }

  /** NPC GM-fiat knowledge editing: same hierarchy gates as PCs, no XP cost. Book rows untouched. */
  async adjustNpcCatalogKnowledge(catalogId, direction, hand = "weapon") {
    const entry = this.getCatalogEntry(catalogId);
    if (!entry) return;
    const item = this.findKnowledgeItem(catalogId);
    const levelField = hand === "offHand" && SEPARATE_HAND_SPECIALTIES.has(catalogId) ? "offHandLevel" : "level";
    const current = Number(item?.system?.[levelField] || 0);
    if (direction < 0) {
      const minimum = levelField === "level" ? Number(item?.system.freeLevels || 0) : 0;
      if (!item || current <= minimum) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.KnowledgeLimit"));
      if (entry.kind === "discipline") {
        const hasSpecialties = entry.specialties.some(specialty => {
          const specialtyItem = this.findKnowledgeItem(specialty.id);
          return Math.max(Number(specialtyItem?.system.level || 0), Number(specialtyItem?.system.offHandLevel || 0)) > 0;
        }) || this.items.some(child => isCustomSpecialty(child) && this.getCatalogEntry(child.system.catalogId)?.parentCatalogId === catalogId
          && Math.max(Number(child.system.level || 0), Number(child.system.offHandLevel || 0)) > 0);
        if (current === 1 && hasSpecialties) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.DisciplineSupportsSpecialty"));
      }
      if (current === 1 && Number(item.system[levelField === "level" ? "offHandLevel" : "level"] || 0) === 0 && !isCustomSpecialty(item)) return item.delete();
      return item.update({[`system.${levelField}`]: current - 1});
    }
    if (current >= 5) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.LevelMaximum"));
    const restriction = this.catalogKnowledgeRestriction(catalogId);
    if (restriction) return ui.notifications.warn(game.i18n.localize(restriction));
    const next = current + 1;
    const requirement = this.getRequiredSkillValue(next);
    if (Number(this.getSkillValue(entry.skillKey) || 1) < requirement) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.SkillRequirement", {sv: requirement}));
    if (entry.kind === "specialty" && Number(this.findRuleKnowledge(entry.parentCatalogId)?.system.level || 0) < 1) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ParentDisciplineRequired"));
    if (item) return item.update({[`system.${levelField}`]: next});
    const name = game.i18n.localize(entry.label);
    const discipline = entry.parentCatalogId ? this.getCatalogEntry(entry.parentCatalogId) : null;
    const topics = entry.kind === "discipline" ? new Intl.ListFormat(game.i18n.lang, {style: "long", type: "conjunction"}).format(entry.specialties.map(specialty => game.i18n.localize(specialty.label))) : "";
    const description = this.catalogText(catalogId, "Description") || (TRUDVANG.knowledgeDescriptions[entry.id] ? game.i18n.localize(TRUDVANG.knowledgeDescriptions[entry.id]) : entry.kind === "discipline"
      ? game.i18n.format("TRUDVANG.Description.DisciplineSummary", {name, topics})
      : game.i18n.format("TRUDVANG.Description.SpecialtySummary", {name, discipline: discipline ? game.i18n.localize(discipline.label) : entry.parentDiscipline}));
    const summary = this.catalogText(catalogId, "Summary") || description;
    const data = {name, type: "ability", system: {description, summary, catalogId, kind: entry.kind, parentSkill: entry.skillKey, parentDiscipline: entry.parentDiscipline, level: levelField === "level" ? 1 : 0, offHandLevel: levelField === "offHandLevel" ? 1 : 0, rollBonus: entry.rollBonus}};
    const created = await this.createEmbeddedDocuments("Item", [data]);
    const religion = this.getReligionForSpecialty(catalogId);
    if (religion) await this.update({"system.details.religion": religion.id});
    return created;
  }

  /** NPC GM-fiat embedded-item level editing (custom/unassigned rows): no XP cost. */
  async adjustNpcItemLevel(item, direction) {
    if (!item || !["ability", "tablet"].includes(item.type)) return;
    const current = Number(item.system.level ?? 0);
    const next = current + Math.sign(direction);
    if (next < 0 || next > 5) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.KnowledgeLimit"));
    if (direction > 0) {
      const restriction = item.system.catalogId ? this.catalogKnowledgeRestriction(item.system.catalogId) : null;
      if (restriction) return ui.notifications.warn(game.i18n.localize(restriction));
      const skillKey = this.getKnowledgeSkillKey(item);
      const requirement = this.getRequiredSkillValue(next);
      if (Number(this.getSkillValue(skillKey) || 1) < requirement) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.SkillRequirement", {sv: requirement}));
      if (item.type === "ability" && item.system.kind === "specialty") {
        const parentId = this.getCatalogEntry(item.system.catalogId)?.parentCatalogId;
        const parent = parentId ? this.findRuleKnowledge(parentId) : this.findParentDiscipline(item);
        if (!parent || Number(parent.system.level || 0) < 1) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ParentDisciplineRequired"));
      }
    }
    if (next === 0 && !isCustomSpecialty(item)) return item.delete();
    return item.update({"system.level": next});
  }

  async advanceKnowledgeTrack(item, levelField = "level") {
    if (this.system.experience?.creationMode) {
      const current = Number(item.system[levelField] || 0);
      const next = current + 1;
      if (next > 5) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.LevelMaximum"));
      const restriction = item.system.catalogId ? this.catalogKnowledgeRestriction(item.system.catalogId) : null;
      if (restriction) return ui.notifications.warn(game.i18n.localize(restriction));
      const requirement = this.getRequiredSkillValue(next);
      const skillKey = this.getKnowledgeSkillKey(item);
      if (Number(this.system.skills?.[skillKey]?.value || 1) < requirement) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.SkillRequirement", {sv: requirement}));
      return item.update({[`system.${levelField}`]: next});
    }
    return this.advanceItem(item, levelField);
  }

  getSkillTarget(skillKey, extra = 0, {kind = "skill", movement = false, includeState = true} = {}) {
    return this.getSkillValue(skillKey) + rollModifierTotal(this.skillRollModifierRows(skillKey, {kind, movement, includeState, bonus: extra}));
  }

  skillRollModifierRows(skillKey, {kind = "skill", movement = false, bonus = 0, includeState = true} = {}) {
    const armor = this.isInCombatActive() ? -Number(this.system.armorVCPenalty || 0) : 0;
    return [
      ...this.skillEffectRows(skillKey).map(row => ({...row, included: true})),
      ...(includeState ? actorStateRollModifiers(this, {combat: ["attack", "parry", "magic"].includes(kind) || this.isInCombatActive()}) : []),
      ...this.rollEffectRows({kind, skillKey, movement}),
      {labelKey: "TRUDVANG.Dialog.ArmorModifier", value: armor},
      {labelKey: "TRUDVANG.Dialog.TestModifier", value: Number(bonus || 0)}
    ].filter(row => row.value !== 0);
  }

  async rollSkill(skillKey, {label = null, bonus = 0, bonusLabel = "", excludeEffectId = ""} = {}) {
    if (!this.canPerformAction({skill: true})) return this.warnCannotAct({skill: true});
    const base = this.getSkillValue(skillKey);
    const name = label ?? game.i18n.localize(TRUDVANG.skills[skillKey] ?? skillKey);
    const modifierRows = this.skillRollModifierRows(skillKey, {bonus: bonusLabel ? 0 : bonus});
    modifierRows.push(...conditionalSkillModifiers(this,skillKey,null,excludeEffectId,{automatic:true}));
    if(bonusLabel && Number(bonus))modifierRows.push({label:bonusLabel,value:Number(bonus)});
    modifierRows.push(...transformationRollRows(this, {target: base + rollModifierTotal(modifierRows), skillKey}));
    const target = base + rollModifierTotal(modifierRows);
    const options = await modifierDialog({actor:this, title: name, target: base, modifierRows, optionalModifiers:conditionalSkillModifiers(this,skillKey,null,excludeEffectId)});
    if (!options) return null;
    const extraRows=options.extraModifiers ?? [];
    return withConditionalEffectConsumption(this,extraRows,()=>rollUnder({blessing:options.blessing, actor: this, label: name, target:target+rollModifierTotal(extraRows), modifier: options.modifier, kind: "skill", flavor: [escapeHtml(this.skillValueLabel(skillKey)), rollModifierFlavor([...modifierRows,...extraRows])].filter(Boolean).join("<br>")}));
  }

  async rollTrait(traitKey) {
    if (!this.canPerformAction()) return this.warnCannotAct();
    const trait = this.getTraitValue(traitKey);
    const effect = this.getRollModifier({kind: "trait", traitKey, includeState: false});
    const modifierRows = actorStateRollModifiers(this);
    const label = game.i18n.localize(TRUDVANG.traits[traitKey] ?? traitKey);
    const effectRows = [...this.traitEffectRows(traitKey), ...this.rollEffectRows({kind: "trait", traitKey})];
    const options = await traitRollDialog({actor:this, title: label, traitLabel: label, traitValue: trait, effect, effectRows, modifierRows});
    if (!options) return null;
    if (options.mode === "situation") {
      const target = options.situationValue + trait + effect + rollModifierTotal(modifierRows);
      return rollUnder({blessing:options.blessing, actor: this, label, target, kind: "situation", flavor: rollModifierFlavor([...effectRows.map(row => ({...row, included: true})), ...modifierRows])});
    }
    const openRoll = await openD10({threshold: 10, modifier: trait + options.bonus + effect});
    const view = {
      actorName: this.name,
      actorImg: this.img,
      label,
      total: openRoll.total,
      rolls: openRoll.rolls.join(" + "),
      trait,
      bonus: options.bonus,
      effect,
      flavor: rollModifierFlavor([...effectRows.map(row => ({...row, included: true})),...(options.blessing?[options.blessing]:[])])
    };
    await createActorRollMessage(this,{speaker:ChatMessage.getSpeaker({actor:this}),content:await renderRollCard("open-trait-roll-card",view),rolls:openRoll.diceRolls},
      {resultContent:isNpcRoll(this)?await renderRollCard("open-trait-roll-card",view,{resultOnly:true}):undefined});
    return openRoll;
  }

  async rollAbility(item, context = {}) {
    if (fatalAmnesia(this)) return this.warnCannotAct({skill: true});
    if (!context.reactive && !this.canPerformAction()) return this.warnCannotAct();
    const calculationActor=context.resistedEffect?await actorForResistance(this,{effect:context.resistedEffect}):this;
    const calculationItem=calculationActor!==this&&item.id?(calculationActor.items?.get?.(item.id)??item):item;
    const breakdown = calculationActor.getAbilityBreakdown(calculationItem, context);
    const modifierRows = [...breakdown.modifierRows,...(context.modifierRows??[])];
    modifierRows.push(...conditionalSkillModifiers(calculationActor,item.system.parentSkill,item,context.excludeEffectId,{automatic:true}));
    if (Number(context.bonus || 0)) modifierRows.push(context.bonusLabel ? {label:context.bonusLabel,value:Number(context.bonus)} : {labelKey: "TRUDVANG.Dialog.TestModifier", value: Number(context.bonus)});
    modifierRows.push(...transformationRollRows(calculationActor, {target: breakdown.base + rollModifierTotal(modifierRows), skillKey: item.system.parentSkill, movement: Boolean(context.movement)}));
    const target = breakdown.base + rollModifierTotal(modifierRows);
    const label = context.label || item.name;
    const mountTraining = context.mountTraining || (customSpecialtyMetadata(item)?.sourceCatalogId || item.system.catalogId) === "tracker";
    const options = await modifierDialog({actor:this, title: label, target: breakdown.base, modifierRows, notes: context.notes ?? [], optionalModifiers:conditionalSkillModifiers(calculationActor,item.system.parentSkill,item,context.excludeEffectId),
      extraNumberFields: mountTraining ? [{name: "mount-training", label: game.i18n.localize("TRUDVANG.AnimalAction.MountTrainingBonus"), value: 0,
        hint: game.i18n.localize(`TRUDVANG.AnimalAction.${(customSpecialtyMetadata(item)?.sourceCatalogId || item.system.catalogId) === "tracker" ? "TrackHint" : "JumpHint"}`)}] : []});
    if (!options) return null;
    const trainingRows = options.extraModifiers ?? [];
    return withConditionalEffectConsumption(this,trainingRows,()=>rollUnder({blessing:options.blessing, actor: this, label, target: target + rollModifierTotal(trainingRows), modifier: options.modifier, kind: "ability", item,
      flavor: [escapeHtml(breakdown.skillLabel), rollModifierFlavor([...modifierRows, ...trainingRows])].filter(Boolean).join("<br>"), successConsequence: context.successConsequence || "",
      failureConsequence: context.failureConsequence || "",resolveProcedure:context.resolveProcedure,publishMessage:context.publishMessage,
      criticalSuccessConsequence: context.criticalSuccessConsequence || "",
      criticalFailureConsequence: context.criticalFailureConsequence || ""}));
  }

  async rollInitiativeTrudvang({combatant = null} = {}) {
    if (!this.canPerformAction()) return this.warnCannotAct();
    const rememberedEquipment = this.getFlag("trudvang-chronicles", "initiativeEquipment") || [];
    const options = await initiativeDialog({actor: this, target: Number(this.system.initiative.current || 0), lightningQuickLevel: Number(this.findKnowledgeItem("lightningQuickInvocation")?.system.level || 0), rememberedEquipment});
    if (!options) return null;
    if (this.isOwner) await this.setFlag("trudvang-chronicles", "initiativeEquipment", options.equipmentIds);
    const result = await openD10({threshold: 10, modifier: Number(this.system.initiative.current || 0) + options.modifier});
    const detail = result.rolls.join(" + ");
    const activeCombat = game.combat;
    const combatants = combatant ? [combatant] : Array.from(activeCombat?.combatants?.values?.() ?? activeCombat?.combatants ?? [])
      .filter(candidate => candidate.actor === this || candidate.actor?.uuid === this.uuid);
    if (combatants.length) await Promise.all(combatants.map(candidate => candidate.update({initiative: result.total})));
    if (!game.settings?.get("trudvang-chronicles", "initiativeChatMessages")) return result.total;
    const view = {
      actorName: this.name,
      actorImg: this.img,
      total: result.total,
      detail,
      flavor: rollModifierFlavor([...effectContributions(this, "system.modifiers.rolls.initiative"), ...this.traitEffectRows("dexterity")].map(row => ({...row, included: true}))),
      modifier: result.modifier
    };
    // Pass the raw d10 Roll objects (V16/Dice So Nice): without `rolls` the chat card renders
    // but no 3D dice are animated. Same objects that produced `total`, so nothing is re-rolled.
    await createActorRollMessage(this,{speaker:ChatMessage.getSpeaker({actor:this}),content:await renderRollCard("initiative-card",view),rolls:result.diceRolls},
      {resultContent:isNpcRoll(this)?await renderRollCard("initiative-card",view,{resultOnly:true}):undefined});
    return result.total;
  }

  async rollWeaponAttack(item) {
    return this.rollWeaponAction(item, "attack");
  }

  async rollPassiveProtection(item) {
    if (!this.isOwner || item?.type !== "shield" || !item.system?.equipped || !Array.from(this.items).includes(item)) return null;
    // FR Livre des règles, Boucliers, PP: an interception roll, not a skill test.
    // No PC/AA cost, traits, state penalties or critical outcomes apply.
    const target = resolveEquipment({item, actor: this}).characteristics.passiveProtection.value;
    const roll = new Roll("1d20");
    await roll.evaluate();
    const success = Number(roll.total) <= target;
    const view = {
      actorName: this.name, actorImg: this.img,
      label: `${item.name} — ${game.i18n.localize("TRUDVANG.PassiveProtection.Title")}`,
      result: roll.total, target, success
    };
    await createActorRollMessage(this,{speaker:ChatMessage.getSpeaker({actor:this}),content:await renderRollCard("passive-protection",view),rolls:[roll]},
      {resultContent:isNpcRoll(this)?await renderRollCard("passive-protection",view,{resultOnly:true}):undefined});
    return {roll, target, success};
  }

  async rollWeaponParry(item) {
    return this.rollWeaponAction(item, "parry");
  }

  getWeaponActionState(item, {ignoreSpent = !this.isInActiveCombat} = {}) {
    const max = resolveEquipment({item, actor: this}).characteristics.weaponActions.value;
    // The transient humanoid-natural item has no update() and cannot persist its
    // counter: bare-hands AA (p317, max 4) is read from the actor instead.
    const rawSpent = !item.system?.isUnarmed && typeof item?.update === "function"
      ? Number(item?.system?.weaponActionsSpent || 0)
      : Number(this.system?.unarmedActionsSpent || 0);
    const spent = ignoreSpent ? 0 : Math.min(max, Math.max(0, rawSpent));
    return {max, spent, current: Math.max(0, max - spent)};
  }

  async spendWeaponAction(item) {
    if (!this.isInActiveCombat || !item?.id) return true;
    const state = this.getWeaponActionState(item);
    if (state.current <= 0) return false;
    if (!item.system?.isUnarmed && typeof item.update === "function") {
      if (this.isOwner) await item.update({"system.weaponActionsSpent": state.spent + 1});
    } else if (this.isOwner) {
      await this.update({"system.unarmedActionsSpent": state.spent + 1});
    }
    return true;
  }

  get humanoidNaturalWeapon() {
    const attack=this.transformationProfile?.unarmedAttack;
    const naturalProfile=naturalWeaponQualification(attack?.name || "Unarmed") ?? naturalWeaponQualification("Unarmed");
    return {
      id: "humanoid-natural", uuid: "", type: "weapon",
      name: attack?.name || game.i18n.localize("TRUDVANG.Combat.HumanoidNaturalWeapons"),
      img: "icons/svg/combat.svg",
      system: {category: "natural", material:naturalProfile.material || "natural", damageQualification:naturalProfile.damageQualification, isUnarmed: true, equipped: true, hand: "weapon", damage: attack?.damage??"1d5", damageBonus: 0, openRoll: attack?.openRoll??0, strengthApplies: true, weaponActions: 4}
    };
  }

  async rollNaturalCombatAction(kind = "attack") {
    return this.rollWeaponAction(this.humanoidNaturalWeapon, kind);
  }

  async rollNaturalDamage(context = {}) {
    return this.rollDamage(this.humanoidNaturalWeapon, context);
  }

  get dodgeTarget() {
    const evade = this.findKnowledgeItem("evade");
    if (evade) return this.getAbilityBreakdown(evade).total;
    const battleManeuver = Number(this.findKnowledgeItem("battleManeuver")?.system.level || 0);
    return this.getSkillTarget("agility", battleManeuver, {kind: "ability", movement: true});
  }

  async rollDodge(context={}) {
    if (fatalAmnesia(this)) return this.warnCannotAct({skill: true});
    if (this.transformationProfile?.noDodge) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Transformation.Restricted"));
    if (!this.canPerformAction({movement: true})) return this.warnCannotAct();
    if (!this.isInActiveCombat) return null;
    if (!combatPoolsAreFull(this)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.DodgeRequiresFullCombatPools"));
    const label = game.i18n.localize("TRUDVANG.Combat.Dodge");
    const calculationActor=context.resistedEffect?await actorForResistance(this,{effect:context.resistedEffect}):this;
    const evade = calculationActor.findRuleKnowledge("evade")??calculationActor.findKnowledgeItem("evade");
    const breakdown = evade ? calculationActor.getAbilityBreakdown(evade) : {
      base: this.getSkillValue("agility") + Number(this.findKnowledgeItem("battleManeuver")?.system.level || 0),
      modifierRows: this.skillRollModifierRows("agility", {kind: "ability", movement: true})
    };
    const base=breakdown.base,modifierRows=[...breakdown.modifierRows,...(context.modifierRows??[])];
    const target = base + rollModifierTotal(modifierRows);
    const options = await modifierDialog({actor:this, title: label, target: base, modifierRows});
    if (!options) return null;
    const pools = resolveCombatPools({actor: this}).active;
    if (this.isOwner) await this.spendCombatPoints(Object.fromEntries(pools.map(pool => [pool.id, pool.current])));
    return rollUnder({blessing:options.blessing, actor: this, label, target, modifier: options.modifier, kind: "dodge",resolveProcedure:context.resolveProcedure,publishMessage:context.publishMessage, flavor: rollModifierFlavor(modifierRows)});
  }

  async rollWrestlingAction(kind = "grapple", {defaultPoints = 10} = {}) {
    if (fatalAmnesia(this)) return this.warnCannotAct({skill: true});
    if (!this.canPerformAction({movement: true})) return this.warnCannotAct();
    const inCombat = this.isInActiveCombat;
    const poolResolution = resolveCombatPools({actor: this, context: {action: kind, ignoreSpent: !inCombat}});
    const strength = this.getTraitValue("strength");
    const modifierRows = actorStateRollModifiers(this, {combat: true});
    const otherModifier = this.getRollModifier({kind: "attack", movement: true, includeState: false}) - Number(this.system.armorVCPenalty || 0);
    const actionModifier = otherModifier + rollModifierTotal(modifierRows);
    const availableEven = poolResolution.eligibleCurrent - poolResolution.eligibleCurrent % 2;
    const targetLabels = Array.from(game.user.targets || []).map(token => token?.name || token?.actor?.name || "");
    const options = await combatPointDialog({actor:this,
      title: game.i18n.localize(kind === "glima" ? "TRUDVANG.Combat.Glima" : "TRUDVANG.Combat.Grapple"),
      pools: poolResolution.eligible,
      defaultAllocation: suggestCombatAllocation(poolResolution.eligible, Math.min(defaultPoints, availableEven)),
      targetPointCost: 2,
      allocationMultiple: 2,
      targetLabels,
      modifierRows: [{label: game.i18n.localize("TRUDVANG.Trait.Strength"), value: strength},
        ...this.rollEffectRows({kind: "attack", movement: true}),
        {labelKey: "TRUDVANG.Dialog.ArmorModifier", value: -Number(this.system.armorVCPenalty || 0)}, ...modifierRows]
    });
    if (!options) return null;
    const spending = normalizeCombatAllocation(poolResolution.eligible, options.allocation, {multiple: 2});
    if (inCombat && this.isOwner) await this.spendCombatPoints(spending.allocation, {freeScope: poolResolution.freeScope});
    const target = Math.floor(spending.total / 2);
    const poolById = Object.fromEntries(poolResolution.eligible.map(pool => [pool.id, pool]));
    const flavor = [
      game.i18n.format("TRUDVANG.Calculation.WrestlingCost", {points: spending.total, target, strength}),
      rollModifierFlavor(modifierRows),
      ...(inCombat ? Object.entries(spending.allocation).filter(([, amount]) => amount > 0).map(([id, amount]) => game.i18n.format("TRUDVANG.Calculation.CombatPoolSpent", {amount, pool: game.i18n.localize(poolById[id].labelKey)})) : [])
    ].filter(Boolean).join("<br>");
    return rollUnder({blessing:options.blessing, actor: this, label: game.i18n.localize(kind === "glima" ? "TRUDVANG.Combat.Glima" : "TRUDVANG.Combat.Grapple"), target, modifier: strength + actionModifier + Number(options.modifier || 0), kind, flavor});
  }

  async toggleReadiedItem(item) {
    if (!this.canPerformAction({movement: true})) return this.warnCannotAct();
    if (!item || !["weapon", "shield"].includes(item.type)) return null;
    const wasEquipped = Boolean(item.system.equipped);
    if (wasEquipped) {
      await item.update({"system.equipped": false});
      return ui.notifications.info(game.i18n.format("TRUDVANG.Notification.Sheathed", {item: item.name}));
    }
    const conflicts = readiedHandConflicts(this.items, item);
    if (conflicts.length) {
      return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.HandsOccupied", {
        item: item.name,
        conflicts: conflicts.map(conflict => conflict.name).join(", ")
      }));
    }
    if (!this.isInActiveCombat) {
      await item.update({"system.equipped": true});
      return ui.notifications.info(game.i18n.format("TRUDVANG.Notification.DrawnOutsideCombat", {item: item.name}));
    }
    if (this.getWeaponActionState(item).current <= 0) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.NoWeaponActionsLeft", {item: item.name}));
    const poolResolution = resolveCombatPools({actor: this, item, context: {action: "drawWeapon"}});
    const cost = 10;
    const fullRoundDraw = poolResolution.eligibleCurrent < cost && combatPoolsAreFull(this);
    if (poolResolution.eligibleCurrent < cost && !fullRoundDraw) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.NotEnoughCombatPointsToReady"));
    const options = await combatPointDialog({actor:this,
      title: game.i18n.format("TRUDVANG.Dialog.DrawTitle", {item: item.name}),
      pools: poolResolution.eligible,
      defaultAllocation: suggestCombatAllocation(poolResolution.eligible, Math.min(cost, poolResolution.eligibleCurrent)),
      buttonLabelKey: "TRUDVANG.Action.Draw",
      showModifier: false,
      totalLabelKey: "TRUDVANG.Dialog.AllocatedPoints",
      alternateButtonLabelKey: fullRoundDraw ? "TRUDVANG.Action.DoNothingElse" : "",
      hidePrimary: fullRoundDraw
    });
    if (!options) return null;
    if (options.alternate) {
      const allPools = Object.fromEntries(poolResolution.active.filter(pool => pool.current > 0).map(pool => [pool.id, pool.current]));
      if (this.isOwner) await this.spendCombatPoints(allPools, {freeScope: poolResolution.freeScope});
      await this.spendWeaponAction(item);
      await item.update({"system.equipped": true});
      return ui.notifications.info(game.i18n.format("TRUDVANG.Notification.DrawnFullRound", {item: item.name}));
    }
    const spending = normalizeCombatAllocation(poolResolution.eligible, options.allocation);
    if (spending.total !== cost) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.ExactCombatCost", {cost}));
    if (this.isOwner) await this.spendCombatPoints(spending.allocation, {freeScope: poolResolution.freeScope});
    await this.spendWeaponAction(item);
    await item.update({"system.equipped": true});
    return ui.notifications.info(game.i18n.format("TRUDVANG.Notification.Drawn", {item: item.name, cost}));
  }

  async rollFixedAttack({name, target, item = null, targetTrait = "none", successConsequence = ""} = {}) {
    if (fatalAmnesia(this)) return this.warnCannotAct({skill: true});
    if (!this.canPerformAction({movement: true})) return this.warnCannotAct();
    const baseVC = Number.isFinite(Number(target)) ? Math.trunc(Number(target)) : 0;
    const targets = resolveFixedAttackTargets({attacker:this,baseVC, targetTrait, targets: Array.from(game.user.targets || [])});
    const traitLabel = targetTrait === "none"
      ? game.i18n.localize("TRUDVANG.Dialog.FixedAttackNoTrait")
      : game.i18n.localize(TRUDVANG.traits[targetTrait] ?? targetTrait);
    const stateRows = actorStateRollModifiers(this, {combat: true});
    const effectModifier = this.getRollModifier({kind: "attack", movement: true, includeState: false});
    const armorModifier = -Number(this.system.armorVCPenalty || 0);
    const modifierRows = [
      ...this.rollEffectRows({kind: "attack", movement: true}),
      {label: game.i18n.localize("TRUDVANG.Resource.ArmorVCPenalty"), value: armorModifier},
      ...stateRows
    ].filter(row => Number(row.value));
    const options = await fixedAttackDialog({actor:this,
      title: game.i18n.format("TRUDVANG.Dialog.FixedAttackTitle", {item: name}),
      baseVC, targets, targetTraitLabel: traitLabel, modifierRows
    });
    if (!options) return null;
    const stateModifier = rollModifierTotal(stateRows);
    const results = [];
    for (const targetRow of targets) {
      const traitModifier = -Number(targetRow.traitValue || 0);
      const modifier = traitModifier + Number(targetRow.defenseModifier || 0) + effectModifier + armorModifier + stateModifier + Number(options.modifier || 0);
      const traitFlavor = targetRow.actor && targetTrait !== "none"
        ? game.i18n.format("TRUDVANG.Calculation.FixedAttackTargetTrait", {
          trait: traitLabel,
          value: traitModifier > 0 ? `+${traitModifier}` : String(traitModifier)
        }) : "";
      const manualValue = Number(options.modifier || 0);
      const manualFlavor = manualValue
        ? game.i18n.format("TRUDVANG.Dialog.ManualModifierFlavor", {modifier: manualValue > 0 ? `+${manualValue}` : manualValue}) : "";
      const result = await rollUnder({
        blessing:options.blessing, actor: this,
        label: targetRow.actor && targetRow.name
          ? game.i18n.format("TRUDVANG.Dialog.FixedAttackTargetLabel", {attack: name, target: targetRow.name}) : name,
        target: baseVC,
        modifier,
        item,
        kind: "attack",
        targetName: targetRow.name,
        flavor: [traitFlavor, manualFlavor, rollModifierFlavor(modifierRows), rollModifierFlavor(targetRow.defenseRows || [])].filter(Boolean).join("<br>"),
        successConsequence,
        effectTarget: targetRow.effectTarget
      });
      results.push({...result, targetName: targetRow.name});
    }
    return {roll: results.length === 1 ? results[0].roll : results.map(result => result.roll), results};
  }

  async rollWeaponAction(item, kind, {defaultPoints = 5, throwing = null} = {}) {
    if (npcCombatProcedureId(item)) return kind === "attack" ? this.rollNpcCombatProcedure(item) : null;
    if (fatalAmnesia(this)) return this.warnCannotAct({skill: true});
    if(!item.system?.isUnarmed&&weaponUseLocked(this))return ui.notifications.warn(game.i18n.localize("TRUDVANG.BurningHand.WeaponLock"));
    if (!transformationItemActive(item) || (this.transformationProfile?.suspendEquipment && !item.flags?.["trudvang-chronicles"]?.transformationGrant)
      || (kind === "parry" && this.transformationProfile?.noParry)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Transformation.Restricted"));
    if (!this.canPerformAction({movement: true})) return this.warnCannotAct();
    const inCombat = this.isInActiveCombat;
    if (inCombat && !extraWeaponActionReady(this,item)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Transformation.OrdinaryActionsFirst"));
    if (inCombat && this.getWeaponActionState(item).current <= 0) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.NoWeaponActionsLeft", {item: item.name}));
    const canThrow = kind === "attack" && canThrowWeapon(item);
    const defaultThrowing = canThrow && (throwing ?? isThrowingWeapon(item));
    const targetTokens = Array.from(game.user.targets || []);
    const creatureRows=creatureConditionalBonuses(this).filter(row=>(kind==="attack"||kind==="parry"&&row.parry)&&targetTokens.some(token=>matchingCreatureBonus(row,token.actor))).map(row=>({label:row.name,value:row.attack}));
    const bloodTaste=this.getFlag?.("trudvang-chronicles","bloodTaste");
    const bloodBonus=kind==="attack"&&inCombat&&bloodTaste?.combatId===game.combat?.id ? bloodTaste?.bonuses[item.id] : 0;
    if(bloodBonus)creatureRows.push({label:game.i18n.localize("TRUDVANG.Content.CreatureAbility.IChFs8B7C8D9EaGb.Name"),value:bloodBonus});
    const sizeTargets = kind === "attack" ? attackSizeTargets(this, targetTokens) : [];
    const targetLabels = targetTokens.map(token => token?.name || token?.actor?.name || "");
    const targetActor = targetTokens.map(target => target?.actor).find(Boolean);
    const targetPerception = Number(targetActor?.getTraitValue?.("perception") ?? targetActor?.system?.effective?.traits?.perception ?? targetActor?.system?.traits?.perception ?? 0);
    const prepareMode = throwing => {
      const usageItem = weaponForUsage(item, {throwing});
      const poolResolution = resolveCombatPools({actor: this, item: usageItem, context: {action: kind, ignoreSpent: !inCombat}});
      const ranged = kind === "attack" && (throwing || ["crossbow", "bowsSlings"].includes(weaponType(usageItem)));
      const range = ranged ? resolveWeaponRange({item, actor: this, throwing}) : null;
      return {
        id: throwing ? "throwing" : "melee",
        throwing,
        ruleNotice: throwing && !isDesignedForThrowing(item)
          ? game.i18n.format("TRUDVANG.Calculation.Equipment.ImprovisedThrowingDamage", {amount: -5}) : "",
        usageItem,
        poolResolution,
        pools: poolResolution.eligible,
        defaultAllocation: suggestCombatAllocation(poolResolution.eligible, Math.min(defaultPoints, poolResolution.eligibleCurrent)),
        ranged,
        modifierRows:ranged?effectContributions(this,"system.modifiers.rolls.rangedAttack"):[],
        rangeSelection: item.system.rangeSelection === "long" ? "long" : "short",
        feintMax: kind === "attack" && !ranged ? Math.max(0, 5 - (targetActor ? targetPerception : 0)) : 0,
        range: range ? {short: range.short.value, long: range.long.value} : null
      };
    };
    const modes = canThrow ? [prepareMode(false), prepareMode(true)] : [prepareMode(false)];
    const defaultMode = modes.find(mode => mode.throwing === defaultThrowing) ?? modes[0];
    const equipment = resolveEquipment({item, actor: this, context: {usage: defaultMode.throwing ? "throwing" : kind, hand: item.system.hand}});
    // The once-per-round marker only limits an active combat: outside combat there
    // is no round reset, so a stale marker would silence the bonus forever.
    const combatPointBonus = inCombat && item.system.combatPointBonusUsed ? 0 : equipment.characteristics.combatPointBonus.value;
    const stateRows = actorStateRollModifiers(this, {combat: true});
    const effectModifier = this.getRollModifier({kind, movement: true, includeState: false});
    const armorModifier = -Number(this.system.armorVCPenalty || 0);
    const equipmentModifier = resolveCombatActionModifier({item: defaultMode.usageItem, actor: this, context: {usage: kind, hand: item.system.hand}});
    const modifierRows = [
      ...creatureRows,
      ...this.rollEffectRows({kind, movement: true}),
      {label: game.i18n.localize("TRUDVANG.Resource.ArmorVCPenalty"), value: armorModifier},
      ...stateRows,
      ...equipmentModifier.steps.map(step => ({label: game.i18n.format(step.explanationKey, step.explanationData), value: step.delta}))
    ].filter(row => Number(row.value));
    const ruleNotice = kind === "parry" && (item.system?.combatSpecialty === "natural" || item.system?.category === "natural")
      ? game.i18n.localize("TRUDVANG.Combat.NaturalParryHint")
      : "";
    const rememberedMount = this.getFlag?.("trudvang-chronicles", "mountedCombat") ?? {};
    const options = await combatPointDialog({actor:this,usedItem:item,action:kind,
      title: game.i18n.format(kind === "parry" ? "TRUDVANG.Dialog.ParryTitle" : "TRUDVANG.Dialog.AttackTitle", {item: item.name}),
      pools: defaultMode.pools,
      defaultAllocation: defaultMode.defaultAllocation,
      combatPointBonus,
      modifierRows,
      targetLabels: kind === "attack" ? targetLabels : null,
      sizeTargets,
      feintMax: defaultMode.feintMax,
      ruleNotice,
      mountedCombat: isMounted(this) ? {...rememberedMount, enabled: true} : null,
      combatModes: {
        toggle: canThrow,
        label: game.i18n.localize(defaultThrowing ? "TRUDVANG.Dialog.MeleeAttack" : "TRUDVANG.Dialog.ThrowWeapon"),
        checked: defaultThrowing !== isThrowingWeapon(item),
        uncheckedMode: isThrowingWeapon(item) ? "throwing" : "melee",
        checkedMode: isThrowingWeapon(item) ? "melee" : "throwing",
        defaultMode: defaultMode.id,
        modes
      }
    });
    if (!options) return null;
    const mode = modes.find(candidate => candidate.id === options.mode) ?? defaultMode;
    const modeModifier=rollModifierTotal(mode.modifierRows??[]);
    modifierRows.push(...(mode.modifierRows??[]));
    const mounted = mountedCombatValues({...options.mountedCombat, enabled: isMounted(this)});
    if (this.isOwner && typeof this.setFlag === "function") await this.setFlag("trudvang-chronicles", "mountedCombat", {enabled: mounted.enabled, bonus: mounted.bonus});
    if (mounted.enabled) modifierRows.push({labelKey: "TRUDVANG.Dialog.MountBonus", value: mounted.bonus});
    // Another prepared action may have spent points while this dialog was open.
    // Refresh eligibility before committing rather than rolling a stale total.
    const poolResolution = resolveCombatPools({actor: this, item: mode.usageItem, context: {action: kind, ignoreSpent: !inCombat}});
    if (inCombat && !extraWeaponActionReady(this,item)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Transformation.OrdinaryActionsFirst"));
    if (inCombat && this.getWeaponActionState(item).current <= 0) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.NoWeaponActionsLeft", {item: item.name}));
    const spending = normalizeCombatAllocation(poolResolution.eligible, options.allocation);
    const feint = kind === "attack" && !mode.ranged ? Math.min(spending.total, mode.feintMax, Math.max(0, Math.floor(Number(options.feint || 0)))) : 0;
    const rangedOptions = mode.ranged ? {
      longRange: options.ranged?.rangeSelection === "long",
      targetInMelee: Boolean(options.ranged?.targetInMelee),
      targetMoving: Boolean(options.ranged?.targetMoving)
    } : {longRange: false, targetInMelee: false, targetMoving: false};
    const rangedModifier = (rangedOptions.longRange ? -10 : 0) + (rangedOptions.targetInMelee ? -5 : 0) + (rangedOptions.targetMoving ? -10 : 0);
    if (inCombat && this.isOwner) await this.spendCombatPoints(spending.allocation, {freeScope: poolResolution.freeScope});
    if (inCombat) await this.spendWeaponAction(item);
    if (inCombat && this.isOwner && !item.system.combatPointBonusUsed && typeof item.update === "function") await item.update({"system.combatPointBonusUsed": true});
    if (mode.ranged && this.isOwner && item.system.rangeSelection !== options.ranged?.rangeSelection) await item.update({"system.rangeSelection": rangedOptions.longRange ? "long" : "short"});
    const poolById = Object.fromEntries(poolResolution.eligible.map(pool => [pool.id, pool]));
    const spendingFlavor = inCombat ? Object.entries(spending.allocation)
      .filter(([, amount]) => amount > 0)
      .map(([id, amount]) => game.i18n.format("TRUDVANG.Calculation.CombatPoolSpent", {
        amount,
        pool: poolById[id].label || game.i18n.localize(poolById[id].labelKey)
      })) : [];
    const flavor = [
      ...spendingFlavor,
      ...(feint ? [game.i18n.format("TRUDVANG.Calculation.FeintCost", {points: feint})] : []),
      ...sizeTargets.filter(target => target.modifier !== 0).map(target => escapeHtml(game.i18n.format("TRUDVANG.Calculation.SizeAttackModifier", {target: target.name, modifier: target.modifier > 0 ? `+${target.modifier}` : target.modifier}))),
      ...(rangedOptions.longRange ? [game.i18n.localize("TRUDVANG.Calculation.LongRangeAttack")] : []),
      ...(rangedOptions.targetInMelee ? [game.i18n.localize("TRUDVANG.Calculation.TargetInMelee")] : []),
      ...(rangedOptions.targetMoving ? [game.i18n.localize("TRUDVANG.Calculation.TargetMoving")] : []),
      ...(combatPointBonus ? [game.i18n.format("TRUDVANG.Calculation.EquipmentCombatPointBonus", {amount: combatPointBonus > 0 ? `+${combatPointBonus}` : combatPointBonus})] : []),
      rollModifierFlavor(modifierRows)
    ].join("<br>");
    return rollUnder({
      blessing:options.blessing, actor: this,
      label: `${item.name} — ${game.i18n.localize(kind === "parry" ? "TRUDVANG.Action.Parry" : mode.throwing ? "TRUDVANG.Action.Throw" : "TRUDVANG.Action.Attack")}`,
      target: allocatedCombatVC(spending.total, feint, sizeTargets[0]?.modifier || 0),
      modifier: options.modifier + combatPointBonus + effectModifier + armorModifier + equipmentModifier.value + rangedModifier + rollModifierTotal(stateRows) + mounted.total + rollModifierTotal(creatureRows) + modeModifier,
      kind,
      attackTargets: sizeTargets,
      flavor,
      item,
      feint,
      usage: mode.throwing ? "throwing" : mode.ranged ? "ranged" : "melee",
      longRange: rangedOptions.longRange
    });
  }

  async rollSpell(item, {seal = null, sealToken = ""} = {}) {
    if (seal && !canBindSpell(seal,this,item)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Seal.Unavailable"));
    const availability=spellAvailability(this,item,{sealed:Boolean(seal)});
    if(!availability.ok)return ui.notifications.warn(game.i18n.format(availability.reason,availability.data));
    const isDivine = item.type === "divineFeat";
    const resource = isDivine ? "divinity" : "vitner";
    const skillKey = isDivine ? "faith" : "vitnerCraft";
    const disciplineId = isDivine ? "invoke" : "vitnerShaping";
    const specialtyIds = availability.specialtyIds;
    const learnedDisciplineLevel = Number(this.findRuleKnowledge(disciplineId)?.system.level || 0);
    const disciplineLevel=learnedDisciplineLevel+Number(this.transformationProfile?.knowledge?.[disciplineId]||0);
    const modifierRows = this.skillRollModifierRows(skillKey, {kind: "magic"});
    const skillValue = this.getSkillValue(skillKey);
    const methods = specialtyIds.map(id => ({id, item: this.findRuleKnowledge(id)})).filter(entry => Number(entry.item?.system.level || 0) > 0).map(entry => {
      const specialtyBonus = 2 * Number(entry.item.system.level || 0)+Number(this.transformationProfile?.knowledge?.[entry.id]||0);
      const target = skillValue + disciplineLevel + specialtyBonus;
      const contributors=effectContributionText(this.knowledgeEffectRows(disciplineId,entry.id));
      return {id: entry.id, label: entry.item.name, target, breakdown: [game.i18n.format("TRUDVANG.Calculation.MagicMethod", {skill: this.skillValueLabel(skillKey), discipline: disciplineLevel, specialty: specialtyBonus, total: target}),contributors].filter(Boolean).join(" · ")};
    });
    if (!methods.length || learnedDisciplineLevel < 1) {
      const target = this.type === "npc" ? this.system.magic?.castingTarget : null;
      if (target !== null && target !== undefined && Number.isFinite(Number(target))) {
        methods.splice(0, methods.length, {id: "innate", label: game.i18n.localize("TRUDVANG.Npc.InnateMagic"),
          target: Number(target),
          breakdown: game.i18n.format("TRUDVANG.Npc.InnateMagicTarget", {target})});
      } else return ui.notifications.warn(game.i18n.localize(this.type === "npc" ? "TRUDVANG.Npc.ConfigureMagicMethod" : "TRUDVANG.Warning.MagicMethodRequired"));
    }
    const defaultCost = Number(item.system.cost ?? TRUDVANG.spellCosts[item.system.level] ?? 0);
    const strenuousId = isDivine ? "rigorous" : "strenuous";
    const strenuousMax = Number(this.findRuleKnowledge(strenuousId)?.system.level || 0);
    const activeSpellCount = isDivine ? 0 : activeSpellInstances(this).length;
    const persistent = item.system.spellType === "lasting";
    const trackedPersistent = persistent && !isDivine && !seal;
    const activeSpellLimit = this.activeSpellLimit;
    if (trackedPersistent && activeSpellCount >= activeSpellLimit) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ActiveSpellLimit"));
    const vitnerType = this.selectedVitnerType;
    const affinityType = {hwitalja: "hvitavitner", darkhwitalja: "morkvitner", vaagritalja: "vaagrivitner"}[vitnerType?.id];
    const tablet = this.items.find(candidate => candidate.type === "tablet" && candidate.system.catalogId === item.system.tabletId);
    const affinity = isDivine ? 0 : Number(tablet?.system.affinity?.[affinityType] ?? 0);
    const affinityState = {"-1": "favorable", 0: "neutral", 1: "unfavorable", 2: "doubled"}[affinity] ?? "neutral";
    const affinityDescription = tablet && affinityType ? game.i18n.format("TRUDVANG.Power.AffinitySource", {
      type: game.i18n.localize(vitnerType.label), tablet: tablet.name,
      effect: game.i18n.localize(`TRUDVANG.Tablet.AffinityEffect.${affinityState}`)
    }) : "";
    const powerLevels = Array.from(item.system.powerLevels ?? []);
    const offerVitner = isDivine || this.unlimitedVitner || this.fatalVitnerState?.depleted ? null : {
      currentVitner: Number(this.system.resources.vitner.current ?? this.system.resources.vitner.value ?? 0),
      currentHP: Number(this.system.resources.body.current ?? this.system.resources.body.value ?? 0),
      maxHP: Number(this.system.resources.body.max || 0)
    };
    const options = await magicDialog({
      title: item.name,
      ruleDocument:item,castingActor:this,
      methods,
      modifierRows,
      spellModifier: Number(item.system.modifier || 0),
      defaultCost,
      powerLevels,
      affinity,
      affinityDescription,
      strenuousMax,
      strenuousLabel: isDivine ? "TRUDVANG.Knowledge.rigorous" : "TRUDVANG.Dialog.Strenuous",
      strenuousResource: isDivine ? "TRUDVANG.Resource.Divinity" : "TRUDVANG.Resource.Vitner",
      activeSpellCount,
      persistent: persistent && !seal,
      resourceLabel: game.i18n.localize(isDivine ? "TRUDVANG.Resource.DivinityCost" : "TRUDVANG.Resource.VitnerCost"),
      sacrifice: offerVitner
    });
    if (!options) return null;
    if (seal && !canBindSpell(seal,this,item)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Seal.Unavailable"));
    const currentAvailability=spellAvailability(this,item,{sealed:Boolean(seal)});
    if(!currentAvailability.ok)return ui.notifications.warn(game.i18n.format(currentAvailability.reason,currentAvailability.data));
    const counts=options.costBreakdown.entries.map(entry=>Number(entry.count)||0);
    const {VITNER_WALL,spellBarrierProfile}=await import("../rules/spell-barriers.mjs");
    const wall=item.system.catalogId===VITNER_WALL;
    const lastingWall=counts=>wall&&spellBarrierProfile({sourceId:VITNER_WALL,counts})?.persistent;
    if(lastingWall(counts)&&activeSpellInstances(this).length>=activeSpellLimit)return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ActiveSpellLimit"));
    if (!seal && transformationKeys(item).some(key=>TRANSFORMATION_TEMPLATES[key]?.aura?.fixed)
      && !auraCasterToken(this,globalThis.canvas?.tokens?.controlled,globalThis.canvas?.tokens?.placeables)) {
      return ui.notifications.warn(game.i18n.localize("TRUDVANG.Aura.NoFixedSite"));
    }
    if (trackedPersistent && activeSpellInstances(this).length >= activeSpellLimit) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ActiveSpellLimit"));
    const temporaryDivinity = isDivine ? Number(this.system.resources.divinity.temporary || 0) + timedDivinityPoints(this) : 0;
    const available = Number(this.system.resources[resource].current ?? this.system.resources[resource].value ?? 0) + temporaryDivinity;
    if (isDivine || this.unlimitedVitner || this.fatalVitnerState?.depleted) {
      if (options.cost > available && !(this.unlimitedVitner && !isDivine)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.NotEnoughPower"));
    } else {
      // Health-for-vitner sacrifice (FR Rules, pp. 141-142): only spells, never divine powers.
      const sacrifice = resolveVitnerSacrifice({totalCost: options.cost,
        currentVitner: Number(this.system.resources.vitner.current ?? this.system.resources.vitner.value ?? 0),
        currentHP: Number(this.system.resources.body.current ?? this.system.resources.body.value ?? 0),
        maxHP: Number(this.system.resources.body.max || 0)});
      if (!sacrifice) {
        if (options.cost > available) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.NotEnoughPower"));
      } else {
        if (!sacrifice.feasible || !options.sacrificeAccepted) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.NotEnoughPower"));
        const DialogClass = foundry.applications?.api?.DialogV2 ?? globalThis.DialogV2;
        const woundLevel = getDamageStatus(Number(this.system.resources.body.max || 0), sacrifice.resultingHP).level;
        const woundLabel = game.i18n.localize(`TRUDVANG.Damage.${woundLevel}`);
        const confirmed = await DialogClass.wait({
          window: {title: game.i18n.localize("TRUDVANG.Power.SacrificeTitle")},
          content: `<div class="trudvang roll-dialog"><p>${escapeHtml(game.i18n.format("TRUDVANG.Power.SacrificeConfirm",
            {health: sacrifice.health, vitner: sacrifice.vitner, hp: sacrifice.resultingHP, state: woundLabel}))}</p></div>`,
          buttons: [
            {action: "confirm", label: game.i18n.localize("TRUDVANG.Action.Continue"), default: true, callback: () => true},
            {action: "cancel", label: game.i18n.localize("TRUDVANG.Action.Cancel"), callback: () => false}
          ],
          modal: false,
          rejectClose: false
        });
        if (!confirmed) return null;
        // Ordinary Body Point loss (heals normally) plus temporary vitner; the normal
        // cost deduction below then spends the spell cost, keeping any +1 leftover.
        if (this.isOwner) {
          const storedVitner = Number(this._source.system.resources.vitner.value || 0);
          await this.update({
            ...bodyHealthUpdate(this,Number(this.system.resources.body.current)-sacrifice.health),
            "system.resources.vitner.value": storedVitner + sacrifice.vitner
          });
        }
      }
    }
    const perfectSuccessMax = isDivine ? 0 : (vitnerType?.perfectSuccessMax ?? 1);
    const strenuousFlavor = options.strenuousBonus ? `<br>${game.i18n.format(isDivine ? "TRUDVANG.Calculation.Rigorous" : "TRUDVANG.Calculation.Strenuous", {bonus: options.strenuousBonus, cost: options.strenuousBonus * 2})}` : "";
    const activeSpellsFlavor = options.activeSpellPenalty ? `<br>${game.i18n.format("TRUDVANG.Calculation.ActiveSpellsPenalty", {count: activeSpellCount, penalty: options.activeSpellPenalty})}` : "";
    const selectedLevelsFlavor = options.costBreakdown.entries.filter(entry => entry.count).map(entry => `<br>${escapeHtml(game.i18n.format("TRUDVANG.Power.SelectedLevel", {count: entry.count, effect: entry.effect, total: entry.total, unit: entry.unitCost}))}${entry.unitCost !== entry.baseUnitCost ? ` — ${escapeHtml(game.i18n.format("TRUDVANG.Power.AffinityCost", {base: entry.baseUnitCost, adjusted: entry.unitCost}))}` : ""}`).join("");
    const costFlavor = `<br>${escapeHtml(game.i18n.format("TRUDVANG.Power.BaseCost", {cost: defaultCost}))}${selectedLevelsFlavor}<br>${escapeHtml(game.i18n.localize(isDivine ? "TRUDVANG.Resource.DivinityCost" : "TRUDVANG.Resource.VitnerCost"))} : ${options.cost}`;
    const powerModifierFlavor = item.system.modifier ? `<br>${escapeHtml(game.i18n.localize("TRUDVANG.Dialog.PowerModifier"))} : ${Number(item.system.modifier) > 0 ? "+" : ""}${Number(item.system.modifier)}` : "";
    const situationalFlavor = options.situationalModifier ? `<br>${escapeHtml(game.i18n.localize("TRUDVANG.Dialog.Modifier"))} : ${options.situationalModifier > 0 ? "+" : ""}${options.situationalModifier}` : "";
    const stateFlavor = modifierRows.length ? `<br>${rollModifierFlavor(modifierRows)}` : "";
    const flavor = `${escapeHtml(options.method.breakdown)}${powerModifierFlavor}${stateFlavor}${activeSpellsFlavor}${strenuousFlavor}${situationalFlavor}${affinityDescription ? `<br>${escapeHtml(affinityDescription)}` : ""}${costFlavor}`;
    const fatalKind = isDivine ? "faith" : "vitner";
    // Allocate before publishing the card so its effects and maintained record
    // share the identity of this particular casting, even for the same spell.
    const castingId = seal || wall || trackedPersistent || POWER_DETAILS_BY_ID[item.system.catalogId]?.targeting ? foundry.utils.randomID() : "";
    const levelSnapshot = options.costBreakdown.entries.map((entry, index) => ({
      id: entry.id || "", index, description: entry.effect || "", count: Number(entry.count) || 0, unitCost: Number(entry.unitCost) || 0
    }));
    const result = await rollUnder({blessing:options.blessing, actor: this, label: `${item.name} — ${options.method.label}`,
      target: options.target, modifier: options.modifier, kind: isDivine ? "divine" : "spell",
      flavor, item, powerLevelCounts: counts, castingId, perfectSuccessMax, automaticSuccessMax: isDivine ? 1 : 0,
      seal: seal ? {effect: seal, token: sealToken, cost: options.cost, levels: levelSnapshot} : null,
      resolvePerfectSuccess:isDivine?null:async()=>{
        const bonusRoll=await new Roll("1d10+1").evaluate();
        const bonusNote=escapeHtml(game.i18n.format("TRUDVANG.Power.PerfectBonus",{points:bonusRoll.total}));
        const npc=isNpcRoll(this);
        if (!npc) await ChatMessage.create({speaker:ChatMessage.getSpeaker({actor:this}),content:`<p class="trudvang magic-perfect-bonus">${bonusNote}</p>`,rolls:[bonusRoll]});
        const availableLevels=wall&&activeSpellInstances(this).length>=activeSpellLimit
          ?powerLevels.map((level,index)=>index===7?{...level,maxCount:0}:level):powerLevels;
        const selection=await perfectSuccessDialog({title:item.name,powerLevels:availableLevels,entries:options.costBreakdown.entries,bonus:Number(bonusRoll.total)});
        const details=selection.counts.map((count,index)=>({count:count-(Number(options.costBreakdown.entries[index]?.count)||0),level:powerLevels[index]})).filter(row=>row.count>0);
        const levelNotes=details.map(row=>escapeHtml(game.i18n.format("TRUDVANG.Power.PerfectLevel",{count:row.count,effect:row.level.effect})));
        return {...selection,...(npc?{bonusRoll}:{}),flavor:[...(npc?[bonusNote]:[]),...levelNotes].join("<br>")};
      },
      fatalEffect: {kind: fatalKind, threshold: isDivine ? 9 : (vitnerType?.fatalThreshold ?? 9),
        modifier: this.fatalEffectModifier(fatalKind, options.cost),
        ...(isDivine ? {power: {id: divinePowerId(item), name: item.name}} : {cost: options.cost})}});
    const spent = spentMagicPoints({isDivine, success: result.success, critical: result.critical, baseCost: defaultCost, totalCost: options.cost});
    if (this.isOwner) {
      const stored = Number(this._source.system.resources[resource].value || 0);
      if (isDivine) {
        const storedTemporary = Number(this._source.system.resources.divinity.temporary || 0);
        const remainingCost = await spendTimedDivinity(this, spent);
        const temporarySpent = Math.min(storedTemporary, remainingCost);
        await this.update({
          "system.resources.divinity.temporary": storedTemporary - temporarySpent,
          "system.resources.divinity.value": Math.max(0, stored - (remainingCost - temporarySpent))
        });
      } else if (!this.unlimitedVitner) await this.update({[`system.resources.${resource}.value`]: Math.max(0, stored - spent)});
    }
    if ((trackedPersistent||lastingWall(result.perfectSelection?.counts??counts)) && result?.success && this.isOwner) {
      await this.update({"system.activeSpellCastings": [...activeSpellRecords(this), {
        id: castingId, itemId: item.id, cost: options.cost,
        effectUuids:result.automaticEffectUuids??[],effectsApplied:Boolean(result.automaticEffectUuids?.length),
        startedAt: Number(game.time?.worldTime || 0), duration: String(item.system.duration || ""),
        powerLevelCounts: result.perfectSelection?.counts ?? options.costBreakdown.entries.map(entry => Number(entry.count) || 0),
        powerLevelSnapshot: levelSnapshot.map((entry,index) => ({...entry,count:result.perfectSelection?.counts[index]??entry.count}))
      }], "system.activeSpellCastingsMigrated": true});
    }
    return result;
  }

  async rollConcentration() {
    if (!this.canPerformAction()) return this.warnCannotAct();
    const psycheModifier = this.getTraitValue("psyche");
    const effectModifier = this.getRollModifier({kind: "situation", traitKey: "psyche", includeState: false});
    const modifierRows = actorStateRollModifiers(this);
    const spellDisciplineLevel = Number(this.findRuleKnowledge("vitnerFocus")?.system.level || 0);
    const spellSpecialtyLevel = Number(this.findRuleKnowledge("safeWeaving")?.system.level || 0);
    const divineDisciplineLevel = Number(this.findRuleKnowledge("godFocus")?.system.level || 0);
    const divineSpecialtyLevel = Number(this.findRuleKnowledge("composed")?.system.level || 0);
    const defaultType = defaultConcentrationType({
      vitnerMax: this.system.resources?.vitner?.max,
      divinityMax: this.system.resources?.divinity?.max
    });
    const effectRows = [...this.traitEffectRows("psyche"), ...this.rollEffectRows({kind: "situation", traitKey: "psyche"})];
    const options = await concentrationDialog({actor:this,
      title: game.i18n.localize("TRUDVANG.Dialog.ConcentrationRoll"),
      defaultType,
      psycheModifier,
      effectModifier,
      effectRows,
      modifierRows,
      spellDisciplineLevel,
      spellSpecialtyLevel,
      divineDisciplineLevel,
      divineSpecialtyLevel
    });
    if (!options) return null;
    const isDivine = options.type === "divine";
    const disciplineLevel = isDivine ? divineDisciplineLevel : spellDisciplineLevel;
    const specialtyLevel = isDivine ? divineSpecialtyLevel : spellSpecialtyLevel;
    const disciplineKey = isDivine ? "TRUDVANG.Knowledge.godFocus" : "TRUDVANG.Knowledge.vitnerFocus";
    const specialtyKey = isDivine ? "TRUDVANG.Knowledge.composed" : "TRUDVANG.Knowledge.safeWeaving";
    const modifier = psycheModifier + effectModifier + disciplineLevel + (2 * specialtyLevel) + rollModifierTotal(modifierRows) + Number(options.modifier || 0);
    const signed = value => Number(value) > 0 ? `+${value}` : String(value);
    const flavor = [
      `${game.i18n.localize("TRUDVANG.Dialog.ConcentrationBase")}: ${options.base}`,
      `${game.i18n.localize("TRUDVANG.Dialog.ConcentrationTrait")} : ${signed(psycheModifier)}`,
      `${game.i18n.localize(disciplineKey)} (${disciplineLevel}) : ${signed(disciplineLevel)}`,
      `${game.i18n.localize(specialtyKey)} (${specialtyLevel}) : ${signed(2 * specialtyLevel)}`,
      ...this.rollEffectRows({kind: "situation", traitKey: "psyche"}).map(row => `${row.labelKey ? game.i18n.localize(row.labelKey) : row.label} : ${signed(row.value)}`)
    ].map(escapeHtml).concat([rollModifierFlavor(this.traitEffectRows("psyche").map(row => ({...row, included: true}))), rollModifierFlavor(modifierRows)].filter(Boolean)).join("<br>");
    return rollUnder({
      blessing:options.blessing, actor: this,
      label: `${game.i18n.localize("TRUDVANG.Dialog.ConcentrationRoll")} — ${game.i18n.localize(isDivine ? "TRUDVANG.Dialog.ConcentrationDivine" : "TRUDVANG.Dialog.ConcentrationSpell")}`,
      target: options.base,
      modifier,
      kind: "situation",
      flavor,
      animateWithDiceSoNice: true
    });
  }

  async rollFatalEffect(kind, {threshold, modifier, power, cost} = {}) {
    const isDivine = kind === "faith";
    const vitnerType = this.selectedVitnerType;
    const fatalThreshold = threshold ?? (isDivine ? 9 : (vitnerType?.fatalThreshold ?? 9));
    const fatalModifier = modifier ?? this.fatalEffectModifier(kind);
    const tableId = isDivine ? "fatal-failure-effects" : "fatal-magic-effects";
    const table = game.tables.find(candidate => fatalTableId(candidate) === tableId);
    if (!table) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.FatalTableMissing"));
    const roll = new Roll(fatalRollFormula(fatalThreshold, fatalModifier));
    await roll.evaluate();
    const draw = await table.draw({roll, displayChat: false});
    if (draw.results.length) await table.postFatalResult(draw, {actor: this, power, cost});
    return draw;
  }

  fatalEffectModifier(kind, cost = 0) {
    const isDivine = kind === "faith";
    const mitigation = isDivine
      ? Number(this.findRuleKnowledge("godFocus")?.system.level || 0) + (2 * Number(this.findRuleKnowledge("composed")?.system.level || 0))
      : Number(this.findRuleKnowledge("vitnerFocus")?.system.level || 0) + (2 * Number(this.findRuleKnowledge("safeWeaving")?.system.level || 0));
    const activeCost = isDivine ? 0 : fatalActiveSpellCost(this);
    return Number(cost || 0) + activeCost - mitigation;
  }

  async endActiveSpell(item, castId) {
    if (!this.isOwner || item?.parent !== this || item.type !== "spell") return;
    const castings = activeSpellRecords(this);
    if (!castings.some(casting => casting.id === castId && casting.itemId === item.id)) return;
    if (!await requestEndMaintainedSpell(this, castId)) ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.MaintainedSpellUnavailable"));
  }

  async resetCombatPoints({cycle = null} = {}) {
    const updates = [...Object.keys(this.system.combatPools || {}).flatMap(id => [
      [`system.combatPools.${id}.spent`, 0],
      ...(id === "free" ? [["system.combatPools.free.weaponSpent", 0], ["system.combatPools.free.offHandSpent", 0]] : [])
    ]), ["system.unarmedActionsSpent", 0]];
    if (this.type === "npc") {
      const combat = this.isInActiveCombat ? game.combat : null;
      const phase = cycle ?? nextNpcCombatCycle({}, {combatId: combat?.id ?? "", round: combat?.round ?? 0,
        size: this.system.details?.size}).state;
      updates.push(["system.combatCycle", {...phase, generation: Number(this.system.combatCycle?.generation || 0) + 1}],
        ["system.usedPreparedActions", []]);
    }
    await this.update(Object.fromEntries(updates));
    const combatEquipment = this.items.filter(item => ["weapon", "shield"].includes(item.type));
    if (combatEquipment.length) await this.updateEmbeddedDocuments("Item", combatEquipment.map(item => ({_id: item.id, "system.combatPointBonusUsed": false, "system.weaponActionsSpent": 0,
      ...((weaponType(item) === "natural"||isExtraWeaponAction(item)) ? {"system.naturalCombatPointsSpent": 0} : {})})));
    return this;
  }

  async resetNpcTraits() {
    if (this.type !== "npc") return null;
    const updates = Object.fromEntries(Object.keys(TRUDVANG.traits).map(key => [`system.traitCurrent.${key}`, null]));
    await this.update(updates);
    return this;
  }

  async calmFear() {
    if (!this.isOwner) return;
    const before = Number(this.system.resources.fear.current || 0);
    if (before <= 0) return;
    const roll = new Roll("1d10");
    await roll.evaluate();
    const recovered = Math.min(before, Number(roll.total || 0));
    const stored = Number(this._source.system.resources.fear.value || 0);
    await this.update({"system.resources.fear.value": Math.max(0, stored - recovered)});
    const after = Math.max(0, before - recovered);
    const message = game.i18n.format("TRUDVANG.Notification.CalmFear", {actor: this.name, amount: recovered, before, after});
    await createActorRollMessage(this,{
      speaker: ChatMessage.getSpeaker({actor: this}),
      content: `<p class="trudvang fear-recovery"><i class="fas fa-heart"></i> ${escapeHtml(message)}</p>`,
      rolls: [roll]
    },{hideOutcome:true});
    return {roll, recovered, before, after};
  }

  /** Add a rolled fear factor after personal mitigation. */
  async applyFearFactor(factor, {announce = true} = {}) {
    if (this.transformationProfile?.ignoreFear || this.transformationProfile?.ignoreFearGain) return {rolled: Number(factor) || 0, modifier: 0, applied: 0};
    if (!["character","npc"].includes(this.type) || !this.isOwner) return null;
    const rolled = Math.max(0, Math.trunc(Number(factor) || 0));
    const modifier = Number(this.system.fearFactorModifier || 0);
    const applied = Math.max(0, Math.ceil((rolled + modifier) * (consumablePolicy(this).fearFactor ?? 1)));
    const stored = Number(this._source.system.resources?.fear?.value || 0);
    await this.update({"system.resources.fear.value": stored + applied});
    if (announce) await postActorEvent({actor: this, kind: "fear", amount: applied});
    return {rolled, modifier, applied};
  }

  /** Roll this NPC's fear factor and create an actionable compact chat card. */
  async rollFearFactor() {
    const factor = parseFearFactor(this.transformationProfile?.fearFactor ?? this.system.details?.fearFactor);
    if (!factor.valid) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.InvalidFearFactor"));
    const notation = `${factor.dice}d${factor.faces}${factor.threshold ? ` (JO ${factor.threshold}-10)` : ""}`;
    const options = await fearFactorDialog({title: game.i18n.localize("TRUDVANG.Action.RollFearFactor"), factor: notation});
    if (!options) return null;
    const modifier = Number(options.acclimatization || 0) + Number(options.situational || 0);
    const roll = await openDice({dice: factor.dice, faces: factor.faces, threshold: factor.threshold, modifier});
    const modifierDetails = [
      ...(Number(options.acclimatization || 0) ? [game.i18n.format("TRUDVANG.Calculation.FearAcclimatization", {amount: Number(options.acclimatization)})] : []),
      ...(Number(options.situational || 0) ? [game.i18n.format("TRUDVANG.Calculation.FearSituation", {amount: Number(options.situational)})] : [])
    ];
    const view={actorName:this.name,actorImg:this.img,total:Math.max(0,roll.total),detail:roll.rolls.join(" + "),factor:notation,modifierDetails};
    await createActorRollMessage(this,{speaker:ChatMessage.getSpeaker({actor:this}),content:await renderRollCard("fear-card",view),rolls:roll.diceRolls,flags:{"trudvang-chronicles":{fearContext:{profile:{dice:factor.dice,faces:factor.faces,threshold:factor.threshold,modifier:0},values:roll.rolls,adjustment:modifier}}}},
      {resultContent:isNpcRoll(this)?await renderRollCard("fear-card",view,{resultOnly:true}):undefined});
    return roll;
  }

  /** Roll the final life-spark duration for a dying character. */
  async rollNpcHealth() {
    if (this.type !== "npc" || !this.isOwner) return null;
    const {min, max, valid} = npcHealthRange(this);
    if (!valid) return null;
    const roll = new Roll(max === min ? `${min}` : `1d${max - min + 1} + ${min - 1}`);
    await roll.evaluate();
    const health = Number(roll.total);
    const effectiveMax = Math.max(1, health + Number(this.system.modifiers?.bodyMax || 0));
    await this.update({
      "system.details.bodyMin": min,
      "system.details.bodyMax": max,
      "system.resources.body.max": health,
      ...bodyHealthUpdate(this,effectiveMax,{maximum:effectiveMax}),
      "system.survivalRounds": -1
    });
    await createActorRollMessage(this,{
      speaker: ChatMessage.getSpeaker({actor: this}),
      content: `<p class="trudvang">${escapeHtml(game.i18n.format("TRUDVANG.Npc.HealthRolled", {actor: this.name, health, min, max}))}</p>`,
      rolls: [roll]
    },{hideOutcome:true});
    return {roll, health};
  }

  async rollSurvivalRounds() {
    if (!this.isOwner || Number(this.system.resources.body.current || 0) > 0) return null;
    const roll = new Roll(`1d6 + ${this.getTraitValue("constitution")}`);
    await roll.evaluate();
    const rounds = Math.max(0, Number(roll.total || 0));
    await this.update({"system.survivalRounds": rounds});
    const message = game.i18n.format("TRUDVANG.Notification.SurvivalRounds", {actor: this.name, rounds});
    await createActorRollMessage(this,{
      speaker: ChatMessage.getSpeaker({actor: this}),
      content: `<p class="trudvang survival-rounds"><i class="fas fa-hourglass-half"></i> ${escapeHtml(message)}</p>`,
      rolls: [roll]
    },{hideOutcome:true});
    return {roll, rounds};
  }

  async restForNight() {
    if (!this.isOwner) return;
    const recovery = this.system.healthRecovery ?? {amount: 1, days: 1};
    const recordedNights = Number(this._source.system.rest?.healthRecoveryNights || 0);
    const recoveryNights = recordedNights + 1;
    const canRecoverHealth = recoveryNights >= Number(recovery.days || 1);
    const bodyBefore = Number(this.system.resources.body.current || 0);
    const bodyMax = Number(this.system.resources.body.max || 0);
    const vitnerBefore = Number(this.system.resources.vitner.value || 0);
    const divinityBefore = Number(this.system.resources.divinity.value || 0);
    const divinityTemporary = Number(this.system.resources.divinity.temporary || 0);
    const vitnerMax = Number(this.system.resources.vitner.max || 0);
    const vitnerBlocked = fatalRecoveryBlocked(this);
    const vitnerAfter = vitnerBlocked ? vitnerBefore : vitnerMax;
    const divinityMax = Number(this.system.resources.divinity.max || 0);
    const isThuuldom = this.selectedReligion?.id === "thuuldom";
    const temporaryDivinityLost = this.selectedReligion?.id === "ealdTradition" ? 0 : Math.min(1, Math.max(0, divinityTemporary));
    const healthRecovered = Math.min((canRecoverHealth ? Number(recovery.amount || 0) : 0) + Number(recovery.bonusDaily || 0), Math.max(0, bodyMax - bodyBefore));
    const updates = {
      "system.rest.healthRecoveryNights": canRecoverHealth ? 0 : recoveryNights,
      ...bodyHealthUpdate(this,Math.min(bodyMax,bodyBefore+healthRecovered)),
      "system.resources.divinity.temporary": divinityTemporary - temporaryDivinityLost
    };
    if (!vitnerBlocked) updates["system.resources.vitner.value"] = storedVitnerForCurrent(this, vitnerAfter);
    if (bodyBefore <= 0 && bodyBefore + healthRecovered > 0) updates["system.survivalRounds"] = -1;
    if (!isThuuldom) updates["system.resources.divinity.value"] = divinityMax;
    await this.update(updates);
    await (await import('../sacred-objects.mjs')).restoreSacredObjects(this);
    const restMessage = game.i18n.format("TRUDVANG.Notification.RestChat", {
      actor: this.name, health: healthRecovered, vitnerBefore, vitnerAfter, vitnerMax,
      divinityBefore, divinityAfter: isThuuldom ? divinityBefore : divinityMax, divinityMax,
      divinityNote: isThuuldom ? game.i18n.localize("TRUDVANG.Notification.RestUnchanged") : "",
      temporary: temporaryDivinityLost ? game.i18n.format("TRUDVANG.Notification.RestTemporary", {amount: temporaryDivinityLost}) : ""
    });
    await ChatMessage.create({speaker: ChatMessage.getSpeaker({actor: this}),
      content: `<p class="trudvang fear-recovery"><i class="fas fa-moon"></i> ${escapeHtml(restMessage)}</p>`});
    const fear = await this.calmFear();
    ui.notifications.info(game.i18n.format("TRUDVANG.Notification.RestCompleted", {
      health: healthRecovered,
      vitner: vitnerAfter,
      divinity: this.selectedReligion?.id === "thuuldom" ? game.i18n.localize("TRUDVANG.Notification.NotRestored") : Number(this.system.resources.divinity.max || 0),
      fear: fear?.recovered || 0
    }));
    return {healthRecovered, fear};
  }

  async rollCombatMovement({defaultPoints = 2, movementMode = ""} = {}) {
    if (!this.isOwner) return null;
    if (!this.canPerformAction({movement: true})) return this.warnCannotAct();
    if (!this.isInActiveCombat) return null;
    const poolResolution = resolveCombatPools({actor: this, context: {action: "movement"}});
    const movementRows = this.type === "npc" ? npcMovementRows(this.system, {localize: key => game.i18n.localize(key)}) : [];
    const movementModes = this.transformationMovementRows?.length ? this.transformationMovementRows.filter(row => row.metersPerTwo > 0
      && (row.mode !== "land" || !this.quagmireMovement || this.quagmireMovement.land.max > 0)) : this.type === "npc" ? npcCombatMovementModes(this.system).map(mode => ({
      ...mode, label: movementRows[Number(mode.id)]?.mode || mode.mode
    })) : [];
    if(this.transformationProfile?.movements?.some(row=>row.method==="waterDegrees")&&!movementModes.length)return ui.notifications.warn(game.i18n.localize("TRUDVANG.WaterMovement.Unavailable"));
    if(this.quagmireMovement&&!movementModes.length)return ui.notifications.warn(game.i18n.localize("TRUDVANG.SpellZone.QuagmireTrapped"));
    const options = await combatPointDialog({actor:this,
      title: game.i18n.localize("TRUDVANG.Combat.MovementAction"),
      pools: poolResolution.eligible,
      defaultAllocation: suggestCombatAllocation(poolResolution.eligible, Math.min(defaultPoints, poolResolution.eligibleCurrent)),
      movementModes,
      defaultMovementMode: movementMode,
      buttonLabelKey: "TRUDVANG.Action.SpendCombat",
      showModifier: false,
      totalLabelKey: "TRUDVANG.Dialog.AllocatedPoints"
    });
    if (!options) return null;
    const spending = normalizeCombatAllocation(poolResolution.eligible, options.allocation);
    if (spending.total <= 0 || spending.total % 2 !== 0) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.InvalidCombatMovementCost"));
    const selectedMode = movementModes.find(mode => mode.id === options.movementMode) ?? movementModes[0];
    const land = !selectedMode || selectedMode.mode === "land";
    const bog = land ? quagmireTravelBudget(this,game.combat) : null;
    const terrainBudget=bog??waterMovementBudget(this,selectedMode?.mode);
    if(terrainBudget&&!terrainBudget.remaining)return ui.notifications.warn(game.i18n.localize(bog?"TRUDVANG.SpellZone.QuagmireTrapped":"TRUDVANG.WaterMovement.Unavailable"));
    const carryingBudget = carryingMovementBudget(this, selectedMode?.mode ?? "land", game.combat);
    if (carryingBudget?.remaining === 0) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Group.MovementLimit"));
    const rate=bog ? this.quagmireMovement.land.metersPerTwo : selectedMode?.metersPerTwo ?? 1;
    const paidMeters = roundEffectValue(Math.min(terrainBudget?.remaining ?? Infinity, carryingBudget?.remaining ?? Infinity, spending.total / 2 * rate));
    const travel = {};
    if (terrainBudget) travel[bog ? "quagmireTravel" : "waterMovementTravel"] = terrainBudget;
    if (carryingBudget) travel.carryingTravel = carryingBudget;
    const movementUpdates = Object.fromEntries(Object.entries(travel).map(([flag, budget]) => [
      "flags.trudvang-chronicles." + flag,
      {combatId: budget.combatId, round: budget.round, meters: roundEffectValue(budget.spent + paidMeters)}
    ]));
    if (this.isOwner) await this.spendCombatPoints(spending.allocation, {freeScope: poolResolution.freeScope, movementUpdates});
    await postActorEvent({actor: this, kind: "movement", amount: spending.total, meters: paidMeters,
      mode: selectedMode?.label ?? game.i18n.localize("TRUDVANG.Npc.MovementModes.land")});
    ui.notifications.info(game.i18n.format("TRUDVANG.Notification.CombatMovement", {points: spending.total, meters: paidMeters}));
    return {...spending, paidMeters};
  }

  /** Pay the mounted-combat upkeep once per global round, from general-action pools. */
  async startMountedCombat() {
    if (this._mountedCombatPending || !this.isOwner || !this.isInActiveCombat || isMounted(this)) return null;
    if (!this.canPerformAction({movement: true})) return this.warnCannotAct();
    this._mountedCombatPending = true;
    try {
      const round = currentRoundExpiry();
      const cost = mountedCombatCost(this.findRuleKnowledge("riding")?.system.level);
      const pools = resolveCombatPools({actor: this, context: {action: "other"}});
      if (pools.eligibleCurrent < cost) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Combat.MountedUnavailable"));
      const choice = await combatPointDialog({actor:this, title: game.i18n.localize("TRUDVANG.Dialog.MountedCombat"),
        pools: pools.eligible, defaultAllocation: suggestCombatAllocation(pools.eligible, cost),
        showModifier: false, totalLabelKey: "TRUDVANG.Dialog.AllocatedPoints", buttonLabelKey: "TRUDVANG.Action.SpendCombat",
        ruleNotice: game.i18n.format("TRUDVANG.Combat.MountedCost", {cost})});
      if (!choice) return null;
      const current = currentRoundExpiry();
      if (!current || current.combatId !== round?.combatId || current.round !== round.round || isMounted(this)) return null;
      const latest = resolveCombatPools({actor: this, context: {action: "other"}});
      const spending = normalizeCombatAllocation(latest.eligible, choice.allocation);
      if (spending.total !== cost) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Combat.MountedUnavailable"));
      if (cost) await this.spendCombatPoints(spending.allocation, {freeScope: latest.freeScope});
      const effect = await applyMounted(this);
      return effect ? {...spending, cost, effect} : null;
    } finally {this._mountedCombatPending = false;}
  }

  /** Spend Combat Points on a manoeuvre not otherwise represented in the sheet. */
  async spendGenericCombatAction({defaultPoints = 0, title = "", roll = false} = {}) {
    if (!this.canPerformAction({movement: true, skill: roll})) return this.warnCannotAct({skill: roll});
    if (!this.isInActiveCombat) return null;
    const poolResolution = resolveCombatPools({actor: this, context: {action: "other"}});
    const modifierRows = actorStateRollModifiers(this);
    const otherModifier = this.getRollModifier({kind: "ability", movement: true, includeState: false}) - Number(this.system.armorVCPenalty || 0);
    const actionModifier = otherModifier + rollModifierTotal(modifierRows);
    const options = await combatPointDialog({actor:this,
      title: title || game.i18n.localize("TRUDVANG.Combat.OtherAction"),
      pools: poolResolution.eligible,
      defaultAllocation: suggestCombatAllocation(poolResolution.eligible, Math.min(defaultPoints, poolResolution.eligibleCurrent)),
      buttonLabelKey: roll ? "TRUDVANG.Action.Roll" : "TRUDVANG.Action.SpendCombat",
      showModifier: roll,
      modifierRows: roll ? [...this.rollEffectRows({kind: "ability", movement: true}), {labelKey: "TRUDVANG.Dialog.ArmorModifier", value: -Number(this.system.armorVCPenalty || 0)}, ...modifierRows] : [],
      targetLabels: roll ? Array.from(game.user.targets || []).map(token => token?.name || token?.actor?.name || "") : null,
      totalLabelKey: "TRUDVANG.Dialog.AllocatedPoints"
    });
    if (!options) return null;
    const spending = normalizeCombatAllocation(poolResolution.eligible, options.allocation);
    if (spending.total <= 0) return null;
    if (this.isOwner) await this.spendCombatPoints(spending.allocation, {freeScope: poolResolution.freeScope});
    if (roll) return rollUnder({blessing:options.blessing, actor: this, label: title, target: spending.total,
      modifier: actionModifier + Number(options.modifier || 0), kind: "ability",
      flavor: [game.i18n.format("TRUDVANG.Npc.SpecialActionCost", {points: spending.total}), rollModifierFlavor([...this.rollEffectRows({kind: "ability", movement: true}), ...modifierRows])].filter(Boolean).join("<br>")});
    return spending;
  }

  /** Open the usual action dialog with the book's PC allocation; mark only a
   * confirmed execution, and never mark a new phase after an old dialog closes.
   */
  async rollNpcPreparedAction(comboIndex, stepIndex) {
    if (this.type !== "npc" || !this.isOwner) return null;
    const row = this.system.attacks?.[comboIndex]?.[stepIndex];
    if (!row) return null;
    const key = `${comboIndex}:${stepIndex}`;
    this._pendingPreparedActions ??= new Set();
    if (this._pendingPreparedActions.has(key)) return null;
    const action = resolveNpcPreparedAction(this, row);
    if (!action.canUse) return ui.notifications.warn(game.i18n.format("TRUDVANG.Npc.PreparedActionUnavailable", {name: action.name}));
    const generation = this.system.combatCycle?.generation ?? 0;
    this._pendingPreparedActions.add(key);
    try {
      const options = {defaultPoints: action.points};
      const result = action.combatProcedure ? await this.rollNpcCombatProcedure(action.item)
        : action.action === "fixedAttack"
        ? await this.rollFixedAttack({name: action.name, target: action.fixedVC, item: action.item, targetTrait: action.targetTrait, successConsequence: action.successConsequence})
        : ["attack", "parry", "throwing"].includes(action.action)
        ? await this.rollWeaponAction(action.item, action.action === "parry" ? "parry" : "attack", {...options, throwing: action.throwing})
        : ["glima", "grapple"].includes(action.action)
          ? await this.rollWrestlingAction(action.action, options)
          : action.action === "movement"
            ? await this.rollCombatMovement({...options, movementMode: action.movementMode})
            : await this.spendGenericCombatAction({...options, title: action.name, roll: action.action === "special"});
      const executed = action.combatProcedure || ["attack", "parry", "throwing", "glima", "grapple", "special", "fixedAttack"].includes(action.action)
        ? Boolean(result?.roll) : Boolean(result?.allocation && Number.isFinite(result.total));
      if (executed && (this.system.combatCycle?.generation ?? 0) === generation) {
        await this.update({"system.usedPreparedActions": [...new Set([...(this.system.usedPreparedActions ?? []), key])]});
      }
      return result;
    } finally { this._pendingPreparedActions.delete(key); }
  }

  async rollNpcCombatProcedure(item) {
    if (!this.isOwner || !this.canPerformAction({movement:true})) return this.warnCannotAct();
    if (!transformationItemActive(item)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Transformation.Restricted"));
    return npcCombatProcedure(item)?.({actor:this,item});
  }

  async spendCombatPoints(allocation = {}, {freeScope = "both", movementUpdates = {}} = {}) {
    if (!this.isInActiveCombat) return this;
    const updates = {...combatPointSpendingUpdates(this.system.combatPools, allocation, {freeScope}), ...movementUpdates};
    const naturalUpdates = resolveCombatPools({actor: this}).pools.filter(pool => pool.id.startsWith("natural:") && Number(allocation[pool.id]) > 0)
      .flatMap(pool => this.items.filter(item => (weaponType(item) === "natural"||isExtraWeaponAction(item))
        && `natural:${item.system.naturalCombatPool || item.id}` === pool.id)
        .map(item => ({_id: item.id, "system.naturalCombatPointsSpent": pool.spent + Math.min(pool.current, Math.max(0, Math.trunc(Number(allocation[pool.id]))))})));
    if (Object.keys(updates).length) await this.update(updates);
    if (naturalUpdates.length) await this.updateEmbeddedDocuments("Item", naturalUpdates);
    return this;
  }

  async advanceSkill(skillKey) {
    if (this.system.experience?.creationMode) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ExitCreationFirst"));
    const current = Number(this.system.skills?.[skillKey]?.value || 1);
    if (current >= 10) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.SkillMaximum"));
    const cost = current + 1;
    const available = Number(this.system.experience?.adventureAvailable || 0);
    if (available < cost) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.NotEnoughExperience", {cost}));
    await this.update({
      [`system.skills.${skillKey}.value`]: current + 1,
      "system.experience.adventureAvailable": available - cost,
      "system.experience.adventureSpent": Number(this.system.experience.adventureSpent || 0) + cost
    });
    return this._queueAdvancement({kind: "skill", key: skillKey, from: current, to: current + 1, cost});
  }

  async advanceItem(item, levelField = "level") {
    if (this.system.experience?.creationMode) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ExitCreationFirst"));
    if (!["ability", "tablet"].includes(item.type)) return;
    const current = Number(item.system[levelField] || 0);
    if (current >= 5) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.LevelMaximum"));
    const restriction = item.system.catalogId ? this.catalogKnowledgeRestriction(item.system.catalogId) : null;
    if (restriction) return ui.notifications.warn(game.i18n.localize(restriction));
    const next = current + 1;
    const requirement = this.getRequiredSkillValue(next);
    const skillKey = this.getKnowledgeSkillKey(item);
    if (skillKey && Number(this.system.skills?.[skillKey]?.value || 1) < requirement) {
      return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.SkillRequirement", {sv: requirement}));
    }
    const cost = this.getKnowledgeLevelCost(item, next);
    const available = Number(this.system.experience?.adventureAvailable || 0);
    if (available < cost) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.NotEnoughExperience", {cost}));
    await item.update({[`system.${levelField}`]: next});
    await this.update({
      "system.experience.adventureAvailable": available - cost,
      "system.experience.adventureSpent": Number(this.system.experience.adventureSpent || 0) + cost
    });
    return this._queueAdvancement({kind: "item", itemId: item.id, field: levelField, from: current, to: next, cost});
  }

  get pendingAdvancements() {
    return this.getFlag("trudvang-chronicles", "advancementQueue") ?? [];
  }

  async _queueAdvancement(operation) {
    return this.setFlag("trudvang-chronicles", "advancementQueue", [...this.pendingAdvancements, operation]);
  }

  async confirmAdvancements() {
    if (!this.pendingAdvancements.length) return;
    await this.unsetFlag("trudvang-chronicles", "advancementQueue");
    ui.notifications.info(game.i18n.localize("TRUDVANG.Notification.AdvancementConfirmed"));
  }

  async cancelAdvancements() {
    const queue = this.pendingAdvancements;
    if (!queue.length) return;
    const actorChanges = {};
    const itemChanges = new Map();
    const createdItems = new Set();
    let refund = 0;
    for (const operation of [...queue].reverse()) {
      refund += Number(operation.cost || 0);
      if (operation.kind === "skill") actorChanges[`system.skills.${operation.key}.value`] = operation.from;
      if (operation.kind === "item" && operation.created) for (const id of operation.itemIds ?? [operation.itemId]) createdItems.add(id);
      else if (operation.kind === "item" && this.items.get(operation.itemId) && !createdItems.has(operation.itemId)) itemChanges.set(operation.itemId, {_id: operation.itemId, [`system.${operation.field || "level"}`]: operation.from});
    }
    for (const itemId of createdItems) itemChanges.delete(itemId);
    if (createdItems.size) await this.deleteEmbeddedDocuments("Item", [...createdItems]);
    if (itemChanges.size) await this.updateEmbeddedDocuments("Item", [...itemChanges.values()]);
    await this.update({
      ...actorChanges,
      "system.experience.adventureAvailable": Number(this.system.experience.adventureAvailable || 0) + refund,
      "system.experience.adventureSpent": Math.max(0, Number(this.system.experience.adventureSpent || 0) - refund)
    });
    await this.unsetFlag("trudvang-chronicles", "advancementQueue");
    ui.notifications.info(game.i18n.format("TRUDVANG.Notification.AdvancementCancelled", {cost: refund}));
  }

  async toggleCreationMode() {
    if (this.pendingAdvancements.length) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ResolveAdvancementsFirst"));
    const entering = !this.system.experience?.creationMode;
    if (!entering) {
      if (this.holyTabletCapacity.exceeded) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.HolyTabletLimit", this.holyTabletCapacity));
      if (!this.system.details?.culture || !TRUDVANG.cultures[this.system.details.culture]) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.CultureRequired"));
      if (!TRUDVANG.archetypes[this.system.details?.archetype]) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ArchetypeRequired"));
      if (this.system.details?.religion && !this.allowedReligionIds.includes(this.system.details.religion)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ReligionIncompatible"));
      const chosenReligions = Object.entries(TRUDVANG.religions).filter(([, religion]) => Number(this.findKnowledgeItem(religion.specialty)?.system.level || 0) > 0);
      if (chosenReligions.length > 1) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.ReligionExclusive"));
      const chosenVitners = Object.keys(TRUDVANG.vitnerTypes).filter(id => Number(this.findKnowledgeItem(id)?.system.level || 0) > 0);
      if (chosenVitners.length > 1) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.VitnerExclusive"));
      for (const item of this.items.filter(candidate => ["ability", "tablet"].includes(candidate.type))) {
        const highestLevel = Math.max(Number(item.system.level || 0), Number(item.system.offHandLevel || 0));
        if (highestLevel <= 0) continue;
        const skillKey = this.getKnowledgeSkillKey(item);
        const paidLevel = Math.max(0, highestLevel - Number(item.system.freeLevels || 0));
        const requirement = paidLevel ? this.getRequiredSkillValue(highestLevel) : 0;
        if (skillKey && Number(this.system.skills?.[skillKey]?.value || 1) < requirement) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.KnowledgeRequirement", {item: item.name, skill: game.i18n.localize(TRUDVANG.skills[skillKey] || skillKey), sv: requirement}));
        if (item.type === "ability" && item.system.kind === "specialty" && !this.findParentDiscipline(item)) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.MissingParentDiscipline", {item: item.name}));
      }
      const remaining = this.creationBudget - this.calculateBuildCost();
      if (remaining < 0) return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.CreationBudgetExceeded", {cost: Math.abs(remaining)}));
    }
    const changes = {"system.experience.creationMode": entering};
    if (!entering) {
      const cost = this.calculateBuildCost();
      const creationTotal = Number(this.system.experience.creationTotal || 0);
      const oldSpent = Number(this.system.experience.adventureSpent || 0);
      const spent = Math.max(0, cost - creationTotal);
      changes["system.experience.creationSpent"] = Math.min(cost, creationTotal);
      changes["system.experience.adventureSpent"] = spent;
      changes["system.experience.adventureAvailable"] = Number(this.system.experience.adventureAvailable || 0) + oldSpent - spent;
    }
    await this.update(changes);
    if (entering) await this.syncCreationDefaults();
    ui.notifications.info(game.i18n.localize(entering ? "TRUDVANG.Notification.CreationModeEnabled" : "TRUDVANG.Notification.CreationModeDisabled"));
  }

  async createTrudvangEffect(data, options = {}) {
    const run = () => this._createTrudvangEffectNow(data, options);
    const previous = effectApplicationJobs.get(this) ?? Promise.resolve();
    const job = previous.then(run, run).finally(() => {
      if (effectApplicationJobs.get(this) === job) effectApplicationJobs.delete(this);
    });
    effectApplicationJobs.set(this, job);
    return job;
  }

  async _createTrudvangEffectNow(data, options = {}) {
    if (!this.canUserModify(game.user, "update")) {
      return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.EffectPermission"));
    }
    const restriction=nidBlessingRestriction(this,data);
    if(restriction){ui.notifications.warn(game.i18n.localize(restriction));return null;}
    const prepared = foundry.utils.deepClone(effectSource(data));
    prepared.type = "effect";
    prepared.system ??= {};
    const stackId = effectStackId(prepared);
    if (stackId) prepared.system.stackId = stackId;
    const stacking = prepared.system.stacking || (isGradedEffect(prepared) ? "stack" : "refresh");
    const existing = stackId ? this.effects.find(effect => ["effect", "base"].includes(effect.type)
      && !effect.duration?.expired && effectStackId(effect) === stackId) : null;
    if (existing && stacking === "stack") {
      await existing.update({"system.degree": effectDegree(existing) + effectDegree(prepared), "system.stacking": "stack", disabled: false});
      return existing;
    }
    if (existing && stacking !== "stack") {
      if (stacking === "highest" && Number(existing.system.potency || 0) > Number(prepared.system.potency || 0)) {
        const start = foundry.documents.ActiveEffect.implementation.getEffectStart();
        await existing.update({start, duration: {...existing._source.duration, expired: false}});
        return existing;
      }
      // Update replacements atomically as well: deleting then recreating would
      // expire a maximum-HP grant and heal it again during the same refresh.
      if (["refresh","replace"].includes(stacking)) {
        const update = foundry.utils.deepClone(prepared);
        if (update.flags?.["trudvang-chronicles"]?.consumablePolicy) update.flags["trudvang-chronicles"].consumablePolicy = foundry.data.operators.ForcedReplacement.create(update.flags["trudvang-chronicles"].consumablePolicy);
        delete update._id;
        update.disabled ??= false;
        update.start = prepared.flags?.['trudvang-chronicles']?.transformation?.ruleTestContext?.weaponHit
          ? prepared.start : foundry.documents.ActiveEffect.implementation.getEffectStart();
        update.duration = {...(update.duration || existing._source.duration), expired: false};
        await existing.update(update);
        return existing;
      }
      await existing.delete();
    }
    const [created] = await this.createEmbeddedDocuments("ActiveEffect", [prepared], options);
    return created;
  }

  async createBlankEffect() {
    const effect = await this.createTrudvangEffect({
      name: game.i18n.localize("TRUDVANG.New.Effect"),
      img: "icons/svg/aura.svg",
      system: {stackId: `authored-${foundry.utils.randomID()}`, stacking: "refresh", changes: []}
    });
    effect?.sheet.render({force: true});
    return effect;
  }

  async rollItem(item) {
    if (!transformationItemActive(item)) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Transformation.Restricted"));
    if (isConsumable(item)) return consumeInventoryItem(item, this);
    if (item.type === "creatureAbility") return useCreatureAbility(item);
    if (item.type === "weapon" || item.type === "shield") return this.rollWeaponAttack(item);
    if (item.type === "spell" || item.type === "divineFeat") return this.rollSpell(item);
    if (item.type === "ability") {
      if (item.system.kind === "feat" && !item.system.parentSkill && !Number(item.system.rollBonus || 0)) return useCreatureAbility(item);
      return this.rollAbility(item);
    }
    return item.toChat();
  }

  async rollDamage(item, context = {}) {
    return rollDamage({actor: this, item, context});
  }
}
