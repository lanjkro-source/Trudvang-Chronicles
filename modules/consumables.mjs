import {useExtract} from "./extract-roll.mjs";
import {escapeHtml} from "./helpers.mjs";
import {createActorRollMessage,isNpcRoll} from "./chat-roll-privacy.mjs";
import {applyConsumableConsequences,isFixedExtract} from "./consumable-effects.mjs";
import {consequenceResultText} from "./consequences.mjs";

export const isConsumable = item => item?.type === "potion" || (item?.type === "gear" && item.system?.consumable === true);
const pendingUses = new WeakSet();

/** Consume one actor-owned unit. Repeated clicks while a prompt is open are ignored. */
export async function consumeInventoryItem(item, actor = item?.actor, {inventoryActor = item?.actor ?? actor, extractChoice = null} = {}) {
  if (!actor?.isOwner || !inventoryActor?.isOwner || !isConsumable(item) || !Array.from(inventoryActor.items ?? []).includes(item) || pendingUses.has(item)) return null;
  if(item.flags?.['trudvang-chronicles']?.inventoryTransfer)return null;
  const quantity = Number(item.system.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity <= 0) return null;
  pendingUses.add(item);
  try {
    const name = item.name;
    const fixedExtract = isFixedExtract(item);
    const stagedExtract = item.type === "potion" && !fixedExtract;
    if (stagedExtract && !await useExtract(item, actor, extractChoice)) return null;
    const consequences = stagedExtract ? null : await applyConsumableConsequences(item, actor);
    // Re-read after the extract prompt; another client may have changed the stack.
    if (!Array.from(inventoryActor.items ?? []).includes(item) || Number(item.system.quantity ?? 1) <= 0) return null;
    const remaining = Number(item.system.quantity ?? 1) - 1;
    if (remaining <= 0) await inventoryActor.deleteEmbeddedDocuments("Item", [item.id]);
    else await inventoryActor.updateEmbeddedDocuments("Item", [{_id: item.id, "system.quantity": remaining}]);
    if (consequences) {
      const text = game.i18n.format("TRUDVANG.Consumable.Used", {actor: actor.token?.name || actor.name, item: name});
      const tests = consequences.tests;
      const message = {speaker: ChatMessage.getSpeaker({actor}), whisper: [], blind: false, rolls: consequences.rolls,
        flags: {"trudvang-chronicles": {consequenceTests: tests, consequenceActor: actor.uuid, consequenceSource: name}},
        content: `<div class="trudvang consumable-notice"><p>${escapeHtml(text)}</p>${consequences.rows.map(row=>`<p>${escapeHtml(consequenceResultText(row))}</p>`).join("")}${consequences.description?`<p>${escapeHtml(consequences.description)}</p>`:""}${tests.map((test,index)=>`<button type="button" data-action="consequence-resistance" data-test-index="${index}"><i class="fas fa-dice-d20" aria-hidden="true"></i> ${escapeHtml(test.action)}</button>`).join("")}</div>`};
      if (fixedExtract && isNpcRoll(actor) && consequences.rolls.length) {
        await createActorRollMessage(actor, message, {resultContent: message.content});
      } else await ChatMessage.create(message);
    }
    return {remaining};
  } finally {
    pendingUses.delete(item);
  }
}
