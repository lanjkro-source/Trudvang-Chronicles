
import assert from "node:assert/strict";
import test from "node:test";
globalThis.foundry = {};
const {canIdentifyItem, changeItemIdentification, itemIdentificationControls} = await import("../modules/item-identification.mjs");
import {inventoryTransferCopy} from "../modules/inventory-transfer.mjs";

const scope = "trudvang-chronicles";
const ownership = {PLAYER:"NONE",TRUSTED:"NONE",ASSISTANT:"NONE",GAMEMASTER:"OWNER"};

function merge(target,update) {
  for (const [key,value] of Object.entries(update)) {
    if (key.startsWith("-=")) delete target[key.slice(2)];
    else if (key.includes(".")) {
      const [head,...path]=key.split(".");
      merge(target[head]??={}, {[path.join(".")]:value});
    } else if (value && typeof value==="object" && !Array.isArray(value)) merge(target[key]??={},value);
    else target[key] = structuredClone(value);
  }
  return target;
}

function setup() {
  const ringId = "r1".padEnd(16,"0");
  const source = {name:"Anneau",img:"ring.webp",system:{description:"Un anneau",quantity:1,equipped:false},
    effects:[],flags:{[scope]:{itemIdentification:{id:ringId,hidden:true}}},_stats:{}};
  const real = {name:"Anneau asservi",img:"ring.webp",system:{description:"Secret",magical:true,notes:"MJ"},effects:[
    {_id:"ward",name:"Ward",disabled:false,transfer:true}
  ],flags:{[scope]:{hiddenLink:"secret"}},provenance:{compendiumSource:"Item.Secret"}};
  const record = {flags:{[scope]:{itemIdentificationRecord:{revealed:real,conditionalEffect:{id:"ward",label:"At 100 m?"}}}}};
  const item = {id:"item",uuid:"Actor.actor.Item.item",type:"gear",isOwner:true,
    get flags(){return source.flags;},get system(){return source.system;},get name(){return source.name;},get effects(){return source.effects;},
    toObject:()=>structuredClone(source),update:async update=>{merge(source,update);return item;}};
  let reads = 0;
  let id = 0;
  const packs = new Map();
  packs[Symbol.iterator]=packs.values.bind(packs);
  packs.set("scenario.trudvang-item-identification",{collection:"scenario.trudvang-item-identification",documentName:"JournalEntry",ownership,
    getIndex:async()=>new Map([[ringId,{}]]),getDocument:async()=>{reads++;return record;}});
  const newPack = async options=>{
    const records = new Map();
    const collection="world."+options.name;
    const pack={collection,documentName:"JournalEntry",ownership:options.ownership,
      getIndex:async()=>records,getDocument:async id=>records.get(id),documentClass:{create:async data=>{
        const entry={id:String(++id).padStart(16,"0"),...data};
        records.set(entry.id,entry);
        return entry;
      }}};
    packs.set(collection,pack);
    return pack;
  };
  globalThis.fromUuid=async()=>item;
  globalThis.document={createElement:()=>({
    textContent:"",get innerHTML(){return this.textContent.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");}
  })};
  globalThis.CONST={USER_ROLES:{GAMEMASTER:4,ASSISTANT:3,PLAYER:1}};
  globalThis.game={packs,user:{role:4},i18n:{localize:k=>k,format:k=>k}};
  globalThis.foundry={documents:{collections:{CompendiumCollection:{createCompendium:newPack}}},
    applications:{api:{DialogV2:{wait:async()=>({enable:true}),confirm:async()=>true}}}};
  return {item,source,packs,reads:()=>reads};
}

test("only the GM can load the secret or reveal the ring; an unsafe pack is rejected",async()=>{
  const {item,source,packs,reads}=setup();
  game.user.role=1;
  assert.equal(canIdentifyItem(item),false);
  assert.deepEqual(itemIdentificationControls(item),[]);
  assert.equal(await changeItemIdentification(item),null);
  assert.equal(reads(),0);
  game.user.role=3;
  assert.equal(await changeItemIdentification(item),null);
  assert.equal(reads(),0);
  game.user.role=4;
  packs.get("scenario.trudvang-item-identification").ownership={...ownership,PLAYER:"OBSERVER"};
  await assert.rejects(changeItemIdentification(item),/Unavailable/);
  assert.equal(reads(),0);
  assert.equal(source.name,"Anneau");
});

test("reveal and rehide replace public identity and effects without replacing the item",async()=>{
  const {item,source}=setup();
  assert.equal(await changeItemIdentification(item),item);
  assert.equal(source.name,"Anneau asservi");
  assert.equal(source.system.magical,true);
  assert.deepEqual(source.effects,[{_id:"ward",name:"Ward",disabled:false,transfer:true}]);
  source.system.quantity=2;
  source.system.equipped=true;
  assert.equal(await changeItemIdentification(item),item);
  assert.equal(source.name,"Anneau");
  assert.equal(source.system.description,"Un anneau");
  assert.equal(source.system.quantity,2);
  assert.equal(source.system.equipped,true);
  assert.equal(source._stats.compendiumSource,null);
  assert(!("notes" in source.system));
  assert(!("hiddenLink" in source.flags[scope]));
  assert.deepEqual(source.effects,[]);
  const copy=inventoryTransferCopy(item,1);
  assert.equal(copy.system.quantity,1);
  assert.deepEqual(copy.flags[scope].itemIdentification,source.flags[scope].itemIdentification);
  assert.deepEqual(copy.effects,[]);
  foundry.applications.api.DialogV2.wait=async()=>({enable:false});
  assert.equal(await changeItemIdentification(item),item);
  assert.equal(source.effects[0].disabled,true);
  assert.equal(item.uuid,"Actor.actor.Item.item");
});

test("cancel leaves source untouched and a GM can conceal an ordinary item's true profile",async()=>{
  const {item,source}=setup();
  foundry.applications.api.DialogV2.wait=async()=>null;
  assert.equal(await changeItemIdentification(item),null);
  assert.equal(source.name,"Anneau");
  delete source.flags[scope].itemIdentification;
  source.name="Relique";
  source.system.description="Secret";
  source.system.breach={max:10,value:8};
  foundry.applications.api.DialogV2.wait=async()=>({name:"Anneau",description:"<brut>"});
  assert.equal(await changeItemIdentification(item),item);
  assert.equal(source.system.description,"<p>&lt;brut&gt;</p>");
  source.system.breach.value=6;
  foundry.applications.api.DialogV2.wait=async()=>({enable:true});
  assert.equal(await changeItemIdentification(item),item);
  assert.equal(source.name,"Relique");
  assert.equal(source.system.breach.value,6);
});

