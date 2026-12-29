import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";

const get = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);

globalThis.foundry = {data: {operators: {ForcedReplacement: class {static create(value) {return {value};}}}},
  applications: {handlebars: {renderTemplate: async () => ""}}};
globalThis.CONST = {DOCUMENT_OWNERSHIP_LEVELS: {NONE: 0, OWNER: 3}};

const {importStarterContent, rebuildTables, starterImage} = await import("../modules/content-importer.mjs");

test("Hunting Bow keeps its official weapon art while Hunting kits use their bag art", () => {
  const starter = JSON.parse(readFileSync(new URL("../data/starter-content.json", import.meta.url), "utf8"));
  const bow = starter.items.find(item => item.nameKey === "TRUDVANG.Content.Item.HuntingBow.Name");
  const kit = starter.items.find(item => item.nameKey === "TRUDVANG.Content.Item.HuntingKitLarge.Name");
  assert.equal(starterImage(bow), "systems/trudvang-chronicles/assets/weapons/veidi-bogi.webp");
  assert.equal(starterImage(kit), "icons/containers/bags/pack-leather-strapped-tan.webp");
});

function runtime(t, {created = []} = {}) {
  const previous = {game: globalThis.game, RollTable: globalThis.RollTable};
  t.after(() => Object.assign(globalThis, previous));
  globalThis.RollTable = {deleteDocuments: async () => {}, createDocuments: async data => {created.push(...data);}};
  globalThis.game = {tables: [], folders: new Map([["characterCreationTables", {id: "folder-1"}]]),
    i18n: {localize: key => key}};
  return created;
}

test("rebuildTables keeps the flags an entry declares, alongside the starter bookkeeping", async t => {
  const created = runtime(t);
  const source = {
    folders: {characterCreationTables: {nameKey: "TRUDVANG.Content.Folder.CharacterCreationTables", type: "RollTable"}},
    tables: [{
      nameKey: "TRUDVANG.Content.Table.StormlanderNames.Name",
      folder: "characterCreationTables",
      formula: "1d30",
      displayRoll: true,
      replacement: false,
      flags: {"trudvang-chronicles": {"starterId": "stormlander-names", "nameTable": true}},
      results: [{type: "text", range: [1, 1], text: "As-",
        flags: {"trudvang-chronicles": {"namePart": "prefix"}}}]
    }]
  };
  await rebuildTables(source, {characterCreationTables: {id: "folder-1", defaultRole: undefined}}, new Map());
  assert.equal(created.length, 1);
  const flags = created[0].flags["trudvang-chronicles"];
  assert.equal(flags.nameTable, true, "the name table flag survives the import");
  assert.equal(flags.tableKey, "TRUDVANG.Content.Table.StormlanderNames", "the table key is recorded");
  assert.equal(flags.starterId, "TRUDVANG.Content.Table.StormlanderNames",
    "the starter id follows the starter key, as for every table");
  assert.equal(created[0].folder, "folder-1");
  assert.equal(created[0].results[0].flags["trudvang-chronicles"].namePart, "prefix",
    "the result metadata survives too");
});

test("rebuildTables localizes the table name and description", async t => {
  const created = runtime(t);
  const source = {
    folders: {characterCreationTables: {nameKey: "TRUDVANG.Content.Folder.CharacterCreationTables", type: "RollTable"}},
    tables: [{
      nameKey: "TRUDVANG.Content.Table.StormlanderNames.Name",
      descriptionKey: "TRUDVANG.Content.Table.StormlanderNames.Description",
      folder: "characterCreationTables",
      formula: "1d30",
      displayRoll: true,
      replacement: false,
      flags: {},
      results: []
    }]
  };
  const translations = new Map([["TRUDVANG.Content.Table.StormlanderNames.Name", new Set(["Noms Stormlanders"])]]);
  globalThis.game.i18n.localize = key => (key === "TRUDVANG.Content.Table.StormlanderNames.Name" ? "Noms Stormlanders" : key);
  await rebuildTables(source, {characterCreationTables: {id: "folder-1", defaultRole: undefined}}, translations);
  assert.equal(created[0].name, "Noms Stormlanders");
  assert.equal(created[0].description, "TRUDVANG.Content.Table.StormlanderNames.Description");
});

