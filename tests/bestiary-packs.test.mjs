import assert from "node:assert/strict";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import test from "node:test";
import {BESTIARY_ENTRIES} from "../modules/bestiary-catalog-data.mjs";
import {CREATURE_ABILITY_ENTRIES} from "../modules/creature-ability-data.mjs";
import {buildBestiaryPackDocuments, buildCreatureAbilityPackDocuments} from "../modules/bestiary-pack-data.mjs";
import {creatureTokenDimensions} from "../modules/rules/creature-token-size.mjs";
import {readiedHandConflicts, resolveCombatPools, weaponType} from "../modules/rules/combat-pool-resolver.mjs";
import {ignoresWoundPenalties} from "../modules/rules/npc-summary.mjs";

const language = code => {
  const lang = JSON.parse(readFileSync(new URL(`../lang/${code}.json`, import.meta.url), "utf8"));
  const localize = key => key.split(".").reduce((value, part) => value?.[part], lang);
  return {code, localize, format: (key, values) => Object.entries(values).reduce((s, [k,v]) => s.replaceAll(`{${k}}`, v), localize(key)), isFrench: () => code === "fr", strict: true};
};
const packs = Object.fromEntries(["fr", "en"].map(code => [code, buildBestiaryPackDocuments(language(code))]));
const featPacks = Object.fromEntries(["fr", "en"].map(code => [code, buildCreatureAbilityPackDocuments(language(code))]));
const adapter = actor => ({...actor, getSkillValue: id => actor.system.skills[id]?.value ?? 1,
  findRuleKnowledge: id => {
    const row = actor.system.skillTree.find(r => r.catalogId === id);
    return row ? {name: row.name, system: {level: row.value}} : null;
  }});

test("the four declared packs contain all creatures/capacities and stable bilingual identities", () => {
  const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url)));
  for (const [name, type, label] of [["bestiary-fr", "Actor", "Bestiaire (fr)"], ["bestiary-en", "Actor", "Bestiary (en)"],
    ["feats-fr", "Item", "Capacités (fr)"], ["feats-en", "Item", "Feats (en)"]]) {
    const pack = manifest.packs.find(p => p.name === name);
    assert.equal(pack.type, type); assert.equal(pack.label, label);
    assert.equal(pack.banner, "systems/trudvang-chronicles/assets/banners/banniere_armes.jpeg");
    const banner = readFileSync(new URL(`../${pack.banner.replace("systems/trudvang-chronicles/", "")}`, import.meta.url));
    assert.deepEqual([...banner.subarray(0, 2)], [0xff, 0xd8], "the shared banner must be an available JPEG");
  }
  assert.equal(packs.fr.actors.length, 88); assert.equal(featPacks.fr.items.length, 149);
  assert.deepEqual(packs.fr.actors.map(a => a._id), packs.en.actors.map(a => a._id));
  assert.deepEqual(featPacks.fr.items.map(a => a._id), featPacks.en.items.map(a => a._id));
  assert.equal(new Set(BESTIARY_ENTRIES.map(e => e.id)).size, BESTIARY_ENTRIES.length);
  assert.equal(new Set(CREATURE_ABILITY_ENTRIES.map(e => e.id)).size, CREATURE_ABILITY_ENTRIES.length);
});

test("each bestiary actor has valid folders, embedded identities, independent tokens and actual portraits", () => {
  for (const {actors, folders} of Object.values(packs)) for (const actor of actors) {
    assert.ok(folders.some(folder => folder._id === actor.folder));
    assert.equal(actor.effects.length, 0, "capacities belong to Items, not ActiveEffect");
    assert.equal(actor.prototypeToken.actorLink, false);
    assert.equal(actor.prototypeToken.texture.src, `systems/trudvang-chronicles/assets/tokens/bestiary/${actor._id}.webp`);
    assert.ok(existsSync(new URL(`../assets/tokens/bestiary/${actor._id}.webp`, import.meta.url)));
    assert.equal(actor.prototypeToken.disposition, -1);
    assert.equal(actor.prototypeToken.prependAdjective, true);
    assert.equal(actor.prototypeToken.lockRotation, true);
    assert.equal(actor.prototypeToken.displayName, 30);
    assert.equal(actor.prototypeToken.displayBars, 10);
    assert.equal(actor.prototypeToken.bar1.attribute, "resources.body");
    assert.equal(actor.prototypeToken.bar2.attribute, "resources.combat");
    assert.deepEqual(actor.prototypeToken.turnMarker, {mode: 2, disposition: true});
    assert.deepEqual(actor.prototypeToken.detectionModes.lightPerception, {enabled: true, range: null});
    const troll = BESTIARY_ENTRIES.find(entry => entry.id === actor._id).family === "troll";
    assert.equal(actor.prototypeToken.flags?.["trudvang-chronicles"]?.randomName, troll ? true : undefined);
    const dimensions = creatureTokenDimensions(actor.system.details.size);
    assert.equal(actor.prototypeToken.width, dimensions.width); assert.equal(actor.prototypeToken.height, dimensions.height);
    assert.ok(existsSync(new URL(`../${actor.img.replace("systems/trudvang-chronicles/", "")}`, import.meta.url)));
    assert.equal(actor.system.portraits[0], actor.img);
    for (const src of actor.system.portraits) assert.ok(existsSync(new URL(`../${src.replace("systems/trudvang-chronicles/", "")}`, import.meta.url)));
    assert.equal(new Set(actor.items.map(item => item._id)).size, actor.items.length);
    for (const item of actor.items) {
      assert.match(item._id, /^[a-zA-Z0-9]{16}$/);
      assert.equal(item._key, `!actors.items!${actor._id}.${item._id}`);
      if (["weapon", "shield"].includes(item.type) && item.system.equipped && weaponType(item) !== "natural") {
        assert.deepEqual(readiedHandConflicts({actor, item}), []);
      }
    }
    assert.ok(actor.system.details.source.book); assert.ok(actor.system.details.source.page > 0);
  }
});

