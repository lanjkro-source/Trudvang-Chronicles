import {escapeHtml} from "../helpers.mjs";
import {bindInventoryDrag} from "../inventory-drag.mjs";
import {isInventoryTransferItem, inventoryTransferCopy, requestInventoryTransfer} from "../inventory-transfer.mjs";
import {isNpcEquipment} from "../npc-inventory.mjs";
import {inventoryEntries, inventoryTotals} from "../rules/carrying-load.mjs";

const {ActorSheetV2} = foundry.applications.sheets;
const {HandlebarsApplicationMixin, DialogV2} = foundry.applications.api;
const coinFields = ["copper", "silver", "gold"].map(coin => ({
  key: "system.money." + coin,
  label: "TRUDVANG.Field.Coin" + coin[0].toUpperCase() + coin.slice(1),
  coin
}));
const formFields = ["name", "system.notes", ...coinFields.map(field => field.key)];

export class TrudvangGroupSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    tag: "form", classes: ["trudvang", "sheet", "actor", "group-sheet"],
    position: {width: 660, height: 640}, window: {resizable: true},
    form: {handler: TrudvangGroupSheet.#onSubmit, submitOnChange: true, closeOnSubmit: false},
    actions: {
      "item-edit"(_event, target) {
        return this.actor.items.get(target.closest("[data-item-id]").dataset.itemId)?.sheet.render({force: true});
      },
      "item-create"() { return this._createGear(); },
      "item-delete"(_event, target) { return this._deleteItem(target.closest("[data-item-id]").dataset.itemId); }
    }
  };

  static PARTS = {
    main: {template: "systems/trudvang-chronicles/templates/actor/group-sheet.hbs", scrollable: [".group-sheet-body"]}
  };

  selection = new Set();

  async _prepareContext(options) {
    const base = await super._prepareContext(options);
    const {money, notes} = this.actor.system;
    const inventory = inventoryEntries(this.actor.items);
    const itemIds = new Set(inventory.map(item => item.id));
    for (const id of this.selection) if (!itemIds.has(id)) this.selection.delete(id);
    const coins = coinFields.map(field => ({...field, value: money[field.coin]}));
    this._formValues = {
      name: this.actor.name, "system.notes": notes,
      ...Object.fromEntries(coins.map(field => [field.key, field.value]))
    };
    const number = new Intl.NumberFormat(game.i18n.lang, {maximumFractionDigits: 3});
    return {...base, actor: this.actor, editable: this.isEditable, coins, notes,
      enrichedNotes: await foundry.applications.ux.TextEditor.implementation.enrichHTML(notes, {
        secrets: this.actor.isOwner, relativeTo: this.actor
      }),
      selectionTotals: this._selectionTotals(),
      items: inventory.map(item => ({
        id: item.id, name: item.name, img: item.img, selected: this.selection.has(item.id),
        quantity: item.system.quantity, fixedQuantity: Boolean(item.system.noajRelic?.enabled), weight: number.format(item.system.weight), value: number.format(item.system.value)
      }))
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    bindInventoryDrag(this);
    this.element.querySelector(".group-inventory-list").addEventListener("change", async event => {
      const input = event.target;
      const id = input.closest("[data-item-id]")?.dataset.itemId;
      if (!id) return;
      if (input.matches("[data-group-select]")) {
        if (input.checked) this.selection.add(id);
        else this.selection.delete(id);
        this.element.querySelector("[data-group-totals]").textContent = this._selectionTotals();
        return;
      }
      if (!this.isEditable || !input.matches("[data-group-quantity]") || !input.checkValidity()) return;
      const item = this.actor.items.get(id);
      if (item && !item.system.noajRelic?.enabled) await item.update({"system.quantity": input.valueAsNumber});
    });
  }

  _selectionTotals() {
    const totals = inventoryTotals(Array.from(this.selection, id => this.actor.items.get(id)));
    const format = new Intl.NumberFormat(game.i18n.lang, {maximumFractionDigits: 3});
    return game.i18n.format("TRUDVANG.Group.SelectionTotals", {
      weight: format.format(totals.weight), value: format.format(totals.value)
    });
  }

  static async #onSubmit(event, _form, formData) {
    if (!this.isEditable) return;
    const field = event.target?.name ?? event.target?.closest?.("[name]")?.getAttribute("name");
    const edited = formFields.includes(field) ? field : null;
    const updates = {};
    for (const key of formFields) {
      if ((edited && edited !== key) || !Object.hasOwn(formData.object, key)) continue;
      const raw = formData.object[key];
      const value = key.startsWith("system.money.") ? Number(raw) : raw;
      if (typeof value === "number" && (!Number.isSafeInteger(value) || value < 0)) continue;
      if (this._formValues?.[key] !== value) updates[key] = value;
    }
    if (Object.keys(updates).length) await this.actor.update(updates);
  }

  async _createGear() {
    if (!this.isEditable) return;
    const name = game.i18n.format("TRUDVANG.New.Item", {type: game.i18n.localize("TYPES.Item.gear")});
    const [item] = await this.actor.createEmbeddedDocuments("Item", [{type: "gear", name}]);
    return item?.sheet.render({force: true});
  }

  async _deleteItem(id) {
    const item = this.actor.items.get(id);
    if (!this.isEditable || !item) return;
    const label = game.i18n.localize("TRUDVANG.Action.Delete");
    const confirmed = await DialogV2.confirm({
      window: {title: label}, content: "<p>" + escapeHtml(game.i18n.format("TRUDVANG.Group.DeleteItem", {name: item.name})) + "</p>",
      yes: {label}, rejectClose: false
    });
    if (confirmed) return item.delete();
  }

  async _onDropItem(event, item) {
    if (!this.isEditable) return null;
    if (!isNpcEquipment(item)) {
      ui.notifications.warn(game.i18n.localize("TRUDVANG.Npc.EquipmentOnly"));
      return null;
    }
    if (item.actor?.uuid === this.actor.uuid) return this._onSortItem(event, item);
    if (isInventoryTransferItem(item)) {
      const moved = await requestInventoryTransfer(item, this.actor);
      return moved.itemUuid ? foundry.utils.fromUuid(moved.itemUuid) : null;
    }
    const [created] = await this.actor.createEmbeddedDocuments("Item", [inventoryTransferCopy(item)], {keepEmbeddedIds: true});
    return created ?? null;
  }

  async _onDropActiveEffect() { return null; }
}