for (const previousVersion of [74, 75, 76, 80]) test(`version 82 installs shared content and preserves unrelated starter journals from version ${previousVersion}`, async t => {
  const previous = Object.fromEntries(["game", "fetch", "Folder", "Actor", "Item", "ui"].map(key => [key, globalThis[key]]));
  t.after(() => Object.assign(globalThis, previous));
  const locale = JSON.parse(readFileSync(new URL("../lang/fr.json", import.meta.url), "utf8"));
  const scope = "trudvang-chronicles";
  const changed = new Map();
  const settings = new Map([["starterContentVersion", previousVersion], ["starterContentLocale", "fr"]]);
  const localize = key => get(locale, key) ?? key;
  const format = (key, fields) => localize(key).replace(/\{(\w+)\}/g, (_, field) => fields[field]);
  function journal(id) {
    const name = locale.TRUDVANG.Content.Journal[id].Name;
    return {getFlag:() => `journal-${id}`,
      pages: [
        {id:`${id}-notes`, name:"Notes du MJ", type:"text", text:{content:"notes"},
          update:async () => assert.fail("Extra page must be preserved")},
        {id:`${id}-main`, name, type:"text", text:{content:"previous version"},
          update:async data => changed.set(id, data["text.content"])}
      ]};
  }

  const folders = [];
  folders.get = id => folders.find(folder => folder.id === id);
  const actors = [], actorWrites = [], items = [];
  if (previousVersion === 76) actors.push({type:"group", name:"Convoi", getFlag:()=>"TRUDVANG.Content.Actor.Group",
    system:{notes:"Notes existantes",money:{gold:5}},items:[{id:"retained"}],
    async update(data) { actorWrites.push(data); }});
  globalThis.Folder = {async create(data) {
    const folder = {...data, id:"folder"+folders.length, getFlag:(_scope,key)=>data.flags[scope]?.[key]};
    folders.push(folder);
    return folder;
  }};
  globalThis.Actor = {async createDocuments(data) {
    actors.push(...data);
  }};
  globalThis.Item = {async createDocuments(data) {
    items.push(...data.map(item => ({...item, getFlag: (namespace, key) => item.flags?.[namespace]?.[key]})));
  }};
  globalThis.ui = {notifications:{error:(_message)=>assert.fail("Starter migration failed")}};
  globalThis.fetch=async url=>{
    const relative=url.split("/").slice(2).join("/");
    return {ok:true, json: async ()=>JSON.parse(readFileSync(new URL("../"+relative,import.meta.url), "utf8"))};
  };
  globalThis.game = {folders,actors,items,i18n:{lang:"fr",localize,format}, journal:["warrior","joaringFaith","human","environment"].map(journal),
    settings:{get:(_scope,key)=>settings.get(key), async set(namespace,key,value) {
      assert.equal(namespace,scope);
      settings.set(key,value);
    }}};
  assert.equal(await importStarterContent(), true);
  assert.equal(settings.get("starterContentVersion"),83);
  const plants = new Set(["RamslokFlower","DrutpemmaSap","Folfjoskante","Silvervandel"]);
  const extracts = items.filter(item => plants.has(item.system?.consequenceId));
  assert.equal(extracts.length,4);
  assert.ok(extracts.every(item => folders.get(item.folder).name === "Extraits" && item.system.quantity === 1));
  if (previousVersion === 80) {
    assert.equal(items.length,4);
    assert.equal(actors.length,0);
    assert.equal(changed.size,0);
    assert.equal(await importStarterContent(),false);
    return;
  }
  assert.equal(actors.length,1);
  assert.equal(actors[0].type,"group");
  const grant=previousVersion === 76 ? actorWrites[0] : actors[0];
  assert.equal(grant.ownership.default,3);
  assert.equal(folders.get(grant.folder).name,"Joueurs");
  if (previousVersion === 76) {
    assert.equal(grant.name,undefined);
    assert.equal(grant.system,undefined);
    assert.equal(grant.items,undefined);
    assert.equal(actors[0].system.money.gold,5);
  }
  const overload = items.find(item => item.name === "Surchargé");
  assert.ok(overload);
  assert.equal(overload.ownership.default,0);
  assert.equal(folders.get(overload.folder).name,"Nature");
  assert.deepEqual([...changed.keys()], previousVersion === 74 ? ["warrior","joaringFaith"] : previousVersion === 75 ? ["warrior"] : []);
  if (previousVersion < 76) assert.ok(changed.get("warrior").includes("</p><p>À la création, cet archétype accorde 50 points de création supplémentaires"));
  if (previousVersion === 74) assert.match(changed.get("joaringFaith"), /<h2>Panthéon<\/h2>/);
  assert.equal(await importStarterContent(),false);
});

