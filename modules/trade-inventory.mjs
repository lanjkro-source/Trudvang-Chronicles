
import {inventoryTransferCopy,isInventoryTransferItem,queueInventoryWrite} from "./inventory-transfer.mjs";

const scope = "trudvang-chronicles";
export const tradeCoins = ["copper","silver","gold"];
export const blankTradeOffer = () => ({items:[],coins:{copper:0,silver:0,gold:0}});

function canTradeAs(actor,user) {
  return actor?.documentName === "Actor" && !actor.inCompendium && ["character","npc"].includes(actor.type)
    && Boolean(actor.canUserModify(user,"update"));
}

export function sharedTradeScene(sceneId,...users) {
  const scene=typeof sceneId==="string" && game.scenes.get(sceneId);
  return scene && users.every(user=>user?.viewedScene===scene.id) ? scene : null;
}

export function tradeActors(user,scene) {
  const eligible=Array.from(scene?.tokens??[],token=>token.actor).filter(actor=>canTradeAs(actor,user));
  return [...new Map(eligible.map(actor=>[actor.uuid,actor])).values()];
}

export function tradeActor(user,scene,uuid) {
  return tradeActors(user,scene).find(actor=>actor.uuid===uuid);
}

export function tradeActorName(actor) {
  return actor?.token?.name || actor?.name;
}

export const itemQuantity = item => Number(item.system.quantity ?? 1);
export function canTradeItem(item) {
  return isInventoryTransferItem(item) && !item.system.sacred?.enabled && !(item.type==="weapon" && item.system.category==="natural")
    && !item.flags?.[scope]?.inventoryTransfer && Number.isSafeInteger(itemQuantity(item)) && itemQuantity(item) > 0;
}

export function coinBalance(actor) {
  const money = actor._source?.system?.money ?? actor.system.money;
  return Object.fromEntries(tradeCoins.map(coin=>[coin,Number(money?.[coin] ?? 0)]));
}

function fingerprint(item) {
  const data = item.toObject(true);
  delete data._stats;
  return JSON.stringify(data);
}

export function checkTradeOffer(actor,proposal) {
  if (!Array.isArray(proposal?.items) || proposal.items.length > actor.items.size) return null;
  const ids = new Set(), items = [];
  for (const row of proposal.items) {
    const item = actor.items.get(row?.id);
    if (!canTradeItem(item) || ids.has(row.id) || !Number.isSafeInteger(row.quantity) || row.quantity < 1 || row.quantity > itemQuantity(item)) return null;
    if (row.quantity !== itemQuantity(item) && item.system.noajRelic?.enabled) return null;
    const snapshot=fingerprint(item);
    if (row.snapshot !== undefined && row.snapshot !== snapshot) return null;
    ids.add(row.id);
    items.push({id:item.id,name:item.name,img:item.img,quantity:row.quantity,snapshot});
  }
  const balance=coinBalance(actor), coins={};
  for (const coin of tradeCoins) {
    const amount=proposal.coins?.[coin] ?? 0;
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > Math.max(0,balance[coin])) return null;
    coins[coin]=amount;
  }
  return {items,coins};
}

export function visibleTradeOffer(offer) {
  return {items:offer.items.map(({id,name,img,quantity})=>({id,name,img,quantity})),coins:{...offer.coins}};
}

function moneyUpdate(actor,coins) {
  const prefix=actor.isToken ? "delta." : "";
  const updates=Object.fromEntries(tradeCoins.map(coin=>[prefix+"system.money."+coin,coins[coin]]));
  const document=actor.isToken ? actor.token : actor;
  return {action:"update",documentName:document.documentName,parent:document.parent ?? null,updates:[{_id:document.id,...updates}]};
}

/** Commit both offers and both purses in a single Foundry transaction. */
export function commitTrade(sides,sceneId) {
  return queueInventoryWrite(async ()=>{
    if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return "unavailable";
    const users=sides.map(side=>game.users.get(side.userId));
    if (users.some(user=>!user?.active)) return "changed";
    const scene=sharedTradeScene(sceneId,...users);
    if (!scene) return "sceneMismatch";
    const actors=sides.map((side,index)=>tradeActor(users[index],scene,side.actorUuid));
    if (actors.some(actor=>!actor)) return "actorUnavailable";
    const offers=sides.map((side,index)=>checkTradeOffer(actors[index],side.offer));
    if (offers.some(offer=>!offer) || actors[0].uuid===actors[1].uuid) return "changed";
    const operations=[];
    for (const [index,actor] of actors.entries()) {
      const outgoing=offers[index], incoming=offers[1-index];
      const balance=coinBalance(actor), coins={};
      for (const coin of tradeCoins) {
        coins[coin]=balance[coin]-outgoing.coins[coin]+incoming.coins[coin];
        if (!Number.isSafeInteger(coins[coin]) || coins[coin] < 0) return "changed";
      }
      if (tradeCoins.some(coin=>coins[coin]!==balance[coin])) operations.push(moneyUpdate(actor,coins));
      const updates=[], ids=[];
      for (const row of outgoing.items) {
        const remaining=itemQuantity(actor.items.get(row.id))-row.quantity;
        if (remaining) updates.push({_id:row.id,"system.quantity":remaining});
        else ids.push(row.id);
      }
      if (updates.length) operations.push({action:"update",documentName:"Item",parent:actor,updates});
      if (ids.length) operations.push({action:"delete",documentName:"Item",parent:actor,ids});
      if (incoming.items.length) {
        const data=incoming.items.map(row=>inventoryTransferCopy(actors[1-index].items.get(row.id),row.quantity));
        operations.push({action:"create",documentName:"Item",parent:actor,data,keepEmbeddedIds:true});
      }
    }
    if (!operations.length) return "empty";
    try {
      const results=await foundry.documents.modifyBatch(operations.map(operation=>({pack:null,broadcast:true,...operation})));
      return results?.length === operations.length ? "completed" : "failed";
    } catch (error) {
      console.error("Trudvang | Trade could not be committed",error);
      return "failed";
    }
  });
}
