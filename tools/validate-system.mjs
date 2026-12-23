import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {join, relative} from "node:path";
import {spawnSync} from "node:child_process";
import {FIXED_EXTRACTS} from "../modules/rules/consumable-effects.mjs";

const root = process.cwd();
const failures = [];
const tokenArtAudit = spawnSync(process.execPath, ["tools/generate-token-art.mjs", "--check"], {cwd: root, encoding: "utf8"});
if (tokenArtAudit.status !== 0) failures.push(`NPC token artwork audit failed: ${tokenArtAudit.stderr || tokenArtAudit.stdout}`);
const sacredEquipmentAudit=spawnSync(process.execPath,['tools/generate-sacred-equipment.mjs','--check'],{cwd:root,encoding:'utf8'});
if(sacredEquipmentAudit.status!==0)failures.push(sacredEquipmentAudit.stderr||sacredEquipmentAudit.stdout);
if (existsSync(join(root, "game doc/fr/trudvang-creatures-fr.json"))) {
  const result = spawnSync(process.execPath, ["tools/generate-npc-inventories.mjs", "--check"], {cwd: root, encoding: "utf8"});
  if (result.status !== 0) failures.push(`NPC inventory source audit failed: ${result.stderr || result.stdout}`);
  const attackResult = spawnSync(process.execPath, ["game doc/tools/normalize-prepared-attacks.mjs", "--check"], {cwd: root, encoding: "utf8"});
  if (attackResult.status !== 0) failures.push(`Prepared attack names still use broad categories: ${attackResult.stderr || attackResult.stdout}`);
  const bestiaryResult = spawnSync(process.execPath, ["tools/generate-bestiary-data.mjs", "--check"], {cwd: root, encoding: "utf8"});
  if (bestiaryResult.status !== 0) failures.push(`Bestiary source audit failed: ${bestiaryResult.stderr || bestiaryResult.stdout}`);
}
const powerSources = ["game doc/fr/trudvang-powers-fr.json", "game doc/en/trudvang-powers-en.json"];
const availablePowerSources = powerSources.filter(path => existsSync(join(root, path)));
if (availablePowerSources.length === 1) failures.push("Both FR and EN power source JSON files are required for a local catalogue audit.");
else if (availablePowerSources.length === 2) {
  const result = spawnSync(process.execPath, ["tools/generate-power-catalog.mjs", "--check"], {cwd: root, encoding: "utf8"});
  if (result.status !== 0) failures.push(`Power source audit failed: ${result.stderr || result.stdout}`);
}

const abilitySources = ["game doc/fr/trudvang-feats-fr.json", "game doc/en/trudvang-feats-en.json"];
const availableAbilitySources = abilitySources.filter(path => existsSync(join(root, path)));
if (availableAbilitySources.length === 1) failures.push("Both FR and EN creature ability sources are required for a local reference audit.");
else if (availableAbilitySources.length === 2) {
  const result = spawnSync(process.execPath, ["tools/generate-creature-ability-data.mjs", "--check"], {cwd: root, encoding: "utf8"});
  if (result.status !== 0) failures.push(`Creature ability source audit failed: ${result.stderr || result.stdout}`);
}
if (availablePowerSources.length === 2 && availableAbilitySources.length === 2) {
  const result = spawnSync(process.execPath, ["tools/generate-transformation-data.mjs", "--check"], {cwd: root, encoding: "utf8"});
  if (result.status !== 0) failures.push(`Transformation source audit failed: ${result.stderr || result.stdout}`);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(join(root, path), "utf8"));
  } catch (error) {
    failures.push(`${path}: ${error.message}`);
    return {};
  }
}

function flattenValues(object, prefix = "", output = new Map()) {
  for (const [key, value] of Object.entries(object || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) flattenValues(value, path, output);
    else output.set(path, value);
  }
  return output;
}

function walkFiles(directory, suffix) {
  const found = [];
  for (const entry of readdirSync(join(root, directory))) {
    const path = join(root, directory, entry);
    if (statSync(path).isDirectory()) found.push(...walkFiles(relative(root, path), suffix));
    else if (path.endsWith(suffix)) found.push(path);
  }
  return found;
}

