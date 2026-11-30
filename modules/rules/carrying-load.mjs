import {isNpcEquipment} from "../npc-inventory.mjs";

const scope = "trudvang-chronicles";
export const OVERLOAD_ID = "trudvang-overloaded";
export const OVERLOAD_MOVEMENT_KEY = "system.modifiers.overloadMovement";
export const OVERLOAD_IMAGE = "icons/svg/item-bag.svg";
export const OVERLOAD_NAME = "TRUDVANG.Content.Item.Overloaded.Name";
export const OVERLOAD_DESCRIPTION = "TRUDVANG.Content.Item.Overloaded.Description";
export const isAutomaticOverload = effect => effect?.flags?.[scope]?.automaticStatus === "overload";

const round = value => Math.round(value * 1e8) / 1e8;

export function inventoryEntries(items) {
  return Array.from(items?.values?.() ?? items ?? []).filter(item =>
    isNpcEquipment(item) && !item.flags?.[scope]?.inventoryTransfer);
}

export function inventoryTotals(items) {
  let weight = 0, value = 0;
  for (const item of inventoryEntries(items)) {
    const quantity = Number(item.system.quantity ?? 1);
    weight += Number(item.system.weight || 0) * quantity;
    value += Number(item.system.value || 0) * quantity;
  }
  return {weight: round(weight), value: round(value)};
}

export function carryingLoad(actor) {
  const {weight} = inventoryTotals(actor.items);
  const strength = Number(actor.getTraitValue?.("strength") ?? actor.system?.effective?.traits?.strength ?? actor.system?.traits?.strength ?? 0);
  const limit = 35 + 2 * strength;
  const excess = Math.max(0, round(weight - limit));
  return {weight, limit, excess, degree: Math.ceil(excess / 2)};
}

export function overloadedMovement(max, modifier) {
  if (max <= 0 || modifier >= 0) return max;
  return Math.max(Math.min(1, max), max + modifier);
}

export function carryingMovementBudget(actor, mode, combat) {
  const limited = Number(actor.system.modifiers?.overloadMovement || 0) < 0;
  if (!limited && actor.type !== "character") return null;
  const combatId = combat?.id ?? "", round = Number(combat?.round) || 0;
  const stored = actor.flags?.[scope]?.carryingTravel;
  const spent = stored?.combatId === combatId && stored?.round === round ? Number(stored.meters) || 0 : 0;
  const max = Number(actor.transformationMovement?.[mode] ?? actor.system.movement?.current ?? 0);
  return {combatId, round, spent, remaining: limited ? Math.max(0, max - spent) : Infinity};
}

export function overloadEffectChanges() {
  return ["system.modifiers.rolls.allActions", "system.modifiers.rolls.initiative", OVERLOAD_MOVEMENT_KEY]
    .map(key => ({key, type: "add", value: "-1", priority: 20, phase: "initial"}));
}

export function automaticOverloadData(degree) {
  return {
    name: game.i18n.localize(OVERLOAD_NAME),
    description: game.i18n.localize(OVERLOAD_DESCRIPTION),
    img: OVERLOAD_IMAGE, type: "effect", disabled: false, transfer: false,
    showIcon: foundry.CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS,
    duration: {value: null, units: "rounds", expiry: null, expired: false},
    flags: {[scope]: {automaticStatus: "overload"}},
    system: {stackId: OVERLOAD_ID, stacking: "stack", degree, changes: overloadEffectChanges(), stages: []}
  };
}