test("all 124 source images are available in both Bestiary portrait galleries", () => {
  for (const {actors} of Object.values(packs)) assert.equal(actors.reduce((sum, actor) => sum + actor.system.portraits.length, 0), 124);
});

test("Bestiary assets contain the current portraits, without obsolete copies or starter creature art", () => {
  const current = [...new Set(packs.fr.actors.flatMap(actor => actor.system.portraits).map(path => path.split("/").at(-1)))].sort();
  const files = readdirSync(new URL("../assets/bestiary/", import.meta.url)).sort();
  assert.deepEqual(files, current);
  for (const name of ["galtir", "giant-snake", "giant-spider", "gryphon", "night-ulm", "thorn-beast", "troll-bull", "warg-beast"])
    for (const directory of ["art", "tokens"]) assert.equal(existsSync(new URL(`../assets/${directory}/${name}.webp`, import.meta.url)), false);
});

test("bilingual creatures use identical FR-authoritative mechanics, CP capacities and health ranges", () => {
  for (const [index, fr] of packs.fr.actors.entries()) {
    const en = packs.en.actors[index];
    assert.deepEqual(en.prototypeToken, fr.prototypeToken, fr.name);
    assert.deepEqual(en.system.traits, fr.system.traits, fr.name);
    assert.deepEqual(en.system.skills, fr.system.skills, fr.name);
    assert.equal(en.system.details.bodyMin, fr.system.details.bodyMin);
    assert.equal(en.system.details.bodyMax, fr.system.details.bodyMax);
    assert.deepEqual(resolveCombatPools({actor: adapter(fr)}).pools.map(p => [p.id, p.max, p.current]),
      resolveCombatPools({actor: adapter(en)}).pools.map(p => [p.id, p.max, p.current]));
  }
  const ygg = packs.en.actors.find(a => a.name === "Yggwurm");
  assert.equal(ygg.system.traits.strength, 6, "recent FR corrections also drive the EN compendium");
});

test("summoned profiles retain the fixed combat-point totals printed in the Rulebook", () => {
  const expected = new Map([["Milicien de la milice royale", 10], ["Garde royale", 15], ["Roi des neuf", 32],
    ["Einharjar", 30], ["Havar", 16], ["Skölddíser", 20]]);
  for (const [name, points] of expected) {
    const actor = packs.fr.actors.find(entry => entry.name === name);
    assert.ok(actor, `${name} is present in the Bestiary compendium`);
    assert.equal(resolveCombatPools({actor: adapter(actor)}).pools.find(pool => pool.id === "free").max, points, name);
  }
});

test("Tenace, the separate Huvfurwurm head and movement steps survive bestiary generation", () => {
  const head = packs.fr.actors.find(actor => actor.name === "Tête de huvfurwurm");
  assert.ok(head); assert.ok(ignoresWoundPenalties(head));
  for (const name of ["Aigle", "Faucon"]) {
    const [step] = packs.fr.actors.find(actor => actor.name === name).system.attacks[0];
    assert.deepEqual(step, {action: "movement", mode: "flight", distance: 20, value: 10});
  }
  const minokks = packs.fr.actors.find(a => a.name === "Minokks");
  const corn = minokks.items.find(i => i.name === "Cornes");
  const unarmed = minokks.items.find(i => i.name === "Mains nues");
  assert.equal(corn.system.naturalCombatPool, "natural"); assert.equal(unarmed.system.naturalCombatPoints, 0);
});

test("known tablets and powers carry their full localized cast data and unique embedded ids", () => {
  for (const [index, entry] of BESTIARY_ENTRIES.entries()) for (const code of ["fr", "en"]) {
    const actor = packs[code].actors[index];
    assert.equal(actor.items.filter(item => item.type === "tablet").length, entry.tablets.length);
    for (const reference of entry.tablets) {
      const tablet = actor.items.find(item => item.type === "tablet" && item.system.catalogId === reference.id);
      assert.equal(tablet.system.level, reference.level);
      const powers = actor.items.filter(item => item.system.tabletId === reference.id);
      assert.ok(powers.length);
      assert.ok(powers.every(item => item.system.description && Number.isFinite(item.system.cost)));
    }
  }
});

test("bestiary creature tags are localized and preserve overlapping giant and troll categories",()=>{
 for(const [code,needle,expected] of [["fr","hrimtroll",["troll","géant"]],["en","hrim troll",["troll","giant"]]]){
  const matches=packs[code].actors.filter(actor=>actor.name.toLowerCase().includes(needle));assert.equal(matches.length,2);
  for(const actor of matches)for(const tag of expected)assert.ok(actor.system.tags.includes(tag),`${code}: ${actor.name} missing ${tag}`);
 }
});
