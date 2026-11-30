import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import Handlebars from "handlebars";
import {carryingLoad, inventoryTotals, carryingMovementBudget, overloadedMovement, overloadEffectChanges, OVERLOAD_ID} from "../modules/rules/carrying-load.mjs";

const equipment = (id, weight, value, quantity=1, type="gear") => ({
  id, name: id, type, img: "icons/svg/item-bag.svg", system: {weight, value, quantity}
});

test("selected stacks use their real quantity and exclude pending transfers and natural weapons", () => {
  const pending = equipment("pending", 100, 100);
  pending.flags = {"trudvang-chronicles": {inventoryTransfer: true}};
  const claw = equipment("claw", 100, 100, 1, "weapon");
  claw.system.category = "natural";
  const items = [equipment("rope", .4, .8, 3), equipment("kit", 1.3, 6.5, 2), equipment("empty", 9, 10, 0), pending, claw];
  assert.deepEqual(inventoryTotals(items), {weight: 3.8, value: 15.4});
  assert.deepEqual(inventoryTotals([]), {weight: 0, value: 0});
  const actor = {getTraitValue: () => -1, items: [equipment("load", 33.1, 0)]};
  assert.deepEqual(carryingLoad(actor), {weight: 33.1, limit: 33, excess: .1, degree: 1});
  actor.items[0].system.weight = 35;
  assert.equal(carryingLoad(actor).degree, 1);
  actor.items[0].system.weight += .001;
  assert.equal(carryingLoad(actor).degree, 2);
});

test("overload floors available movement and the GM reference uses the same changes", () => {
  assert.equal(overloadedMovement(12, -2), 10);
  assert.equal(overloadedMovement(12, -20), 1);
  assert.equal(overloadedMovement(0, -20), 0);
  const actor = {type:"character", system:{modifiers:{overloadMovement:-8}, movement:{current:1}},
    flags:{"trudvang-chronicles":{carryingTravel:{combatId:"combat",round:1,meters:1}}}};
  assert.equal(carryingMovementBudget(actor,"land",{id:"combat",round:1}).remaining,0);
  assert.equal(carryingMovementBudget(actor,"land",{id:"combat",round:2}).remaining,1);
  const data = JSON.parse(readFileSync(new URL("../data/starter-content.json", import.meta.url)));
  assert.equal(data.actors.find(actor => actor.type === "group").folder, "characters");
  assert.equal(data.folders.characters.defaultRole, "OWNER");
  const effect = data.items.find(item => item.system.catalogId === OVERLOAD_ID);
  assert.equal(effect.folder, "gmNature");
  assert.equal(data.folders.gmNature.parent, "gmItems");
  assert.equal(data.folders.gmNature.defaultRole, "NONE");
  assert.deepEqual(effect.effects[0].system.changes, overloadEffectChanges());
});

test("the group sheet renders shared currency and notes and submits only the edited field", async () => {
  class ActorSheetV2 {
    async _prepareContext() { return {}; }
  }
  globalThis.foundry = {applications: {
    api: {HandlebarsApplicationMixin: Base => Base}, sheets: {ActorSheetV2},
    ux: {TextEditor: {implementation: {enrichHTML: async text => text}}}
  }};
  globalThis.game = {i18n: {lang: "en", format: (_key, {weight, value}) => weight + " kg · " + value + " sc"}};
  const {TrudvangGroupSheet} = await import("../modules/sheets/group-sheet.mjs");
  const sheet = new TrudvangGroupSheet();
  sheet.isEditable = true;
  const added = equipment("rope", 1.5, 4, 2), selected = equipment("torch", .4, 1, 3), untouched = equipment("kit", 4, 2);
  const writes = [];
  sheet.actor = {name: "Party", uuid: "Actor.group", isOwner: true,
    system: {money: {copper: 3, silver: 7, gold: 0}, notes: "<p>Camp</p>"},
    items: new Map([added, selected, untouched].map(item => [item.id, item])),
    update: async update => writes.push(update)};
  sheet.selection = new Set([added.id, selected.id, "deleted"]);
  const context = await sheet._prepareContext({});
  assert.equal(context.selectionTotals, "4.2 kg · 11 sc");
  assert.deepEqual(context.items.filter(item => item.selected).map(item => item.id), ["rope","torch"]);
  const hb = Handlebars.create();
  hb.registerHelper("localize", key => key);
  const html = hb.compile(readFileSync(new URL("../templates/actor/group-sheet.hbs", import.meta.url), "utf8"))(context);
  assert.match(html, /name="system.money.silver" value="7"/);
  assert.match(html, /<prose-mirror name="system.notes"/);
  assert.ok(html.includes("<p>Camp</p>"));

  const submit = TrudvangGroupSheet.DEFAULT_OPTIONS.form.handler;
  await submit.call(sheet, {target: {name: "system.money.gold"}}, null,
    {object: {"system.money.silver": 30, "system.money.gold": 4}});
  await submit.call(sheet, {target: {name: "system.notes"}}, null,
    {object: {"system.money.silver": 30, "system.notes": "<p>New camp</p>"}});
  assert.deepEqual(writes, [{"system.money.gold": 4}, {"system.notes": "<p>New camp</p>"}]);
});
