import {installPregeneratedActors} from "./pregenerated-actors.mjs";
import { powerItemData, TABLET_CATALOG, tabletItemData } from "./tablet-catalog.mjs";
import { CREATURE_NPC_DATA, creatureDataForStarter, featEffectPayload } from "./creature-feats.mjs";
import { TRUDVANG } from "./config.mjs";
import { buildSkillPackDocuments, SKILL_PACKS, toCreateData } from "./skill-pack-data.mjs";
import { TABLET_PACKS, buildTabletPackDocuments } from "./tablet-pack-data.mjs";
import { JOURNAL_FOLDERS, journalDocuments } from "./journal-catalog.mjs";
import { PALETTES } from "./palette.mjs";
import {initializeNpcCombatKnowledge, initializeNpcInventory, isNpcEquipment, resolveNpcSkillTreeSync} from "./npc-inventory.mjs";
import {OVERLOAD_ID} from "./rules/carrying-load.mjs";
import {isGradedState} from "./rules/effect-stacking.mjs";
import {FIXED_EXTRACTS} from "./rules/consumable-effects.mjs";

// TEMPORARY WORLD MIGRATION — version 51 replays the starter import in worlds whose
// `starterContentVersion` was recorded by the broken v0.92.3 import: it queried the bestiary
// pack by the document class (0 actors), read scene levels through unsupported collection
// indexing, and the world map create data had been merged with the welcome template.
// version 50 replayed the import of worlds whose version target was recorded by the broken
// 49 release; version 51 fixed the bestiary animal import and scene thumbnails; version 52
// installs the equipment-quality journal; version 53 installs the creature-harvest items
// (materiaux + objets magiques + extraits); version 54 nests the materiaux under the
// magic objects, moves the centennial amber and hides both from players (GM-only folder
// plus item ownership); version 55 fixes three icons that point at core paths proven
// nowhere else: the amber uses the neck pendant, the fresh sap the green bulb bottle
// (FrostboarFat path) and the firdtursir gold the coin pile svg.
// TEMPORARY WORLD MIGRATION — version 56 installs the GM head-regeneration
// table and the hunting/training journals in previously populated worlds.
// TEMPORARY WORLD MIGRATION — version 57 adds the Travel & Terrain journal.
// TEMPORARY WORLD MIGRATION — version 58 adds the Combat Actions journal.
// TEMPORARY WORLD MIGRATION — version 59 adds the GM Surprised reference
// and refreshes every managed GM folder to the palette's accent colour.
// TEMPORARY WORLD MIGRATION — version 60 adds the Environment journal.
// TEMPORARY WORLD MIGRATION — version 61 installs the three graded GM states.
// TEMPORARY WORLD MIGRATION — version 62 changes historical default stacks to
// refresh; graded GM states deliberately keep accumulating their degrees.
// TEMPORARY WORLD MIGRATION — version 63 installs the consumables folder and
// marks recognized harvest-item copies as consumable without changing quantities.
// TEMPORARY WORLD MIGRATION — version 64 assigns structured consequence ids to
// previously imported extracts and harvest consumables; quantities are preserved.
// TEMPORARY WORLD MIGRATION — version 65 installs the amber's inventory effect
// on previously imported world items and character/token inventory copies.
// TEMPORARY WORLD MIGRATION — version 66 installs the static tablet-list journal
// under the new Magic folder in previously populated worlds; version 67 regenerates it
// with the corrected Solvei/Sille healing family icons.
// TEMPORARY WORLD MIGRATION — version 68 fills missing materials on recognized
// starter armor copies, preserving explicit materials and all individual stats.
// TEMPORARY WORLD MIGRATION — version 69 installs the Blodstör, Vitner Stafur
// and votive statuette in previously populated development worlds.
// TEMPORARY WORLD MIGRATION — version 72 groups existing name tables under
// Character Creation / Names; the normal starter import recreates their folder assignment.
// TEMPORARY WORLD MIGRATION — version 73 imports the torch and lantern in existing worlds.
// Version 79 refreshes official art on starter weapon/shield copies in existing worlds.
// Version 80 corrects the hunting kit image rule colliding with Hunting Bow.
// TEMPORARY WORLD MIGRATION — version 81 installs the Wildheart farm extracts.
// TEMPORARY WORLD MIGRATION — version 82 repairs the image paths assigned in version 81.
// TEMPORARY WORLD MIGRATION — version 83 extends existing starter lanterns.
const CONTENT_VERSION = 83;
const SYSTEM_ID = "trudvang-chronicles";
const LEGACY_TABLE_KEYS = ["StormlanderMale", "StormlanderFemale", "ExtractEffect", "FearLevel", "StartingExperience", "RandomExtract", "TraitCost", "DisciplineCost", "WeaponDamage", "RaceStats"];
const REMOVED_STARTER_ITEM_KEYS = new Set([
  "TRUDVANG.Content.Item.ThrowingAxe",
  "TRUDVANG.Content.Item.Rope",
  "TRUDVANG.Content.Item.AdventureKit"
]);

function destinationFolder(entry) {
  if (entry.folderOverride) return entry.folderOverride;
  if (entry.type === "weapon") return {
    oneHandedLight: "weaponsLight",
    oneHandedHeavy: "weaponsHeavy",
    twoHanded: "weaponsTwoHanded",
    ranged: "weaponsRanged"
  }[entry.system?.category] ?? entry.folder;
  if (entry.type === "shield") return "shields";
  if (entry.type === "gear" && (entry.nameKey.includes("Kit") || entry.nameKey.endsWith("AdventureKit.Name"))) return "packages";
  return entry.folder;
}

const STARTER_IMAGES = {
  Argmurkla: "icons/consumables/potions/conical-mushroom-poison-red.webp", Gaveblom: "icons/consumables/plants/leaf-herb-green.webp", FrostboarFat: "icons/consumables/potions/bottle-bulb-corked-green.webp", Grindblom: "icons/consumables/plants/leaf-hastate-white-green.webp", Manetter: "icons/consumables/potions/bottle-conical-corked-labeled-skull-poison-green.webp", Pustartobak: "icons/consumables/plants/dried-herb-bundle-brown.webp", DragonBlood: "icons/consumables/potions/bottle-round-corked-red.webp", Svartljunghed: "icons/consumables/plants/grass-bundle-green.webp", Tornrot: "icons/consumables/plants/dried-stem-vine-root-bramble-brown.webp", Trollilles: "icons/consumables/plants/leaf-maple-green-purple.webp", Tungelin: "icons/consumables/plants/leaf-serrated-pink.webp"
};

const PACKAGE_IMAGES = {
  Armament: "icons/containers/bags/case-simple-leather-brown.webp", Craft: "icons/containers/bags/pack-leather-brown.webp", Burglary: "icons/containers/bags/pack-leather-black-brown.webp", Camping: "icons/containers/bags/pack-simple-leather-fur-tan.webp", Hunting: "icons/containers/bags/pack-leather-strapped-tan.webp", Writing: "icons/containers/bags/case-scroll-leather-tan.webp", Music: "icons/containers/bags/pack-engraved-leather-tan.webp", Fishing: "icons/containers/bags/duffel-simple-leather.webp", Healing: "icons/containers/bags/case-embossed-leather-tan.webp"
};

export function starterImage(entry) {
  const key = entry.nameKey.split(".").at(-2).replace(/Thrown$/, "");
  if (STARTER_IMAGES[key]) return STARTER_IMAGES[key];
  if (entry.type === "gear") {
    const packageType = Object.keys(PACKAGE_IMAGES).find(type => key.startsWith(type));
    if (packageType) return PACKAGE_IMAGES[packageType];
  }
  if (entry.type === "armor") return entry.system?.heft <= 3
    ? "icons/equipment/chest/breastplate-collared-leather-brown.webp"
    : entry.system?.heft <= 8
      ? "icons/equipment/chest/breastplate-banded-steel-grey.webp"
      : "icons/equipment/chest/breastplate-cuirass-steel-grey.webp";
  return entry.img;
}

function starterSourceKey(entry) {
  if (entry.type === "weapon") return {
    oneHandedLight: "TRUDVANG.Content.Source.Rulebook111",
    oneHandedHeavy: "TRUDVANG.Content.Source.Rulebook112",
    twoHanded: "TRUDVANG.Content.Source.Rulebook114",
    ranged: "TRUDVANG.Content.Source.Rulebook116"
  }[entry.system?.category];
  if (entry.type === "shield") return "TRUDVANG.Content.Source.Rulebook118";
  if (entry.type === "armor") return "TRUDVANG.Content.Source.Rulebook119";
  const key = entry.nameKey.split(".").at(-2);
  if (["SlaveClothes", "PoorClothes", "AverageClothes", "RichClothes", "RoyalAttire"].includes(key)) return "TRUDVANG.Content.Source.Rulebook126";
  if (key.includes("Kit") || key === "AdventureKit") return "TRUDVANG.Content.Source.Rulebook127";
  return entry.system?.sourceKey;
}

function localizedField(itemKey, field) {
  const key = `TRUDVANG.Content.Item.${itemKey}.${field}`;
  const value = game.i18n.localize(key);
  return value === key ? undefined : value;
}

function fallbackDescription(entry) {
  const itemKey = entry.nameKey.split(".").at(-2);
  const direct = game.i18n.localize(`TRUDVANG.Content.ItemDescription.${itemKey}`);
  if (direct !== `TRUDVANG.Content.ItemDescription.${itemKey}`) return direct;
  const key = entry.type === "weapon" ? `Weapon.${entry.system?.category}`
    : entry.type === "shield" ? "Shield"
      : entry.type === "armor" ? "Armor"
        : entry.type === "potion" ? "Extract"
          : itemKey.includes("Kit") || itemKey === "AdventureKit" ? `Package.${itemKey.replace(/(Small|Ordinary|Large|Basic|Standard|Complete|AdventureKit).*$/, "")}`
            : "Gear";
  const localized = game.i18n.localize(`TRUDVANG.Content.GenericDescription.${key}`);
  return localized === `TRUDVANG.Content.GenericDescription.${key}` ? "" : localized;
}

/**
 * Return the book paragraph recorded for a starter item, when one exists.
 * Throwing copies deliberately share the source paragraph of their base weapon.
 */
function documentedDescription(entry) {
  const itemKey = entry.nameKey?.split(".").at(-2)?.replace(/Thrown$/, "");
  if (!itemKey) return undefined;
  const baseKey = itemKey.replace(/(Small|Ordinary|Large)$/, "");
  const path = `TRUDVANG.Content.ItemDescription.${baseKey}`;
  const description = game.i18n.localize(path);
  if (description === path) return undefined;
  const size = itemKey.match(/(Small|Ordinary|Large)$/)?.[1];
  if (!size) return description;
  const penaltyPath = `TRUDVANG.Content.PackagePenalty.${size}`;
  const penalty = game.i18n.localize(penaltyPath);
  const availabilityPath = `TRUDVANG.Content.PackageAvailability.${size}`;
  const availability = game.i18n.localize(availabilityPath);
  const additions = [
    penalty === penaltyPath ? "" : penalty,
    availability === availabilityPath ? "" : availability
  ].filter(Boolean);
  return additions.length ? `${description}\n\n${additions.join("\n\n")}` : description;
}

function localizeTree(value) {
  if (Array.isArray(value)) return value.map(localizeTree);
  if (!value || typeof value !== "object") return value;
  const result = {};
  for (const [key, child] of Object.entries(value)) {
    if (key.endsWith("Key") && typeof child === "string") result[key.slice(0, -3)] = game.i18n.localize(child);
    else result[key] = localizeTree(child);
  }
  return result;
}

const starterKey = (nameKey) => typeof nameKey === "string" ? nameKey.replace(/\.Name$/, "") : undefined;
const flagOf = (document, key = "starterId") => document.getFlag(SYSTEM_ID, key);
const isLegacyWorldMagicCatalogItem = (item) => ["tablet", "spell", "divineFeat"].includes(item.type)
  && Boolean(item.system?.catalogId || flagOf(item, "catalogId"));
const normalizeLabel = (value) => String(value).toLowerCase()
  .replace(/œ/g, "oe").replace(/æ/g, "ae")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-z0-9]/g, "");

function activeLanguage() {
  return String(game.i18n.lang ?? "");
}

