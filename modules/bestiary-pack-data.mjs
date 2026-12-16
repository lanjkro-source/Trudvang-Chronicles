import {deterministicId} from "./skill-pack-data.mjs";
import {CREATURE_ABILITY_ENTRIES} from "./creature-ability-data.mjs";
import {BESTIARY_ENTRIES} from "./bestiary-catalog-data.mjs";
import {TABLET_BY_ID, powerItemData, tabletItemData} from "./tablet-catalog.mjs";
import {creatureMagicTraits, magicCapacities} from "./rules/magic-capacity.mjs";
import {intrinsicSenses, sensoryVision} from "./rules/senses.mjs";
import {tokenPrototypeDefaults} from "./token-prototype-defaults.mjs";
import {bestiaryTokenArt} from "./npc-token-art.mjs";

// Pure builders: the same stable identities survive a later move to a content module.
export const BESTIARY_PACKS = [
  {code: "fr", packName: "bestiary-fr", label: "Bestiaire (fr)"},
  {code: "en", packName: "bestiary-en", label: "Bestiary (en)"}
];
export const CREATURE_ABILITY_PACKS = [
  {code: "fr", packName: "feats-fr", label: "Capacités (fr)"},
  {code: "en", packName: "feats-en", label: "Feats (en)"}
];

function localizedTree(value, localize) {
  if (Array.isArray(value)) return value.map(child => localizedTree(child, localize));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => key.endsWith("Key")
    ? [key.slice(0, -3), localize(child)] : [key, localizedTree(child, localize)]));
}

export function creatureAbilityItemData(entry, {code, localize, strict = false}) {
  const text = suffix => {
    const key = `TRUDVANG.Content.CreatureAbility.${entry.id}.${suffix}`;
    const value = localize(key);
    if (strict && (!value || value === key)) throw new Error(`Missing capacity text: ${key} (${code})`);
    return value;
  };
  return {_id: entry.id, name: text("Name"), type: "creatureAbility", img: "icons/svg/aura.svg",
    system: {catalogId: entry.id, summary: text("Summary"), description: text("Description"),
      damageQualification: entry.damageQualification ?? {nature:"magical",delivery:"other",type:"other",protection:"normal"},
      source: {book: text("SourceBook"), page: entry.pages[code]}, ignoreWoundPenalties: entry.ignoreWoundPenalties,
      ...(entry.unlimitedVitner ? {unlimitedVitner: true} : {}),
      ...(entry.vitnerCapacityBonus ? {vitnerCapacityBonus: entry.vitnerCapacityBonus} : {})},
    effects: []};
}

export function buildCreatureAbilityPackDocuments(options) {
  return {folders: [], items: CREATURE_ABILITY_ENTRIES.map(entry => {
    const item = creatureAbilityItemData(entry, options);
    return {...item, _key: `!items!${item._id}`, folder: null};
  })};
}

export function buildBestiaryPackDocuments({code, localize, format, isFrench, strict = false}) {
  const families = [...new Set(BESTIARY_ENTRIES.map(entry => entry.family))];
  const folders = families.map(family => {
    const id = deterministicId(`folder:bestiary:${family}`);
    const nameKey = family === "summoned" ? "TRUDVANG.Npc.BestiaryFolders.summoned" : `TRUDVANG.Npc.CreatureTypes.${family}`;
    return {_id: id, _key: `!folders!${id}`, name: localize(nameKey),
      type: "Actor", folder: null, sorting: "a", sort: 0};
  });
  const abilities = new Map(CREATURE_ABILITY_ENTRIES.map(entry => [entry.id, entry]));
  const actors = BESTIARY_ENTRIES.map(entry => {
    const actor = localizedTree(entry.actor, key => {
      const value = localize(key);
      if (strict && (!value || value === key)) throw new Error(`Missing creature text: ${key} (${code})`);
      return value;
    });
    if (entry.family === "troll") {
      actor.prototypeToken.flags ??= {};
      actor.prototypeToken.flags["trudvang-chronicles"] = {
        ...actor.prototypeToken.flags["trudvang-chronicles"], randomName:true, nameCulture:"troll"
      };
    }
    actor.system.details.source.page = entry.pages[code];
    actor.system.tags = (actor.system.tags ?? []).map(tag => localize(tag));
    actor.items.push(...entry.featIds.map(id => creatureAbilityItemData(abilities.get(id), {code, localize, strict})));
    actor.prototypeToken = {
      ...actor.prototypeToken,
      ...tokenPrototypeDefaults({actorLink: false, disposition: -1, vision: sensoryVision(intrinsicSenses(actor))}),
      texture: {...actor.prototypeToken.texture, src: bestiaryTokenArt(entry.id)},
      prependAdjective: true
    };
    for (const {id, level} of entry.tablets) {
      const tablet = TABLET_BY_ID.get(id);
      if (!tablet) throw new Error(`Unknown tablet ${id} for creature ${entry.id}`);
      const resolvers = {localize, format, isFrench};
      const tabletItem = tabletItemData(tablet, resolvers);
      actor.items.push({...tabletItem, _id: deterministicId(`tablet:${id}`),
        system: {...tabletItem.system, level}},
      ...tablet.powers.map(power => ({...powerItemData(power, tablet, resolvers), _id: deterministicId(`power:${power.id}`)})));
    }
    const capacities = magicCapacities({skill: key => Number(actor.system.skills?.[key]?.value || 0),
      level: id => Number(actor.system.skillTree.find(row => row.catalogId === id)?.value || 0),
      vitnerBonus: creatureMagicTraits(actor.items).vitnerBonus});
    for (const resource of ["vitner", "divinity"]) {
      if (capacities[resource] !== null) actor.system.resources[resource] = {value: capacities[resource], max: capacities[resource]};
    }
    actor.items = actor.items.map(item => ({...item, _key: `!actors.items!${entry.id}.${item._id}`, effects: item.effects ?? []}));
    return {...actor, _id: entry.id, _key: `!actors!${entry.id}`,
      folder: deterministicId(`folder:bestiary:${entry.family}`)};
  });
  return {folders, actors};
}
