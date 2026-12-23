import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import Handlebars from "handlebars";
import {actorPortraitSelectionUpdate, actorPortraitSources, normalizePortraitSources} from "../modules/actor-portraits.mjs";

const lang = JSON.parse(readFileSync(new URL("../lang/fr.json", import.meta.url), "utf8"));
const localize = key => key.split(".").reduce((value, part) => value?.[part], lang) ?? key;
const messages = [], popouts = [], sockets = [], dialogs = [], sharedImages = [];
let answerDialog = () => false;
globalThis.document = {createElement: () => ({
  set textContent(value) { this.value = String(value); },
  get innerHTML() { return this.value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"); }
})};
globalThis.game = {user: {isGM: true}, i18n: {localize, format: (key, values) => localize(key).replace(/\{(\w+)\}/g, (_, k) => values[k])},
  socket: {emit: (...args) => sockets.push(args)}};
globalThis.foundry = {applications: {
  handlebars: {renderTemplate: async (path, context) => {
    const template = readFileSync(new URL(`../${path.replace("systems/trudvang-chronicles/", "")}`, import.meta.url), "utf8");
    return Handlebars.compile(template)(context);
  }},
  api: {DialogV2: class {
    static async wait(options) { dialogs.push(options); return answerDialog(options, this); }
    async _onRender() {}
  }},
  apps: {ImagePopout: class {
    constructor(options) { this.options = options; popouts.push(options); }
    render(options) { this.renderOptions = options; }
    shareImage() { sharedImages.push(this.options); }
  }}
}};
Handlebars.registerHelper("localize", localize);
globalThis.ChatMessage = {getSpeaker: ({actor}) => ({actor: actor.id}), create: async data => { messages.push(data); return data; }};
const {manageActorPortraits, showActorPortrait, showActorPortraitDialog, registerPortraitDirectoryHook, registerTokenPortraitMenu, shareImage, shareItemImageDialog, registerItemImageDirectoryHook} = await import("../modules/portrait.mjs");
const actor = extra => ({id: "actor", uuid: "Actor.actor", name: "Portrait <test>", img: "sheet.webp", isOwner: true,
  system: {portraits: ["sheet.webp", "shared.webp", "third.webp"]},
  updates: [], async update(changes) { this.updates.push(changes); return changes; }, ...extra});
const selectionRoot = (sheet = "0", share = "0", forceAll = false) => ({querySelector: selector =>
  selector.includes("sheetPortrait") ? {value: sheet} : selector.includes("sharePortrait") ? {value: share}
    : selector.includes("forceAll") ? {checked: forceAll} : null});

test("single-portrait actors need no migration and gallery sources are deduplicated", () => {
  assert.deepEqual(actorPortraitSources({img: "existing.webp", system: {}}), ["existing.webp"]);
  assert.deepEqual(normalizePortraitSources(["a", " a ", "", null, 12, "b"]), ["a", "b"]);
  assert.deepEqual(actorPortraitSources(actor()), ["sheet.webp", "shared.webp", "third.webp"]);
  assert.deepEqual(actorPortraitSources({img: "sheet.webp", system: {sharedPortrait: "legacy-share.webp"}}), ["sheet.webp"]);
});

test("the sheet portrait is the only saved selection and invalid selections fall back safely", () => {
  const changes = actorPortraitSelectionUpdate(actor(), {sources: ["shared.webp", "third.webp"], sheet: "third.webp"});
  assert.deepEqual(changes, {img: "third.webp", "system.portraits": ["shared.webp", "third.webp"]});
  assert.deepEqual(actorPortraitSelectionUpdate(actor(), {sources: ["third.webp"], sheet: "missing"}),
    {img: "third.webp", "system.portraits": ["third.webp"]});
  assert.equal(actorPortraitSelectionUpdate(actor(), {sources: []}), null);
});

test("the chat card, local popout and socket use the sheet image by default and accept an override", async () => {
  const npc = actor();
  await showActorPortrait(npc, {forceAll: true});
  assert.match(messages.at(-1).content, /data-src="sheet.webp"/);
  assert.equal(popouts.at(-1).src, "sheet.webp");
  assert.equal(sockets.at(-1)[1].src, "sheet.webp");
  await showActorPortrait(npc, {src: "shared.webp"});
  assert.match(messages.at(-1).content, /data-src="shared.webp"/);
  assert.equal(npc.updates.length, 0);
});

test("share picker defaults to the sheet portrait every time and never changes it", async () => {
  const npc = actor();
  answerDialog = options => {
    assert.equal((options.content.match(/name="sharePortrait"/g) ?? []).length, 3);
    assert.match(options.content, /value="0" checked/);
    assert.doesNotMatch(options.content, /Portrait <test>/);
    return options.buttons[0].callback(null, {form: selectionRoot("0", "2")}, {});
  };
  await showActorPortraitDialog(npc);
  assert.deepEqual(npc.updates, []);
  assert.match(messages.at(-1).content, /data-src="third.webp"/);
  answerDialog = options => {
    assert.match(options.content, /value="0" checked/);
    return options.buttons[0].callback(null, {form: selectionRoot("0", "1")}, {});
  };
  await showActorPortraitDialog(npc);
  assert.deepEqual(npc.updates, []);
  assert.match(messages.at(-1).content, /data-src="shared.webp"/);
});

test("cancelling either picker leaves portraits and chat unchanged", async () => {
  answerDialog = () => false;
  const npc = actor(), count = messages.length;
  assert.equal(await showActorPortraitDialog(npc), false);
  assert.equal(await manageActorPortraits(npc), false);
  assert.equal(messages.length, count); assert.equal(npc.updates.length, 0);
});

test("gallery saves its single sheet choice, and a synthetic token actor is the update target", async () => {
  const npc = actor({uuid: "Scene.scene.Token.token.Actor.actor", isToken: true});
  answerDialog = options => {
    assert.match(options.content, /name="sheetPortrait"/);
    assert.doesNotMatch(options.content, /name="sharePortrait"/);
    assert.match(options.content, /data-add-portrait/);
    return options.buttons[0].callback(null, {form: selectionRoot("2", "1")}, {});
  };
  await manageActorPortraits(npc);
  assert.deepEqual(npc.updates, [{img: "third.webp", "system.portraits": ["sheet.webp", "shared.webp", "third.webp"]}]);
});

test("read-only actors and locked compendiums can share but cannot change stored portraits", async () => {
  for (const npc of [actor({isOwner: false}), actor({compendium: {locked: true}})]) {
    const count = dialogs.length;
    assert.equal(await manageActorPortraits(npc), false);
    assert.equal(dialogs.length, count);
    answerDialog = options => options.buttons[0].callback(null, {form: selectionRoot("0", "2")}, {});
    await showActorPortraitDialog(npc);
    assert.match(messages.at(-1).content, /data-src="third.webp"/);
    assert.equal(npc.updates.length, 0);
  }
});

test("players cannot force other clients to open portraits through the chat fallback", async () => {
  game.user.isGM = false;
  const count = sockets.length;
  try {
    await showActorPortrait(actor(), {forceAll: true});
    assert.equal(messages.at(-1).flags["trudvang-chronicles"].forceShowPortrait, false);
    assert.equal(sockets.length, count);
    answerDialog = options => {
      assert.doesNotMatch(options.content, /name="forceAll"/);
      return false;
    };
    await showActorPortraitDialog(actor());
  } finally { game.user.isGM = true; }
});

test("old Bestiary imports offer their full gallery without overwriting customized avatars", async () => {
  const {BESTIARY_ENTRIES} = await import("../modules/bestiary-catalog-data.mjs");
  const reference = BESTIARY_ENTRIES.find(entry => entry.actor.system.portraits.length > 1);
  const npc = actor({img: "custom.webp", system: {}, flags: {"trudvang-chronicles": {bestiaryId: reference.id}}});
  answerDialog = options => {
    assert.match(options.content, /custom.webp/);
    for (const src of reference.actor.system.portraits) assert.ok(options.content.includes(src));
    return false;
  };
  await manageActorPortraits(npc);
  assert.equal(npc.img, "custom.webp"); assert.equal(npc.updates.length, 0);
});

test("actor directory registration still uses the current construction-time context hook", () => {
  let registration;
  globalThis.Hooks = {on: (name, callback) => registration = {name, callback}};
  registerPortraitDirectoryHook();
  assert.equal(registration.name, "getActorContextOptions");
  const entries = []; registration.callback({}, entries);
  assert.equal(entries[0].label, localize("TRUDVANG.Portrait.ShareMenu"));
  assert.equal(typeof entries[0].onClick, "function");
});

test("player right-click opens a visible unowned NPC's full portrait locally", t => {
  const hooks = new Map();
  const previousHooks = globalThis.Hooks;
  globalThis.Hooks = {on: (name, callback) => hooks.set(name, callback)};
  t.mock.method(document, "createElement", () => ({style: {}, append() {}, remove() {}}));
  const board = new EventTarget();
  const menus = [];
  document.body = {append() {}};
  document.getElementById = id => id === "board" ? board : null;
  foundry.applications.ux = {ContextMenu: {implementation: class {
    constructor(host, selector, [entry], options) {
      assert.equal(options.fixed, true);
      this.entry = entry;
    }
    async render(anchor, {event}) {
      assert.equal(event.type, "pointerup");
      menus.push(this.entry);
    }
    async close() {}
  }}};
  game.user.isGM = false;
  t.after(() => {
    hooks.get("canvasTearDown")?.();
    globalThis.Hooks = previousHooks;
    delete document.body;
    delete document.getElementById;
    delete foundry.applications.ux;
    game.user.isGM = true;
  });

  const token = {id: "token", document: {hidden: false, texture: {src: "token.webp"}}, isVisible: true,
    bounds: {contains: (x, y) => x === 20 && y === 30}, actor: actor({type: "npc", isOwner: false})};
  const tokens = {hover: null, placeables: [token], get: id => id === token.id ? token : undefined};
  const canvas = {tokens, activeLayer: tokens, canvasCoordinatesFromClient: ({x, y}) => ({x: x * 2, y: y * 2})};
  const pointer = (type, {x = 10, y = 15, button = 2} = {}) => {
    const event = Object.assign(new Event(type, {cancelable: true}), {button, pointerId: 1, clientX: x, clientY: y});
    return board.dispatchEvent(event);
  };
  const rightClick = () => { pointer("pointerdown"); pointer("pointerup"); };

  registerTokenPortraitMenu();
  hooks.get("canvasReady")(canvas);
  assert.equal(pointer("contextmenu"), false);
  assert.equal(pointer("contextmenu", {x: 25}), true);
  pointer("pointerdown", {button: 0}); pointer("pointerup", {button: 0});
  pointer("pointerdown"); pointer("pointermove", {x: 50}); pointer("pointerup");
  pointer("pointerdown"); pointer("pointercancel"); pointer("pointerup");
  token.document.hidden = true;
  rightClick();
  token.document.hidden = false;
  token.isVisible = false;
  rightClick();
  token.isVisible = true;
  token.actor.type = "character";
  rightClick();
  token.actor.type = "npc";
  assert.equal(menus.length, 0);

  rightClick();
  assert.equal(menus.length, 1);
  assert.equal(menus[0].label, "Voir le portrait");
  const before = [messages.length, sockets.length, popouts.length];
  menus[0].onClick();
  assert.deepEqual(popouts.at(-1), {src: "sheet.webp", uuid: "", window: {title: "Portrait"}});
  token.isVisible = false;
  menus[0].onClick();
  assert.deepEqual([messages.length, sockets.length, popouts.length], [before[0], before[1], before[2] + 1]);

  hooks.get("canvasTearDown")();
  token.isVisible = true;
  rightClick();
  assert.equal(menus.length, 1);
});

test("a scene image produces one public chat card and one native large share", async () => {
  const before = [messages.length,popouts.length,sharedImages.length];
  await shareImage({src:"modules/scenario/view.webp", title:"Vue du port", forceAll:true});
  assert.deepEqual([messages.length,popouts.length,sharedImages.length],before.map(count=>count+1));
  assert.match(messages.at(-1).content,/data-src="modules\/scenario\/view.webp"/);
  assert.match(messages.at(-1).content,/data-title="Vue du port"/);
  assert.equal(messages.at(-1).whisper,undefined);
  assert.deepEqual(sharedImages.at(-1),popouts.at(-1));
});

test("item image sharing checks ownership, respects cancellation and only lets the GM force it", async t => {
  const item = {uuid:"Item.test", name:"Anneau rare", img:"anneau.webp", isOwner:true};
  t.after(() => {game.user.isGM = true; delete game.settings;});
  game.settings = {get: (_scope,key) => key === "portraitForceAllDefault"};
  answerDialog = options => {
    assert.match(options.content,/src="anneau.webp"/);
    assert.match(options.content,/name="forceAll" checked/);
    return options.buttons[0].callback(null,{form:selectionRoot("0","0",true)},{});
  };
  await shareItemImageDialog(item);
  assert.match(messages.at(-1).content,/data-uuid="Item.test"/);
  assert.equal(sharedImages.at(-1).src,"anneau.webp");
  const before = [messages.length,sharedImages.length];
  answerDialog = () => false;
  assert.equal(await shareItemImageDialog(item), false);
  assert.deepEqual([messages.length,sharedImages.length],before);
  game.user.isGM = false;
  assert.equal(await shareItemImageDialog({...item,isOwner:false}), false);
  answerDialog = options => {
    assert.doesNotMatch(options.content,/name="forceAll"/);
    return {forceAll:true};
  };
  await shareItemImageDialog(item);
  assert.deepEqual([messages.length,sharedImages.length],[before[0]+1,before[1]]);
});

test("item directories add a sharing action only for items with a shareable image", t => {
  const before = Object.fromEntries(["Hooks","HTMLElement"].map(key=>[key,globalThis[key]]));
  t.after(()=>{Object.assign(globalThis,before); delete game.items;});
  const handlers = new Map();
  globalThis.Hooks = {on: (name, callback) => handlers.set(name,callback)};
  globalThis.HTMLElement = class {constructor(id) {this.dataset = {entryId:id};}};
  game.items = new Map([["valid",{img:"item.webp"}],["missing",{img:""}]]);
  registerItemImageDirectoryHook();
  const menu = [];
  handlers.get("getItemContextOptions")({},menu);
  assert.equal(menu[0].label,"Partager l’image");
  assert.equal(menu[0].visible(new HTMLElement("valid")),true);
  assert.equal(menu[0].visible(new HTMLElement("missing")),false);
});
