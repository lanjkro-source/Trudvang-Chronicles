import assert from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import test from "node:test";
import {initializeNpcCombatKnowledge, initializeNpcInventory, isNpcEquipment} from "../modules/npc-inventory.mjs";
import {withNpcInventories} from "../tools/generate-npc-inventories.mjs";
import {CREATURE_NPC_DATA} from "../modules/creature-feats.mjs";
import {buildBestiaryPackDocuments} from "../modules/bestiary-pack-data.mjs";

const content = JSON.parse(readFileSync(new URL("../data/starter-content.json", import.meta.url), "utf8"));
const french = JSON.parse(readFileSync(new URL("../lang/fr.json", import.meta.url), "utf8"));
const localize = key => key.split(".").reduce((value, part) => value?.[part], french);
const {actors: bestiary} = buildBestiaryPackDocuments({code: "fr", localize, format: (key, data) => Object.entries(data).reduce((s, [k,v]) => s.replaceAll(`{${k}}`, v), localize(key)), isFrench: () => true});
const names = {GiantSnake: "Serpent géant", GiantSpider: "Araignée tisseuse", Gryphon: "Griffon", NightUlm: "Nattulm", ThornBeast: "Bête épineuse", TrollBull: "Minokks", Galtir: "Galtir", Warg: "Warg"};
const byName = id => bestiary.find(actor => actor.name === names[id]);

test("NPC material inventories accept all equipment, not knowledge or natural profiles", () => {
  for (const type of ["weapon", "armor", "shield", "gear", "potion"]) assert.equal(isNpcEquipment({type}), true);
  for (const type of ["ability", "spell", "divineFeat", "tablet"]) assert.equal(isNpcEquipment({type}), false);
  assert.equal(isNpcEquipment(null), false);
  assert.equal(isNpcEquipment({type: "weapon", system: {combatSpecialty: "natural"}}), false);
  assert.equal(isNpcEquipment({type: "weapon", system: {category: "natural"}}), false);
});

test("bestiary creatures replace the eight starters and have independent token inventories", () => {
  assert.deepEqual(content.actors.filter(actor => actor.type === "npc"), []);
  assert.equal(content.folders.creatures, undefined);
  for (const actor of bestiary) {
    assert.ok(Array.isArray(actor.items));
    assert.equal(actor.prototypeToken.actorLink, false);
    assert.ok(actor.items.every(item => isNpcEquipment(item) || item.system.combatSpecialty === "natural" || ["creatureAbility", "tablet", "spell", "divineFeat"].includes(item.type)));
  }
  assert.equal(byName("Galtir").items.filter(isNpcEquipment).length, 2);
  assert.equal(byName("TrollBull").items.filter(isNpcEquipment).length, 4);
  for (const id of ["GiantSnake", "GiantSpider", "Gryphon", "NightUlm", "ThornBeast", "Warg"]) assert.deepEqual(byName(id).items.filter(isNpcEquipment), []);
});

test("starter weapons keep creature-specific damage and only a valid hand configuration is readied", () => {
  const items = byName("TrollBull").items;
  const mace = items.find(item => item.name.includes("Barda makir"));
  const club = items.find(item => item.name.includes("Tvei klubb"));
  const shield = items.find(item => item.type === "shield");
  assert.equal(mace.system.damage, "1d10"); assert.equal(mace.system.openRoll, 8);
  assert.equal(club.system.damage, "2d10"); assert.equal(club.system.openRoll, 7);
  assert.equal(mace.system.equipped, true); assert.equal(shield.system.equipped, true);
  assert.equal(club.system.equipped, false);
  assert.equal(shield.system.openRoll, 10);
  for (const actor of bestiary) for (const item of actor.items.filter(item => isNpcEquipment(item) || item.system.combatSpecialty === "natural")) {
    assert.equal(item.system.quantity, 1);
    assert.equal(item.folder, undefined);
    if (item.type === "armor") assert.equal(item.system.equipped, true);
  }
});

