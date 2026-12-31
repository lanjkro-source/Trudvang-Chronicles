import {npcCombatProcedure,npcCombatProcedureId} from "../npc-combat-procedures.mjs";
import {timedDivinityPoints} from "../rules/timed-divinity.mjs";
import {weaponUseLocked} from '../rules/transformation-profile.mjs';
import {sacredAffinity,sacredObjectViews,createSacredObjectDialog,removeSacredObject} from '../sacred-objects.mjs';
import {bindNoajRelic,relicTabletView} from '../noaj-relics.mjs';
import {damageIcons} from "../damage-icons.mjs";
import {conditionalProtectionProfiles} from "../rules/conditional-protection.mjs";
import {damageQualification} from "../rules/damage-qualifications.mjs";
import {isThrowingWeapon,weaponType} from "../rules/combat-pool-resolver.mjs";
import {setTemporaryHealth} from "../rules/transformation-profile.mjs";
import {effectSource} from "../rules/effect-source.mjs";
import {isCustomSpecialty} from "../rules/custom-specialties.mjs";
import { TRUDVANG } from "../config.mjs";
import {mountedCombatCost, isMounted} from "../rules/mounted-combat.mjs";
import { escapeHtml, localizeConfig,renderTemplate } from "../helpers.mjs";
import { TABLET_BY_ID, sortTabletPowers, tabletName, tabletSummary } from "../tablet-catalog.mjs";
import { EFFECT_ITEM_TYPES, effectTooltipSummary } from "../effects.mjs";
import { prepareActorStatInspection, prepareEquipmentInspection, showInspectionDialog } from "../equipment-inspection.mjs";
import { resolveArmorProfile, resolveCombatActionModifier, resolveDamage, resolveEquipment } from "../rules/equipment-resolver.mjs";
import {carryingLoad, isAutomaticOverload} from "../rules/carrying-load.mjs";
import {bindInventoryDrag} from '../inventory-drag.mjs';
import {isConsumable} from "../consumables.mjs";
import {isInventoryTransferItem,requestInventoryTransfer} from '../inventory-transfer.mjs';
import {isCarriedTransferredEffect} from "../effects-summary.mjs";
import {isPermanentMark} from "../rules/effect-stacking.mjs";
import { combatPoolsAreFull, resolveCombatPools, weaponUsesSeparateHands } from "../rules/combat-pool-resolver.mjs";
import { formatFearFactor, parseFearFactor, resolveFearStatus } from "../rules/fear-resolver.mjs";
import {activeSpellInstances} from "../rules/active-spell-resolver.mjs";
import {clampPickerLevel, ignoresWoundPenalties, matchesPickerFilter, npcBookSkillRows, npcHealthRange, npcKnowledgeAddGate, npcMovementRows, npcSkillTrees, npcTraitEdit, disciplinePickerOptions, unlearnedSpecialtyOptions} from "../rules/npc-summary.mjs";
import {deterministicId} from "../skill-pack-data.mjs";
import {creatureAbilityItemData} from "../bestiary-pack-data.mjs";
import {creatureAbilityDetails, isCreatureAbility} from "../creature-ability.mjs";
import {powerIconClassForItem} from "../power-icons.mjs";
import {CREATURE_ABILITY_REFERENCES} from "../creature-ability-data.mjs";
import {isNpcEquipment} from "../npc-inventory.mjs";
import {npcPreparedActionRows} from "../rules/npc-prepared-actions.mjs";
import {npcCombatCycleDisplay} from "../rules/npc-combat-cycle.mjs";
import {magicCapacities} from "../rules/magic-capacity.mjs";
import {manageActorPortraits, showActorPortraitDialog} from "../portrait.mjs";
import {bindSheetListMenus} from "../chat-sharing.mjs";
import {effectContributions, effectContributionText} from "../rules/effect-contributions.mjs";
import {effectStatus} from "../rules/effect-status.mjs";
import {sensoryText} from "../rules/senses.mjs";
import {bodyHealthUpdate} from "../rules/body-health.mjs";
import {storedVitnerForCurrent} from "../rules/fatal-magic.mjs";
import {customTabletChild} from "../rules/custom-tablet.mjs";
import {itemEffectRemainingSeconds} from "../rules/effect-duration.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;
const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
const signed = value => Number(value) > 0 ? `+${Number(value)}` : `${Number(value)}`;
const normalized = value => String(value || "").trim().toLocaleLowerCase();
const openEffectSheets = new Set();

export function actorEffectDurationLabel(effect,{time=Number(game.time?.worldTime),combat=game.combat}={}) {
  const duration=effect._source?.duration ?? effect.duration;
  if(effect.flags?.["trudvang-chronicles"]?.transformation?.resolved && duration?.units==="rounds" && Number(duration.value)>0) {
    const remaining=itemEffectRemainingSeconds(effect,{time,combat});
    if(remaining!==null)return `${Math.ceil(remaining/5)} ${game.i18n.localize("EFFECT.DURATION.UNITS.rounds")}`;
  }
  return effect.duration?.label || game.i18n.localize("TRUDVANG.Effect.Permanent");
}

export function registerActorEffectDurationHooks() {
  Hooks.on("updateWorldTime",()=>{for(const sheet of openEffectSheets)sheet.refreshEffectDurations();});
  for(const hook of ["combatTurnChange","updateCombat"])Hooks.on(hook,combat=>{for(const sheet of openEffectSheets)sheet.refreshEffectDurations(combat);});
}

function calculationModifiers(breakdown) {
  return (breakdown.modifierRows ?? []).map(row => ` · ${row.labelKey ? game.i18n.localize(row.labelKey) : row.label} ${signed(row.value)}${row.included ? ` (${game.i18n.localize("TRUDVANG.Dialog.IncludedModifier")})` : ""}`).join("");
}

function percent(value, max) {
  const maximum = Math.max(1, Number(max || 1));
  return Math.max(0, Math.min(100, (Number(value || 0) / maximum) * 100));
}

function healthThresholdMarks(max) {
  const maximum = Math.max(1, Number(max || 1));
  const baseRange = Math.floor(maximum / 4);
  const remainder = maximum % 4;
  const thresholds = Array.from({length: 4}, (_, index) => baseRange + (index < remainder ? 1 : 0))
    .reduce((ranges, range) => [...ranges, range + (ranges.at(-1) || 0)], []);
  return [...new Set(thresholds.slice(0, -1).map(threshold => Math.round(((maximum - threshold) / maximum) * 1000) / 10))];
}