// Names this i18n key takes across shipped languages plus the active one — used to adopt
// documents created before imports were tracked by stable ids.
const langPackCache = new Map();
async function fetchLangPack(lang) {
  if (langPackCache.has(lang)) return langPackCache.get(lang);
  try {
    const response = await fetch(`systems/${SYSTEM_ID}/lang/${lang}.json`);
    const pack = response.ok ? await response.json() : {};
    langPackCache.set(lang, pack);
    return pack;
  } catch (error) {
    console.warn(`Trudvang Chronicles | Could not load ${lang}.json`, error);
    langPackCache.set(lang, {});
    return {};
  }
}
function resolveNested(pack, keyPath) {
  let node = pack;
  for (const part of keyPath.split(".")) {
    node = node?.[part];
    if (node === undefined) return undefined;
  }
  return typeof node === "string" ? node : undefined;
}

async function loadTranslations(keys) {
  const langs = [...new Set(["en", "fr", activeLanguage()].filter(Boolean))];
  const packs = [];
  for (const lang of langs) packs.push(await fetchLangPack(lang));
  const map = new Map();
  for (const key of keys) {
    const names = new Set();
    for (const pack of packs) {
      let node = pack;
      for (const part of key.split(".")) {
        node = node?.[part];
        if (node === undefined) break;
      }
      if (typeof node === "string" && node) names.add(node);
    }
    map.set(key, names);
  }
  return map;
}

const renamedOrCustom = (document, translations) => !translations.has(document.name);