function flatten(object, prefix = "", output = new Set()) {
  for (const [key, value] of Object.entries(object || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) flatten(value, path, output);
    else output.add(path);
  }
  return output;
}

function collectKeyFields(value, output = []) {
  if (Array.isArray(value)) value.forEach(child => collectKeyFields(child, output));
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key.endsWith("Key") && typeof child === "string") output.push(child);
      collectKeyFields(child, output);
    }
  }
  return output;
}

const system = readJson("system.json");
if (system.socket !== true) failures.push("system.json must enable the socket used by shared chat cards and other multiplayer actions.");
const language = readJson("lang/en.json");
const french = readJson("lang/fr.json");
const content = readJson("data/starter-content.json");
if (existsSync(join(root, "game doc/fr/trudvang-creatures-fr.json"))) {
  const creatures = readJson("game doc/fr/trudvang-creatures-fr.json");
  const {CREATURE_NPC_DATA} = await import("../modules/creature-feats.mjs");
  for (const actor of content.actors.filter(entry => entry.type === "npc")) {
    const key = actor.nameKey.replace(/\.Name$/, "");
    const baked = CREATURE_NPC_DATA[key];
    if (!baked) continue;
    const source = creatures.find(creature => creature.name === baked.creature);
    if (!source || JSON.stringify(baked.attacks) !== JSON.stringify(source.attacks)
      || JSON.stringify(actor.system.attacks) !== JSON.stringify(source.attacks)) {
      failures.push(`${key}: prepared attacks differ between FR source, baked NPC data, and starter actor`);
    }
  }
}
const localization = flatten(language);
const frenchLocalization = flatten(french);

