
import {escapeHtml} from "./helpers.mjs";
import {queueInventoryWrite} from "./inventory-transfer.mjs";

const SCOPE = "trudvang-chronicles";
const PACK = "trudvang-item-identification";
const WORLD_PACK = "world." + PACK;
const OWNERSHIP = {PLAYER:"NONE", TRUSTED:"NONE", ASSISTANT:"NONE", GAMEMASTER:"OWNER"};
const MARKER = "itemIdentification";
const RECORD = "itemIdentificationRecord";
const TYPES = new Set(["gear", "weapon", "armor", "shield", "potion"]);
const GENERIC_ICON = "icons/svg/item-bag.svg";
const label = key => game.i18n.localize("TRUDVANG.ItemIdentification." + key);
const marker = item => item.flags?.[SCOPE]?.[MARKER];
const isGameMaster = () => game.user?.role === CONST.USER_ROLES.GAMEMASTER;

export function canIdentifyItem(item) {
  return Boolean(isGameMaster() && item.isOwner && TYPES.has(item.type) && !item.inCompendium &&
    !item.system.sacred?.enabled && !item.flags?.[SCOPE]?.inventoryTransfer);
}

function privatePack(pack) {
  return pack?.documentName === "JournalEntry" &&
    ["PLAYER", "TRUSTED", "ASSISTANT"].every(role => pack.ownership?.[role] === "NONE");
}

async function makeRecord(data) {
  let pack = game.packs.get(WORLD_PACK);
  if (!pack) {
    const {CompendiumCollection} = foundry.documents.collections;
    pack = await CompendiumCollection.createCompendium({
      name:PACK, label:label("Compendium"), type:"JournalEntry", packageType:"world", ownership:OWNERSHIP
    });
  }
  if (!privatePack(pack)) throw Error(label("Unavailable"));
  const wasLocked = pack.locked;
  if (wasLocked) await pack.configure({locked:false});
  try {
    const entry = await pack.documentClass.create({
      name:label("Record"), ownership:{default:0}, flags:{[SCOPE]:{[RECORD]:data}}
    }, {pack:pack.collection});
    if (!entry?.id) throw Error(label("Unavailable"));
    return entry.id;
  } finally {
    if (wasLocked) await pack.configure({locked:true});
  }
}

async function readRecord(id) {
  if (!isGameMaster() || !/^[a-zA-Z0-9]{16}$/.test(id ?? "")) return null;
  const packs = Array.from(game.packs).filter(pack => pack.collection.endsWith("." + PACK) && privatePack(pack));
  for (const pack of packs) {
    const index = await pack.getIndex();
    if (!index.has(id)) continue;
    const entry = await pack.getDocument(id);
    const record = entry?.flags?.[SCOPE]?.[RECORD];
    if (record) return record;
  }
  return null;
}

function identity(item) {
  const {_stats, name, img, system, effects, flags} = item.toObject(true);
  if (flags?.[SCOPE]) delete flags[SCOPE][MARKER];
  return {name,img,system,effects,flags,provenance:{
    compendiumSource:_stats?.compendiumSource ?? null, duplicateSource:_stats?.duplicateSource ?? null
  }};
}

// Foundry merges objects on update. Send explicit removal keys for old flags and
// system data and replace the effects array in the same document update.
function removedKeys(before, after) {
  const removals = {};
  for (const [key,value] of Object.entries(before ?? {})) {
    if (!Object.hasOwn(after ?? {},key)) removals["-=" + key] = null;
    else if (value && after[key] && typeof value === "object" && typeof after[key] === "object" &&
      !Array.isArray(value) && !Array.isArray(after[key])) {
      const nested = removedKeys(value,after[key]);
      if (Object.keys(nested).length) removals[key] = {...after[key],...nested};
    }
  }
  return removals;
}

export function identifiedItemUpdate(item, desired, state) {
  const view = structuredClone(desired);
  const old = item.toObject(true);
  view.system ??= {};
  for (const key of ["quantity","equipped","hand"]) {
    if (Object.hasOwn(old.system,key)) view.system[key] = old.system[key];
  }
  const breach = old.system.breach;
  if (view.system.breach?.max > 0 && breach?.max > 0 && breach.max === view.system.breach.max) {
    view.system.breach.value = breach.value;
  }
  view.flags ??= {};
  view.flags[SCOPE] = {...view.flags[SCOPE],[MARKER]:state};
  return {name:view.name,img:view.img,
    system:{...view.system,...removedKeys(old.system,view.system)},
    flags:{...view.flags,...removedKeys(old.flags,view.flags)},
    effects:view.effects ?? [],
    "_stats.compendiumSource":view.provenance?.compendiumSource ?? null,
    "_stats.duplicateSource":view.provenance?.duplicateSource ?? null
  };
}