// Folder presentation is declared as role names rather than raw values: colours come from
// the default theme palette so no folder carries a hardcoded hex, and permissions resolve
// against Foundry's ownership enumeration so the intent ("OBSERVER") stays readable in
// data/starter-content.json. Exported for the regression test that pins the Foundry shape.
export function folderColor(config) {
  if (!config.colorRole) return undefined;
  const palette = PALETTES[globalThis.game?.settings?.get?.("trudvang-chronicles", "colorPalette")] ?? PALETTES.default;
  const color = palette[config.colorRole];
  if (!color || !/^#[\da-f]{6}$/i.test(color)) throw new Error(`No solid palette colour for folder role ${config.colorRole}`);
  return color;
}

// Resolved per call: Foundry globals only exist inside the client, and importing this module
// from Node-side tooling must not evaluate them at load time.
export function folderOwnership(config) {
  if (!config.defaultRole) return undefined;
  // CONST.DOCUMENT_OWNERSHIP_LEVELS is the V14 enumeration ({NONE: 0, LIMITED: 1,
  // OBSERVER: 2, OWNER: 3}); CONST.ENTITY_PERMISSIONS does not exist in V14.
  // INHERIT (-1) is a fallback marker, never a folder default.
  const level = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.[config.defaultRole.toUpperCase()];
  if (typeof level !== "number" || level < 0) throw new Error(`Unknown default role for a folder: ${config.defaultRole}`);
  return {default: level};
}

/** GM-only starter folders replace their ownership on every import, which strips
 * the explicit player grants an earlier import may have left behind. */
export function gmOnlyFolder(config) {
  return config?.gmOnly === true || /\.GM(?:Items|Tables|Macros)$/.test(config?.nameKey ?? "");
}

// Resolves a starter folder when a call site has no folder map (e.g. the GM-entry repair
// path), so documents still land in the folder created by the last import.
function starterFolder(slug, type) {
  return game.folders.find(folder => folder.type === type && flagOf(folder, "starterId") === slug) ?? null;
}

async function upsertFolder(slug, config, translations, parent) {
  const localized = game.i18n.localize(config.nameKey);
  const legacySlugs = {equipment: ["gear"], protections: ["armor"]};
  const color = folderColor(config);
  const ownership = folderOwnership(config);
  const existing = game.folders.find(folder => folder.type === config.type && flagOf(folder, "starterId") === slug)
    ?? game.folders.find(folder => folder.type === config.type && legacySlugs[slug]?.includes(flagOf(folder, "starterId")))
    ?? game.folders.find(folder => folder.type === config.type && !flagOf(folder, "starterId") && translations.has(folder.name));
  if (existing) {
    const update = {[`flags.${SYSTEM_ID}.starterId`]: slug, folder: parent?.id ?? null};
    if (existing.name !== localized) update.name = localized;
    if (color && existing.color !== color) update.color = color;
    // Only folders that opt in carry a role, so this never touches per-user grants the GM
    // made on the other starter folders. GM-only folders replace their ownership
    // outright, which also strips any explicit player grant left over from an
    // earlier import.
    if (ownership) update.ownership = gmOnlyFolder(config)
      ? foundry.data.operators.ForcedReplacement.create(ownership) : ownership;
    await existing.update(update);
  }
  const createData = {name: localized, type: config.type, folder: parent?.id ?? null, sorting: "a", flags: {[SYSTEM_ID]: {starterId: slug}}};
  if (color) createData.color = color;
  if (ownership) createData.ownership = ownership;
  const canonical = existing ?? await Folder.create(createData);

  // Previous imports could leave empty duplicates named in another language — fold them into the canonical folder.
  const duplicates = game.folders.filter(folder => folder.id !== canonical.id
    && folder.type === config.type
    && !flagOf(folder, "starterId")
    && translations.has(folder.name));
  for (const duplicate of duplicates) {
    for (const child of duplicate.contents) await child.update({folder: canonical.id});
    await Folder.deleteDocuments([duplicate.id]);
  }
  return game.folders.get(canonical.id);
}

// Refreshes only presentation text/images on an existing document; numeric rules stay untouched.
function presentationUpdate(payload, key) {
  const update = {
    name: payload.name,
    img: payload.img,
    [`flags.${SYSTEM_ID}.starterId`]: key
  };
  for (const field of ["description", "source", "summary", "effect", "appearance", "preparation", "usage", "efficacy", "application", "duration"]) {
    if (payload.system?.[field] !== undefined) update[`system.${field}`] = payload.system[field];
  }
  return update;
}

async function upsertBaseItems(source, folders, translationsByKey, {prune = true} = {}) {
  const skippedTypes = ["tablet", "spell", "divineFeat"];
  const byKey = new Map(game.items.filter(item => flagOf(item)).map(item => [flagOf(item), item]));
  const obsolete = prune ? [...byKey.values()].filter(item => REMOVED_STARTER_ITEM_KEYS.has(flagOf(item))) : [];
  if (obsolete.length) await Item.deleteDocuments(obsolete.map(item => item.id));
  let updated = 0;
  let created = 0;
  for (const entry of source.items.filter(entry => !skippedTypes.includes(entry.type) && !REMOVED_STARTER_ITEM_KEYS.has(starterKey(entry.nameKey)))) {
    const key = starterKey(entry.nameKey);
    const payload = localizeTree(entry);
    delete payload.folderOverride;
    payload.img = starterImage(entry);
    const destination = destinationFolder(entry);
    // Folders that declare a default role also rule their content visibility: starter
    // items inside repeat the folder's default level (never the running user's level,
    // which would always read OWNER during the GM-run import), so folder and items
    // can never drift apart.
    const folderDefault = source.folders[destination] ? folderOwnership(source.folders[destination]) : undefined;
    payload.folder = folders[destination]?.id;
    if (folderDefault) payload.ownership = {...folderDefault};
    const bookDescription = documentedDescription(entry);
    const descriptionKey = entry.nameKey?.replace(/\.Name$/, ".Description");
    const description = descriptionKey ? game.i18n.localize(descriptionKey) : "";
    if (bookDescription) payload.system.description = bookDescription;
    else if (!payload.system?.description && description && description !== descriptionKey) payload.system.description = description;
    if (!payload.system?.description) payload.system.description = fallbackDescription(entry);
    const keyName = entry.nameKey.split(".").at(-2);
    const sourceKey = starterSourceKey(entry);
    if (sourceKey) payload.system.source = game.i18n.localize(sourceKey);
    if (entry.type === "potion") {
      for (const field of ["appearance", "preparation", "usage", "effect"]) {
        const value = localizedField(keyName, field[0].toUpperCase() + field.slice(1));
        if (value) payload.system[field] = value;
      }
      payload.system.efficacy ??= {};
      for (const [field, suffix] of Object.entries({mild: "Mild", moderate: "Moderate", strong: "Strong", total: "Total"})) {
        const value = localizedField(keyName, suffix);
        if (value) payload.system.efficacy[field] = value;
      }
    }
    const translations = translationsByKey.get(entry.nameKey);
    let existing = byKey.get(key)
      // Adopt documents imported before imports were tracked by stable ids.
      ?? game.items.find(item => !flagOf(item) && item.type === entry.type && translations?.has(item.name));
    if (existing) {
      const update = presentationUpdate(payload, key);
      update.folder = payload.folder;
      if (payload.ownership) update.ownership = destination === "gmItems" || gmOnlyFolder(source.folders[destination])
        ? foundry.data.operators.ForcedReplacement.create(payload.ownership) : payload.ownership;
      if (payload.system?.combatSpecialty && !existing.system?.combatSpecialty) update["system.combatSpecialty"] = payload.system.combatSpecialty;
      for (const key of ["lightBright", "lightDim"]) {
        if (payload.system?.[key] && !existing.system?.[key]) update["system." + key] = payload.system[key];
      }
      if (payload.system?.consumable === true) update["system.consumable"] = true;
      if (payload.system?.consequenceId) update["system.consequenceId"] = payload.system.consequenceId;
      // Leave player-renamed copies alone apart from artwork and wording refresh.
      if (renamedOrCustom(existing, translations)) delete update.name;
      await existing.update(update);
      updated++;
    } else {
      await Item.createDocuments([{...payload, flags: {[SYSTEM_ID]: {starterId: key}}}]);
      created++;
    }
  }
  return {updated, created};
}

// Keep recognized extract copies in character and NPC inventories in the selected language.
// Their rules and quantities remain individual to each inventory.
async function syncActorExtracts(source, translationsByKey) {
  const extracts = source.items.filter(entry => entry.type === "potion");
  const byKey = new Map(extracts.map(entry => [starterKey(entry.nameKey), entry]));
  const byName = new Map(extracts.flatMap(entry => [...(translationsByKey.get(entry.nameKey) ?? [])].map(name => [name, entry])));
  const byUuid = new Map(game.items.filter(item => item.type === "potion" && byKey.has(flagOf(item))).map(item => [item.uuid, byKey.get(flagOf(item))]));
  for (const actor of game.actors) {
    const updates = actor.items.filter(item => item.type === "potion").map(item => {
      const sourceUuid = item.getFlag("core", "sourceId") || item._stats?.compendiumSource;
      const entry = byKey.get(flagOf(item)) ?? byUuid.get(sourceUuid) ?? byName.get(item.name);
      if (!entry) return null;
      const canonical = game.items.find(candidate => candidate.type === "potion" && flagOf(candidate) === starterKey(entry.nameKey));
      if (!canonical) return null;
      const changes = {_id: item.id};
      const translations = translationsByKey.get(entry.nameKey);
      if (translations?.has(item.name) && item.name !== canonical.name) changes.name = canonical.name;
      for (const field of ["description", "source", "effect", "appearance", "preparation", "usage", "application", "duration", "consequenceId"]) {
        if (canonical.system[field] !== item.system[field]) changes[`system.${field}`] = canonical.system[field];
      }
      for (const stage of ["mild", "moderate", "strong", "total"]) {
        if (canonical.system.efficacy?.[stage] !== item.system.efficacy?.[stage]) changes[`system.efficacy.${stage}`] = canonical.system.efficacy?.[stage] ?? "";
      }
      return Object.keys(changes).length > 1 ? changes : null;
    }).filter(Boolean);
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }
}

// TEMPORARY WORLD MIGRATION — recognize older copies, including unlinked tokens.
// Remove with the development-world migration inventory once pre-release worlds are retired.
export async function syncStarterConsumables(source, translationsByKey) {
  const entries = source.items.filter(entry => entry.system?.consequenceId || entry.type === "gear" && entry.system?.consumable === true);
  const byKey = new Map(entries.map(entry => [starterKey(entry.nameKey), entry]));
  const byName = new Map(entries.flatMap(entry => [...(translationsByKey.get(entry.nameKey) ?? [])].map(name => [name, entry])));
  const byUuid = new Map(Array.from(game.items ?? []).filter(item => byKey.has(flagOf(item))).map(item => [item.uuid, byKey.get(flagOf(item))]));
  const actors = new Set(Array.from(game.actors ?? []));
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (token.actor) actors.add(token.actor);
  for (const actor of actors) {
    const updates = Array.from(actor.items ?? []).filter(item => ["gear", "potion"].includes(item.type)).flatMap(item => {
      const entry = byKey.get(flagOf(item)) || byUuid.get(item.getFlag?.("core", "sourceId") || item._stats?.compendiumSource) || byName.get(item.name);
      if (!entry || item.type !== entry.type) return [];
      const update = {_id: item.id};
      if (entry.system.consumable === true && item.system.consumable !== true) update["system.consumable"] = true;
      if (entry.system.consequenceId && item.system.consequenceId !== entry.system.consequenceId) update["system.consequenceId"] = entry.system.consequenceId;
      return Object.keys(update).length > 1 ? [update] : [];
    });
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }
}

// TEMPORARY WORLD MIGRATION — swap the broken version 81 defaults without overwriting custom images.
async function repairFarmExtractImages(source) {
  const oldImages = {
    RamslokFlower: "icons/consumables/plants/leaf-lobed-full-green.webp",
    Folfjoskante: "icons/consumables/plants/mushroom-capped-white-red.webp",
    Silvervandel: "icons/consumables/plants/leaf-lobed-full-green.webp"
  };
  const replacements = new Map(source.items.filter(entry => Object.hasOwn(oldImages, entry.system?.consequenceId))
    .map(entry => [entry.system.consequenceId, entry.img]));
  const replacement = item => {
    const id = item.system?.consequenceId || item.getFlag?.(SYSTEM_ID, "starterId")?.split(".").at(-1);
    return item.type === "potion" && item.img === oldImages[id] ? replacements.get(id) : undefined;
  };
  for (const item of game.items ?? []) {
    const img = replacement(item);
    if (img) await item.update({img});
  }
  const actors = new Set(game.actors ?? []);
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (token.actor) actors.add(token.actor);
  for (const actor of actors) {
    const updates = Array.from(actor.items ?? []).flatMap(item => {
      const img = replacement(item);
      return img ? [{_id: item.id, img}] : [];
    });
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }
}

// TEMPORARY WORLD MIGRATION — add missing inventory-effect templates to older
// starter copies. Preserve existing edits, disabled states and unrelated effects.
export async function syncStarterInventoryEffects(source, translationsByKey) {
  const entries = source.items.filter(entry => entry.effects?.some(effect => effect.transfer && effect.system?.activation === "inventory"));
  const byKey = new Map(entries.map(entry => [starterKey(entry.nameKey), entry]));
  const byName = new Map(entries.flatMap(entry => [...(translationsByKey.get(entry.nameKey) ?? [])].map(name => [name, entry])));
  const byUuid = new Map(Array.from(game.items ?? []).filter(item => byKey.has(flagOf(item))).map(item => [item.uuid, byKey.get(flagOf(item))]));
  const actors = new Set(Array.from(game.actors ?? []));
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (token.actor) actors.add(token.actor);
  const items = new Set([...Array.from(game.items ?? []), ...[...actors].flatMap(actor => Array.from(actor.items ?? []))]);
  for (const item of items) {
    const entry = byKey.get(flagOf(item)) ?? byUuid.get(item.getFlag("core", "sourceId") || item._stats?.compendiumSource) ?? byName.get(item.name);
    if (!entry || entry.type !== item.type) continue;
    const templates = localizeTree(entry.effects).filter(effect => effect.transfer && effect.system?.activation === "inventory");
    const missing = templates.filter(template => !Array.from(item.effects ?? []).some(effect =>
      (template.flags?.[SYSTEM_ID]?.starterEffectId && (effect.getFlag?.(SYSTEM_ID, "starterEffectId") ?? effect.flags?.[SYSTEM_ID]?.starterEffectId) === template.flags[SYSTEM_ID].starterEffectId)
      || (template.system?.stackId && effect.system?.stackId === template.system.stackId)));
    if (missing.length) await item.createEmbeddedDocuments("ActiveEffect", missing);
  }
}

// TEMPORARY WORLD MIGRATION — remove once pre-material development worlds
// have been updated. New catalogue and bestiary items already carry material.
export async function syncStarterArmorMaterials(source,translationsByKey){
 const entries=source.items.filter(entry=>entry.type==='armor'&&entry.system?.material);
 const byKey=new Map(entries.map(entry=>[starterKey(entry.nameKey),entry]));
 const byName=new Map(entries.flatMap(entry=>[...(translationsByKey.get(entry.nameKey)??[])].map(name=>[name,entry])));
 const byUuid=new Map(Array.from(game.items??[]).filter(item=>byKey.has(flagOf(item))).map(item=>[item.uuid,byKey.get(flagOf(item))]));
 const actors=new Set(Array.from(game.actors??[]));
 for(const scene of game.scenes??[])for(const token of scene.tokens??[])if(token.actor)actors.add(token.actor);
 const items=new Set([...Array.from(game.items??[]),...[...actors].flatMap(actor=>Array.from(actor.items??[]))]);
 for(const item of items){
  if(item.type!=='armor'||item.system?.material)continue;
  const entry=byKey.get(flagOf(item))??byUuid.get(item.getFlag?.('core','sourceId')||item._stats?.compendiumSource)??byName.get(item.name);
  if(entry)await item.update({'system.material':entry.system.material});
 }
}

// TEMPORARY WORLD MIGRATION — replace only the original 5/7 m pair on
// recognized starter lanterns, including copies on unlinked scene tokens.
async function updateStarterLanternRadii(source) {
  const nameKey = "TRUDVANG.Content.Item.Lantern.Name";
  const entry = source.items.find(item => item.nameKey === nameKey);
  if (!entry) return;
  const key = starterKey(nameKey);
  const names = (await loadTranslations([nameKey])).get(nameKey);
  const actors = new Set(game.actors ?? []);
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (token.actor) actors.add(token.actor);
  const worldItems = Array.from(game.items ?? []);
  const isLantern = item => flagOf(item) === key || (!flagOf(item) && names?.has(item.name));
  const sources = new Set(worldItems.filter(item => item.type === "gear" && isLantern(item)).map(item => item.uuid));
  const changes = {"system.lightBright": entry.system.lightBright, "system.lightDim": entry.system.lightDim};
  const needsUpdate = item => {
    if (item.type !== "gear" || item.system.lightBright !== 5 || item.system.lightDim !== 7) return false;
    const origin = item.getFlag("core", "sourceId") || item._stats?.compendiumSource;
    return isLantern(item) || (origin && sources.has(origin));
  };
  for (const item of worldItems.filter(needsUpdate)) await item.update(changes);
  for (const actor of actors) {
    const updates = Array.from(actor.items ?? []).filter(needsUpdate).map(item => ({_id: item.id, ...changes}));
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }
}

export async function rebuildTables(source, folders, translationsByKey) {
  const sourceKeys = new Set(source.tables.map(entry => starterKey(entry.nameKey)));
  const sourceNames = new Set(source.tables.flatMap(entry => [...(translationsByKey.get(entry.nameKey) ?? [])]));
  const stale = game.tables.filter(table => {
    const key = table.getFlag(SYSTEM_ID, "tableKey");
    if (key && sourceKeys.has(key)) return true;
    if (sourceNames.has(table.name)) return true;
    return !key && LEGACY_TABLE_KEYS.some(legacy => table.name === game.i18n.localize(`TRUDVANG.Content.Table.${legacy}.Name`));
  }).map(table => table.id);
  if (stale.length) await RollTable.deleteDocuments(stale);

  const tables = source.tables.map(entry => {
    // Extra flags declared on the entry (name tables carry their own metadata)
    // survive alongside the starter bookkeeping flags.
    const entryFlags = entry.flags ?? {};
    return {
      ...localizeTree(entry),
      folder: folders[entry.folder]?.id,
      ...(folderOwnership(source.folders[entry.folder] ?? {}) ? {ownership: folderOwnership(source.folders[entry.folder])} : {}),
      flags: {
        ...entryFlags,
        [SYSTEM_ID]: {...entryFlags[SYSTEM_ID], starterId: starterKey(entry.nameKey), tableKey: starterKey(entry.nameKey)}
      }
    };
  });
  await RollTable.createDocuments(tables);
}

/**
 * Creature feats are SIMPLE capacities: embedded ActiveEffects carrying just the feat
 * name + the French rule summary as description, no mechanics (empty changes, no
 * transfer). Attacks are DATA ONLY on system.attacks (lines of {attack, value} pairs).
 * Neither ever creates Items. Baked source: modules/creature-feats.mjs.
 */
function missingFeatPayloads(existingEffects, featNames) {
  const flagged = new Set(existingEffects.map(effect => effect.getFlag?.(SYSTEM_ID, "feat")).filter(Boolean));
  const named = new Set(existingEffects.map(effect => effect.name));
  return (featNames ?? [])
    .map(featEffectPayload)
    .filter(payload => payload
      && !flagged.has(payload.flags[SYSTEM_ID].feat)
      && !named.has(payload.name));
}

// Authoritative creature stats on the create payload; starter-content.json mirrors the
// same values so new worlds are correct even before this runs. Explicit JSON wins on
// conflicts so hand-tuned starters are never clobbered.
// TEMPORARY WORLD MIGRATION — legacy starter NPC data; new NPCs come from Bestiary packs.
function applyBakedCreatureStats(payload, key) {
  const baked = creatureDataForStarter(key);
  if (!baked || payload.type !== "npc") return;
  payload.system ??= {};
  if (baked.traits && Object.keys(baked.traits).length) {
    payload.system.traits = {...baked.traits, ...(payload.system.traits ?? {})};
  }
  if (baked.skills && Object.keys(baked.skills).length) {
    const skills = {...(payload.system.skills ?? {})};
    for (const [skill, value] of Object.entries(baked.skills)) {
      skills[skill] = {value, ...(skills[skill] ?? {})};
    }
    payload.system.skills = skills;
  }
  payload.system.resources ??= {};
  for (const [pool, amount] of [["body", baked.body], ["combat", baked.combat]]) {
    if (Number.isFinite(amount)) {
      payload.system.resources[pool] = {value: amount, max: amount, ...(payload.system.resources[pool] ?? {})};
    }
  }
  payload.system.details ??= {};
  if (Number.isFinite(baked.naturalArmor)) payload.system.details.naturalArmor ??= baked.naturalArmor;
  if (baked.fearFactor) payload.system.details.fearFactor ??= baked.fearFactor;
  if (baked.type && !payload.system.details.type) payload.system.details.type = baked.type;
  if (baked.move?.length && !(payload.system.details.move ?? []).length) {
    payload.system.details.move = foundry.utils.deepClone(baked.move);
  }
  payload.system.initiative ??= {};
  if (Number.isFinite(baked.initiativeBase) && !Number.isFinite(payload.system.initiative.base)) {
    payload.system.initiative.base = baked.initiativeBase;
  }
  if (Number.isFinite(baked.bodyMin) && !Number.isFinite(payload.system.details.bodyMin)) {
    payload.system.details.bodyMin = baked.bodyMin;
  }
  if (Number.isFinite(baked.bodyMax) && !Number.isFinite(payload.system.details.bodyMax)) {
    payload.system.details.bodyMax = baked.bodyMax;
  }
  if (baked.armor !== undefined && !(payload.system.details.armor ?? []).length) {
    payload.system.details.armor = foundry.utils.deepClone(baked.armor);
  }
  // The baked résumé wins on create so new actors open with the book text even
  // though starter-content.json still carries the legacy descriptionKey text.
  if (baked.description) payload.system.description = baked.description;
  if (baked.attacks?.length && !(payload.system.attacks ?? []).length) {
    payload.system.attacks = foundry.utils.deepClone(baked.attacks);
  }
  if (baked.skillTree?.length && !(payload.system.skillTree ?? []).length) {
    payload.system.skillTree = foundry.utils.deepClone(baked.skillTree);
  }
  payload.effects ??= [];
  for (const effect of missingFeatPayloads(payload.effects, baked.feats)) payload.effects.push(effect);
}

// Additive refresh for existing world NPCs: missing attacks lines, book skill-tree
// rows and feat effects are added, never duplicated and never overwriting tuned stats. The extended bestiary fields
// (details.type/move/bodyMin/armor, initiative.base, description résumé) heal the same
// way: filled only when empty/absent, so GM-tuned values survive. Re-running is idempotent.
// Pollution repair: a non-empty tree that exactly matches a DIFFERENT starter's book
// tree (e.g. actors duplicated from another creature) is overwritten with the own
// book tree — a GM tune never matches a book tree exactly, so tuned values survive.
const samePairList = (a, b) => (a ?? []).length === (b ?? []).length
  && (a ?? []).every((row, i) => row.name === b[i].name && Number(row.value) === Number(b[i].value) && (row.kind ?? null) === (b[i].kind ?? null));
export const sameComboList = (a, b) => (a ?? []).length === (b ?? []).length
  && (a ?? []).every((combo, i) => combo.length === b[i].length && combo.every((pair, j) => {
    const other = b[i][j];
    return pair.attack === other.attack && pair.action === other.action && pair.mode === other.mode
      && Number(pair.distance ?? 0) === Number(other.distance ?? 0) && Number(pair.value) === Number(other.value);
  }));
// TEMPORARY WORLD MIGRATION — complete historical starter copies without replacing custom stats.
async function syncNpcCreatureData(actor, key, {legacyDescriptions = new Set()} = {}) {
  const baked = creatureDataForStarter(key);
  if (!baked || actor.type !== "npc") return;
  console.info(`Trudvang Chronicles | NPC sync: "${actor.name}" key=${key} bakedTree=${baked.skillTree?.length ?? 0} currentTree=${(actor.system?.skillTree ?? []).length}`);
  const updates = {};
  const details = actor.system?.details ?? {};
  if (baked.type && !details.type) updates["system.details.type"] = baked.type;
  if (baked.move?.length && !(details.move ?? []).length) {
    updates["system.details.move"] = foundry.utils.deepClone(baked.move);
  }
  if (Number.isFinite(baked.initiativeBase) && !Number.isFinite(actor.system?.initiative?.base)) {
    updates["system.initiative.base"] = baked.initiativeBase;
  }
  // details.bodyMin defaults to 0 in the schema, which no book range uses: 0 still
  // means "never filled", so only a positive tuned value is preserved.
  if (Number.isFinite(baked.bodyMin) && !(Number(details.bodyMin) > 0)) {
    updates["system.details.bodyMin"] = baked.bodyMin;
  }
  // TEMPORARY WORLD MIGRATION — pre-39 NPCs have no bestiary upper bound.
  // Preserve positive custom bounds and never overwrite resources.body.max.
  if (Number.isFinite(baked.bodyMax) && !(Number(details.bodyMax) > 0)) {
    updates["system.details.bodyMax"] = baked.bodyMax;
  }
  if (baked.armor?.length && !(details.armor ?? []).length) {
    updates["system.details.armor"] = foundry.utils.deepClone(baked.armor);
  }
  // Description heals only untouched actors: empty or still carrying the legacy starter
  // text in any shipped language. GM-rewritten résumés are never clobbered.
  const currentDescription = String(actor.system?.description ?? "");
  if (baked.description && (!currentDescription.trim()
    || legacyDescriptions.has(currentDescription) || legacyDescriptions.has(currentDescription.trim()))) {
    updates["system.description"] = baked.description;
  }
  if (Object.keys(updates).length) await actor.update(updates);
  if (baked.attacks?.length && !(actor.system?.attacks ?? []).length) {
    await actor.update({"system.attacks": foundry.utils.deepClone(baked.attacks)});
  }
  // Book skill tree heals the same additive way: filled only when empty, so a
  // GM-tuned tree is never clobbered. Re-running is idempotent. Since NPC sheets
  // now persist GM book edits (name/value) to system.skillTree, a non-empty tree
  // is ALWAYS preserved as-is — the former foreign-tree duplicate repair is
  // intentionally not applied to skill trees (attacks keep theirs below).
  const seededTree = resolveNpcSkillTreeSync(actor.system?.skillTree, baked.skillTree);
  if (seededTree) {
    await actor.update({"system.skillTree": seededTree});
  }
  const currentAttacks = actor.system?.attacks ?? [];
  const foreignAttacks = currentAttacks.length && baked.attacks?.length && !sameComboList(currentAttacks, baked.attacks)
    && Object.values(CREATURE_NPC_DATA).some(other => other !== baked && sameComboList(currentAttacks, other.attacks));
  // TEMPORARY WORLD MIGRATION — rename only intact historical Galtir/Minokks
  // combinations. Earlier worlds used broad weapon categories, while current
  // data identifies the actual weapon; never replace a GM-edited allocation.
  const legacyLabelVariants = baked.creature === "Galtir" ? [
    {"Split axi (hache à une main)": "Arme légère"},
    {"Split axi (hache à une main)": "Arme"}
  ] : baked.creature === "Minokks" ? [
    {"Barda makir (masse de bataille)": "Arme lourde", "Tvei klubb (massue à deux mains)": "Arme à deux mains", "Grand bouclier en bois": "Bouclier"},
    {"Barda makir (masse de bataille)": "Armes à une main", "Tvei klubb (massue à deux mains)": "Armes à deux mains", "Grand bouclier en bois": "Bouclier"}
  ] : [];
  // TEMPORARY WORLD MIGRATION — replace only the exact old Minokks allocation;
  // a GM-edited combination (including a changed weapon or movement) is retained.
  const oldMinokksAttacks = baked.creature === "Minokks" ? foundry.utils.deepClone(baked.attacks) : null;
  if (oldMinokksAttacks) {
    oldMinokksAttacks[2][0].value = 12;
    oldMinokksAttacks[2][1].value = 11;
    oldMinokksAttacks[3][0].value = 15;
  }
  const obsoleteAttacks = currentAttacks.length && [baked.attacks, oldMinokksAttacks].filter(Boolean).some(version =>
    (version === oldMinokksAttacks && sameComboList(currentAttacks, version))
    || legacyLabelVariants.some(labels => sameComboList(currentAttacks,
      version.map(combo => combo.map(pair => ({...pair, attack: labels[pair.attack] ?? pair.attack}))))));
  if (foreignAttacks || obsoleteAttacks) await actor.update({"system.attacks": foundry.utils.deepClone(baked.attacks)});
  const missing = missingFeatPayloads([...actor.effects], baked.feats);
  if (missing.length) await actor.createEmbeddedDocuments("ActiveEffect", missing);
}

async function upsertActors(source, folders, translationsByKey) {
  let updated = 0;
  for (const entry of source.actors) {
    const key = starterKey(entry.nameKey);
    const payload = localizeTree(entry);
    payload.folder = folders[entry.folder]?.id;
    applyBakedCreatureStats(payload, key);
    const translations = translationsByKey.get(entry.nameKey);
    // Raw children carry the stable nameKeys; localizeTree strips them, so pair both lists by index.
    if (entry.type === "group") {
      const group = game.actors.find(actor => actor.type === "group" && flagOf(actor, "starterId") === key)
        ?? game.actors.find(actor => actor.type === "group" && !flagOf(actor, "starterId") && translations?.has(actor.name));
      const ownership = folderOwnership(source.folders[entry.folder]);
      if (group) {
        const update = {folder: payload.folder, ownership, ["flags." + SYSTEM_ID + ".starterId"]: key};
        if (!renamedOrCustom(group, translations)) update.name = payload.name;
        await group.update(update);
        updated++;
      } else {
        await Actor.createDocuments([{...payload, ownership, flags: {[SYSTEM_ID]: {starterId: key}}}]);
      }
      continue;
    }
    // TEMPORARY WORLD MIGRATION — the former NPC starter path is retained for legacy actors.
    const rawChildren = entry.items ?? [];
    let actor = game.actors.find(candidate => flagOf(candidate, "starterId") === key)
      ?? game.actors.find(candidate => !flagOf(candidate, "starterId") && translations?.has(candidate.name));
    if (!actor) {
      const children = rawChildren.map((rawChild, index) => ({
        ...(payload.items?.[index] ?? localizeTree(rawChild)),
        flags: {[SYSTEM_ID]: {starterId: starterKey(rawChild.nameKey)}}
      }));
      await Actor.createDocuments([{...payload, items: children, flags: {[SYSTEM_ID]: {starterId: key, inventoryInitialized: true}}}]);
      continue;
    }
    const update = {img: payload.img, folder: payload.folder, [`flags.${SYSTEM_ID}.starterId`]: key};
    if (!renamedOrCustom(actor, translations)) update.name = payload.name;
    await actor.update(update);
    // Legacy starter texts in every shipped language: only actors still carrying one
    // (or nothing) receive the baked résumé; GM-rewritten descriptions are preserved.
    const legacyDescriptions = translationsByKey.get(entry.system?.descriptionKey) ?? new Set();
    await syncNpcCreatureData(actor, key, {legacyDescriptions});
    // TEMPORARY WORLD MIGRATION — existing rows may still have FR names in an EN world.
    await initializeNpcCombatKnowledge(actor, payload.system.skillTree);

    // TEMPORARY WORLD MIGRATION — initialize only the creature model, not its
    // already placed tokens. Reimports never restore removed default equipment.
    await initializeNpcInventory(actor, (payload.items ?? []).map((child, index) => ({...child,
      flags: {...child.flags, [SYSTEM_ID]: {...child.flags?.[SYSTEM_ID], starterId: starterKey(rawChildren[index].nameKey)}}
    })));

    for (const [index, childPayload] of (payload.items ?? []).entries()) {
      const rawChild = rawChildren[index];
      if (!rawChild) break;
      if (actor.type === "npc" && isNpcEquipment(rawChild)) continue;
      const childKey = starterKey(rawChild.nameKey);
      const childTranslations = translationsByKey.get(rawChild.nameKey);
      const embedded = actor.items.find(item => flagOf(item, "starterId") === childKey)
        ?? actor.items.find(item => !flagOf(item, "starterId") && item.type === rawChild.type && childTranslations?.has(item.name));
      if (embedded) {
        const childUpdate = {img: childPayload.img, [`flags.${SYSTEM_ID}.starterId`]: childKey};
        if (!renamedOrCustom(embedded, childTranslations)) childUpdate.name = childPayload.name;
        if (childPayload.system?.description !== undefined) childUpdate["system.description"] = childPayload.system.description;
        await actor.updateEmbeddedDocuments("Item", [{_id: embedded.id, ...childUpdate}]);
      } else {
        await actor.createEmbeddedDocuments("Item", [{...childPayload, flags: {[SYSTEM_ID]: {starterId: childKey}}}]);
      }
    }
    updated++;
  }
  return updated;
}

const LEGACY_EQUIPMENT_IMAGES = new Set([
  "icons/svg/sword.svg", "icons/svg/shield.svg", "icons/weapons/axes/axe-battle-blackened.webp",
  "icons/weapons/crossbows/crossbow-heavy.webp", "icons/weapons/bows/bow-ornamental-carved-brown.webp",
  "icons/weapons/thrown/dagger-simple.webp", "icons/weapons/polearms/spear-simple-engraved.webp",
  "icons/weapons/thrown/dagger-ringed-steel.webp", "icons/weapons/swords/shortsword-guard.webp",
  "icons/weapons/maces/mace-spiked-simple.webp", "icons/weapons/swords/scimitar-guard-brown.webp",
  "icons/weapons/polearms/javelin-simple.webp", "icons/weapons/maces/mace-spiked-cube-wood.webp",
  "icons/weapons/axes/axe-battle-simple.webp", "icons/weapons/axes/axe-crooked-blackened.webp",
  "icons/weapons/maces/flail-cube-grey.webp", "icons/weapons/hammers/hammer-war-rounding.webp",
  "icons/weapons/maces/flail-ball-grey.webp", "icons/weapons/maces/mace-flanged-steel-grey.webp",
  "icons/weapons/swords/sword-broad-worn.webp", "icons/weapons/maces/flail-spiked-grey.webp",
  "icons/weapons/axes/axe-battle-broad-nooks.webp", "icons/weapons/thrown/throwing-pick.webp",
  "icons/weapons/swords/sword-runed-glowing.webp", "icons/weapons/polearms/spear-flared-steel.webp",
  "icons/weapons/swords/sword-guard-worn.webp", "icons/weapons/maces/flail-morning-star.webp",
  "icons/weapons/polearms/glaive-simple.webp", "icons/weapons/polearms/pike-flared-brown.webp",
  "icons/weapons/axes/axe-double-simple-brown.webp", "icons/weapons/maces/flail-spiked.webp",
  "icons/weapons/polearms/halberd-crescent-steel.webp", "icons/weapons/maces/mace-spiked-steel-wood.webp",
  "icons/weapons/swords/greatsword-guard.webp", "icons/weapons/bows/shortbow-recurve.webp",
  "icons/weapons/bows/longbow-recurve-brown.webp", "icons/weapons/thrown/throwing-stone.webp",
  "icons/weapons/thrown/throwing-rock.webp", "icons/weapons/crossbows/crossbow-simple-brown.webp",
  "icons/weapons/crossbows/crossbow-heavy-black.webp",
  "icons/equipment/shield/buckler-wooden-boss-brown.webp",
  "icons/equipment/shield/round-wooden-boss-steel-brown.webp",
  "icons/equipment/shield/kite-wooden-boss-steel-brown.webp",
  "icons/equipment/shield/buckler-boss-iron-wood-brown.webp",
  "icons/equipment/shield/round-wooden-reinforced-boss-steel.webp",
  "icons/equipment/shield/kite-wooden-boss-steel-red.webp",
  "icons/equipment/shield/buckler-iron-cross-gray.webp",
  "icons/equipment/shield/heater-steel-gray.webp", "icons/equipment/shield/scutum-steel-worn.webp",
  "icons/containers/bags/pack-leather-strapped-tan.webp"
]);

// TEMPORARY WORLD MIGRATION — replace only the generic weapon/shield icons on managed
// starter copies. Custom images, item rules, and quantities remain untouched.
async function syncStarterEquipmentImages(source) {
  const imageByStarterId = new Map(source.items
    .filter(item => ["weapon", "shield"].includes(item.type))
    .map(item => [starterKey(item.nameKey), item.img]));
  const actors = new Set(Array.from(game.actors ?? []));
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (token.actor) actors.add(token.actor);
  for (const actor of actors) {
    const updates = Array.from(actor.items ?? []).flatMap(item => {
      if (!["weapon", "shield"].includes(item.type) || !LEGACY_EQUIPMENT_IMAGES.has(item.img)) return [];
      const img = imageByStarterId.get(flagOf(item));
      return img && img !== item.img ? [{_id: item.id, img}] : [];
    });
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }
}

// Compendium packs are named bestiary-<lang>; they are discovered from the live registry so
// this path never duplicates the list declared in system.json nor imports the 500 kB
// generated catalogue module at startup.
function bestiaryPacks() {
  return [...game.packs.values()].filter(pack => /^bestiary-\w+$/.test(pack.metadata?.name ?? ""));
}

// Animals live only in the distributed Bestiary packs: a compendium document cannot be moved
// into a world folder, so the Animaux folder is populated with world copies that stay editable
// for the GM. Copies are tracked by `animalId` so reimports neither duplicate nor clobber them,
// and the GM's edits to a copy are never overwritten. TEMPORARY WORLD MIGRATION — this also
// backfills the folder into worlds created before CONTENT_VERSION 49; see
// docs/development-world-migrations.md.
async function importBestiaryAnimals(folders) {
  const folder = folders.animals;
  if (!folder) return 0;
  const packs = bestiaryPacks();
  if (!packs.length) {
    console.warn("Trudvang Chronicles | No bestiary compendium found in this world; the Animals folder stays empty.");
    return 0;
  }
  const pack = packs.find(candidate => candidate.metadata.name.endsWith(activeLanguage())) ?? packs[0];
  if (!pack) return 0;

  // The shipped pack stores the localised family label in `system.details.creatureType`
  // ("Animaux"), never the raw family, so the catalogue is the only reliable way to tell
  // animals apart. Loaded on demand: importing it statically would add ~500 kB to every
  // world startup for a path that only runs during the starter import.
  let animalIds;
  try {
    const {BESTIARY_ENTRIES} = await import("./bestiary-catalog-data.mjs");
    animalIds = new Set(BESTIARY_ENTRIES.filter(entry => entry.family === "animal").map(entry => entry.id));
  } catch (error) {
    console.warn("Trudvang Chronicles | Bestiary catalogue unavailable; the Animals folder stays empty.", error);
    return 0;
  }
  if (!animalIds.size) {
    console.warn("Trudvang Chronicles | No animal family in the bestiary catalogue; the Animals folder stays empty.");
    return 0;
  }

  // No query here: getDocuments filters on document data, where `type` is the actor
  // subtype ("npc"), not the document class. An Actor pack only ever holds actors, and
  // every other call site in this project loads it unfiltered.
  const all = await pack.getDocuments();
  const sources = all.filter(actor => animalIds.has(actor.getFlag(SYSTEM_ID, "bestiaryId")));
  if (!sources.length) {
    console.warn(`Trudvang Chronicles | Bestiary pack ${pack.metadata.name} holds ${all.length} actors but none of the ${animalIds.size} catalogue animals; the Animals folder stays empty.`);
    return 0;
  }

  const existingById = new Map(game.actors
    .filter(actor => actor.getFlag(SYSTEM_ID, "animalId"))
    .map(actor => [actor.getFlag(SYSTEM_ID, "animalId"), actor]));
  const toCreate = [];
  for (const source of sources) {
    const animalId = source.getFlag(SYSTEM_ID, "bestiaryId");
    if (existingById.has(animalId)) continue;
    const { _id, folder: _folder, sort: _sort, ownership, ...data } = source.toObject();
    toCreate.push({
      ...data,
      folder: folder.id,
      // Read-only for players, exactly like the Animaux folder itself: the copies inherit
      // the folder's own default level rather than restating it, so the two can never drift.
      // V14 Folder documents do not expose `ownership` as an instance property (unlike
      // `color`), so the recorded default is read back through the documented getUserLevel.
      // The GM is unaffected — Foundry always grants a GM full access.
      ownership: {default: folder.getUserLevel()},
      flags: {...data.flags, [SYSTEM_ID]: {...data.flags?.[SYSTEM_ID], animalId}}
    });
  }
  if (toCreate.length) await Actor.createDocuments(toCreate);
  console.info(`Trudvang Chronicles | ${sources.length} animals available in the Animals folder (${toCreate.length} imported, ${sources.length - toCreate.length} already present).`);
  return sources.length;
}

async function upsertJournals() {
  const folders = {};
  const translations = await loadTranslations(Object.values(JOURNAL_FOLDERS).map(config => config.nameKey));
  for (const [slug, config] of Object.entries(JOURNAL_FOLDERS)) {
    folders[slug] = await upsertFolder(slug, config, translations.get(config.nameKey),
      config.parent ? folders[config.parent] : undefined);
  }
  for (const payload of journalDocuments(folders)) {
    const existing = game.journal.find(entry => flagOf(entry) === payload.flags[SYSTEM_ID].starterId);
    if (existing) {
      await existing.update({name: payload.name, folder: payload.folder, [`flags.${SYSTEM_ID}.starterId`]: payload.flags[SYSTEM_ID].starterId});
      if (existing.pages.size) await existing.deleteEmbeddedDocuments("JournalEntryPage", [...existing.pages.keys()]);
      await existing.createEmbeddedDocuments("JournalEntryPage", payload.pages);
    }
    else await JournalEntry.create(payload);
  }
}

// TEMPORARY WORLD MIGRATION — updates the existing creation journals in place
// for versions 75–76. Other world documents and additional pages stay untouched.
async function refreshCreationJournalPages(folders) {
  for (const payload of journalDocuments({}, folders)) {
    const journal = game.journal.find(entry => flagOf(entry) === payload.flags[SYSTEM_ID].starterId);
    const page = journal?.pages.find(entry => entry.type === "text" && entry.name === payload.pages[0].name);
    const {content} = payload.pages[0].text;
    if (page && page.text.content !== content) await page.update({"text.content": content});
  }
}

// TEMPORARY WORLD MIGRATION — repairs a bilingual Skills compendium from
// development-world pack state by rebuilding it from the shared blueprints in
// modules/skill-pack-data.mjs, healing any stale LevelDB state left behind by earlier
// NEDB migrations or interrupted system updates. Not part of the normal startup path:
// shipped packs already contain this data, so this is a GM-triggered repair only.
// TEMPORARY WORLD MIGRATION — repair packs damaged by earlier development builds.
// Keep the blueprint ids when recreating both folders and items. Without keepId,
// newly generated folder ids leave every item's folder reference dangling.
export async function rebuildCompendiumFromBlueprints(pack, blueprints) {
  const FolderClass = foundry.utils.getDocumentClass("Folder");
  const ItemClass = foundry.utils.getDocumentClass("Item");
  const expectedFolders = new Map(blueprints.folders.map(folder => [folder._id, folder]));
  const expectedItems = new Map(blueprints.items.map(item => [item._id, item]));
  if (expectedFolders.size !== blueprints.folders.length || expectedItems.size !== blueprints.items.length
    || blueprints.folders.some(folder => folder.folder && !expectedFolders.has(folder.folder))
    || blueprints.items.some(item => item.folder && !expectedFolders.has(item.folder))) {
    throw new Error(`Compendium ${pack.collection}: invalid blueprint ids or folder references`);
  }
  const existing = await pack.getDocuments();
  if (existing.length) {
    try {
      await ItemClass.deleteDocuments(existing.map(document => document.id), {pack: pack.collection});
    } catch (error) {
      console.warn(`Trudvang Chronicles | Bulk item deletion failed in ${pack.collection}; retrying individually`, error);
      for (const document of await pack.getDocuments()) await document.delete();
    }
  }
  const folders = [...pack.folders.values()];
  if (folders.length) {
    try {
      await FolderClass.deleteDocuments(folders.map(folder => folder.id), {pack: pack.collection});
    } catch (error) {
      console.warn(`Trudvang Chronicles | Bulk folder deletion failed in ${pack.collection}; retrying individually`, error);
      for (const folder of [...pack.folders.values()]) await folder.delete();
    }
  }
  if ((await pack.getDocuments()).length || pack.folders.size) {
    throw new Error(`Compendium ${pack.collection}: old documents remain after deletion`);
  }
  const remainingFolders = new Map(expectedFolders);
  while (remainingFolders.size) {
    const ready = [...remainingFolders.values()].filter(folder => !folder.folder || pack.folders.has(folder.folder));
    if (!ready.length) throw new Error(`Compendium ${pack.collection}: circular folder hierarchy`);
    await FolderClass.createDocuments(ready.map(toCreateData), {pack: pack.collection, keepId: true});
    for (const folder of ready) remainingFolders.delete(folder._id);
  }
  await ItemClass.createDocuments(blueprints.items.map(toCreateData), {pack: pack.collection, keepId: true});
  const actualFolders = [...pack.folders.values()];
  const actualItems = await pack.getDocuments();
  const folderId = document => document.folder?.id ?? document.folder ?? null;
  if (actualFolders.length !== expectedFolders.size || actualItems.length !== expectedItems.size
    || actualFolders.some(folder => !expectedFolders.has(folder.id)
      || folderId(folder) !== (expectedFolders.get(folder.id)?.folder ?? null))
    || actualItems.some(item => !expectedItems.has(item.id)
      || folderId(item) !== (expectedItems.get(item.id)?.folder ?? null))) {
    throw new Error(`Compendium ${pack.collection}: rebuilt documents or folder assignments do not match the blueprints`);
  }
}

// Language text resolvers built from the fetched translation JSONs — not game.i18n,
// whose active locale may differ from the language pack being rebuilt.
function langResolvers(lang, fallback, {isFrench} = {}) {
  const localize = (keyPath, defaultValue = "") => {
    const value = resolveNested(lang, keyPath) ?? resolveNested(fallback, keyPath);
    return typeof value === "string" ? value : defaultValue;
  };
  // Resolve the key to its template before interpolating params, mirroring game.i18n.format.
  const format = (key, params) => {
    const template = resolveNested(lang, key) ?? resolveNested(fallback, key);
    const text = typeof template === "string" ? template : key;
    return Object.entries(params ?? {}).reduce((acc, [name, value]) => acc.split(`{${name}}`).join(String(value)), text);
  };
  return {localize, format, isFrench};
}

async function unlockPackWhile(pack, work) {
  // System-shipped packs are locked by default in v14+; unlock for the duration of the rebuild.
  const wasLocked = pack.locked;
  if (wasLocked) await pack.configure({locked: false});
  try {
    await work();
  } finally {
    if (wasLocked) await pack.configure({locked: true}).catch((error) => {
      console.warn(`Trudvang Chronicles | Could not re-lock compendium ${pack.collection}`, error);
    });
  }
}

export async function syncSkillPack(packId, language) {
  const pack = game.packs.get(`${SYSTEM_ID}.${packId}`);
  if (!pack) throw new Error(`Missing compendium ${SYSTEM_ID}.${packId}`);
  await unlockPackWhile(pack, async () => {
    const {localize} = langResolvers(await fetchLangPack(language), await fetchLangPack("en"));
    await rebuildCompendiumFromBlueprints(pack, buildSkillPackDocuments({localize, strict: true}));
  });
}

// TEMPORARY WORLD MIGRATION — repairs one bilingual Vitner or Religion compendium
// from the shared blueprints in
// modules/tablet-pack-data.mjs. Not part of the normal startup path: shipped packs
// already contain this data, so this is a GM-triggered repair only.
export async function syncTabletPack(packId, language, tabletType) {
  const pack = game.packs.get(`${SYSTEM_ID}.${packId}`);
  if (!pack) throw new Error(`Missing compendium ${SYSTEM_ID}.${packId}`);
  await unlockPackWhile(pack, async () => {
    const {localize, format, isFrench} = langResolvers(await fetchLangPack(language), await fetchLangPack("en"), {isFrench: () => language === "fr"});
    await rebuildCompendiumFromBlueprints(pack, buildTabletPackDocuments({localize, format, isFrench, tabletType, strict: true}));
  });
}

// TEMPORARY WORLD MIGRATION — manual GM repair entry point: rebuilds every knowledge compendium (Skills, Vitner,
// Religion) from the shared blueprints.
export async function repairKnowledgePacks() {
  ui.notifications.info(game.i18n.localize("TRUDVANG.Import.PacksRebuildStarted"));
  let rebuilt = 0;
  try {
    for (const {code, packName} of SKILL_PACKS) {
      await syncSkillPack(packName, code);
      rebuilt += 1;
    }
    for (const {code, packName, tabletType} of TABLET_PACKS) {
      await syncTabletPack(packName, code, tabletType);
      rebuilt += 1;
    }
  } catch (error) {
    console.error("Trudvang Chronicles | Knowledge compendium rebuild failed", error);
    ui.notifications.error(game.i18n.localize("TRUDVANG.Import.PacksRebuildFailed"));
    throw error;
  }
  ui.notifications.info(game.i18n.format("TRUDVANG.Import.PacksRebuilt", {packs: rebuilt}));
}

// Bumped independently of CONTENT_VERSION whenever the knowledge refresh matching or
// scope changes, so worlds that already ran an earlier pass re-run it exactly once.
// 17: first scope covering actor-embedded abilities and legacy copies without
// compendium provenance (items bought through the sheet were invisible to earlier runs).
const KNOWLEDGE_SYNC_VERSION = 17;

const normalizedLabel = (value) => String(value ?? "").trim().toLocaleLowerCase();

// One-time refresh of ability knowledge items living in the world: presentation text is
// healed against the current compendium contents and stale provenance ids are stamped
// or repointed at the current documents. Numeric rule state (levels, bonuses) stays
// untouched. This must cover far more than packs imports:
// - knowledge bought through the sheet (adjustCatalogKnowledge) is created without any
//   compendium provenance and lives embedded in actors, not in game.items;
// - pre-catalogue creations may even lack system.catalogId and are only recognisable
//   by their name and kind.
export async function syncImportedKnowledgeItems({force = false} = {}) {
  try {
    const done = Number(game.settings.get(SYSTEM_ID, "knowledgeSyncVersion") || 0);
    if (!force && done >= KNOWLEDGE_SYNC_VERSION) return false;

    // Index pack documents by catalogId (preferring the active language), plus every known
    // label across languages: labels detect user-renamed copies and also identify legacy
    // items that never carried a catalogId.
    const currentLocale = activeLanguage();
    const documentsByCatalog = new Map();
    const namesByCatalog = new Map();
    const documentsByName = new Map();
    for (const {code, packName} of SKILL_PACKS) {
      const pack = game.packs.get(`${SYSTEM_ID}.${packName}`);
      if (!pack) continue;
      for (const document of await pack.getDocuments()) {
        const catalogId = document.system?.catalogId;
        if (!catalogId) continue;
        if (!documentsByCatalog.has(catalogId) || code === currentLocale) documentsByCatalog.set(catalogId, document);
        if (!namesByCatalog.has(catalogId)) namesByCatalog.set(catalogId, new Set());
        namesByCatalog.get(catalogId).add(document.name);
        const nameKey = normalizedLabel(document.name);
        if (!documentsByName.has(nameKey)) documentsByName.set(nameKey, document);
      }
    }

    // Match every owned copy: unowned world items plus each ability embedded in an actor.
    const targets = [];
    const collect = (container) => {
      const items = container.items ?? container;
      for (const item of items) {
        if (item.type !== "ability") continue;
        let match = null;
        if (item.system.catalogId) {
          match = documentsByCatalog.get(item.system.catalogId) ?? null;
        } else {
          const candidate = documentsByName.get(normalizedLabel(item.name));
          // Kind equality keeps same-named custom entries of other kinds untouched.
          if (candidate && candidate.system.kind === item.system.kind) match = candidate;
        }
        if (match) targets.push({item, match});
      }
    };
    collect(game.items);
    for (const actor of game.actors) collect(actor);

    let updated = 0;
    for (const {item, match} of targets) {
      const changes = {
        img: match.img,
        "system.description": match.system.description,
        "system.summary": match.system.summary,
        "_stats.compendiumSource": match.uuid
      };
      if (!item.system.catalogId) changes["system.catalogId"] = match.system.catalogId;
      if (item.getFlag("core", "sourceId")) changes["flags.core.sourceId"] = match.uuid;
      // Leave player-renamed copies alone apart from artwork and wording refresh.
      if (namesByCatalog.get(match.system.catalogId)?.has(item.name)) changes.name = match.name;
      // Skip fields that already carry the target value so healthy content is not rewritten.
      for (const key of Object.keys(changes)) {
        if (String(foundry.utils.getProperty(item, key) ?? "") === String(changes[key] ?? "")) delete changes[key];
      }
      if (!Object.keys(changes).length) continue;
      await item.update(changes);
      updated++;
    }
    await game.settings.set(SYSTEM_ID, "knowledgeSyncVersion", KNOWLEDGE_SYNC_VERSION);
    if (updated) ui.notifications.info(game.i18n.format("TRUDVANG.Notification.KnowledgeSynced", {count: updated}));
    return updated > 0;
  } catch (error) {
    console.error("Trudvang Chronicles | Knowledge import sync failed", error);
    return false;
  }
}

// Global script Macro opening the generic situation-roll dialog (`game.trudvang.
// rollGenericSituation()`). It lives directly in the world — no compendium — so
// players can drag it to their hotbar. Lookup is by stable flag, so repeated runs
// never duplicate it; a macro the GM deleted is recreated on the next GM entry.
const GENERIC_SITUATION_MACRO_FLAG = "generic-situation";
const GENERIC_SITUATION_COMMAND = "await game.trudvang.rollGenericSituation();";
const TRAIT_SITUATION_MACRO_FLAG = "trait-situation";
const TRAIT_SITUATION_COMMAND = "await game.trudvang.requestTraitSituationRoll();";
const TRAIT_SITUATION_IMAGE = "systems/trudvang-chronicles/assets/icons/shield-halved.svg";

export async function ensureGenericSituationMacro(folder) {
  try {
    const target = folder ?? starterFolder("macros", "Macro");
    const flagged = game.macros.find(macro => macro.getFlag(SYSTEM_ID, "macro") === GENERIC_SITUATION_MACRO_FLAG);
    if (flagged) {
      // TEMPORARY WORLD MIGRATION — worlds created before the starter Macros folder existed
      // keep their macro at the root until the next install.
      if (target && flagged.folder !== target.id) await flagged.update({folder: target.id});
      return flagged;
    }
    const name = game.i18n.localize("TRUDVANG.Macro.SituationRoll");
    const translations = await loadTranslations(["TRUDVANG.Macro.SituationRoll"]);
    const knownNames = translations.get("TRUDVANG.Macro.SituationRoll") ?? new Set([name]);
    // Adopt an untracked copy (e.g. dragged from the former v0.34.0 compendium
    // packs) instead of creating a duplicate, mirroring the starter-content
    // adoption of legacy documents by their localized names.
    const adopted = game.macros.find(macro => macro.type === "script"
      && !macro.getFlag(SYSTEM_ID, "macro")
      && knownNames.has(macro.name));
    if (adopted) {
      const update = {
        command: GENERIC_SITUATION_COMMAND,
        img: "icons/svg/d20.svg",
        [`flags.${SYSTEM_ID}.macro`]: GENERIC_SITUATION_MACRO_FLAG
      };
      if (adopted.name !== name) update.name = name;
      if (target) update.folder = target.id;
      await adopted.update(update);
      return adopted;
    }
    const [created] = await Macro.createDocuments([{
      name,
      type: "script",
      scope: "global",
      command: GENERIC_SITUATION_COMMAND,
      img: "icons/svg/d20.svg",
      folder: target?.id ?? null,
      flags: {[SYSTEM_ID]: {macro: GENERIC_SITUATION_MACRO_FLAG}}
    }]);
    return created;
  } catch (error) {
    console.error("Trudvang Chronicles | Generic situation macro creation failed", error);
    return null;
  }
}

export async function ensureUtilityMacros() {
  const players = await upsertFolder("macros", {nameKey: "TRUDVANG.Content.Folder.Macros", type: "Macro", defaultRole: "OWNER"}, new Set(["Macros", "Joueurs", "Players"]));
  const gm = await upsertFolder("gm-macros", {nameKey: "TRUDVANG.Content.Folder.GMMacros", type: "Macro", colorRole: "accent", defaultRole: "NONE"}, new Set(["Maitre de jeu", "Maître de jeu", "Game Master"]));
  // TEMPORARY WORLD MIGRATION — remove historical per-user grants from the GM folder.
  const grants = Object.keys(gm.ownership ?? {}).filter(key => key !== "default");
  if (grants.length) await gm.update({ownership: foundry.data.operators.ForcedReplacement.create({default: 0})});
  for (const [id, key, command, img, folder, permission] of [
    ["generic-situation", "SituationRoll", GENERIC_SITUATION_COMMAND, "icons/svg/d20.svg", players, 3],
    ["trait-situation", "TraitSituationRoll", TRAIT_SITUATION_COMMAND, TRAIT_SITUATION_IMAGE, gm, 0],
    ["generic-damage", "DamageRoll", "await game.trudvang.rollGenericDamage();", "icons/svg/sword.svg", players, 3],
    ["generic-fear", "FearRoll", "await game.trudvang.rollGenericFear();", "icons/svg/terror.svg", players, 3],
    ["request-situation", "RequestSituation", "await game.trudvang.requestGenericSituationRoll();", "icons/svg/d20.svg", gm, 0],
    ["advance-day", "AdvanceDuration", "await game.trudvang.advanceDuration();", "systems/trudvang-chronicles/assets/icons/advance-day.svg", gm, 0],
    ["request-environment", "RequestEnvironment", "await game.trudvang.requestEnvironmentRoll();", "systems/trudvang-chronicles/assets/icons/environment.svg", gm, 0],
    ["request-skill-roll", "ProposeSkillRoll", "await game.trudvang.requestSkillRoll();", "icons/svg/d20.svg", gm, 0]
  ]) {
    const data = {name: game.i18n.localize(`TRUDVANG.Macro.${key}`), type: "script", scope: "global", command, img,
      folder: folder.id, ownership: {default: permission}, flags: {[SYSTEM_ID]: {macro: id}}};
    const existing = game.macros.find(macro => macro.getFlag(SYSTEM_ID, "macro") === id);
    if (existing) {
      // TEMPORARY WORLD MIGRATION — refresh old starter macro names, locations and access.
      // Ownership is a complete mapping: per-key deletion operators fail its
      // V14 validation. Replace the mapping atomically using the supported API.
      data.ownership = foundry.data.operators.ForcedReplacement.create(data.ownership);
      await existing.update(data);
    } else await Macro.createDocuments([data]);
  }
}

export async function ensureTraitSituationMacro() {
  try {
    const target = starterFolder("macros", "Macro");
    const name = game.i18n.localize("TRUDVANG.Macro.TraitSituationRoll");
    // TEMPORARY WORLD MIGRATION — rename existing resistance macros and adopt
    // unflagged copies still carrying the old bilingual trait-roll name.
    const translations = await loadTranslations(["TRUDVANG.Macro.TraitSituationRoll", "TRUDVANG.Macro.LegacyTraitSituationRoll"]);
    const knownNames = new Set([
      name,
      ...(translations.get("TRUDVANG.Macro.TraitSituationRoll") ?? []),
      ...(translations.get("TRUDVANG.Macro.LegacyTraitSituationRoll") ?? [])
    ]);
    const flagged = game.macros.find(macro => macro.getFlag(SYSTEM_ID, "macro") === TRAIT_SITUATION_MACRO_FLAG);
    if (flagged) {
      const update = {};
      if (knownNames.has(flagged.name) && flagged.name !== name) update.name = name;
      if (flagged.img !== TRAIT_SITUATION_IMAGE) update.img = TRAIT_SITUATION_IMAGE;
      if (target && flagged.folder !== target.id) update.folder = target.id;
      if (Object.keys(update).length) await flagged.update(update);
      return flagged;
    }
    const adopted = game.macros.find(macro => macro.type === "script"
      && !macro.getFlag(SYSTEM_ID, "macro")
      && knownNames.has(macro.name));
    if (adopted) {
      const update = {
        command: TRAIT_SITUATION_COMMAND,
        img: TRAIT_SITUATION_IMAGE,
        [`flags.${SYSTEM_ID}.macro`]: TRAIT_SITUATION_MACRO_FLAG
      };
      if (adopted.name !== name) update.name = name;
      if (target) update.folder = target.id;
      await adopted.update(update);
      return adopted;
    }
    const [created] = await Macro.createDocuments([{
      name,
      type: "script",
      scope: "global",
      command: TRAIT_SITUATION_COMMAND,
      img: TRAIT_SITUATION_IMAGE,
      folder: target?.id ?? null,
      flags: {[SYSTEM_ID]: {macro: TRAIT_SITUATION_MACRO_FLAG}}
    }]);
    return created;
  } catch (error) {
    console.error("Trudvang Chronicles | Trait situation macro creation failed", error);
    return null;
  }
}

const DEFAULT_SCENE_BACKGROUND = "systems/trudvang-chronicles/assets/maps/rudvang_map.webp";
const WELCOME_SCENE_LEVELS = [
  {nameKey: "TRUDVANG.Content.Scene.WelcomeCall", src: "systems/trudvang-chronicles/assets/maps/avantlappel.webp", bottom: 0, top: 4},
  {nameKey: "TRUDVANG.Content.Scene.WelcomeArrival", src: "systems/trudvang-chronicles/assets/maps/appel.webp", bottom: 4, top: 8}
];

// `scene.levels` is an embedded collection — numeric indexing (`levels[0]`) and `get(0)`
// both miss, but mapping it yields the plain data array, the same shape setSceneBackground
// writes back.
function sceneBackgroundSrc(scene) {
  return scene?.levels.map(level => level.toObject())[0]?.background?.src;
}

// A scene with no thumbnail is a blank entry in the sidebar, and Foundry only rebuilds the
// thumbnail when its background actually changes — so the import has to say what it found.
function reportScene(scene, label) {
  const src = sceneBackgroundSrc(scene);
  console.info(`Trudvang Chronicles | ${label}: ${scene
    ? `background ${src ?? "none"}, thumbnail ${scene.thumb ? "present" : "absent"}`
    : "not created"}.`);
  return scene;
}

function setSceneBackground(scene, src) {
  const levels = scene.levels.map(level => level.toObject());
  if (levels.length === 0) {
    levels.push({name: "Niveau", elevation: {top: 4, bottom: 0}, background: {color: "#999999", src, tint: "#ffffff", alphaThreshold: 0.75}});
  } else {
    levels[0].background = {...levels[0].background, src};
  }
  return {levels};
}

function welcomeSceneLevels(scene) {
  const existing = scene?.levels.map(level => level.toObject()) ?? [];
  const levels = WELCOME_SCENE_LEVELS.map((config, index) => {
    const level = existing[index] ?? {};
    return {
      ...level,
      name: game.i18n.localize(config.nameKey),
      elevation: {bottom: config.bottom, top: config.top},
      background: {
        ...level.background,
        color: level.background?.color ?? "#999999",
        src: config.src,
        tint: level.background?.tint ?? "#ffffff",
        alphaThreshold: level.background?.alphaThreshold ?? 0.75
      }
    };
  });
  // Keep any levels added by the GM beyond the two managed starter levels.
  return [...levels, ...existing.slice(WELCOME_SCENE_LEVELS.length)];
}

function welcomeSceneNeedsUpdate(scene) {
  const levels = scene?.levels.map(level => level.toObject()) ?? [];
  return WELCOME_SCENE_LEVELS.some((config, index) => {
    const level = levels[index];
    return !level
      || level.name !== game.i18n.localize(config.nameKey)
      || level.background?.src !== config.src
      || Number(level.elevation?.bottom) !== config.bottom
      || Number(level.elevation?.top) !== config.top;
  });
}

// A starter scene gains its sidebar thumbnail only when someone draws it on the canvas;
// `createThumbnail` is the documented, canvas-independent way. Refreshed for scenes the
// importer just created or whose background it just changed — any existing thumbnail there
// is by definition outdated. Custom thumbnails of untouched scenes are never clobbered.
async function refreshSceneThumbnail(scene) {
  try {
    const {thumb} = await scene.createThumbnail();
    if (thumb && thumb !== scene.thumb) await scene.update({thumb});
  } catch (error) {
    console.warn(`Trudvang Chronicles | Thumbnail generation failed for scene "${scene.name}"; Foundry will rebuild it when the scene is drawn.`, error);
  }
}

async function upsertDefaultScene() {
  const name = game.i18n.localize("TRUDVANG.Content.Scene.WorldMap");
  const existing = game.scenes.find(scene => scene.getFlag(SYSTEM_ID, "starterId") === "world-map")
    ?? game.scenes.find(scene => !scene.getFlag(SYSTEM_ID, "starterId") && scene.name === name);
  if (existing) {
    let backgroundChanged = false;
    if (sceneBackgroundSrc(existing) !== DEFAULT_SCENE_BACKGROUND) {
      await existing.update(setSceneBackground(existing, DEFAULT_SCENE_BACKGROUND));
      backgroundChanged = true;
    }
    if (backgroundChanged || !existing.thumb) await refreshSceneThumbnail(existing);
    return reportScene(existing, "World map scene");
  }
  const [created] = await Scene.createDocuments([{
    name,
    width: 2514,
    height: 1629,
    grid: {distance: 1, units: "m"},
    levels: [{name: "Niveau", elevation: {top: 4, bottom: 0}, background: {color: "#999999", src: DEFAULT_SCENE_BACKGROUND, tint: "#ffffff", alphaThreshold: 0.75}}],
    navigation: true,
    navOrder: 0,
    flags: {[SYSTEM_ID]: {starterId: "world-map"}}
  }]);
  await refreshSceneThumbnail(created);
  return reportScene(created, "World map scene");
}

async function upsertWelcomeScene({activate = true} = {}) {
  const name = game.i18n.localize("TRUDVANG.Content.Scene.Welcome");
  const existing = game.scenes.find(scene => scene.getFlag(SYSTEM_ID, "starterId") === "welcome")
    ?? game.scenes.find(scene => !scene.getFlag(SYSTEM_ID, "starterId") && scene.name === name);
  if (existing) {
    const updates = {};
    const backgroundsChanged = welcomeSceneNeedsUpdate(existing);
    if (backgroundsChanged) {
      updates.levels = welcomeSceneLevels(existing);
    }
    if (!existing.navigation) updates.navigation = true;
    if (existing.navOrder !== 0) updates.navOrder = 0;
    if (Object.keys(updates).length) await existing.update(updates);
    if (backgroundsChanged || !existing.thumb) await refreshSceneThumbnail(existing);
    if (activate) await existing.activate();
    return reportScene(existing, "Welcome scene");
  }
  const [created] = await Scene.createDocuments([{
    name,
    width: 4096,
    height: 2272,
    navigation: true,
    navOrder: 0,
    grid: {distance: 1, units: "m"},
    levels: welcomeSceneLevels(),
    flags: {[SYSTEM_ID]: {starterId: "welcome"}}
  }]);
  if (activate) await created.activate();
  await refreshSceneThumbnail(created);
  return reportScene(created, "Welcome scene");
}

// TEMPORARY WORLD MIGRATION — normalize pre-0.115.0 default reapplications.
// Change behavior only: preserve active copies, modifiers, stages and clocks.
export async function migrateEffectReapplicationDefaults() {
  const actors = new Set(Array.from(game.actors ?? []));
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (token.actor) actors.add(token.actor);
  const effects = new Set();
  const visit = document => {for (const effect of document.effects ?? []) effects.add(effect);};
  for (const item of game.items ?? []) visit(item);
  for (const actor of actors) {visit(actor); for (const item of actor.items ?? []) visit(item);}
  for (const effect of effects) if (["base", "effect"].includes(effect.type) && effect.system?.stacking === "stack" && !isGradedState(effect)) {
    await effect.update({"system.stacking": "refresh"});
  }
}

export async function importStarterContent({force = false} = {}) {
  const activeGM = game.users?.activeGM;
  if (!force && activeGM && activeGM.id !== game.user?.id) return false;
  try {
    const installed = Number(game.settings.get(SYSTEM_ID, "starterContentVersion") || 0);
    const importedLocale = String(game.settings.get(SYSTEM_ID, "starterContentLocale") || "");
    const currentLocale = activeLanguage();
    if (!force && installed >= CONTENT_VERSION && importedLocale === currentLocale) return false;
    // TEMPORARY WORLD MIGRATION — version 80 needs only the farm extracts. Versions 74–79 also need the previous partial update.
    const partialUpdate = !force && installed >= 74 && installed <= 81 && importedLocale === currentLocale;
    const extractsOnly = partialUpdate && installed === 80;
    // TEMPORARY WORLD MIGRATION — version 82 needs only the new lantern ranges.
    const lanternOnly = !force && installed === 82 && importedLocale === currentLocale;
    if (installed < 62) await migrateEffectReapplicationDefaults();

    if (!partialUpdate && !lanternOnly) ui.notifications.info(game.i18n.localize("TRUDVANG.Import.Started"));
    const response = await fetch(`systems/${SYSTEM_ID}/data/starter-content.json`);
    if (!response.ok) throw new Error(`Starter content request failed: ${response.status}`);
    const source = await response.json();
    if (installed > 0 && installed < 83) await updateStarterLanternRadii(source);
    if (lanternOnly) {
      await game.settings.set(SYSTEM_ID, "starterContentVersion", CONTENT_VERSION);
      return true;
    }
    // TEMPORARY WORLD MIGRATION — version 81 already contains the four plants. Change only their broken images.
    if (installed > 0 && installed < 82) await repairFarmExtractImages(source);
    if (partialUpdate && installed === 81) {
      await game.settings.set(SYSTEM_ID, "starterContentVersion", CONTENT_VERSION);
      return true;
    }

    const folderKeys = Object.values(source.folders).map(config => config.nameKey);
    const docKeys = [
      ...source.items.filter(entry => !["tablet", "spell", "divineFeat"].includes(entry.type)).map(entry => entry.nameKey),
      ...source.tables.map(entry => entry.nameKey),
      ...source.actors.flatMap(entry => [entry.nameKey, ...(entry.items ?? []).map(child => child.nameKey)]),
      // Legacy actor starter texts, used to recognise untouched NPC descriptions during sync.
      ...source.actors.map(entry => entry.system?.descriptionKey).filter(Boolean)
    ];
    const translationsByKey = await loadTranslations([...folderKeys, ...docKeys]);

    const folders = {};
    // TEMPORARY WORLD MIGRATION — keep the active scene and other installed content for this narrow update.
    const legacyFolders = ["characters", "gmItems", "gmNature", "weaponsLight", "weaponsHeavy", "weaponsTwoHanded", "weaponsRanged", "shields"];
    const folderEntries = Object.entries(source.folders).filter(([slug]) => !partialUpdate || slug === "extracts"
      || !extractsOnly && legacyFolders.includes(slug));
    for (const [slug, config] of folderEntries) folders[slug] = await upsertFolder(slug, config, translationsByKey.get(config.nameKey), config.parent ? folders[config.parent] : undefined);
    if (partialUpdate) {
      const farmExtracts = source.items.filter(item => Object.hasOwn(FIXED_EXTRACTS, item.system?.consequenceId));
      if (extractsOnly) {
        await upsertBaseItems({...source, items: farmExtracts}, folders, translationsByKey, {prune: false});
        await game.settings.set(SYSTEM_ID, "starterContentVersion", CONTENT_VERSION);
        return true;
      }
      if (installed < 76) await refreshCreationJournalPages(installed === 74 ? ["archetypes", "religions"] : ["archetypes"]);
      const legacyItems = source.items.filter(item => item.system?.catalogId === OVERLOAD_ID || ["weapon", "shield"].includes(item.type));
      const newContent = {...source, items: [...legacyItems, ...farmExtracts],
        actors: source.actors.filter(actor => actor.type === "group")};
      await upsertBaseItems(newContent, folders, translationsByKey, {prune: false});
      await upsertActors(newContent, folders, translationsByKey);
      await syncStarterEquipmentImages(source);
      if (game.scenes && globalThis.Scene) {
        await upsertDefaultScene();
        await upsertWelcomeScene({activate: false});
      }
      await game.settings.set(SYSTEM_ID, "starterContentVersion", CONTENT_VERSION);
      return true;
    }

    const {created, updated} = await upsertBaseItems(source, folders, translationsByKey);
    await syncActorExtracts(source, translationsByKey);
    await syncStarterConsumables(source, translationsByKey);
    await syncStarterArmorMaterials(source, translationsByKey);
    await syncStarterInventoryEffects(source, translationsByKey);

    // TEMPORARY WORLD MIGRATION — documented in docs/development-world-migrations.md.
    // Tablettes and their powers are now supplied by the Vitner/Religion compendiums;
    // remove only the obsolete world-level catalogue copies, never actor-owned magic.
    const obsoleteCatalog = game.items.filter(isLegacyWorldMagicCatalogItem);
    if (obsoleteCatalog.length) await Item.deleteDocuments(obsoleteCatalog.map(item => item.id));
    const catalogDocuments = TABLET_CATALOG.flatMap(tablet => [tabletItemData(tablet), ...tablet.powers.map(power => powerItemData(power, tablet))]);

    await rebuildTables(source, folders, translationsByKey);
    await upsertActors(source, folders, translationsByKey);
    await syncStarterEquipmentImages(source);
    const pregeneratedActors = await installPregeneratedActors(source.items, folders.npcs, localizeTree);
    await importBestiaryAnimals(folders);
    await upsertJournals();
    await upsertDefaultScene();
    await upsertWelcomeScene();
    await ensureGenericSituationMacro(folders.macros);
    await ensureUtilityMacros();

    // TEMPORARY WORLD MIGRATION: before v0.23.0, purpose-built throwing weapons
    // were stored as the throwing specialty itself. Restore their melee profile
    // and mark them with the dedicated flag used by the current attack modes.
    const meleeSpecialtyForCategory = category => ({
      oneHandedLight: "oneHandedLightWeapons",
      oneHandedHeavy: "oneHandedHeavyWeapons",
      twoHanded: "twoHandedWeapons"
    })[category] || "oneHandedLightWeapons";
    const throwingWeaponChanges = item => item.type === "weapon" && item.system.combatSpecialty === "throwingWeapons"
      ? {"system.combatSpecialty": meleeSpecialtyForCategory(item.system.category), "system.isThrowingWeapon": true}
      : null;
    for (const item of game.items) {
      const changes = throwingWeaponChanges(item);
      if (changes) await item.update(changes);
    }
    for (const actor of game.actors) {
      const updates = actor.items.map(item => {
        const changes = throwingWeaponChanges(item);
        return changes ? {_id: item.id, ...changes} : null;
      }).filter(Boolean);
      if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
    }

    const obsoleteWorldKnowledge = game.items.filter(item => item.type === "ability" && item.system.catalogId === "vitnerWeavers");
    if (obsoleteWorldKnowledge.length) await Item.deleteDocuments(obsoleteWorldKnowledge.map(item => item.id));

    // Refresh world ability texts (descriptions/summaries) against the current localization.
    // Each field is healed independently: a legacy item can carry an up-to-date description
    // with an empty/collapsed summary (the pre-0.2.8 shape), which must still be repaired.
    const catalogText = (catalogId, suffix) => {
      const key = `TRUDVANG.Content.Ability.${catalogId}.${suffix}`;
      const text = game.i18n.localize(key);
      return text === key ? "" : text;
    };
    const abilityTextChanges = (item) => {
      const description = catalogText(item.system.catalogId, "Description");
      const summary = catalogText(item.system.catalogId, "Summary");
      const changes = {};
      if (description && description !== item.system.description) changes["system.description"] = description;
      if (summary && (!item.system.summary || item.system.summary === item.system.description)) changes["system.summary"] = summary;
      return Object.keys(changes).length ? changes : null;
    };
    for (const item of game.items.filter(item => item.type === "ability" && item.system.catalogId)) {
      const changes = abilityTextChanges(item);
      if (changes) await item.update(changes);
    }

    // Fold orphaned ability copies (no catalogId but an official label) into the catalog:
    // the first occurrence gets linked, exact duplicates of a linked knowledge are removed.
    const labelIndex = new Map();
    for (const [skillKey, disciplines] of Object.entries(TRUDVANG.knowledgeTree)) {
      for (const discipline of disciplines) {
        const entries = [
          {...discipline, kind: "discipline", parentSkill: skillKey},
          ...discipline.specialties.map(specialty => ({...specialty, kind: "specialty", parentSkill: skillKey, parentDiscipline: discipline.name}))
        ];
        for (const entry of entries) {
          for (const language of ["fr", "en"]) {
            const name = resolveNested(await fetchLangPack(language), entry.label);
            if (name) labelIndex.set(normalizeLabel(name), entry);
          }
        }
      }
    }
    for (const scope of [game.items, ...game.actors.map(actor => actor.items)]) {
      const linked = new Map([...scope].filter(item => item.type === "ability" && item.system.catalogId).map(item => [item.system.catalogId, item]));
      for (const item of [...scope]) {
        if (item.type !== "ability" || item.system.catalogId) continue;
        const entry = labelIndex.get(normalizeLabel(item.name));
        if (!entry) continue;
        const canonical = linked.get(entry.id);
        if (canonical && canonical.id !== item.id) { await item.delete(); continue; }
        const changes = {"system.catalogId": entry.id, "system.kind": entry.kind, "system.parentSkill": entry.parentSkill, "system.rollBonus": entry.rollBonus ?? (entry.kind === "specialty" ? 2 : 1)};
        if (entry.parentDiscipline) changes["system.parentDiscipline"] = entry.parentDiscipline;
        await item.update(changes);
        linked.set(entry.id, item);
      }
    }

    const catalogById = new Map(catalogDocuments.map(document => [document.system.catalogId, document]));
    for (const actor of game.actors) {
      const updates = actor.items.map(item => {
        const match = catalogById.get(item.system.catalogId || item.getFlag(SYSTEM_ID, "catalogId"));
        if (match) {
          const changes = {_id: item.id};
          if (match.system.description !== item.system.description) changes["system.description"] = match.system.description;
          if (match.system.source !== item.system.source) changes["system.source"] = match.system.source;
          if (item.type === "tablet" && match.type === "tablet") {
            // TEMPORARY WORLD MIGRATION — existing actor tablets predate these fields.
            for (const field of ["summary", "swedishName", "negation"]) {
              if (match.system[field] !== item.system[field]) changes[`system.${field}`] = match.system[field];
            }
            for (const type of ["hvitavitner", "vaagrivitner", "morkvitner"]) {
              if (Number(match.system.affinity[type]) !== Number(item.system.affinity?.[type])) {
                changes[`system.affinity.${type}`] = match.system.affinity[type];
              }
            }
          }
          if (["spell", "divineFeat"].includes(item.type) && item.type === match.type) {
            // TEMPORARY WORLD MIGRATION — copies learned before catalogue v32 lack these fields.
            for (const field of ["summary", "swedishName", "duration", "range", "weavingTime", "dailyActivation", "spellType", "isRune", "powerLevels"]) {
              if (JSON.stringify(match.system[field]) !== JSON.stringify(item.system[field])) changes[`system.${field}`] = match.system[field];
            }
            if (match.system.isRune && Number(item.system.cost) !== 0) changes["system.cost"] = 0;
          }
          return Object.keys(changes).length > 1 ? changes : null;
        }
        if (item.type !== "ability") return null;
        const changes = abilityTextChanges(item);
        return changes ? {_id: item.id, ...changes} : null;
      }).filter(Boolean);
      if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
    }

    // Structural classification added with linked Combat Point pools. Only canonical
    // starter weapons are repaired automatically; custom ranged weapons remain a GM choice.
    const starterWeaponPools = new Map([
      ["TRUDVANG.Content.Item.HuntingBow", "bowsSlings"],
      ["TRUDVANG.Content.Item.Longbow", "bowsSlings"],
      ["TRUDVANG.Content.Item.Crossbow", "crossbow"]
    ]);
    for (const actor of game.actors) {
      const updates = actor.items.filter(item => item.type === "weapon" && !item.system.combatSpecialty)
        .map(item => ({_id: item.id, "system.combatSpecialty": starterWeaponPools.get(flagOf(item))}))
        .filter(update => update["system.combatSpecialty"]);
      if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
    }

    // The Skills compendiums ship as compiled packs with the system and update with it;
    // they are no longer rebuilt at runtime (see syncSkillPack / repairKnowledgePacks).

    // TEMPORARY WORLD MIGRATION — normalize every weapon Item's
    // system.range.short/long to finite integers (schema requires non-nullable
    // integers). Numeric strings ("50"→50, trim whitespace, accept "50m"/"50 m"→50),
    // leading-number parse ("10/20"→10), anything else ("" / null / undefined /
    // NaN / junk → 0), clamp min 0. Covers world Items (game.items) AND
    // actor-embedded weapons. Idempotent, GM-only (runs inside the GM-gated
    // importStarterContent startup path), per-document try/catch so one bad doc
    // can't abort the run. Update ONLY when a change is needed.
    const normalizeWeaponRangeValue = (value) => {
      if (typeof value === "number") {
        if (!Number.isFinite(value)) return 0;
        return Math.max(0, Math.trunc(value));
      }
      if (typeof value === "string") {
        const match = value.trim().match(/-?\d+/);
        if (!match) return 0;
        const parsed = Number.parseInt(match[0], 10);
        if (!Number.isFinite(parsed)) return 0;
        return Math.max(0, parsed);
      }
      return 0;
    };
    const normalizeWeaponRanges = async () => {
      let repaired = 0;
      let scanned = 0;
      const normalizeOne = async (item, persist) => {
        if (item?.type !== "weapon") return;
        const range = item.system?.range;
        if (!range) return;
        scanned++;
        try {
          const short = normalizeWeaponRangeValue(range.short);
          const long = normalizeWeaponRangeValue(range.long);
          const shortNeeds = !Number.isInteger(range.short) || range.short !== short;
          const longNeeds = !Number.isInteger(range.long) || range.long !== long;
          if (!shortNeeds && !longNeeds) return;
          const changes = {};
          if (shortNeeds) changes["system.range.short"] = short;
          if (longNeeds) changes["system.range.long"] = long;
          await persist(changes);
          repaired++;
        } catch (error) {
          console.warn(`Trudvang Chronicles | Weapon range repair failed for "${item?.name ?? item?.id}"`, error);
        }
      };
      for (const item of game.items) {
        await normalizeOne(item, (changes) => item.update(changes));
      }
      for (const actor of game.actors) {
        const updates = [];
        for (const item of actor.items) {
          if (item?.type !== "weapon") continue;
          const range = item.system?.range;
          if (!range) continue;
          scanned++;
          try {
            const short = normalizeWeaponRangeValue(range.short);
            const long = normalizeWeaponRangeValue(range.long);
            const changes = {_id: item.id};
            if (!Number.isInteger(range.short) || range.short !== short) changes["system.range.short"] = short;
            if (!Number.isInteger(range.long) || range.long !== long) changes["system.range.long"] = long;
            if (Object.keys(changes).length > 1) updates.push(changes);
          } catch (error) {
            console.warn(`Trudvang Chronicles | Weapon range repair failed for "${item?.name ?? item?.id}" on actor "${actor?.name ?? actor?.id}"`, error);
          }
        }
        if (updates.length) {
          try {
            await actor.updateEmbeddedDocuments("Item", updates);
            repaired += updates.length;
          } catch (error) {
            console.warn(`Trudvang Chronicles | Weapon range repair failed for actor "${actor?.name ?? actor?.id}"`, error);
          }
        }
      }
      console.info(`Trudvang Chronicles | Weapon ranges normalized: ${repaired} repaired of ${scanned} scanned`);
    };
    await normalizeWeaponRanges();

    // Persist the version only after every repair step succeeded, so a partial
    // failure re-runs the whole pass on the next world entry.
    await game.settings.set(SYSTEM_ID, "starterContentVersion", CONTENT_VERSION);
    await game.settings.set(SYSTEM_ID, "starterContentLocale", currentLocale);
    ui.notifications.info(game.i18n.format("TRUDVANG.Import.Complete", {
      items: updated + created,
      tables: source.tables.length,
      actors: source.actors.length + pregeneratedActors
    }));
    return true;
  } catch (error) {
    console.error("Trudvang Chronicles | Starter content import failed", error);
    ui.notifications.error(game.i18n.localize("TRUDVANG.Import.Failed"));
    return false;
  }
}