test("NPC inventories are reproducibly generated from the French reference without changing its source", {skip: !existsSync(new URL("../game doc/fr/trudvang-creatures-fr.json", import.meta.url))}, () => {
  const creatures = JSON.parse(readFileSync(new URL("../game doc/fr/trudvang-creatures-fr.json", import.meta.url), "utf8"));
  const before = structuredClone(creatures);
  assert.deepEqual(withNpcInventories(content, creatures, french), content);
  for (const baked of Object.values(CREATURE_NPC_DATA)) {
    assert.deepEqual(baked.attacks, creatures.find(creature => creature.name === baked.creature)?.attacks);
  }
  for (const [name, rounds] of [["Boeuf/taureau", 2], ["Jarnwurm", 3], ["Hrimtursir", 3]]) {
    assert.equal(creatures.find(creature => creature.name === name)?.actionRounds, rounds);
  }
  assert.deepEqual(creatures, before);
});

function oldActor(items = [], type = "npc") {
  const flags = {};
  const actor = {type, items: structuredClone(items), getFlag: (scope, key) => flags[key],
    async setFlag(scope, key, value) { flags[key] = value; },
    async createEmbeddedDocuments(kind, data) { assert.equal(kind, "Item"); this.items.push(...structuredClone(data)); }};
  return actor;
}

test("old empty starter inventories are initialized only once, even after all loot is removed", async () => {
  const actor = oldActor([{type: "ability", name: "Durable"}]);
  assert.equal(await initializeNpcInventory(actor, byName("Galtir").items), true);
  assert.equal(actor.items.filter(isNpcEquipment).length, 2);
  actor.items = actor.items.filter(item => !isNpcEquipment(item));
  assert.equal(await initializeNpcInventory(actor, byName("Galtir").items), false);
  assert.equal(actor.items.length, 1);
});

test("inventory migration preserves customized inventories completely and ignores PCs", async () => {
  const custom = [{type: "weapon", name: "Custom knife", system: {quantity: 2, equipped: false, breach: {value: 3}}}];
  const npc = oldActor(custom);
  await initializeNpcInventory(npc, byName("TrollBull").items);
  assert.deepEqual(npc.items, custom);
  const pc = oldActor([], "character");
  assert.equal(await initializeNpcInventory(pc, byName("Galtir").items), false);
  assert.deepEqual(pc.items, []);
});

test("an empty animal inventory is marked initialized without creating any item", async () => {
  const npc = oldActor();
  assert.equal(await initializeNpcInventory(npc, []), true);
  assert.deepEqual(npc.items, []);
  assert.equal(await initializeNpcInventory(npc, byName("Galtir").items), false);
});

test("failed inventory initialization can be retried instead of marking it completed", async () => {
  const npc = oldActor();
  npc.createEmbeddedDocuments = async () => { throw new Error("Permission denied"); };
  await assert.rejects(initializeNpcInventory(npc, byName("Galtir").items), /Permission denied/);
  assert.equal(npc.getFlag("trudvang-chronicles", "inventoryInitialized"), undefined);
});

test("book knowledge adoption is idempotent and preserves tuned names, levels and custom rows", async () => {
  const rows = [{name: "Combat", kind: "skill", value: 12}, {name: "Combat armé", kind: "discipline", value: 5}, {name: "Custom", kind: "specialty", value: 3}];
  const npc = {type: "npc", system: {skillTree: rows}, async update(changes) { this.system.skillTree = changes["system.skillTree"]; }};
  const reference = byName("TrollBull").system.skillTree;
  assert.equal(await initializeNpcCombatKnowledge(npc, reference), true);
  assert.equal(npc.system.skillTree[0].skillId, "fighting");
  assert.equal(npc.system.skillTree[1].catalogId, "armedFighting");
  assert.equal(npc.system.skillTree[1].value, 5);
  assert.deepEqual(npc.system.skillTree[2], rows[2]);
  assert.equal(await initializeNpcCombatKnowledge(npc, reference), false);
});

test("natural profiles preserve source damage and independent or shared reserves", () => {
  const natural = id => byName(id).items.filter(item => item.system.combatSpecialty === "natural");
  assert.deepEqual(natural("Galtir").map(item => item.system.naturalCombatPoints), [4, 6]);
  assert.deepEqual(natural("GiantSpider").map(item => [item.system.damage, item.system.openRoll, item.system.naturalCombatPoints]), [["2d10", 9, 6], ["1d10", 7, 12]]);
  assert.equal(natural("TrollBull").length, 2);
  assert.deepEqual(natural("TrollBull").map(item => [item.system.isUnarmed, item.system.naturalCombatPool, item.system.naturalCombatPoints]),
    [[false, "natural", 8], [true, "unarmed", 0]]);
});
