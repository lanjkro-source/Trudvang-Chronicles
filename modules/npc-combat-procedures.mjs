const handlers = new Map();

export function registerNpcCombatProcedure(id,handler) {
  handlers.set(id,handler);
}

export function npcCombatProcedureId(item) {
  return item?.flags?.["trudvang-chronicles"]?.npcCombatProcedure;
}

export function npcCombatProcedure(item) {
  return handlers.get(npcCombatProcedureId(item));
}