const languageValues = flattenValues(language);
globalThis.game = {
  i18n: {
    lang: "en",
    has: key => languageValues.has(key),
    localize: key => languageValues.get(key) ?? key,
    format: (key, params) => Object.entries(params || {}).reduce(
      (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
      languageValues.get(key) ?? key
    )
  }
};
const {getPowerSummary, TABLET_CATALOG} = await import("../modules/tablet-catalog.mjs");

const expectedTabletCounts = {vitner: 14, gerbanis: 6, ealdTradition: 6, tenetNid: 6, haminges: 6, thuuldom: 17, toikalokke: 3, joaringFaith: 4};
const actualTabletCounts = {};
const catalogIds = new Set();
for (const tablet of TABLET_CATALOG) {
  const family = tablet.religion || "vitner";
  actualTabletCounts[family] = (actualTabletCounts[family] || 0) + 1;
  if (catalogIds.has(tablet.id)) failures.push(`Duplicate tablet catalogue id: ${tablet.id}`);
  catalogIds.add(tablet.id);
  for (const power of tablet.powers) {
    if (catalogIds.has(power.id)) failures.push(`Duplicate power catalogue id: ${power.id}`);
    catalogIds.add(power.id);
    if (power.level < 1 || power.level > 5) failures.push(`Invalid level for ${power.name}: ${power.level}`);
    const summary = getPowerSummary(power);
    if (!summary || summary.length < 20 || summary.length > 280 || /Produces the magical effect|TYPES OF ANIMALS|SIZE MODIFIERS|PDF page/i.test(summary)) failures.push(`Invalid quick summary for ${power.name}: ${summary}`);
  }
}
for (const [family, count] of Object.entries(expectedTabletCounts)) if (actualTabletCounts[family] !== count) failures.push(`${family} must contain ${count} tablets, found ${actualTabletCounts[family] || 0}.`);
  if (TABLET_CATALOG.reduce((total, tablet) => total + tablet.powers.length, 0) !== 428) failures.push("The complete tablet catalogue must contain 428 spell/divine-power entries.");

try {
  readFileSync(join(root, "template.json"));
  failures.push("template.json must not be present; use native System Data Models instead.");
} catch {
  // Expected: template.json was removed in favor of registered TypeDataModel classes.
}

for (const documentName of ["Actor", "Item"]) {
  if (!system.documentTypes?.[documentName]) failures.push(`system.json is missing documentTypes.${documentName}`);
}

for (const key of collectKeyFields(content)) {
  if (!localization.has(key)) failures.push(`Missing localization key: ${key}`);
  if (!frenchLocalization.has(key)) failures.push(`Missing French localization key: ${key}`);
}

const bundledAssetPrefix = "systems/" + system.id + "/assets/";
for (const item of content.items ?? []) {
  if (!item.img?.startsWith(bundledAssetPrefix)) continue;
  if (!existsSync(join(root, "assets", item.img.slice(bundledAssetPrefix.length)))) {
    failures.push("Missing bundled starter item image: " + item.nameKey + " (" + item.img + ")");
  }
}

// Every extract field is displayed on the sheet or in the use result, including old inventory copies.
for (const extract of (content.items || []).filter(item => item.type === "potion")) {
  const id = extract.nameKey.split(".").at(-2);
  const fields = ["Description", "Appearance", "Preparation", "Usage", "Effect"];
  if (!Object.hasOwn(FIXED_EXTRACTS, extract.system?.consequenceId)) fields.push("Mild", "Moderate", "Strong", "Total");
  for (const field of fields) {
    const englishText = language.TRUDVANG?.Content?.Item?.[id]?.[field];
    const frenchText = french.TRUDVANG?.Content?.Item?.[id]?.[field];
    if (!englishText || !frenchText) failures.push(`Missing bilingual ${field} for extract ${id}.`);
    else if (englishText === frenchText) failures.push(`Untranslated ${field} for extract ${id}.`);
    if (englishText?.length > 5000 || frenchText?.length > 5000) failures.push(`Suspiciously long ${field} for extract ${id}.`);
  }
}

for (const key of localization) if (!frenchLocalization.has(key)) failures.push(`Missing French localization key: ${key}`);
for (const key of frenchLocalization) if (!localization.has(key)) failures.push(`Missing English localization key: ${key}`);

const requiredTables = new Map([
  ["fatal-magic-effects", 29], ["fatal-failure-effects", 11], ["extract-stage", 4], ["stormlander-traits", 40],
  ["huvfurwurm-head-regeneration", 17],
  // Name tables, FR Rules pp. 67-68: prefixes plus gendered suffixes, or one affix
  // pool for dwarves and trolls.
  ["stormlander-names", 30], ["mittlander-names", 30], ["virann-names", 30], ["dwarf-names", 22],
  ["troll-names", 36], ["wildfolk-names", 30], ["elf-names", 30]
]);
if (content.tables?.length !== requiredTables.size) failures.push(`Starter content must contain exactly ${requiredTables.size} rule tables.`);
for (const table of content.tables || []) {
  const id = table.flags?.["trudvang-chronicles"]?.starterId;
  const expectedResults = requiredTables.get(id);
  if (!expectedResults) failures.push(`Unexpected starter Roll Table: ${id || table.nameKey || "unknown"}`);
  else if (table.results?.length !== expectedResults) failures.push(`${id} must contain ${expectedResults} results.`);
  const sorted = [...(table.results || [])].sort((a, b) => a.range[0] - b.range[0]);
  // Foundry V14's table preflight treats a zero lower bound as unset.
  const headRegeneration = id === "huvfurwurm-head-regeneration";
  if (headRegeneration && table.formula !== "2d10") failures.push("Head regeneration must roll 2d10.");
  let next = headRegeneration ? 2 : 1;
  for (const result of sorted) {
    if (result.range?.[0] !== next) failures.push(`${id} has a gap or overlap before ${result.range?.[0]}.`);
    next = Number(result.range?.[1]) + 1;
  }
  if (next !== (headRegeneration ? 21 : 1000)) failures.push(`${id} does not cover its full roll range.`);
}

const glossary = readFileSync(join(root, "lang/GLOSSARY.md"), "utf8");
function collectGlossaryKeys(object, prefix = "") {
  const output = [];
  for (const [key, value] of Object.entries(object || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) output.push(...collectGlossaryKeys(value, path));
    else if ((!path.startsWith("TRUDVANG.Content.Power.") || path.endsWith(".Name"))
      && !(path.startsWith("TRUDVANG.Content.") && path.endsWith(".Summary"))) output.push(path);
  }
  return output;
}
for (const key of collectGlossaryKeys(language)) {
  if (!glossary.includes(`\`${key}\``)) failures.push(`Glossary is missing localization key: ${key}`);
}

const localAssetPattern = /systems\/trudvang-chronicles\/([^"']+)/g;
const contentText = readFileSync(join(root, "data/starter-content.json"), "utf8");
const modelText = readFileSync(join(root, "modules/data-models.mjs"), "utf8");
const combatPoolResolverText = readFileSync(join(root, "modules/rules/combat-pool-resolver.mjs"), "utf8");
const characterSheetText = readFileSync(join(root, "templates/actor/character-sheet.hbs"), "utf8");
const actorSheetText = readFileSync(join(root, "modules/sheets/actor-sheet.mjs"), "utf8");
const actorDocumentText = readFileSync(join(root, "modules/documents/actor.mjs"), "utf8");
const diceText = readFileSync(join(root, "modules/dice.mjs"), "utf8");
if (!characterSheetText.includes('data-action="adjust-trait"') || characterSheetText.includes("lookup ../system.traits key")) {
  failures.push("Character traits must use the validated creation controls and the root sheet data.");
}
if (!actorSheetText.includes("getWeaponActionState(item)") || actorSheetText.includes("catBonusMap")) {
  failures.push("The character sheet must display current weapon actions through the actor's shared equipment resolver state.");
}
const damageRollResolverText = readFileSync(join(root, "modules/rules/damage-roll-resolver.mjs"), "utf8");
if (!actorSheetText.includes("resolveDamage({item, actor: this.actor})") || !diceText.includes("prepareDamageRoll({actor, item")
  || !damageRollResolverText.includes("resolveDamage({item, actor")) {
  failures.push("Damage display and rolls must use the shared equipment resolver.");
}
if (!diceText.includes("await damageRollDialog({item, profile})") || !diceText.includes("if (!response) return null;")) {
  failures.push("Damage rolls must wait for confirmation and never roll when the dialog is cancelled.");
}
if (!actorSheetText.includes("resolveCombatActionModifier({item, actor: this.actor})") || !actorDocumentText.includes("resolveCombatActionModifier({item:")) {
  failures.push("Shield-hand display and rolls must use the shared equipment resolver.");
}
if (!modelText.includes("combatPools: combatPoolsSchema()") || !actorDocumentText.includes("resolveCombatPools({actor: this, item:")) {
  failures.push("Actors and weapon actions must use distinct linked Combat Point pools.");
}
if (!combatPoolResolverText.includes('id === "shieldParry"') || !combatPoolResolverText.includes('id === specialtyPool')) {
  failures.push("Combat Point eligibility must retain shield-parry and weapon-specialty restrictions.");
}
if (actorDocumentText.includes('update({"system.resources.combat.value"')) {
  failures.push("Weapon actions must never spend the deprecated aggregate Combat Point resource.");
}
for (const [documentName, types] of Object.entries(system.documentTypes || {})) {
  const exportedMap = documentName === "Actor" ? "ACTOR_DATA_MODELS" : documentName === "Item" ? "ITEM_DATA_MODELS" : null;
  if (!exportedMap) continue;
  const mapStart = modelText.indexOf(`export const ${exportedMap}`);
  if (mapStart < 0) {
    failures.push(`Missing ${exportedMap} export for documentTypes.${documentName}`);
    continue;
  }
  const mapText = modelText.slice(mapStart, modelText.indexOf(";", mapStart) + 1);
  for (const type of Object.keys(types)) {
    if (!new RegExp(`\\b${type}\\s*:`).test(mapText)) failures.push(`No registered data model found for ${documentName}.${type}`);
  }
}
for (const match of contentText.matchAll(localAssetPattern)) {
  try { readFileSync(join(root, match[1])); }
  catch { failures.push(`Missing asset: ${match[1]}`); }
}

for (const path of [...walkFiles("modules", ".mjs"), join(root, "trudvang.mjs")]) {
  const result = spawnSync(process.execPath, ["--check", path], {encoding: "utf8"});
  if (result.status !== 0) failures.push(`${relative(root, path)}: ${result.stderr.trim()}`);
}

for (const configured of [...(system.esmodules || []), ...(system.styles || []), ...((system.languages || []).map(entry => entry.path))]) {
  try { readFileSync(join(root, configured)); }
  catch { failures.push(`Missing system.json target: ${configured}`); }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log(`Validated Trudvang system ${system.version}: ${content.items.length} items, ${content.tables.length} tables, ${content.actors.length} actors.`);