export class TrudvangActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["trudvang", "sheet", "actor"],
    position: {width: 760, height: 720},
    window: {resizable: true},
    form: {
      handler: TrudvangActorSheet.#onSubmit,
      submitOnChange: true,
      closeOnSubmit: false
    },
    dragDrop: [{dragSelector: ".item-list .item", dropSelector: null}],
    actions: {
      "manage-portraits": TrudvangActorSheet.#onAction,
      "share-portrait": TrudvangActorSheet.#onAction,
      "roll-skill": TrudvangActorSheet.#onAction,
      "show-skill-detail": TrudvangActorSheet.#onAction,
      "show-npc-book-skill": TrudvangActorSheet.#onAction,
      "roll-npc-book-skill": TrudvangActorSheet.#onAction,
      "capacity-edit": TrudvangActorSheet.#onAction,
      "roll-trait": TrudvangActorSheet.#onAction,
      "advance-skill": TrudvangActorSheet.#onAction,
      "adjust-trait": TrudvangActorSheet.#onAction,
      "adjust-skill": TrudvangActorSheet.#onAction,
      "adjust-item-level": TrudvangActorSheet.#onAction,
      "adjust-catalog-knowledge": TrudvangActorSheet.#onAction,
      "roll-catalog": TrudvangActorSheet.#onAction,
      "show-catalog-detail": TrudvangActorSheet.#onAction,
      "toggle-creation-mode": TrudvangActorSheet.#onAction,
      "confirm-advancement": TrudvangActorSheet.#onAction,
      "cancel-advancement": TrudvangActorSheet.#onAction,
      "roll-initiative": TrudvangActorSheet.#onAction,
      "roll-concentration": TrudvangActorSheet.#onAction,
      "rest-for-night": TrudvangActorSheet.#onAction,
      "sacred-create": TrudvangActorSheet.#onAction,
      "sacred-remove": TrudvangActorSheet.#onAction,
      "calm-fear": TrudvangActorSheet.#onAction,
      "roll-survival-rounds": TrudvangActorSheet.#onAction,
      "roll-fear-factor": TrudvangActorSheet.#onAction,
      "roll-npc-health": TrudvangActorSheet.#onAction,
      "reset-combat": TrudvangActorSheet.#onAction,
      "npc-prepared-action": TrudvangActorSheet.#onAction,
      "restore-vitner": TrudvangActorSheet.#onAction,
      "reset-traits": TrudvangActorSheet.#onAction,
      "movement-action": TrudvangActorSheet.#onAction,
      "item-roll": TrudvangActorSheet.#onAction,
      "item-parry": TrudvangActorSheet.#onAction,
      "item-passive-protection": TrudvangActorSheet.#onAction,
      "item-damage": TrudvangActorSheet.#onAction,
      "item-advance": TrudvangActorSheet.#onAction,
      "item-edit": TrudvangActorSheet.#onAction,
      "end-active-spell": TrudvangActorSheet.#onAction,
      "item-delete": TrudvangActorSheet.#onAction,
      "item-equip": TrudvangActorSheet.#onAction,
      "bind-noaj-relic": TrudvangActorSheet.#onAction,
      "item-ready": TrudvangActorSheet.#onAction,
      "natural-attack": TrudvangActorSheet.#onAction,
      "natural-parry": TrudvangActorSheet.#onAction,
      "natural-damage": TrudvangActorSheet.#onAction,
      "dodge-action": TrudvangActorSheet.#onAction,
      "wrestling-action": TrudvangActorSheet.#onAction,
      "generic-combat-action": TrudvangActorSheet.#onAction,
      "mounted-combat-action": TrudvangActorSheet.#onAction,
      "item-create": TrudvangActorSheet.#onAction,
      "add-tablet": TrudvangActorSheet.#onAction,
      "add-npc-knowledge": TrudvangActorSheet.#onAction,
      "add-npc-capacity": TrudvangActorSheet.#onAction,
      "capacity-delete": TrudvangActorSheet.#onAction,
      "toggle-tree": TrudvangActorSheet.#onAction,
      "toggle-zero-knowledge": TrudvangActorSheet.#onAction,
      "toggle-inactive-magic": TrudvangActorSheet.#onAction,
      "expand-tree": TrudvangActorSheet.#onAction,
      "collapse-tree": TrudvangActorSheet.#onAction,
      "effect-add": TrudvangActorSheet.#onAction,
      "effect-edit": TrudvangActorSheet.#onAction,
      "effect-toggle": TrudvangActorSheet.#onAction,
      "effect-delete": TrudvangActorSheet.#onAction,
      "toggle-npc-edit-mode": TrudvangActorSheet.#onAction,
      "inspect-item": TrudvangActorSheet.#onAction,
      "inspect-global-stat": TrudvangActorSheet.#onAction
    }
  };

  _getHeaderControls() {
    return [...super._getHeaderControls(),
      {action: "manage-portraits", icon: "fas fa-images", label: "TRUDVANG.Portrait.ManageMenu", visible: () => this.isEditable,
        onClick: () => manageActorPortraits(this.actor)},
      {action: "share-portrait", icon: "fas fa-image", label: "TRUDVANG.Portrait.ShareMenu",
        onClick: () => showActorPortraitDialog(this.actor)}
    ];
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.actor = this.actor;
    context.isToken = this.actor.isToken;
    context.system = this.actor.system;
    context.effectHints = Object.fromEntries(Object.entries(this.actor.system.modifiers ?? {}).filter(([key]) => key !== "rolls")
      .map(([key, total]) => [key, effectContributionText(effectContributions(this.actor, `system.modifiers.${key}`, {total}))]));
    const traitHint = (key, factor = 1) => effectContributionText(this.actor.traitEffectRows(key).map(row => ({...row, value: factor * row.value})));
    const skillHint = key => effectContributionText(this.actor.skillEffectRows(key));
    const addHint = (key, ...hints) => context.effectHints[key] = [context.effectHints[key], ...hints].filter(Boolean).join(" · ");
    addHint("bodyMax", traitHint("strength"), traitHint("constitution"));
    addHint("combatMax", skillHint("fighting"));
    addHint("vitnerMax", skillHint("vitnerCraft"));
    const fatalVitner = this.actor.fatalVitnerState;
    if (fatalVitner?.depleted) addHint("vitnerMax", game.i18n.localize("TRUDVANG.FatalMagic.NoRecovery"));
    else if (fatalVitner?.withheld) addHint("vitnerMax", game.i18n.format("TRUDVANG.FatalMagic.Loss", {points: fatalVitner.withheld}));
    addHint("divinityMax", skillHint("faith"));
    addHint("fearFactor", traitHint("psyche", -1));
    if (this.actor.type === "character") addHint("movement", traitHint("dexterity"), context.effectHints.overloadMovement);
    context.resourceEffectHints = Object.fromEntries(["body", "combat", "vitner", "divinity", "raud", "fear"].map(key =>
      [key, [context.effectHints[`${key}Value`], context.effectHints[`${key}Max`]].filter(Boolean).join(" · ")]));

    context.editable = this.isEditable && this.actor.isOwner;
    context.owner = this.actor.isOwner;
    context.npcTags = Array.from(this.actor.system.tags ?? []).join(", ");
    context.isGM = game.user.isGM;
    context.effectiveFearFactor = parseFearFactor(this.actor.transformationProfile?.fearFactor ?? this.actor.system.details?.fearFactor);
    context.fearFactor = context.effectiveFearFactor;
    const baseFearFactor=parseFearFactor(this.actor._source.system.details?.fearFactor);
    context.baseFearFactorNotation=baseFearFactor.valid?formatFearFactor(baseFearFactor):"—";
    context.fearFactorModified=context.effectiveFearFactor.valid&&formatFearFactor(context.effectiveFearFactor)!==context.baseFearFactorNotation;
    context.effectiveSize=this.actor.transformationProfile?.size??this.actor.system.details?.size;
    context.baseSize=this.actor._source.system.details?.size;
    context.sizeModified=String(context.effectiveSize)!==String(context.baseSize);
    context.fearFactorNotation = context.effectiveFearFactor.valid ? formatFearFactor(context.effectiveFearFactor) : "";
    context.effectStatus = effectStatus(this.actor, {localize:key=>game.i18n.localize(key)});
    context.sensesHtml=await renderTemplate("systems/trudvang-chronicles/templates/actor/senses.hbs",{
      sensesText:sensoryText(this.actor,{localize:key=>game.i18n.localize(key)})});
    const body = this.actor.system.resources.body;
    const fear = this.actor.system.resources.fear;
    const recovery = this.actor.system.healthRecovery ?? {amount: 1, days: 1};
    const equippedArmor = this.actor.items.filter(item => item.type === "armor" && item.system.equipped);
    context.armorStatus = {
      protection: Number(this.actor.system.protection || 0),
      hasConditionalProtection: conditionalProtectionProfiles(this.actor).some(profile => [profile.melee, profile.ranged, profile.magicMelee, profile.magicRanged].some(value => value > 0)),
      naturalProtection: Number(this.actor.system.details?.naturalArmor || 0),
      hasIntegrity: equippedArmor.length > 0,
      integrityCurrent: equippedArmor.reduce((total, item) => total + Number(item.system.breach?.value || 0), 0),
      integrityMax: equippedArmor.reduce((total, item) => total + Number(item.system.breach?.max || 0), 0)
    };
    context.characterMovement = this.actor.transformationMovementRows ?? [];
    context.freeCombatMovement = Math.min(5, Number(this.actor.findKnowledgeItem("combatMovement")?.system.level || 0));
    context.healthStatus = {
      current: Number(body.current || 0),
      meterValue: Math.max(0, Math.min(Number(body.max || 0), Number(body.current || 0))),
      max: Number(body.max || 0),
      percent: percent(body.current, body.max),
      marks: healthThresholdMarks(body.max),
      recovery: game.i18n.format(recovery.days === 1 ? "TRUDVANG.Status.RecoveryDaily" : "TRUDVANG.Status.RecoveryEveryDays", recovery)
        + (recovery.bonusDaily ? ` + ${game.i18n.format("TRUDVANG.Status.RecoveryDaily", {amount: recovery.bonusDaily})}` : ""),
      level: this.actor.system.damage.level,
      consequence: game.i18n.localize(`TRUDVANG.Status.DamageConsequence.${this.actor.system.damage.level}`),
      ignoresWounds: ignoresWoundPenalties(this.actor),
      survivalRounds: Number(this.actor.system.survivalRounds ?? -1),
      survivalStarted: Number(this.actor.system.survivalRounds ?? -1) >= 0,
      survivalExpired: Number(body.current || 0) <= 0 && Number(this.actor.system.survivalRounds ?? -1) === 0
    };
    const fearStatus = resolveFearStatus({fear: fear.current, insane: this.actor.system.fearInsane});
    context.fearStatus = {
      current: Number(fear.current || 0),
      max: Number(fear.max || 0),
      meterValue: Math.min(Number(fear.max || 0),Number(fear.current || 0)),
      percent: percent(fear.current, fear.max),
      ...fearStatus,
      state: game.i18n.localize(`TRUDVANG.Status.FearState.${fearStatus.level}`),
      consequence: game.i18n.localize(fearStatus.penalty < 0 && (this.actor.transformationProfile?.ignoreFear || this.actor.transformationProfile?.ignoreFearPenalty || (!fearStatus.insane && Number(fear.current || 0) <= 10 * Number(this.actor.transformationProfile?.ignoreFearThrough || 0)))
        ? "TRUDVANG.Effect.Profile.ignoreFearPenalty" : `TRUDVANG.Status.FearConsequence.${fearStatus.level}`)
    };
    if (this.actor.type === "character" || this.actor.system.tags?.some(tag => tag.trim().toLowerCase() === "troll")) {
      context.fearStatusHtml = await renderTemplate("systems/trudvang-chronicles/templates/actor/fear-status.hbs",{
        fearStatus:context.fearStatus, effectStatus:context.effectStatus, effectHints:context.effectHints,
        resourceEffectHints:context.resourceEffectHints, system:context.system,
        canCalmFear:context.editable && context.fearStatus.current > 0,
        editableNpc:context.editable && this.actor.type === "npc",
        showFearFactorRoll:this.actor.type === "character" && context.effectiveFearFactor.valid,
        fearFactorNotation:context.fearFactorNotation
      });
    }
    context.creationMode = Boolean(this.actor.system.experience?.creationMode);
    context.pendingAdvancements = this.actor.pendingAdvancements ?? [];
    context.pendingAdventureCost = context.pendingAdvancements.reduce((sum, operation) => sum + Number(operation.cost || 0), 0);
    context.config = {
      skills: localizeConfig(TRUDVANG.skills),
      traits: localizeConfig(TRUDVANG.traits),
      races: localizeConfig(TRUDVANG.races),
      cultures: localizeConfig(TRUDVANG.cultures),
      nativeLanguages: localizeConfig(TRUDVANG.nativeLanguages),
      archetypes: localizeConfig(TRUDVANG.archetypes),
      traitChoices: TRUDVANG.traitChoices,
      itemTypes: TRUDVANG.itemTypes
    };
    context.config.races = Object.fromEntries(Object.entries(TRUDVANG.races).map(([id, race]) => {
      const name = game.i18n.localize(race.label);
      return [id, context.creationMode ? `${name} (${race.body}/${race.movement})` : name];
    }));
    const raceId = this.actor.system.details?.race || "human";
    const allowedCultureIds = TRUDVANG.raceCultures[raceId] ?? Object.keys(TRUDVANG.cultures);
    context.config.cultures = localizeConfig(Object.fromEntries(allowedCultureIds.map(id => [id, TRUDVANG.cultures[id]]).filter(entry => entry[1])));
    const cultureId = this.actor.system.details?.culture || allowedCultureIds[0];
    const allowedLanguageIds = TRUDVANG.cultureLanguages[cultureId] ?? Object.keys(TRUDVANG.nativeLanguages);
    context.config.nativeLanguages = localizeConfig(Object.fromEntries(allowedLanguageIds.map(id => [id, TRUDVANG.nativeLanguages[id]])));
    context.config.religions = Object.fromEntries(this.actor.allowedReligionIds.map(id => [id, game.i18n.localize(TRUDVANG.religions[id].label)]));
    context.isInCombat = this.actor.isInActiveCombat;
    context.mountedCombatCostLabel = game.i18n.format("TRUDVANG.Combat.MountedCost", {cost: mountedCombatCost(this.actor.findRuleKnowledge("riding")?.system.level)});
    context.canStartMountedCombat = context.isInCombat && !isMounted(this.actor);
    context.canDodge = context.isInCombat && combatPoolsAreFull(this.actor);
    const poolContext = {ignoreSpent: !context.isInCombat};
    const weaponFree = resolveCombatPools({actor: this.actor, item: {type: "weapon", system: {combatSpecialty: "oneHandedLightWeapons", hand: "weapon"}}, context: {...poolContext, action: "attack"}}).pools.find(pool => pool.id === "free");
    const offHandFree = resolveCombatPools({actor: this.actor, item: {type: "shield", system: {}}, context: {...poolContext, action: "parry"}}).pools.find(pool => pool.id === "free");
    context.combatPools = resolveCombatPools({actor: this.actor, context: poolContext}).active.map(pool => {
      const sourceTitle = pool.source.kind === "natural"
        ? game.i18n.format("TRUDVANG.Npc.NaturalPoolSource", {source: pool.source.name, max: pool.max})
        : pool.source.name
        ? game.i18n.format("TRUDVANG.Calculation.CombatPoolSource", {source: pool.source.name, level: pool.source.level, max: pool.max})
        : game.i18n.format("TRUDVANG.Calculation.FreeCombatPoolSource", {
          skill: pool.source.level,
          experience: pool.source.battleExperience,
          modifier: Number(pool.source.modifier) > 0 ? `+${pool.source.modifier}` : pool.source.modifier,
          max: pool.max
        });
      const hint = pool.hintKey ? game.i18n.localize(pool.hintKey) : "";
      const isFree = pool.id === "free";
      const percent = current => pool.max > 0 ? `${Math.max(0, Math.min(100, (Number(current) / pool.max) * 100))}%` : "0%";
      return {
        ...pool,
        label: pool.label || game.i18n.localize(pool.labelKey),
        weaponCurrent: isFree ? weaponFree.current : null,
        offHandCurrent: isFree ? offHandFree.current : null,
        weaponPercent: isFree ? percent(weaponFree.current) : null,
        offHandPercent: isFree ? percent(offHandFree.current) : null,
        percent: percent(pool.current),
        sourceTitle: [sourceTitle, hint].filter(Boolean).join("\n")
      };
    });
    context.freeCombatPool = context.combatPools.find(pool => pool.id === "free");
    context.combatMovementHint = game.i18n.format("TRUDVANG.Combat.MovementHint", {
      free: Number(this.actor.findKnowledgeItem("combatMovement")?.system.level || 0),
      modes: context.characterMovement.map(row => `${row.label} : ${row.distance} / ${row.max}`).join(" | ")
    });
    context.vitnerProfile = this.actor.selectedVitnerType;
    if (context.vitnerProfile) context.vitnerProfile.fatalRange = context.vitnerProfile.fatalThreshold === 10 ? "10" : `${context.vitnerProfile.fatalThreshold}-10`;
    context.religionProfile = this.actor.selectedReligion;
    context.religionEditable = context.creationMode && !Object.values(TRUDVANG.religions).some(religion => Number(this.actor.findKnowledgeItem(religion.specialty)?.system.level || 0) > 0);
    context.effects = Array.from(this.actor.allApplicableEffects()).filter(effect => !isCreatureAbility(effect)).map(effect => ({
      uuid: effect.uuid,
      name: effect.name,
      img: effect.img,
      source: effect.sourceName,
      duration: actorEffectDurationLabel(effect),
      summary: effectTooltipSummary(effect),
      active: effect.active,
      disabled: effect.disabled,
      suppressed: effect.isSuppressed,
      transferred: effect.parent?.documentName === "Item",
      canEdit: effect.canUserModify(game.user, "update"),
      // A permanent mark cannot be disabled, so it offers no toggle either.
      canToggle: !isPermanentMark(effect) && !isAutomaticOverload(effect),
      canDelete: effect.canUserModify(game.user, "delete") && !isCarriedTransferredEffect(effect) && !isPermanentMark(effect) && !isAutomaticOverload(effect)
    }));
    context.itemsByGroup = {};
    for (const [group, types] of Object.entries(TRUDVANG.actorItemGroups)) {
      context.itemsByGroup[group] = this.actor.items.filter(item => types.includes(item.type)).sort((a, b) => a.name.localeCompare(b.name));
    }
    context.npcEquipment = {
      weapons: context.itemsByGroup.weapons.filter(isNpcEquipment),
      protection: context.itemsByGroup.protection,
      equipment: context.itemsByGroup.equipment
    };
    for (const item of [...(context.itemsByGroup.weapons ?? []), ...(context.itemsByGroup.protection ?? []), ...(context.itemsByGroup.equipment ?? [])]) {
      item._hoverTitle = this._getItemHoverTitle(item);
      item._consumable = isConsumable(item);
      item._damageText = this._getItemDamageText(item);
      item._damageQualification = ["weapon","shield"].includes(item.type) ? damageQualification({item,
        usage:npcCombatProcedureId(item) ? "" : isThrowingWeapon(item)||["crossbow","bowsSlings"].includes(weaponType(item))?"ranged":"melee"}) : null;
      item._damageQualificationHTML = damageIcons(item._damageQualification);
      item._compactDetail = this._getItemCompactDetail(item);
      item._inspection = prepareEquipmentInspection(item, this.actor);
      item._shortTitle = item._inspection?.shortTitle || item._compactDetail;
      item._inspectionModified = Boolean(item._inspection?.modified);
    }
    context.combatItems = [...(context.itemsByGroup.weapons ?? []), ...(context.itemsByGroup.protection ?? []).filter(item => item.type === "shield")]
      .map(item => {
        const weaponActions = this.actor.getWeaponActionState(item);
        if (npcCombatProcedureId(item)) return {item,combatProcedure:true,canUseAction:Boolean(npcCombatProcedure(item))};
        return {item, isShield: item.type === "shield", readied: Boolean(item.system.equipped), hoverTitle: item._hoverTitle, damageText: item._damageText, weaponActions, canUseAction: weaponActions.current > 0 && (item.system.isUnarmed||!weaponUseLocked(this.actor)), depleted: weaponActions.current <= 0 || (!item.system.isUnarmed&&weaponUseLocked(this.actor))};
      });
    context.naturalWeapon = this.actor.humanoidNaturalWeapon;
    const unarmedActions = this.actor.getWeaponActionState(this.actor.humanoidNaturalWeapon);
    context.unarmedActionDetail = `${game.i18n.lang === "en" ? "WA" : "AA"}:${unarmedActions.current}/${unarmedActions.max} · ${context.naturalWeapon.system.damage}${context.naturalWeapon.system.openRoll?` (${game.i18n.localize("TRUDVANG.Field.OpenRoll")} ${context.naturalWeapon.system.openRoll})`:""}`;
    context.npcCombatItems = context.combatItems.filter(row => isNpcEquipment(row.item));
    context.npcNaturalWeapons = context.combatItems.filter(row => row.item.type === "weapon" && !isNpcEquipment(row.item));
    const npcAttackNames = new Set((this.actor.system.attacks ?? []).flat().map(row => String(row.attack || "")
      .normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase().trim()));
    const hasGripFeat = Array.from(this.actor.items ?? []).some(item => item.type === "creatureAbility"
      && item.system.catalogId === CREATURE_ABILITY_REFERENCES.Saisie.id)
      // TEMPORARY WORLD MIGRATION — recognize the historical ActiveEffect capacity.
      || Array.from(this.actor.effects ?? []).some(effect => !effect.disabled
        && String(effect.flags?.["trudvang-chronicles"]?.feat ?? effect.name ?? "")
          .normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase().trim() === "saisie");
    const knowsWrestling = Number(this.actor.findKnowledgeItem("wrestling")?.system.level || 0) > 0
      || (this.actor.system.skillTree ?? []).some(row => row.catalogId === "wrestling" && Number(row.value) > 0);
    context.npcWrestling = {
      grapple: knowsWrestling || hasGripFeat || npcAttackNames.has("lutte") || npcAttackNames.has("saisie"),
      glima: knowsWrestling || npcAttackNames.has("lutte") || npcAttackNames.has("glima")
    };
    context.enriched = {
      notes: await TextEditorImpl.enrichHTML(this.actor.system.notes || "", {async: true, secrets: this.actor.isOwner}),
      appearance: await TextEditorImpl.enrichHTML(this.actor.system.appearance || "", {async: true, secrets: this.actor.isOwner}),
      history: await TextEditorImpl.enrichHTML(this.actor.system.history || "", {async: true, secrets: this.actor.isOwner}),
      description: await TextEditorImpl.enrichHTML(this.actor.system.description || "", {async: true, secrets: this.actor.isOwner})
    };
    if (this.actor.type === "character") {
      const load = carryingLoad(this.actor);
      const format = new Intl.NumberFormat(game.i18n.lang, {maximumFractionDigits: 3});
      context.totalWeight = format.format(load.weight);
      context.carryingLimit = format.format(load.limit);
      context.overloaded = load.degree > 0;
      context.carryingHint = game.i18n.localize("TRUDVANG.Group.CarryingHint");
      if (context.overloaded) context.carryingHint += " " + game.i18n.format("TRUDVANG.Group.CarryingExcess", {weight: format.format(load.excess), penalty: load.degree});
    }
    context.creationRemaining = this.actor.creationBudget - Number(this.actor.system.buildCost || 0);
    context.creationOverBudget = context.creationRemaining < 0;
    context.creationCosts = this.actor.calculateCreationCosts();
    context.traitRows = Object.entries(context.config.traits).map(([key, label]) => {
      const baseValue = Number((this.actor.type === "npc" ? this.actor._source.system.traits : this.actor.system.traits)?.[key] || 0);
      const value = this.actor.getTraitValue(key);
      const choices = TRUDVANG.traitChoices;
      const index = choices.indexOf(baseValue);
      const previous = choices[index - 1];
      const next = choices[index + 1];
      return {
        key, label, value, baseValue, modified: value !== baseValue,
        tooltip: [game.i18n.format(`TRUDVANG.TraitBenefit.${key}`, {value: signed(value), inverse: signed(-value)}),
          effectContributionText(effectContributions(this.actor, `system.effective.traits.${key}`, {base: baseValue, total: value}))].filter(Boolean).join(" · "),
        decreaseTitle: previous === undefined ? game.i18n.localize("TRUDVANG.Warning.TraitLimit") : game.i18n.format("TRUDVANG.Cost.Refund", {cost: (baseValue - previous) * 15}),
        increaseTitle: next === undefined ? game.i18n.localize("TRUDVANG.Warning.TraitLimit") : game.i18n.format("TRUDVANG.Cost.Increase", {cost: (next - baseValue) * 15}),
        canDecrease: previous !== undefined,
        canIncrease: next !== undefined
      };
    });
    const increaseTitle = (cost, skillKey) => {
      if (!context.creationMode || !TRUDVANG.archetypes[this.actor.system.details?.archetype]?.core.includes(skillKey)) return game.i18n.format("TRUDVANG.Cost.Increase", {cost});
      const bonus = Math.min(cost, context.creationCosts.coreBonusRemaining);
      return game.i18n.format("TRUDVANG.Cost.IncreaseCore", {cost, bonus, creation: cost - bonus});
    };
    const buildNode = (entry, skillKey, kind, parentDiscipline = "") => {
      const existing = this.actor.findKnowledgeItem(entry.id);
      const level = Number(existing?.system.level || 0);
      const generatedSummary = this._knowledgeSummary({...entry, kind, parentDiscipline});
      const descriptionText = this._abilityText(entry.id, "Description") || generatedSummary;
      const summaryText = this._abilityText(entry.id, "Summary") || generatedSummary;
      const item = existing ?? {id: "", name: game.i18n.localize(entry.label), img: "icons/svg/book.svg", type: "ability", system: {description: descriptionText, summary: summaryText, catalogId: entry.id, kind, parentSkill: skillKey, parentDiscipline, level, rollBonus: kind === "specialty" ? 2 : 1, freeLevels: 0}};
      const breakdown = this.actor.getAbilityBreakdown(item);
      const separateHands = weaponUsesSeparateHands({type: "weapon", system: {combatSpecialty: entry.id}});
      const offHandLevel = separateHands ? Number(existing?.system.offHandLevel || 0) : 0;
      const offHandBreakdown = separateHands ? this.actor.getAbilityBreakdown(item, {hand: "offHand"}) : null;
      return {
        catalogId: entry.id, item, level, breakdown, separateHands, offHandLevel, offHandBreakdown,
        summary: existing?.system.summary || summaryText,
        calculation: kind === "specialty"
          ? game.i18n.format("TRUDVANG.Calculation.Specialty", {skill: breakdown.skillLabel ?? breakdown.skill, discipline: breakdown.discipline, specialty: breakdown.specialty, total: breakdown.total, modifiers: calculationModifiers(breakdown)})
          : game.i18n.format("TRUDVANG.Calculation.Discipline", {skill: breakdown.skillLabel ?? breakdown.skill, discipline: breakdown.own, total: breakdown.total, modifiers: calculationModifiers(breakdown)}),
        refundCost: level ? this.actor.getKnowledgeLevelCost(item, level) : 0,
        nextCost: this.actor.getKnowledgeLevelCost(item, level + 1),
        decreaseTitle: game.i18n.format("TRUDVANG.Cost.Refund", {cost: level ? this.actor.getKnowledgeLevelCost(item, level) : 0}),
        increaseTitle: increaseTitle(this.actor.getKnowledgeLevelCost(item, level + 1), skillKey),
        canDecrease: level > Number(item.system.freeLevels || 0),
        canIncrease: level < 5 && this.actor.canChooseCatalogKnowledge(entry.id),
        offHandDecreaseTitle: game.i18n.format("TRUDVANG.Cost.Refund", {cost: offHandLevel ? this.actor.getKnowledgeLevelCost(item, offHandLevel) : 0}),
        offHandIncreaseTitle: increaseTitle(this.actor.getKnowledgeLevelCost(item, offHandLevel + 1), skillKey),
        offHandNextCost: this.actor.getKnowledgeLevelCost(item, offHandLevel + 1),
        offHandCanDecrease: offHandLevel > 0,
        offHandCanIncrease: offHandLevel < 5 && this.actor.canChooseCatalogKnowledge(entry.id),
        exists: Boolean(existing)
      };
    };
    context.skillTrees = Object.entries(context.config.skills).map(([key, label]) => {
      const skill = this.actor.system.skills[key];
      const baseLevel = Number(skill.value || 1);
      const level = this.actor.getSkillValue(key);
      const abilities = this.actor.items.filter(item => item.type === "ability" && item.system.parentSkill === key);
      const decorate = item => {
        const itemLevel = Number(item.system.level ?? 0);
        const breakdown = this.actor.getAbilityBreakdown(item);
        const entry = this.actor.getCatalogEntry(item.system.catalogId);
        return {
          item, level: itemLevel, breakdown,
          summary: item.system.summary || (entry ? (this._abilityText(entry.id, "Summary") || this._knowledgeSummary(entry)) : item.system.description || ""),
          calculation: item.system.kind === "specialty" ? game.i18n.format("TRUDVANG.Calculation.Specialty", {skill: breakdown.skillLabel ?? breakdown.skill, discipline: breakdown.discipline, specialty: breakdown.specialty, total: breakdown.total, modifiers: calculationModifiers(breakdown)}) : game.i18n.format("TRUDVANG.Calculation.Discipline", {skill: breakdown.skillLabel ?? breakdown.skill, discipline: breakdown.own, total: breakdown.total, modifiers: calculationModifiers(breakdown)}),
          refundCost: this.actor.getKnowledgeLevelCost(item, itemLevel),
          nextCost: this.actor.getKnowledgeLevelCost(item, itemLevel + 1),
          decreaseTitle: game.i18n.format("TRUDVANG.Cost.Refund", {cost: this.actor.getKnowledgeLevelCost(item, itemLevel)}),
          increaseTitle: increaseTitle(this.actor.getKnowledgeLevelCost(item, itemLevel + 1), key),
          canDecrease: itemLevel > Number(item.system.freeLevels || 0), canIncrease: itemLevel < 5 && this.actor.canChooseCatalogKnowledge(item.system.catalogId), exists: true
        };
      };
      const customSpecialties = abilities.filter(isCustomSpecialty).map(item => this.actor.getCatalogEntry(item.system.catalogId));
      const disciplineNodes = (TRUDVANG.knowledgeTree[key] || []).map(discipline => ({...buildNode(discipline, key, "discipline"),
        specialties: [...discipline.specialties, ...customSpecialties.filter(entry => entry.parentCatalogId === discipline.id)]
          .map(specialty => buildNode(specialty, key, "specialty", discipline.name))}));
      const catalogItemIds = new Set(disciplineNodes.flatMap(node => [node.item.id, ...node.specialties.map(child => child.item.id)]).filter(Boolean));
      // Catalog-backed items always render through their tree node, never as orphans.
      const knownCatalogIds = new Set(Object.values(TRUDVANG.knowledgeTree).flatMap(disciplines => [disciplines.map(d => d.id), ...disciplines.map(d => d.specialties.map(s => s.id))].flat()));
      return {
        key, label, skill, level, baseLevel, modified: level !== baseLevel,
        calculation: this.actor.skillValueLabel(key),
        description: game.i18n.localize(TRUDVANG.skillDescriptions[key]),
        isCore: Boolean(TRUDVANG.archetypes[this.actor.system.details?.archetype]?.core.includes(key)),
        refundCost: baseLevel,
        nextCost: baseLevel + 1,
        decreaseTitle: game.i18n.format("TRUDVANG.Cost.Refund", {cost: baseLevel}),
        increaseTitle: increaseTitle(baseLevel + 1, key),
        canDecrease: baseLevel > 1,
        canIncrease: baseLevel < 10,
        disciplines: disciplineNodes,
        unassigned: abilities.filter(item => !catalogItemIds.has(item.id) && !knownCatalogIds.has(item.system.catalogId)).map(decorate)
      };
    });
    context.timedDivinity = timedDivinityPoints(this.actor);
    const tablets = this.actor.items.filter(item => item.type === "tablet");
    // Sheet-local NPC edit mode (creation-mode style): view mode rolls only, edit
    // mode unlocks all mutating controls. Stored on the instance like _treeState —
    // never in actor data — so it survives re-renders without touching documents.
    if (this.actor.type === "npc") context.npcEditMode = Boolean(this._npcEditMode);
    if (this.actor.type === "npc") {
      context.npcPreparedActions = npcPreparedActionRows(this.actor, {format: (key, data) => game.i18n.format(key, data), localize: key => game.i18n.localize(key)});
      context.npcCombatCycle = npcCombatCycleDisplay(this.actor, game.combat);
      context.unlimitedVitner = this.actor.unlimitedVitner;
      const level = id => Number(this.actor.findRuleKnowledge(id)?.system.level || 0);
      const capacities = magicCapacities({skill: key => this.actor.getSkillValue(key), level,
        hasReligion: Boolean(this.actor.selectedReligion)});
      context.npcManualVitnerMax = capacities.vitner === null && !fatalVitner?.depleted && !fatalVitner?.withheld;
      context.npcManualDivinityMax = capacities.divinity === null;
      const hasSpells = tablets.some(item => item.system.tabletType === "vitner") || this.actor.items.some(item => item.type === "spell");
      const hasPowers = tablets.some(item => item.system.tabletType === "holy") || this.actor.items.some(item => item.type === "divineFeat");
      context.npcHasVitner = hasSpells || Boolean(this.actor.selectedVitnerType) || this.actor.unlimitedVitner || Number(this.actor.system.resources.vitner.max) > 0;
      context.npcHasDivinity = hasPowers || Boolean(this.actor.selectedReligion) || Number(this.actor.system.resources.divinity.max) > 0
        || Number(this.actor.system.resources.divinity.temporary) > 0 || context.timedDivinity > 0;
      context.needsInnateMagic = (hasSpells && !(level("vitnerShaping") > 0 && ["galding", "sejding", "vyrding"].some(id => level(id) > 0)))
        || (hasPowers && !(level("invoke") > 0 && Object.values(TRUDVANG.religions).some(religion => level(religion.specialty) > 0)));
      context.npcHealthRange = npcHealthRange(this.actor);
      context.npcMovement = npcMovementRows(this.actor.system, {localize: key => game.i18n.localize(key)});
      context.npcMovementHint = context.npcMovement.map(row => `${row.mode} : ${row.distance} / ${row.max}`).join(" | ");
      context.npcBookSkills = this._npcBookSkillRows();
      context.npcSkillTrees = npcSkillTrees(context.skillTrees).map(tree => ({...tree,
        visible: tree.visible && !context.npcBookSkills.some(row => row.kind === "skill" && row.skillKey === tree.key)
      })).filter(tree => tree.visible || tree.disciplines.length || tree.unassigned.length);
      context.npcAbilities = [...Array.from(this.actor.items ?? []), ...Array.from(this.actor.effects ?? [])].filter(isCreatureAbility).map(effect => ({
        ...creatureAbilityDetails(effect, {language: game.i18n.lang, localize: key => game.i18n.localize(key)}),
        effectUuid: effect.uuid
      }));
    }
    const powers = this.actor.items.filter(item => ["spell", "divineFeat"].includes(item.type));
    context.sacredAffinity=sacredAffinity(this.actor);
    context.thuulDivinityLocked=this.actor.selectedReligion?.id==='thuuldom'||Boolean(context.sacredAffinity);
    context.sacredObjects=sacredObjectViews(this.actor);
    context.hasActiveSpellTracker = Boolean(this.actor.activeSpellLimit > 0
      && (Number(this.actor.system.resources.vitner.max || 0) > 0 || this.actor.unlimitedVitner));
    context.activeSpellLimit = context.hasActiveSpellTracker ? Number.isFinite(this.actor.activeSpellLimit) ? this.actor.activeSpellLimit : "∞" : 0;
    context.activeSpells = context.hasActiveSpellTracker
      ? activeSpellInstances(this.actor)
        .map(({id, item, cost, duration}) => ({id: item.id, name: item.name, img: item.img, castId: id, cost, duration}))
      : [];
    context.magicTree = tablets.map(item => {
      const level = Number(item.system.level || 1);
      const tabletId = item.system.catalogId || item.getFlag("trudvang-chronicles", "catalogId");
      return {
        item,
        noajRelic:relicTabletView(this.actor,item),
        refundCost: this.actor.getKnowledgeLevelCost(item, level),
        nextCost: this.actor.getKnowledgeLevelCost(item, level + 1),
        children: sortTabletPowers(powers.filter(power => power.system.tabletId === tabletId || normalized(power.system.tablet) === normalized(item.name)), tabletId)
          .map(power => ({item: power, iconClass: powerIconClassForItem(power), displayLevel: power.system.isRune ? level : Number(power.system.level || 1), inactive: Number(power.system.level || 1) > level})),
        decreaseTitle: game.i18n.format("TRUDVANG.Cost.Refund", {cost: this.actor.getKnowledgeLevelCost(item, level)}),
        increaseTitle: game.i18n.format("TRUDVANG.Cost.Increase", {cost: this.actor.getKnowledgeLevelCost(item, level + 1)}),
        canDecrease: level > 1,
        canIncrease: level < 5
      };
    });
    const linkedPowers = new Set(context.magicTree.flatMap(node => node.children.map(child => child.item.id)));
    context.unassignedMagic = sortTabletPowers(powers.filter(item => !linkedPowers.has(item.id)))
      .map(item => ({item, iconClass: powerIconClassForItem(item)}));
    context.compatibleTabletCount = this.actor.compatibleTablets.length;
    context.holyTabletCapacity = this.actor.holyTabletCapacity;
    if (this.actor.transformationMovementRows?.length) context.npcMovement = this.actor.transformationMovementRows.map(row => ({...row,mode:row.label}));
    return context;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    openEffectSheets.add(this);
    bindSheetListMenus(this);
    const root = this.element;
    bindInventoryDrag(this);
    root.querySelectorAll('.profile-img[data-action="manage-portraits"]').forEach(image => {
      image.addEventListener("keydown", event => {
        if (!["Enter", " "].includes(event.key)) return;
        event.preventDefault();
        image.click();
      });
    });
    root.querySelectorAll("details[data-tree-key]").forEach(element => {
      element.addEventListener("toggle", () => {
        this._treeState ??= new Map();
        this._treeState.set(element.dataset.treeKey, element.open);
      });
    });
    root.querySelectorAll("input[data-item-field]").forEach(input => {
      input.addEventListener("change", async event => {
        const container = event.currentTarget.closest("[data-item-id]");
        const item = container && this.actor.items.get(container.dataset.itemId);
        const field=event.currentTarget.dataset.itemField;
        if(item?.system.noajRelic?.enabled&&field==="quantity"){
          event.currentTarget.value=item.system.quantity;
          return;
        }
        if (item) await item.update({[`system.${field}`]: Number(event.currentTarget.value) || 0});
      });
    });
    this._activateTabs(root);
    this._restoreViewState(root);
  }

  refreshEffectDurations(combat=game.combat) {
    const effects=Array.from(this.actor.allApplicableEffects?.() ?? this.actor.effects ?? []);
    for(const row of this.element?.querySelectorAll?.(".effect-row[data-effect-uuid]") ?? []) {
      const effect=effects.find(entry=>entry.uuid===row.dataset.effectUuid);
      const value=row.querySelector(".effect-duration-value");
      if(effect&&value)value.textContent=actorEffectDurationLabel(effect,{combat});
    }
  }

  async close(options) {openEffectSheets.delete(this);return super.close(options);}

  _activateTabs(root) {
    const nav = root.querySelector(".sheet-tabs");
    if (!nav) return;
    this._activeTab ??= nav.querySelector("[data-tab]")?.dataset.tab ?? "summary";
    const apply = () => {
      nav.querySelectorAll("[data-tab]").forEach(link => link.classList.toggle("active", link.dataset.tab === this._activeTab));
      root.querySelectorAll(".sheet-body > .tab[data-tab]").forEach(panel => {
        panel.classList.toggle("active", panel.dataset.tab === this._activeTab);
        panel.style.display = panel.dataset.tab === this._activeTab ? "" : "none";
      });
    };
    apply();
    nav.addEventListener("click", event => {
      const link = event.target.closest("[data-tab]");
      if (!link || !nav.contains(link)) return;
      event.preventDefault();
      this._activeTab = link.dataset.tab;
      apply();
    });
  }

  static async #onAction(event, target) {
    event.preventDefault();
    event.stopPropagation();
    const action = target.dataset.action;
    const root = target.closest("form") ?? this.element;
    const rerenderingActions = new Set([
      "adjust-trait", "adjust-skill", "adjust-item-level", "adjust-catalog-knowledge",
      "toggle-creation-mode", "toggle-npc-edit-mode", "confirm-advancement", "cancel-advancement", "item-delete",
      "item-equip", "item-ready", "item-create", "add-npc-knowledge", "add-npc-capacity", "capacity-delete",
      "show-catalog-detail", "effect-add", "effect-toggle", "effect-delete",
      "reset-traits", "npc-prepared-action", "reset-combat", "restore-vitner", "bind-noaj-relic"
    ]);
    if (rerenderingActions.has(action)) this._captureViewState(root);
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const catalogId = target.dataset.catalogId || target.closest("[data-catalog-id]")?.dataset.catalogId;
    const item = itemId ? this.actor.items.get(itemId) : null;
    const effect = target.dataset.effectUuid ? foundry.utils.fromUuidSync(target.dataset.effectUuid) : null;
    switch (action) {
      case "manage-portraits": return this.isEditable ? manageActorPortraits(this.actor) : false;
      case "share-portrait": return showActorPortraitDialog(this.actor);
      case "roll-skill": return this.actor.rollSkill(target.dataset.skill);
      case "show-skill-detail": return this._showDetail(game.i18n.localize(TRUDVANG.skills[target.dataset.skill]), game.i18n.localize(TRUDVANG.skillDescriptions[target.dataset.skill]));
      case "show-npc-book-skill": return this._openNpcBookSkill(Number(target.dataset.index));
      case "roll-npc-book-skill": return this._rollNpcBookSkill(Number(target.dataset.index));
      case "capacity-edit": {
        if (!effect || !isCreatureAbility(effect)) return null;
        const {openCreatureAbilitySheet} = await import("./creature-ability-sheet.mjs");
        return openCreatureAbilitySheet(effect);
      }
      case "roll-npc-health": return this.actor.rollNpcHealth();
      case "roll-trait": return this.actor.rollTrait(target.dataset.trait);
      case "advance-skill": return this.actor.advanceSkill(target.dataset.skill);
      case "adjust-trait": return this.actor.adjustTrait(target.dataset.trait, Number(target.dataset.direction));
      case "adjust-skill": return this.actor.adjustSkill(target.dataset.skill, Number(target.dataset.direction));
      case "adjust-item-level": return item ? this.actor.adjustItemLevel(item, Number(target.dataset.direction)) : null;
      case "adjust-catalog-knowledge": return this.actor.adjustCatalogKnowledge(catalogId, Number(target.dataset.direction), target.dataset.hand || "weapon");
      case "roll-catalog": return item && Number(item.system.level || 0) > 0 ? item.roll() : ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.KnowledgeNotLearned"));
      case "show-catalog-detail": return this._openKnowledgeSheet(catalogId);
      case "toggle-creation-mode": return this.actor.toggleCreationMode();
      // Sheet-local NPC edit mode (instance property like _treeState, never actor
      // data): view mode rolls only, edit mode unlocks every mutating control.
      case "toggle-npc-edit-mode":
        this._npcEditMode = !this._npcEditMode;
        return this.render();
      case "confirm-advancement": return this.actor.confirmAdvancements();
      case "cancel-advancement": return this.actor.cancelAdvancements();
      case "roll-initiative": return this.actor.rollInitiativeTrudvang();
      case "roll-concentration": return this.actor.rollConcentration();
      case "rest-for-night": return this.actor.restForNight();
      case "sacred-create": return createSacredObjectDialog(this.actor).catch(error=>ui.notifications.warn(error.message));
      case "sacred-remove": return item?removeSacredObject(item).catch(error=>ui.notifications.warn(error.message)):null;
      case "calm-fear": return this.actor.calmFear();
      case "roll-survival-rounds": return this.actor.rollSurvivalRounds();
      case "roll-fear-factor": return this.actor.rollFearFactor();
      case "inspect-global-stat": return showInspectionDialog(prepareActorStatInspection(this.actor, target.dataset.stat, TRUDVANG));
      case "reset-combat": return this.actor.resetCombatPoints();
      case "npc-prepared-action": return this.actor.rollNpcPreparedAction(Number(target.dataset.combo), Number(target.dataset.step));
      case "restore-vitner": return this.actor.restoreVitner();
      case "reset-traits": return this.actor.resetNpcTraits();
      case "movement-action": return this.actor.rollCombatMovement();
      case "item-roll": return item?.roll();
      case "item-parry": return item ? this.actor.rollWeaponParry(item) : null;
      case "item-passive-protection": return item ? this.actor.rollPassiveProtection(item) : null;
      case "item-damage": return this.actor.rollDamage(item);
      case "item-advance": return item ? this.actor.advanceItem(item) : null;
      case "item-edit": return item?.sheet.render({force: true});
      case "end-active-spell": return item ? this.actor.endActiveSpell(item, target.dataset.castId) : null;
      case "inspect-item": return item ? showInspectionDialog(prepareEquipmentInspection(item, this.actor)) : null;
      case "item-delete": return this._deleteItem(item);
      case "bind-noaj-relic": return item?bindNoajRelic(this.actor,item):null;
      case "item-equip": return item?.system.noajRelic?.broken
        ?ui.notifications.warn(game.i18n.localize("TRUDVANG.NoajRelic.Casting.broken"))
        :item?.update({"system.equipped": !item.system.equipped});
      case "item-ready": return item ? this.actor.toggleReadiedItem(item) : null;
      case "natural-attack": return this.actor.rollNaturalCombatAction("attack");
      case "natural-parry": return this.actor.rollNaturalCombatAction("parry");
      case "natural-damage": return this.actor.rollNaturalDamage();
      case "dodge-action": return this.actor.rollDodge();
      case "wrestling-action": return this.actor.rollWrestlingAction(target.dataset.kind || "grapple");
      case "generic-combat-action": return this.actor.spendGenericCombatAction();
      case "mounted-combat-action": return this.actor.startMountedCombat();
      case "item-create": return this._createItem(target.dataset.type, {natural: target.dataset.natural === "true"});
      case "add-tablet": return this._openTabletPicker();
      case "add-npc-knowledge": return this._openNpcKnowledgePicker();
      case "add-npc-capacity": return this._openNpcCapacityPicker();
      case "capacity-delete": return effect ? effect.delete() : null;
      case "toggle-tree": {
        const details = target.closest("details");
        if (details) details.open = !details.open;
        return;
      }
      case "toggle-zero-knowledge":
        this._showZeroKnowledge = !(this._showZeroKnowledge ?? true);
        return this._applyZeroVisibility(root);
      case "toggle-inactive-magic":
        this._showInactiveMagic = !(this._showInactiveMagic ?? true);
        return this._applyInactiveMagicVisibility(root);
      case "expand-tree": return this._setTreeExpanded(root, true);
      case "collapse-tree": return this._setTreeExpanded(root, false);
      case "effect-add": return this.actor.createBlankEffect();
      case "effect-edit": return effect?.sheet.render({force: true});
      case "effect-toggle": return effect && !isPermanentMark(effect) && !isAutomaticOverload(effect) ? effect.update({disabled: !effect.disabled}) : null;
      case "effect-delete": return effect && !isCarriedTransferredEffect(effect) && !isPermanentMark(effect) && !isAutomaticOverload(effect) ? effect.delete() : null;
      default: return null;
    }
  }

  static async #onSubmit(event, form, formData) {
    if (!this.isEditable || !this.actor.isOwner) return;
    const changes = foundry.utils.expandObject(formData.object);
    const editedPath = event.target?.name || "";
    if(this.actor.type==="npc" && editedPath==="trudvang.tags")foundry.utils.setProperty(changes,"system.tags",[...new Set(String(formData.object[editedPath]??"").split(",").map(tag=>tag.trim()).filter(Boolean))]);
    if(changes.trudvang)delete changes.trudvang.tags;
    if(editedPath==="trudvang.size")foundry.utils.setProperty(changes,"system.details.size",formData.object[editedPath]);
    if(changes.trudvang)delete changes.trudvang.size;
    if(editedPath==="trudvang.temporaryHP")await setTemporaryHealth(this.actor,formData.object[editedPath]);
    if(changes.trudvang){delete changes.trudvang.temporaryHP;if(!Object.keys(changes.trudvang).length)delete changes.trudvang;}
    if (this.actor.type === "npc") {
      if (foundry.utils.hasProperty(changes, "system.magic.castingTarget")
        && foundry.utils.getProperty(changes, "system.magic.castingTarget") === "") {
        foundry.utils.setProperty(changes, "system.magic.castingTarget", null);
      }
      for (const key of Object.keys(TRUDVANG.traits)) {
        const path = `system.traitCurrent.${key}`;
        if (!foundry.utils.hasProperty(changes, path)) continue;
        foundry.utils.setProperty(changes, path, editedPath === path
          ? npcTraitEdit(this.actor, key, foundry.utils.getProperty(changes, path))
          : this.actor._source.system.traitCurrent?.[key] ?? null);
      }
    }
    const fearDice = formData.object["trudvang.fearFactorDice"];
    const fearThreshold = formData.object["trudvang.fearFactorThreshold"];
    if (fearDice !== undefined || fearThreshold !== undefined) {
      const base=parseFearFactor(this.actor._source.system.details?.fearFactor);
      if(editedPath==="trudvang.fearFactorDice"||editedPath==="trudvang.fearFactorThreshold"){
        foundry.utils.setProperty(changes,"system.details.fearFactor",formatFearFactor({
          dice:editedPath==="trudvang.fearFactorDice"?fearDice:`${base.dice}d${base.faces}`,
          threshold:editedPath==="trudvang.fearFactorThreshold"?fearThreshold:base.threshold}));
      }
      delete changes.trudvang;
    }
    const sourceResources = this.actor._source.system.resources || {};
    const maxModifiers = {body: "bodyMax", combat: "combatMax", vitner: "vitnerMax", divinity: "divinityMax"};

    // The sheet shows prepared values, including temporary effects. Preserve the
    // stored base on unrelated submissions, or remove the modifier from an edited
    // value before persisting it.
    for (const [key, source] of Object.entries(sourceResources)) {
      const valuePath = `system.resources.${key}.value`;
      const maxPath = `system.resources.${key}.max`;
      if (foundry.utils.hasProperty(changes, valuePath)) {
        const shown = Number(foundry.utils.getProperty(changes, valuePath) || 0);
        const modifier = Number(this.actor.system.modifiers?.[`${key}Value`] || 0);
        const minimum = key === "body" ? Number.NEGATIVE_INFINITY : 0;
        const stored = key === "vitner" ? storedVitnerForCurrent(this.actor, shown) : Math.max(minimum, shown - modifier);
        foundry.utils.setProperty(changes, valuePath, editedPath === valuePath ? stored : source.value);
      }
      if (foundry.utils.hasProperty(changes, maxPath)) {
        const shown = Number(foundry.utils.getProperty(changes, maxPath) || 0);
        const modifier = Number(this.actor.system.modifiers?.[maxModifiers[key]] || 0);
        foundry.utils.setProperty(changes, maxPath, editedPath === maxPath ? Math.max(0, shown - modifier) : source.max);
      }
    }
    if(editedPath==="system.resources.body.value"){
      const displayed=Number(foundry.utils.getProperty(changes,"system.resources.body.value"))+Number(this.actor.system.modifiers?.bodyValue||0);
      for(const [key,value]of Object.entries(bodyHealthUpdate(this.actor,displayed)))foundry.utils.setProperty(changes,key,value);
    }
    const previousOrigins = {
      race: this.actor.system.details?.race,
      culture: this.actor.system.details?.culture,
      nativeLanguage: this.actor.system.details?.nativeLanguage
    };
    await this.actor.update(changes);
    if (!this.actor.system.experience?.creationMode) return;
    const originsChanged = ["race", "culture", "nativeLanguage"].some(key => this.actor.system.details?.[key] !== previousOrigins[key]);
    if (originsChanged) {
      await this.actor.alignCreationOrigins();
      await this.actor.syncCreationDefaults();
    }
    // Joaring Faith is offered by culture rather than race, so both origins can invalidate it.
    if (this.actor.system.details?.race !== previousOrigins.race || this.actor.system.details?.culture !== previousOrigins.culture) {
      const allowed = this.actor.allowedReligionIds;
      if (allowed.length === 1 && !this.actor.system.details.religion) await this.actor.update({"system.details.religion": allowed[0]});
      else if (!allowed.includes(this.actor.system.details.religion)) await this.actor.update({"system.details.religion": ""});
    }
  }

  // Accept the drop gesture on read-only recipient sheets; only the dedicated
  // transfer path delegates writes to the GM. All other native drops stay gated.
  _canDragDrop() {return true;}

  /** @override */
  async _onDrop(event) {
    let data;
    try { data = JSON.parse(event.dataTransfer?.getData("text/plain") || "null"); } catch { /* Other native drop formats. */ }
    if (data?.type === "TrudvangSeal") {
      const {dropMagicSeal} = await import("../magic-seal.mjs");
      const itemId = event.target?.closest?.(".item-list [data-item-id]")?.dataset.itemId;
      return dropMagicSeal(data.messageId, itemId ? this.actor.items.get(itemId) : null);
    }
    if (data?.type === "TrudvangTransformation") {
      const {applyTransformation} = await import("../transformations.mjs");
      const {effectTargetsFor} = await import("../effect-targets.mjs");
      const source = data.sourceUuid ? await foundry.utils.fromUuid(data.sourceUuid) : null;
      const message=data.context?.messageId?game.messages?.get(data.context.messageId):null;
      const row=message?effectTargetsFor(message,data.key).find(target=>target.actorUuid===this.actor.uuid):null;
      const itemId=event.target?.closest?.(".item-list [data-item-id]")?.dataset.itemId;
      const item=itemId?this.actor.items.get(itemId):null;
      const destinationItem=item&&EFFECT_ITEM_TYPES.has(item.type)?item:null;
      return applyTransformation(this.actor, data.key, {source, counts: data.counts ?? [],context:data.context,delegateTokenUuid:row?.tokenUuid??"",destinationItem,targetName:destinationItem?.name??""});
    }
    if(data?.type==='Item'&&data.uuid){
      const item=await foundry.utils.fromUuid(data.uuid);
      if(isInventoryTransferItem(item)&&(item.actor??item.parent).uuid!==this.actor.uuid)return requestInventoryTransfer(item,this.actor);
    }
    if(!this.actor.canUserModify(game.user,'update'))return false;
    return super._onDrop(event);
  }

  /** @override — ActorSheetV2 passes un Item document résolu ; on gère aussi les données brutes par sécurité. */
  async _onDropActiveEffect(event, effect) {
    const key=effect.flags?.["trudvang-chronicles"]?.transformation?.key;
    if(key){
      const {applyTransformation}=await import("../transformations.mjs");
      return applyTransformation(this.actor,key,{source:effect});
    }
    if (!this.actor.canUserModify(game.user, "update")) return;
    const data = foundry.utils.deepClone(effectSource(effect));
    delete data._id;
    data.origin ??= effect.uuid ?? null;
    data.transfer = false;
    data.start = null;
    data.duration = {...data.duration, expired: false};
    return this.actor.createTrudvangEffect(data);
  }

  async _onDropItem(event, item) {
    if (item?.type === "effect") {
      const {applyTransformation} = await import("../transformations.mjs");
      return applyTransformation(this.actor,item.system.catalogId,{source:item});
    }
    let itemDoc = item;
    // Défensif : si ce n'est pas déjà un Document Foundry (drop brut / compat), le résoudre.
    if (!itemDoc?.documentName) {
      try {
        const ItemClass = foundry.utils.getDocumentClass("Item");
        // fromDropData existe sur ItemClass ou ItemClass.implementation selon version
        const resolved = ItemClass.implementation?.fromDropData
          ? await ItemClass.implementation.fromDropData(item)
          : await ItemClass.fromDropData(item);
        if (!resolved) throw new Error("fromDropData returned null");
        itemDoc = resolved;
      } catch (err) {
        console.error("Trudvang | _onDropItem: impossible de résoudre le drop", err, item);
        return false;
      }
    }
    if (itemDoc.type === "effect") {
      const {applyTransformation} = await import("../transformations.mjs");
      return applyTransformation(this.actor,itemDoc.system.catalogId,{source:itemDoc});
    }
    // Tri interne si l'item appartient déjà à cet acteur
    if ((itemDoc.actor ?? itemDoc.parent)?.uuid === this.actor.uuid && this.actor.uuid && this.actor.items.has(itemDoc.id)) {
      try {
        return await this._onSortItem(event, itemDoc);
      } catch (err) {
        console.error("Trudvang | _onSortItem failed", err);
        // fallback : on ne crée pas de doublon
        return false;
      }
    }
    if(isInventoryTransferItem(itemDoc))return requestInventoryTransfer(itemDoc,this.actor);
    const itemData = itemDoc.toObject();
    return this._handleDrop(itemData, {equipmentOnly: this.actor.type === "npc" && this._activeTab === "equipment"});
  }

  /** Tablettes : via catalogue ; sinon création standard avec reset niveau ability hors création. */
  async _handleDrop(itemData, {equipmentOnly = false} = {}) {
    const entries = Array.isArray(itemData) ? itemData : [itemData];
    if (equipmentOnly && entries.some(entry => !isNpcEquipment(entry))) {
      return ui.notifications.warn(game.i18n.localize("TRUDVANG.Npc.EquipmentOnly"));
    }
    if(entries.some(entry=>["spell","divineFeat"].includes(entry.type))){ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.DropPowerOnTablet"));return [];}
    if (entries.length === 1 && entries[0].type === "tablet") {
      const catalogId = entries[0].system?.catalogId || entries[0].flags?.["trudvang-chronicles"]?.catalogId;
      if (TABLET_BY_ID.has(catalogId)) return this.actor.addTabletFromCatalog(catalogId);
      const original=entries[0],id=catalogId||`custom:${original._id||foundry.utils.randomID()}`;
      const definition={id,tabletType:original.system?.tabletType||"vitner",religion:original.system?.religion||""};
      const compatibility=this.actor.getTabletCompatibility(definition);
      if(!compatibility.ok)return ui.notifications.warn(compatibility.data?game.i18n.format(compatibility.reason,compatibility.data):game.i18n.localize(compatibility.reason));
      const tablet=foundry.utils.deepClone(original);delete tablet._id;
      tablet.system={...tablet.system,catalogId:id,level:1};
      const children=(tablet.system.customPowers??[]).map(entry=>customTabletChild(entry,id,tablet.name));
      const paid=this.actor.type==="character"&&!this.actor.system.experience?.creationMode;
      const cost=paid?this.actor.getKnowledgeLevelCost(tablet,1):0,available=Number(this.actor.system.experience?.adventureAvailable||0);
      if(paid&&available<cost)return ui.notifications.warn(game.i18n.format("TRUDVANG.Warning.NotEnoughExperience",{cost}));
      const created=await this.actor.createEmbeddedDocuments("Item",[tablet,...children]);
      const learned=created?.find(item=>item.type==="tablet");if(!learned)return created;
      if(paid){await this.actor.update({"system.experience.adventureAvailable":available-cost,"system.experience.adventureSpent":Number(this.actor.system.experience.adventureSpent||0)+cost});
        await this.actor._queueAdvancement({kind:"item",itemId:learned.id,itemIds:created.map(item=>item.id),field:"level",from:0,to:1,cost,created:true});}
      return created;
    }
    if (this.actor.type === "character" && this.actor.system.experience?.creationMode) {
      for (const entry of entries) {
        if (entry.type !== "ability" || Math.max(Number(entry.system?.level || 0), Number(entry.system?.offHandLevel || 0)) <= 0) continue;
        const catalogId = entry.system?.catalogId || entry.flags?.["trudvang-chronicles"]?.catalogId;
        const restriction = catalogId ? this.actor.catalogKnowledgeRestriction(catalogId) : null;
        if (restriction) return ui.notifications.warn(game.i18n.localize(restriction));
      }
    }
    const prepared = entries.map(data => {
      const copy = foundry.utils.deepClone(data);
      delete copy._id;
      if (this.actor.type === "character" && copy.type === "ability" && !this.actor.system.experience?.creationMode) copy.system.level = 0;
      return copy;
    });
    return this.actor.createEmbeddedDocuments("Item", prepared);
  }

  // Compat : l'ancien #onDrop statique reste mais délègue (évite de casser d'éventuels appels)
  static async #onDrop(event, itemData) {
    // Appelé via .call(this, ...) avec this = instance — on délègue à l'instance
    if (this?._handleDrop) return this._handleDrop(itemData);
    // Fallback statique (ne devrait pas arriver)
    const entries = Array.isArray(itemData) ? itemData : [itemData];
    if (entries.length === 1 && entries[0].type === "tablet") {
      const catalogId = entries[0].system?.catalogId || entries[0].flags?.["trudvang-chronicles"]?.catalogId;
      if (TABLET_BY_ID.has(catalogId)) return this.actor.addTabletFromCatalog(catalogId);
      return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.UnknownTablet"));
    }
    const prepared = entries.map(data => {
      const copy = foundry.utils.deepClone(data);
      if (this.actor.type === "character" && copy.type === "ability" && !this.actor.system.experience?.creationMode) copy.system.level = 0;
      return copy;
    });
    return this.actor.createEmbeddedDocuments("Item", prepared);
  }

  _captureViewState(root) {
    if (!root) return;
    this._treeState ??= new Map();
    root.querySelectorAll("details[data-tree-key]").forEach(element => {
      this._treeState.set(element.dataset.treeKey, element.open);
    });
    const scroll = {};
    root.querySelectorAll(".sheet-body > .tab[data-tab]").forEach(tab => {
      scroll[tab.dataset.tab] = tab.scrollTop;
    });
    const token = {};
    this._viewState = {scroll, token, expires: Date.now() + 2500};
    setTimeout(() => {
      if (this._viewState?.token === token) this._viewState = null;
    }, 2500);
  }

  _restoreViewState(root) {
    this._applyZeroVisibility(root);
    this._applyInactiveMagicVisibility(root);
    this._treeState ??= new Map();
    root.querySelectorAll("details[data-tree-key]").forEach(element => {
      if (this._treeState.has(element.dataset.treeKey)) element.open = this._treeState.get(element.dataset.treeKey);
    });
    const state = this._viewState;
    if (!state || state.expires < Date.now()) return;
    const restore = () => {
      root.querySelectorAll(".sheet-body > .tab[data-tab]").forEach(tab => {
        if (Object.hasOwn(state.scroll, tab.dataset.tab)) tab.scrollTop = state.scroll[tab.dataset.tab];
      });
    };
    requestAnimationFrame(() => requestAnimationFrame(restore));
  }

  _applyZeroVisibility(root) {
    if (!root) return;
    this._showZeroKnowledge ??= true;
    root.classList.toggle("hide-zero-knowledge", !this._showZeroKnowledge);
    const button = root.querySelector('[data-action="toggle-zero-knowledge"]');
    if (!button) return;
    const key = this._showZeroKnowledge ? "TRUDVANG.Action.HideUnlearned" : "TRUDVANG.Action.ShowUnlearned";
    const label = button.querySelector("span");
    if (label) label.textContent = game.i18n.localize(key);
    const icon = button.querySelector("i");
    if (icon) icon.className = this._showZeroKnowledge ? "fas fa-eye-slash" : "fas fa-eye";
  }

  _applyInactiveMagicVisibility(root) {
    if (!root) return;
    this._showInactiveMagic ??= true;
    root.classList.toggle("hide-inactive-magic", !this._showInactiveMagic);
    const button = root.querySelector('[data-action="toggle-inactive-magic"]');
    if (!button) return;
    const key = this._showInactiveMagic ? "TRUDVANG.Action.HideInactiveMagic" : "TRUDVANG.Action.ShowInactiveMagic";
    const label = button.querySelector("span");
    if (label) label.textContent = game.i18n.localize(key);
    const icon = button.querySelector("i");
    if (icon) icon.className = this._showInactiveMagic ? "fas fa-eye-slash" : "fas fa-eye";
  }

  _getSpecialtyLevel(id) {
    return Number(this.actor.findKnowledgeItem(id)?.system.level || 0);
  }

  _getItemHoverTitle(item) {
    const isEN = game.i18n.lang === "en";
    const aaLab = isEN ? "WA" : "AA";
    const miLab = isEN ? "IM" : "MI";
    const mmLab = "MM";
    const vpLab = isEN ? "PV" : "VP";
    const viLab = isEN ? "BV" : "VI";
    const cpLab = "CP";
    const svLab = isEN ? "SV" : "VC";
    const signed = value => Number(value) > 0 ? `+${value}` : `${value}`;
    if (item.type === "weapon") {
      const {current: AA, max: maxAA} = this.actor.getWeaponActionState(item);
      let MI = Number(item.system.initiativeModifier || 0);
      const VI = Number(item.system.breach?.value ?? 0);
      const VP = Math.ceil(Math.max(0, VI) / 10);
      const CP = resolveEquipment({item, actor: this.actor, context: {hand: item.system.hand}}).characteristics.combatPointBonus.value;
      const dmg = this._getItemDamageText(item);
      const actionModifier = resolveCombatActionModifier({item, actor: this.actor, context: {hand: item.system.hand}});
      const actionText = actionModifier.steps.length ? ` ${svLab}:${signed(actionModifier.value)} — ${actionModifier.steps.map(step => game.i18n.format(step.explanationKey, step.explanationData)).join(" ")}` : "";
      return `${aaLab}:${AA}/${maxAA} ${miLab}:${signed(MI)} ${vpLab}:${VP}/${VI} ${cpLab}:${CP} ${dmg}${actionText}`;
    }
    if (item.type === "shield") {
      const {current: AA, max: maxAA} = this.actor.getWeaponActionState(item);
      const MI = Number(item.system.initiativeModifier || 0);
      const VI = Number(item.system.breach?.value ?? 0);
      const VP = Math.ceil(Math.max(0, VI) / 10);
      const CP = resolveEquipment({item, actor: this.actor, context: {hand: "shield"}}).characteristics.combatPointBonus.value;
      const actionModifier = resolveCombatActionModifier({item, actor: this.actor});
      const explanation = actionModifier.steps
        .map(step => game.i18n.format(step.explanationKey, step.explanationData))
        .join(" ");
      const dmg = this._getItemDamageText(item);
      return `${aaLab}:${AA}/${maxAA} ${miLab}:${signed(MI)} ${vpLab}:${VP}/${VI} ${cpLab}:${CP} ${svLab}:${signed(actionModifier.value)} ${dmg} — ${explanation}`;
    }
    if (item.type === "armor") {
      const profile = resolveArmorProfile({item, actor: this.actor});
      const MI = profile.initiativeModifier.value;
      const MM = profile.movementModifier.value;
      const VI = Number(item.system.breach?.value ?? 0);
      const VP = Math.ceil(Math.max(0, VI) / 10);
      return `${miLab}:${signed(MI)} ${mmLab}:${signed(MM)} ${vpLab}:${VP}/${VI}`;
    }
    return "";
  }

  _getItemDamageText(item) {
    const isEN = game.i18n.lang === "en";
    const openShort = isEN ? "O" : "JO";
    const signed = value => Number(value) > 0 ? `+${value}` : `${value}`;
    if (["weapon", "shield"].includes(item.type)) {
      const damage = resolveDamage({item, actor: this.actor});
      const open = damage.openRoll.value;
      const bonus = damage.modifier.value;
      return `${damage.formula}${open ? `${openShort}${open}` : ""}${bonus ? signed(bonus) : ""}${Array.from(item.flags?.["trudvang-chronicles"]?.supplementalDamage??[]).map(row=>` + ${row.formula}${row.openRoll?` (${openShort}${row.openRoll})`:""}`).join("")}`;
    }
    return "";
  }

  _getItemCompactDetail(item) {
    const isEN = game.i18n.lang === "en";
    const vp = Math.ceil(Math.max(0, Number(item.system.breach?.value ?? 0)) / 10);
    if (["weapon", "shield"].includes(item.type)) {
      const {current: actions, max: maxActions} = this.actor.getWeaponActionState(item);
      const bonus = resolveEquipment({item, actor: this.actor, context: {hand: item.system.hand}}).characteristics.combatPointBonus.value;
      return `${isEN ? "WA" : "AA"}:${actions}/${maxActions} CP:${bonus >= 0 ? "+" : ""}${bonus} ${isEN ? "PV" : "VP"}:${vp} ${this._getItemDamageText(item)}`;
    }
    if (item.type === "armor") return `${isEN ? "PV" : "VP"}:${vp}`;
    return "";
  }

  _showDetail(title, description) {
    const DialogClass = foundry.applications?.api?.DialogV2 ?? globalThis.DialogV2;
    return DialogClass.wait({
      window: {title},
      content: `<div class="trudvang detail-dialog"><p>${escapeHtml(description)}</p></div>`,
      buttons: [{action: "close", icon: "fas fa-check", label: game.i18n.localize("TRUDVANG.Action.Close")}],
      modal: false,
      rejectClose: false
    });
  }

  _abilityText(catalogId, suffix) {
    const key = `TRUDVANG.Content.Ability.${catalogId}.${suffix}`;
    const text = game.i18n.localize(key);
    return text === key ? "" : text;
  }

  _npcBookSkillRows() {
    return npcBookSkillRows(this.actor.system.skillTree, {...TRUDVANG, localize: key => game.i18n.localize(key)}).map(row => {
      if(row.kind!=="skill"&&row.catalogId){
        const item={name:row.name,type:"ability",system:{catalogId:row.catalogId,kind:row.kind,parentSkill:row.skillKey,level:row.value,rollBonus:row.kind==="specialty"?2:1}};
        const breakdown=this.actor.getAbilityBreakdown(item,{disciplineLevel:row.disciplineValue});
        return {...row,displayValue:row.value,calculation:game.i18n.format(row.kind==="specialty"?"TRUDVANG.Calculation.Specialty":"TRUDVANG.Calculation.Discipline",{
          skill:breakdown.skillLabel,discipline:row.kind==="specialty"?breakdown.discipline:breakdown.own,specialty:breakdown.specialty,total:breakdown.total,modifiers:calculationModifiers(breakdown)
        })};
      }
      return {...row,
      displayValue: row.kind === "skill" && row.skillKey ? this.actor.getSkillValue(row.skillKey) : row.value,
      calculation: row.skillKey ? this.actor.skillValueLabel(row.skillKey) : row.value
    };});
  }

  async _openNpcBookSkill(index) {
    const row = this._npcBookSkillRows()[index];
    if (!row) return;
    if (row.kind === "skill" && row.skillKey) {
      return this._showDetail(row.name, game.i18n.localize(TRUDVANG.skillDescriptions[row.skillKey]));
    }
    if (row.catalogId) {
      const existing = this.actor.findKnowledgeItem(row.catalogId);
      if (existing) return existing.sheet.render({force: true});
      const pack = game.packs?.get(`trudvang-chronicles.skills-${game.i18n.lang === "fr" ? "fr" : "en"}`);
      const document = await pack?.getDocument(deterministicId(`ability:${row.catalogId}`));
      if (document) return document.sheet.render({force: true});
      return this._showCatalogDetail(row.catalogId);
    }
    return this._showDetail(row.name, game.i18n.format("TRUDVANG.Npc.BookSkillValue", {value: row.value}));
  }

  _rollNpcBookSkill(index) {
    const row = this._npcBookSkillRows()[index];
    if (!row) return;
    // Book rows own their base skill level. The parallel actor field may still
    // be 1; only its prepared bonus/effect delta carries over into this roll.
    const preparedSkill = this.actor.getSkillValue(row.skillKey);
    const skillBonus = row.skillKey ? preparedSkill - row.skillValue : 0;
    const skillValue = row.skillValue + skillBonus;
    if (row.kind === "skill") return this.actor.rollSkill(row.skillKey, {
      label: row.name, bonus: skillValue - preparedSkill
    });
    const item = {name: row.name, img: "icons/svg/book.svg", type: "ability", system: {
      kind: row.kind, catalogId: row.catalogId, parentSkill: row.skillKey,
      level: row.value, rollBonus: row.kind === "specialty" ? 2 : 1
    }};
    return this.actor.rollAbility(item, {
      disciplineLevel: row.disciplineValue, skillValue
    });
  }

  _showCatalogDetail(catalogId) {
    const entry = this.actor.getCatalogEntry(catalogId);
    if (!entry) return;
    const name = game.i18n.localize(entry.label);
    return this._showDetail(name, this._abilityText(entry.id, "Description") || this._knowledgeSummary(entry));
  }

  async _openKnowledgeSheet(catalogId) {
    const existing = this.actor.findKnowledgeItem(catalogId);
    if (existing) return existing.sheet.render({force: true});
    const entry = this.actor.getCatalogEntry(catalogId);
    if (!entry) return;
    const kind = entry.kind ?? "discipline";
    const description = this._abilityText(entry.id, "Description") || this._knowledgeSummary({...entry, kind, parentDiscipline: entry.parentDiscipline ?? ""});
    const summary = this._abilityText(entry.id, "Summary");
    const [item] = await this.actor.createEmbeddedDocuments("Item", [{
      name: game.i18n.localize(entry.label),
      type: "ability",
      system: {catalogId: entry.id, kind, parentSkill: entry.skillKey, parentDiscipline: entry.parentDiscipline ?? "", level: 0, freeLevels: 0, rollBonus: entry.rollBonus ?? (kind === "specialty" ? 2 : 1), description, summary}
    }]);
    return item?.sheet.render({force: true});
  }

  _knowledgeSummary(entry) {
    const name = game.i18n.localize(entry.label);
    if (TRUDVANG.knowledgeDescriptions[entry.id]) return game.i18n.localize(TRUDVANG.knowledgeDescriptions[entry.id]);
    if (entry.kind === "discipline" || entry.specialties) {
      const topics = new Intl.ListFormat(game.i18n.lang, {style: "long", type: "conjunction"}).format((entry.specialties || []).map(specialty => game.i18n.localize(specialty.label)));
      return game.i18n.format("TRUDVANG.Description.DisciplineSummary", {name, topics});
    }
    const discipline = entry.parentCatalogId ? this.actor.getCatalogEntry(entry.parentCatalogId) : null;
    const parent = discipline ? game.i18n.localize(discipline.label) : entry.parentDiscipline;
    return game.i18n.format("TRUDVANG.Description.SpecialtySummary", {name, discipline: parent});
  }

  _openTabletPicker() {
    const tablets = this.actor.compatibleTablets;
    if (!tablets.length) return ui.notifications.warn(this.actor.holyTabletCapacity.full
      ? game.i18n.format("TRUDVANG.Warning.HolyTabletLimit", this.actor.holyTabletCapacity)
      : game.i18n.localize("TRUDVANG.Warning.NoCompatibleTablets"));
    const DialogClass = foundry.applications?.api?.DialogV2 ?? globalThis.DialogV2;
    const options = tablets.map((tablet, index) => {
      const summary = tabletSummary(tablet);
      return `<label class="tablet-picker-option" title="${escapeHtml(summary)}"><input type="radio" name="tabletId" value="${escapeHtml(tablet.id)}" ${index === 0 ? "checked" : ""}><span><strong>${escapeHtml(tabletName(tablet))}</strong>${summary ? `<small>${escapeHtml(summary)}</small>` : ""}</span></label>`;
    }).join("");
    return DialogClass.prompt({
      window: {title: game.i18n.localize("TRUDVANG.Dialog.AddTablet")},
      content: `<div class="trudvang-tablet-picker" role="radiogroup" aria-label="${escapeHtml(game.i18n.localize("TYPES.Item.tablet"))}">${options}</div>`,
      ok: {
        icon: "fas fa-plus",
        label: game.i18n.localize("TRUDVANG.Action.Add"),
        callback: (event, button, dialog) => this.actor.addTabletFromCatalog((button.form ?? dialog.element)?.querySelector('[name="tabletId"]:checked')?.value)
      },
      cancel: {label: game.i18n.localize("TRUDVANG.Action.Cancel")},
      modal: false,
      rejectClose: false
    });
  }

  /** NPC knowledge picker: cascading skill -> discipline -> specialty selects + level.
   * The Add button creates the DEEPEST selected node: a skill sets the base value
   * (1-10) via a system.skills update, while a discipline/specialty creates a
   * level-N embedded ability through the _openKnowledgeSheet path. Existing gates
   * (parent discipline, skill requirements, religion) apply — parents are never
   * auto-created. */
  _openNpcKnowledgePicker() {
    if (this.actor.type !== "npc" || !this.isEditable) return null;
    const DialogClass = foundry.applications?.api?.DialogV2 ?? globalThis.DialogV2;
    const localize = key => game.i18n.localize(key);
    const skillKeys = Object.keys(TRUDVANG.skills);
    const skillOptions = skillKeys.map((skillKey, index) =>
      `<option value="${escapeHtml(skillKey)}"${index === 0 ? " selected" : ""}>${escapeHtml(localize(TRUDVANG.skills[skillKey]))}</option>`).join("");
    const content = `<div class="trudvang-knowledge-picker">
      <label>${escapeHtml(localize("TRUDVANG.Npc.KnowledgeSkillLabel"))}<select name="skillKey">${skillOptions}</select></label>
      <label>${escapeHtml(localize("TRUDVANG.Npc.KnowledgeDisciplineLabel"))}<select name="disciplineId"></select></label>
      <label>${escapeHtml(localize("TRUDVANG.Npc.KnowledgeSpecialtyLabel"))}<select name="specialtyId"></select></label>
      <label>${escapeHtml(localize("TRUDVANG.Npc.KnowledgeLevelLabel"))}<input name="level" type="number" min="1" max="10" step="1" value="1"></label>
      <p class="hint" data-parent-hint></p>
    </div>`;
    const sheet = this;
    class NpcKnowledgePickerDialog extends DialogClass {
      _onRender(context, options) {
        super._onRender(context, options);
        const root = this.element;
        const skillSelect = root.querySelector('[name="skillKey"]');
        const disciplineSelect = root.querySelector('[name="disciplineId"]');
        const specialtySelect = root.querySelector('[name="specialtyId"]');
        const levelInput = root.querySelector('[name="level"]');
        const hint = root.querySelector("[data-parent-hint]");
        if (!skillSelect || !disciplineSelect || !specialtySelect) return;
        const noneLabel = localize("TRUDVANG.Npc.KnowledgeNoChoice");
        const refreshDisciplines = () => {
          const skillKey = skillSelect.value;
          const options = disciplinePickerOptions(skillKey, TRUDVANG.knowledgeTree, id => sheet.actor.findKnowledgeItem(id), localize);
          disciplineSelect.innerHTML = `<option value="">${escapeHtml(noneLabel)}</option>` + options.map(option =>
            `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`).join("");
          refreshSpecialties();
        };
        const refreshSpecialties = () => {
          const skillKey = skillSelect.value;
          const disciplineId = disciplineSelect.value;
          const options = disciplineId
            ? unlearnedSpecialtyOptions(skillKey, disciplineId, TRUDVANG.knowledgeTree, id => sheet.actor.findKnowledgeItem(id), localize)
            : [];
          specialtySelect.innerHTML = `<option value="">${escapeHtml(noneLabel)}</option>` + options.map(option =>
            `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`).join("");
          refreshHint();
        };
        const refreshHint = () => {
          if (specialtySelect.value) {
            const entry = sheet.actor.getCatalogEntry(specialtySelect.value);
            const parentEntry = entry?.parentCatalogId ? sheet.actor.getCatalogEntry(entry.parentCatalogId) : null;
            const parentLabel = parentEntry ? localize(parentEntry.label) : "";
            const parentLevel = Number(sheet.actor.findKnowledgeItem(entry?.parentCatalogId)?.system.level || 0);
            if (hint) hint.textContent = parentLevel >= 1
              ? game.i18n.format("TRUDVANG.Npc.KnowledgeParentLearned", {parent: parentLabel, level: parentLevel})
              : game.i18n.format("TRUDVANG.Npc.KnowledgeParentMissing", {parent: parentLabel});
          } else if (disciplineSelect.value) {
            if (hint) hint.textContent = game.i18n.format("TRUDVANG.Npc.KnowledgeParentHint", {parent: localize(TRUDVANG.skills[skillSelect.value])});
          } else if (hint) {
            hint.textContent = localize("TRUDVANG.Npc.KnowledgeSkillValueHint");
          }
          if (levelInput) levelInput.max = (specialtySelect.value || disciplineSelect.value) ? "5" : "10";
        };
        skillSelect.addEventListener("change", refreshDisciplines);
        disciplineSelect.addEventListener("change", refreshSpecialties);
        specialtySelect.addEventListener("change", refreshHint);
        refreshDisciplines();
      }
    }
    const readSelection = root => {
      const skillKey = root.querySelector('[name="skillKey"]')?.value || skillKeys[0];
      const disciplineId = root.querySelector('[name="disciplineId"]')?.value || "";
      const specialtyId = root.querySelector('[name="specialtyId"]')?.value || "";
      const level = Number(root.querySelector('[name="level"]')?.value || 1);
      if (specialtyId) return {kind: "specialty", skillKey, catalogId: specialtyId, level};
      if (disciplineId) return {kind: "discipline", skillKey, catalogId: disciplineId, level};
      return {kind: "skill", skillKey, catalogId: "", level};
    };
    return NpcKnowledgePickerDialog.wait({
      window: {title: localize("TRUDVANG.Npc.KnowledgePickerTitle")},
      content,
      buttons: [
        {action: "add", icon: "fas fa-plus", label: localize("TRUDVANG.Action.Add"), default: true,
          callback: async (event, button, dialog) => {
            const root = button.form ?? dialog.element;
            const selection = readSelection(root);
            if (selection.kind === "skill") {
              const level = clampPickerLevel(selection.level, "skill");
              return this.actor.update({[`system.skills.${selection.skillKey}.value`]: level});
            }
            const entry = this.actor.getCatalogEntry(selection.catalogId);
            const level = clampPickerLevel(selection.level, entry?.kind ?? "discipline");
            const blocked = npcKnowledgeAddGate({kind: entry?.kind ?? "discipline", skillKey: selection.skillKey,
              catalogId: selection.catalogId, level, entry,
              findKnowledgeItem: id => this.actor.findKnowledgeItem(id),
              getSkillValue: key => this.actor.getSkillValue(key),
              getRequiredSkillValue: rank => this.actor.getRequiredSkillValue(rank),
              catalogRestriction: this.actor.catalogKnowledgeRestriction(selection.catalogId)});
            if (blocked) return ui.notifications.warn(blocked.data?.sv !== undefined
              ? game.i18n.format(blocked.key, blocked.data) : localize(blocked.key));
            return this._createNpcKnowledgeAtLevel(selection.catalogId, level);
          }},
        {action: "cancel", label: localize("TRUDVANG.Action.Cancel"), callback: () => false}
      ],
      modal: false,
      rejectClose: false
    });
  }

  /** Create (or raise) an NPC knowledge ability at an explicit level, reusing the
   * _openKnowledgeSheet creation path, then setting the picked level and opening
   * the item sheet. Gated by the caller; never auto-creates parents. */
  async _createNpcKnowledgeAtLevel(catalogId, level) {
    const existing = this.actor.findKnowledgeItem(catalogId);
    if (existing) {
      if (Number(existing.system.level || 0) !== Number(level)) await existing.update({"system.level": Number(level)});
      return existing.sheet.render({force: true});
    }
    await this._openKnowledgeSheet(catalogId);
    const created = this.actor.findKnowledgeItem(catalogId);
    // The creation path already rendered the sheet; the level update re-renders
    // it through the normal document-update cycle, so no second render is needed.
    if (created && Number(level) !== Number(created.system.level || 0)) await created.update({"system.level": Number(level)});
    return created;
  }

  /** NPC capacity picker: catalogue-linked creatureAbility items with a live name
   * filter; legacy flagged effects are only deleted, never created here. The
   * filter input hides non-matching radio rows in place (DialogV2 subclass
   * overriding _onRender, same convention as the dice dialogs) using the shared
   * case/diacritic-insensitive matchesPickerFilter helper. */
  _openNpcCapacityPicker() {
    if (this.actor.type !== "npc" || !this.isEditable) return null;
    const owned = new Set(this.actor.items.filter(item => item.type === "creatureAbility").map(item => item.system.catalogId));
    const options = Object.entries(CREATURE_ABILITY_REFERENCES).filter(([, reference]) => !owned.has(reference.id));
    if (!options.length) return ui.notifications.warn(game.i18n.localize("TRUDVANG.Npc.NoAvailableCapacity"));
    const DialogClass = foundry.applications?.api?.DialogV2 ?? globalThis.DialogV2;
    const placeholder = game.i18n.localize("TRUDVANG.Npc.CapacityFilterPlaceholder");
    const rows = options.map(([name, reference], index) => `<label class="tablet-picker-option" data-capacity-name="${escapeHtml(name)}"><input type="radio" name="capacityId" value="${escapeHtml(reference.id)}" ${index === 0 ? "checked" : ""}><span><strong>${escapeHtml(name)}</strong></span></label>`).join("");
    class NpcCapacityPickerDialog extends DialogClass {
      _onRender(context, options) {
        super._onRender(context, options);
        const root = this.element;
        const input = root.querySelector('[name="capacityFilter"]');
        if (!input) return;
        const rows = [...root.querySelectorAll(".tablet-picker-option")];
        input.addEventListener("input", () => {
          for (const row of rows) {
            const label = row.querySelector("strong")?.textContent ?? row.dataset.capacityName ?? row.textContent;
            row.hidden = !matchesPickerFilter(label, input.value);
          }
        });
      }
    }
    return NpcCapacityPickerDialog.wait({
      window: {title: game.i18n.localize("TRUDVANG.Npc.CapacityPickerTitle")},
      content: `<div class="trudvang-tablet-picker-wrap"><input class="trudvang-picker-filter" type="search" name="capacityFilter" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}"><div class="trudvang-tablet-picker" role="radiogroup" aria-label="${escapeHtml(game.i18n.localize("TRUDVANG.Npc.CapacityPickerTitle"))}">${rows}</div></div>`,
      buttons: [
        {action: "add", icon: "fas fa-plus", label: game.i18n.localize("TRUDVANG.Action.Add"), default: true,
          callback: async (event, button, dialog) => {
            const catalogId = (button.form ?? dialog.element)?.querySelector('[name="capacityId"]:checked')?.value;
            if (!catalogId) return null;
            const name = Object.entries(CREATURE_ABILITY_REFERENCES).find(([, reference]) => reference.id === catalogId)?.[0] ?? catalogId;
            let data;
            try {
              const entry = {id: catalogId, pages: CREATURE_ABILITY_REFERENCES[name]?.pages ?? {fr: 0, en: 0}};
              data = creatureAbilityItemData(entry, {code: game.i18n.lang === "en" ? "en" : "fr",
                localize: key => game.i18n.localize(key), strict: false});
              if (!data.name || data.name === `TRUDVANG.Content.CreatureAbility.${catalogId}.Name`) data.name = name;
            } catch {
              data = null;
            }
            const [item] = await this.actor.createEmbeddedDocuments("Item", [data ?? {name, type: "creatureAbility", system: {catalogId}}]);
            return item;
          }},
        {action: "cancel", label: game.i18n.localize("TRUDVANG.Action.Cancel"), callback: () => false}
      ],
      modal: false,
      rejectClose: false
    });
  }

  _setTreeExpanded(root, expanded) {
    if (!root) return;
    this._treeState ??= new Map();
    root.querySelectorAll("details[data-tree-key]").forEach(element => {
      element.open = expanded;
      this._treeState.set(element.dataset.treeKey, expanded);
    });
  }

  async _createItem(type, {natural = false} = {}) {
    if (!TRUDVANG.itemTypes.includes(type)) return;
    if (this.actor.type === "character" && type === "tablet" && !this.actor.system.experience?.creationMode) {
      return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.CreationModeRequired"));
    }
    const item = await this.actor.createEmbeddedDocuments("Item", [{
      name: game.i18n.format("TRUDVANG.New.Item", {type: game.i18n.localize(`TYPES.Item.${type}`)}),
      type,
      system: type === "ability" ? {level: 0} : type === "weapon" ? {isThrowingWeapon: false,
        ...(natural ? {category: "natural", combatSpecialty: "natural", equipped: true} : {})} : {}
    }]);
    item[0]?.sheet.render({force: true});
  }

  async _deleteItem(item) {
    if (!item) return;
    if(item.system.sacred?.enabled)return removeSacredObject(item);
    if (this.actor.type === "character" && ["ability", "tablet"].includes(item.type) && !this.actor.system.experience?.creationMode) {
      return ui.notifications.warn(game.i18n.localize("TRUDVANG.Warning.CreationModeRequired"));
    }
    if (item.type === "tablet") {
      const tabletId = item.system.catalogId || item.getFlag("trudvang-chronicles", "catalogId");
      const children = this.actor.items.filter(candidate => ["spell", "divineFeat"].includes(candidate.type) && (candidate.system.tabletId === tabletId || normalized(candidate.system.tablet) === normalized(item.name)));
      if (children.length) await this.actor.deleteEmbeddedDocuments("Item", children.map(child => child.id));
    }
    return item.delete();
  }
}

export class TrudvangCharacterSheet extends TrudvangActorSheet {
  static PARTS = {
    main: {template: "systems/trudvang-chronicles/templates/actor/character-sheet.hbs"}
  };

  static DEFAULT_OPTIONS = {
    position: {width: 780, height: 740},
    classes: ["character-sheet"]
  };

  // Leaving creation mode finalizes the character (validations, spent points); closing the
  // window mid-creation would otherwise strand the work in a half-configured state.
  async close(options = {}) {
    if (this.actor?.isOwner && this.actor.system?.experience?.creationMode) {
      try { await this.actor.toggleCreationMode(); }
      catch (error) { console.warn("Trudvang Chronicles | Could not leave character creation on close", error); }
    }
    return super.close(options);
  }
}

export class TrudvangNpcSheet extends TrudvangActorSheet {
  static PARTS = {
    main: {template: "systems/trudvang-chronicles/templates/actor/npc-sheet.hbs"}
  };

  static DEFAULT_OPTIONS = {
    position: {width: 600, height: 740},
    classes: ["npc-sheet"]
  };
}