function mundaneIdentity(item, {name,description}) {
  const {weight,breach} = item.toObject(true).system;
  return {name,img:GENERIC_ICON,system:{
    description:description.split(/\r?\n/).map(line=>"<p>"+escapeHtml(line)+"</p>").join(""),
    weight,breach
  },effects:[],flags:{}};
}

async function aliasDialog(item) {
  const name = escapeHtml(label("Generic"));
  return foundry.applications.api.DialogV2.wait({
    window:{title:label("Hide")},rejectClose:false,
    content:'<p>'+escapeHtml(game.i18n.format("TRUDVANG.ItemIdentification.HideHint",{name:item.name}))+'</p>'+
      '<div class="form-group"><label>'+escapeHtml(label("Name"))+'</label><input name="name" required value="'+name+'"></div>'+
      '<div class="form-group"><label>'+escapeHtml(label("Description"))+'</label><textarea name="description" rows="4"></textarea></div>',
    buttons:[{action:"hide",label:label("Hide"),default:true,callback:(_event,button)=>({
      name:button.form.elements.namedItem("name").value.trim(),
      description:button.form.elements.namedItem("description").value.trim()
    })},{action:"cancel",label:game.i18n.localize("TRUDVANG.Action.Cancel"),callback:()=>null}]
  });
}

async function revealDialog(item, record) {
  const {revealed, conditionalEffect} = record;
  const content = "<p><strong>"+escapeHtml(item.name)+" → "+escapeHtml(revealed.name)+"</strong></p>"+
    (revealed.system.description ?? "")+
    (conditionalEffect ? '<label><input type="checkbox" name="enable">'+escapeHtml(conditionalEffect.label)+'</label>' : "");
  return foundry.applications.api.DialogV2.wait({
    window:{title:label("Reveal")},content,rejectClose:false,
    buttons:[{action:"reveal",label:label("Reveal"),default:true,callback:(_event,button)=>({
      enable:button.form.elements.namedItem("enable")?.checked ?? true
    })},{action:"cancel",label:game.i18n.localize("TRUDVANG.Action.Cancel"),callback:()=>null}]
  });
}

export function itemIdentificationControls(item) {
  if (!canIdentifyItem(item)) return [];
  const state = marker(item);
  return [{
    action:"item-identification",icon:state?.hidden?"fas fa-eye":"fas fa-eye-slash",
    label:"TRUDVANG.ItemIdentification."+(state?.hidden?"Reveal":state?"Restore":"Hide"),
    onClick:()=>changeItemIdentification(item).catch(error=>{console.error(error);ui.notifications.warn(label("Unavailable"));})
  }];
}

export async function changeItemIdentification(item) {
  if (!canIdentifyItem(item)) return null;
  const state = marker(item);
  const record = state ? await readRecord(state.id) : null;
  if (state && !record) throw Error(label("Unavailable"));
  const choice = state?.hidden ? await revealDialog(item,record) : !state ? await aliasDialog(item) :
    await foundry.applications.api.DialogV2.confirm({window:{title:label("Restore")},content:"<p>"+escapeHtml(label("RestoreHint"))+"</p>"});
  if (!choice || (!state && !choice.name)) return null;

  return queueInventoryWrite(async()=>{
    if (!canIdentifyItem(item) || (await fromUuid(item.uuid)) !== item) return null;
    const current = marker(item);
    if (current?.id !== state?.id || current?.hidden !== state?.hidden) return null;
    const visible = identity(item);
    if (state?.hidden) {
      const {revealed, conditionalEffect} = record;
      const next = structuredClone(revealed);
      if (conditionalEffect) {
        const effect = next.effects?.find(effect=>effect._id===conditionalEffect.id);
        if (effect) effect.disabled = !choice.enable;
      }
      const id = record.hidden ? state.id : await makeRecord({...record,hidden:visible});
      return item.update(identifiedItemUpdate(item,next,{id,hidden:false}));
    }
    const hidden = record?.hidden ?? mundaneIdentity(item,choice);
    const id = await makeRecord({hidden,revealed:visible,...(record?.conditionalEffect?{conditionalEffect:record.conditionalEffect}:{})});
    return item.update(identifiedItemUpdate(item,hidden,{id,hidden:true}));
  });
}