test("version 82 repairs the three default plant icons in existing worlds, including token inventories", async t => {
  const previous = Object.fromEntries(["game", "fetch", "ui"].map(key => [key, globalThis[key]]));
  t.after(() => Object.assign(globalThis, previous));
  const brokenLeaf = "icons/consumables/plants/leaf-lobed-full-green.webp";
  const brokenMushroom = "icons/consumables/plants/mushroom-capped-white-red.webp";
  const potion = (consequenceId, img) => ({id: consequenceId, type:"potion", img, system:{consequenceId, quantity:7}});
  const world = potion("RamslokFlower", brokenLeaf);
  const silver = potion("Silvervandel", brokenLeaf);
  const custom = potion("RamslokFlower", "custom/plant.webp");
  const mushroom = potion("Folfjoskante", brokenMushroom);
  world.update = async data => {
    assert.deepEqual(Object.keys(data), ["img"]);
    Object.assign(world, data);
  };
  function inventory(items) {
    return {items, async updateEmbeddedDocuments(type, updates) {
      assert.equal(type, "Item");
      for (const data of updates) {
        assert.deepEqual(Object.keys(data), ["_id", "img"]);
        items.find(item => item.id === data._id).img = data.img;
      }
    }};
  }
  let version = 81;
  const data = JSON.parse(readFileSync(new URL("../data/starter-content.json", import.meta.url), "utf8"));
  globalThis.fetch = async path => {
    const relative = path.split("/").slice(2).join("/");
    return {ok:true, json:async () => relative === "data/starter-content.json" ? data :
      JSON.parse(readFileSync(new URL(`../${relative}`, import.meta.url), "utf8"))};
  };
  globalThis.ui = {notifications:{error:() => assert.fail("Plant icon repair failed")}};
  globalThis.game = {
    actors:[inventory([silver, custom])], items:[world],
    scenes:[{tokens:[{actor:inventory([mushroom])}]}], i18n:{lang:"fr"},
    settings:{get:(_scope,key) => key === "starterContentVersion" ? version : "fr",
      async set(_scope,key,value) { assert.equal(key, "starterContentVersion"); version = value; }}
  };
  assert.equal(await importStarterContent(), true);
  assert.equal(version, 83);
  for (const item of [world, silver, mushroom]) {
    const reference = data.items.find(entry => entry.system?.consequenceId === item.id);
    assert.equal(item.img, reference.img);
    assert.equal(item.system.quantity, 7);
  }
  assert.equal(custom.img, "custom/plant.webp");
  assert.equal(await importStarterContent(), false);
});

test("version 83 extends starter lanterns in the world and inventories while preserving custom ranges", async t => {
  const previous = Object.fromEntries(["game", "fetch", "ui"].map(key => [key, globalThis[key]]));
  t.after(() => Object.assign(globalThis, previous));
  const lanternKey = "TRUDVANG.Content.Item.Lantern";
  function gear(id, name, lightBright, lightDim, flags = {}) {
    return {
      id, name, uuid: `Item.${id}`, type: "gear",
      system: {lightBright, lightDim},
      getFlag: (scope, key) => flags[scope]?.[key]
    };
  }
  const world = gear("world", "Lanterne du comptoir", 5, 7, {"trudvang-chronicles": {starterId: lanternKey}});
  const torch = gear("torch", "Torche", 3, 5);
  const copy = gear("copy", "Lanterne de voyage", 5, 7, {core: {sourceId: world.uuid}});
  const custom = gear("custom", "Lanterne", 6, 8);
  const tokenLantern = gear("token", "Lantern", 5, 7);
  const other = gear("other", "Lampe", 5, 7);
  const updateRanges = (item, changes) => {
    assert.deepEqual(changes, {"system.lightBright": 6, "system.lightDim": 10});
    item.system = {lightBright: changes["system.lightBright"], lightDim: changes["system.lightDim"]};
  };
  world.update = async changes => updateRanges(world, changes);
  function inventory(items) {
    return {items, async updateEmbeddedDocuments(type, updates) {
      assert.equal(type, "Item");
      for (const {_id, ...changes} of updates) updateRanges(items.find(item => item.id === _id), changes);
    }};
  }
  let version = 82;
  globalThis.fetch = async url => {
    const relative = url.split("/").slice(2).join("/");
    return {ok: true, json: async () => JSON.parse(readFileSync(new URL(`../${relative}`, import.meta.url), "utf8"))};
  };
  globalThis.ui = {notifications: {error: () => assert.fail("Lantern range migration failed")}};
  globalThis.game = {
    items: [world, torch], actors: [inventory([copy, custom, other])],
    scenes: [{tokens: [{actor: inventory([tokenLantern])}]}], i18n: {lang: "fr", localize: key => key},
    settings: {get: (_scope, key) => key === "starterContentVersion" ? version : "fr",
      async set(_scope, key, value) { assert.equal(key, "starterContentVersion"); version = value; }}
  };
  assert.equal(await importStarterContent(), true);
  assert.equal(version, 83);
  for (const item of [world, copy, tokenLantern]) assert.deepEqual(item.system, {lightBright: 6, lightDim: 10});
  assert.deepEqual(custom.system, {lightBright: 6, lightDim: 8});
  assert.deepEqual(torch.system, {lightBright: 3, lightDim: 5});
  assert.deepEqual(other.system, {lightBright: 5, lightDim: 7});
  assert.equal(await importStarterContent(), false);
});
