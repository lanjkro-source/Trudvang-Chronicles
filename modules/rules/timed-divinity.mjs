const scope = "trudvang-chronicles";

function timedDivinityGrants(actor) {
  const now = Number(globalThis.game?.time?.worldTime ?? 0);
  return Array.from(actor.effects ?? []).flatMap(effect => {
    const {timedDivinity, consequenceClock} = effect.flags?.[scope] ?? {};
    const amount = Number(timedDivinity) || 0;
    const stage = consequenceClock?.stages?.[consequenceClock.stage];
    if (amount <= 0 || !stage || effect.disabled || effect.isSuppressed || effect.duration?.expired) return [];
    const expires = consequenceClock.stageStartedAt + stage.seconds;
    return expires > now ? [{id: effect.id, amount, expires}] : [];
  }).sort((a, b) => a.expires - b.expires);
}

export function timedDivinityPoints(actor) {
  return timedDivinityGrants(actor).reduce((sum, grant) => sum + grant.amount, 0);
}

/** Spend the shortest-lived grants first and return the cost left to pay. */
export async function spendTimedDivinity(actor, cost) {
  let remaining = cost;
  const updates = [];
  for (const grant of timedDivinityGrants(actor)) {
    if (remaining <= 0) break;
    const paid = Math.min(remaining, grant.amount);
    remaining -= paid;
    updates.push({_id: grant.id, ["flags." + scope + ".timedDivinity"]: grant.amount - paid});
  }
  if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
  return remaining;
}
