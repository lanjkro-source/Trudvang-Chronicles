
import {escapeHtml,escapeAttribute} from "./helpers.mjs";
import {closeTrade,onTradeUserDisconnected,registerTradeQueries,requestTrade,sendTradeCommand} from "./player-trade.mjs";
import {canTradeItem,coinBalance,itemQuantity,tradeActorName,tradeActors,tradeCoins} from "./trade-inventory.mjs";

const key = suffix => "TRUDVANG.Trade."+suffix;
const local = suffix => game.i18n.localize(key(suffix));
const coinKeys={copper:"TRUDVANG.Field.CoinCopper",silver:"TRUDVANG.Field.CoinSilver",gold:"TRUDVANG.Field.CoinGold"};
const pending = new Set(), windows = new Map();
let TradeWindow;

const warn = status => ui.notifications.warn(local(status));
async function chooseActor({prompt,button,scene,excluded}) {
  const actors=tradeActors(game.user,scene).filter(actor=>actor.uuid!==excluded);
  if (!actors.length) { warn("noActor");return null; }
  const assigned=game.user.character;
  const defaultActor=actors.find(actor=>actor.uuid===assigned?.uuid)
    ?? actors.find(actor=>assigned && actor.token?.actorId===assigned.id);
  const options=actors.map(actor=>'<option value="'+escapeAttribute(actor.uuid)+'"'
    +(actor===defaultActor?' selected':'')+'>'+escapeHtml(tradeActorName(actor))+'</option>').join("");
  return foundry.applications.api.DialogV2.wait({
    classes:["trudvang","dialog"],window:{title:local("Title")},
    content:'<div class="roll-dialog"><p>'+escapeHtml(prompt)+'</p><div class="form-group"><label>'
      +escapeHtml(local("Actor"))+'</label><select name="actor">'+options+'</select></div></div>',
    buttons:[
      {action:"accept",label:button,default:true,callback:(_event,control)=>control.form.elements.actor.value},
      {action:"cancel",label:game.i18n.localize("TRUDVANG.Action.Cancel"),callback:()=>null}
    ],
    rejectClose:false
  });
}

async function chooseRecipient(request) {
  const sender=game.users.get(request.senderId);
  if (!sender) return null;
  const scene=globalThis.canvas?.scene;
  if (scene?.id!==request.sceneId) { warn("sceneMismatch");return null; }
  return chooseActor({prompt:game.i18n.format(key("Invitation"),{player:sender.name,actor:request.actorName}),
    button:local("Accept"),scene,excluded:request.actorUuid});
}

async function beginTrade(user) {
  if (pending.has(user.id)) return;
  if (!game.users.activeGM?.active) return warn("noGM");
  const scene=globalThis.canvas?.scene;
  if (!scene || user.viewedScene!==scene.id) return warn("sceneMismatch");
  pending.add(user.id);
  try {
    const actorUuid=await chooseActor({prompt:game.i18n.format(key("ChooseSource"),{player:user.name}),button:local("Send"),scene});
    if (!actorUuid) return;
    ui.notifications.info(game.i18n.format(key("Sent"),{player:user.name}));
    const result=await requestTrade(user,actorUuid,scene.id,presentTrade);
    if (result!=="open") warn(result);
  } catch (error) {
    console.error("Trudvang | Could not start a trade",error);
    warn("unavailable");
  } finally { pending.delete(user.id); }
}

function renderPlayerTradeButtons(_app,html) {
  for (const row of html.querySelectorAll(".player[data-user-id]")) {
    const user=game.users.get(row.dataset.userId);
    if (!user?.active || user.id===game.user.id || row.querySelector(".trudvang-player-trade")) continue;
    const button=document.createElement("a");
    button.href="#";
    button.setAttribute("role","button");
    button.className="trudvang-player-trade";
    button.title=game.i18n.format(key("PlayerButton"),{player:user.name});
    button.setAttribute("aria-label",button.title);
    button.innerHTML='<i class="fa-solid fa-right-left" aria-hidden="true"></i>';
    button.addEventListener("click",event=>{
      event.preventDefault();event.stopPropagation();
      void beginTrade(user);
    });
    button.addEventListener("keydown",event=>{
      if (event.key===" ") { event.preventDefault();button.click(); }
    });
    row.append(button);
  }
}

function presentTrade(state) {
  const window=windows.get(state.id);
  if (["cancelled","completed"].includes(state.status)) {
    if (window) {
      window.receive(state);
      void window.close();
    }
    ui.notifications.info(local(state.status));
    return;
  }
  if (window) window.receive(state);
  else {
    const trade=new TradeWindow(state);
    windows.set(state.id,trade);
    trade.render({force:true}).catch(error=>{
      windows.delete(state.id);
      void closeTrade(state.id);
      console.error("Trudvang | Could not render the trade window",error);
      warn("unavailable");
    });
  }
}


const tradeDragType="application/x-trudvang-trade-item";

function amountField(label,name,value,min,max,hint="") {
  return '<label class="trade-amount"><span>'+escapeHtml(label)
    +'</span><input type="number" name="'+name+'" value="'+value+'" min="'+min+'" max="'+max
    +'" step="1" required>'+hint+'</label>';
}

async function chooseAmounts(title,fields) {
  return foundry.applications.api.DialogV2.wait({
    classes:["trudvang","dialog","trade-amount-dialog"],window:{title:local(title)},
    content:'<div class="trade-amounts">'+fields.map(field=>amountField(...field)).join("")+'</div>',
    buttons:[
      {action:"transfer",label:local("Transfer"),default:true,callback:(_event,control)=>{
        const values=fields.map(([,name,,min,max])=>{
          const number=control.form.elements.namedItem(name).valueAsNumber;
          return Number.isSafeInteger(number) && number>=min && number<=max ? number : null;
        });
        if (values.includes(null)) { warn("invalidOffer");return null; }
        return values;
      }},
      {action:"cancel",label:game.i18n.localize("TRUDVANG.Action.Cancel"),callback:()=>null}
    ],
    rejectClose:false
  });
}

function createTradeWindowClass() {
  const {ApplicationV2,HandlebarsApplicationMixin}=foundry.applications.api;
  return class TradeApplication extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS={
      classes:["trudvang","trade-window"],window:{resizable:true,icon:"fa-solid fa-right-left"},
      position:{width:790,height:"auto"},
      actions:{
        selectItem(_event,target){this.selectItem(target);},
        giveItems(){return this.moveItems("inventory",[...this.selection.inventory]);},
        returnItems(){return this.moveItems("given",[...this.selection.given]);},
        transferCoins(){return this.transferCoins();},
        approve(){return this.perform(()=>this.send(this.tradeState.own.approved?"retract":"approve"));},
        cancel(){return this.close();}
      }
    };

    static PARTS={main:{template:"systems/trudvang-chronicles/templates/app/player-trade.hbs",
      scrollable:["[data-trade-drop=inventory]","[data-trade-drop=given]",".trade-offer-items.received"]}};

    constructor(state) {
      super({id:"trudvang-trade-"+state.id,window:{title:local("Title")}});
      this.tradeState=state;
      this.selection={inventory:new Set(),given:new Set()};
    }

    get actor() { return foundry.utils.fromUuidSync(this.tradeState.own.actorUuid); }
    get editLocked() { return this.busy || this.tradeState.own.approved || this.tradeState.status!=="open"; }

    receive(state) {
      this.tradeState=state;
      if (state.status==="open" && !this.busy) void this.render({force:true});
    }

    itemLists() {
      const actor=this.actor;
      const given=this.tradeState.own.offer.items;
      const offered=new Map(given.map(({id,quantity})=>[id,quantity]));
      const items=Array.from(actor?.items?.values()??[]).filter(canTradeItem).map(item=>({
        id:item.id,name:item.name,img:item.img,quantity:itemQuantity(item)-(offered.get(item.id)??0),
        wholeOnly:Boolean(item.system.noajRelic?.enabled)
      }));
      return {
        inventory:items.filter(item=>item.quantity>0).sort((a,b)=>a.name.localeCompare(b.name,game.i18n.lang)),
        given:given.map(row=>{
          const item=actor?.items.get(row.id);
          return {...row,wholeOnly:!item || Boolean(item.system.noajRelic?.enabled)};
        })
      };
    }

    async _prepareContext(options) {
      const base=await super._prepareContext(options);
      const {own,other}=this.tradeState;
      const balance=this.actor ? coinBalance(this.actor) : {};
      const lists=this.itemLists();
      for (const [side,items] of Object.entries(lists)) {
        const ids=new Set(items.map(item=>item.id));
        for (const id of this.selection[side]) if (!ids.has(id)) this.selection[side].delete(id);
      }
      const mark=side=>lists[side].map(item=>({...item,selected:this.selection[side].has(item.id)}));
      const status=this.tradeState.error || (own.approved?"Waiting":null);
      return {...base,own,other,inventory:mark("inventory"),given:mark("given"),
        coins:tradeCoins.map(coin=>({
          label:coinKeys[coin],inventory:Math.max(0,(balance[coin]??0)-own.offer.coins[coin]),
          given:own.offer.coins[coin],received:other.offer.coins[coin]
        })),
        receivedTitle:game.i18n.format(key("Received"),{actor:other.actorName}),
        busy:this.busy,locked:this.editLocked,status:status && key(status)
      };
    }

    _onRender(context,options) {
      super._onRender(context,options);
      const content=this.element.querySelector(".trade-content");
      content.addEventListener("dragstart",event=>this.startDrag(event));
      content.addEventListener("dragover",event=>this.dragOver(event));
      content.addEventListener("drop",event=>this.dropItems(event));
      content.addEventListener("dragend",()=>{this.dragged=null;});
      this.refreshControls();
    }

    refreshControls() {
      const actions={
        giveItems:this.editLocked || !this.selection.inventory.size,
        returnItems:this.editLocked || !this.selection.given.size,
        transferCoins:this.editLocked,approve:this.busy
      };
      for (const [action,disabled] of Object.entries(actions)) {
        const button=this.element?.querySelector('[data-action="'+action+'"]');
        if (button) button.disabled=Boolean(disabled);
      }
      for (const row of this.element?.querySelectorAll('[data-action="selectItem"]')??[]) {
        row.disabled=Boolean(this.editLocked);
        row.draggable=!this.editLocked;
      }
    }

    selectItem(row) {
      if (this.editLocked) return;
      const selected=this.selection[row.dataset.side];
      const id=row.dataset.itemId;
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      row.setAttribute("aria-pressed",String(selected.has(id)));
      this.refreshControls();
    }

    startDrag(event) {
      const row=event.target.closest('[data-action="selectItem"]');
      if (!row || this.editLocked) return;
      const {side,itemId}=row.dataset;
      const selected=this.selection[side];
      this.dragged={side,ids:selected.has(itemId)?[...selected]:[itemId]};
      event.dataTransfer.setData(tradeDragType,this.id);
      event.dataTransfer.effectAllowed="move";
    }

    dragOver(event) {
      const destination=event.target.closest("[data-trade-drop]")?.dataset.tradeDrop;
      if (!this.dragged || !destination || destination===this.dragged.side || this.editLocked
        || !event.dataTransfer.types.includes(tradeDragType)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect="move";
    }

    dropItems(event) {
      const destination=event.target.closest("[data-trade-drop]")?.dataset.tradeDrop;
      const dragged=this.dragged;
      if (!dragged || !destination || destination===dragged.side || this.editLocked
        || event.dataTransfer.getData(tradeDragType)!==this.id) return;
      event.preventDefault();
      this.dragged=null;
      return this.moveItems(dragged.side,dragged.ids);
    }

    async moveItems(side,ids) {
      if (this.editLocked) return;
      const available=this.itemLists()[side].filter(item=>ids.includes(item.id));
      if (!available.length) return;
      await this.perform(async ()=>{
        const partial=available.filter(item=>item.quantity>1 && !item.wholeOnly);
        const quantities=partial.length ? await chooseAmounts("TransferItems",partial.map((item,index)=>
          [item.name,"item"+index,item.quantity,1,item.quantity])) : [];
        if (!quantities || this.tradeState.status!=="open") return;
        const amounts=new Map(partial.map((item,index)=>[item.id,quantities[index]]));
        const {offer}=this.tradeState.own;
        const offered=new Map(offer.items.map(({id,quantity})=>[id,quantity]));
        for (const item of available) {
          const amount=amounts.get(item.id)??item.quantity;
          const quantity=(offered.get(item.id)??0)+(side==="inventory"?amount:-amount);
          if (quantity) offered.set(item.id,quantity);
          else offered.delete(item.id);
        }
        const items=Array.from(offered,([id,quantity])=>({id,quantity}));
        if (await this.send("offer",{offer:{items,coins:offer.coins}})==="open") this.selection[side].clear();
      });
    }

    async transferCoins() {
      if (this.editLocked || !this.actor) return;
      await this.perform(async ()=>{
        const balance=coinBalance(this.actor),{offer}=this.tradeState.own;
        const amounts=await chooseAmounts("TransferCoins",tradeCoins.map(coin=>{
          const maximum=Math.max(0,balance[coin]);
          const hint='<small>'+escapeHtml(game.i18n.format(key("Available"),{amount:maximum}))+'</small>';
          return [game.i18n.localize(coinKeys[coin]),coin,Math.min(offer.coins[coin],maximum),0,maximum,hint];
        }));
        if (!amounts || this.tradeState.status!=="open" || tradeCoins.every((coin,index)=>offer.coins[coin]===amounts[index])) return;
        const coins=Object.fromEntries(tradeCoins.map((coin,index)=>[coin,amounts[index]]));
        await this.send("offer",{offer:{items:offer.items,coins}});
      });
    }

    async perform(task) {
      if (this.busy || this.tradeState.status!=="open") return;
      this.busy=true;
      this.refreshControls();
      try {
        await task();
      } catch (error) {
        console.error("Trudvang | Trade action failed",error);
        warn("unavailable");
      } finally {
        this.busy=false;
        if (this.rendered && this.tradeState.status==="open") void this.render();
      }
    }

    async send(action,payload={}) {
      const result=await sendTradeCommand(this.tradeState.id,{action,revision:this.tradeState.revision,...payload},presentTrade);
      if (!["open","completed","cancelled"].includes(result)) warn(result);
      return result;
    }

    _onClose(options) {
      super._onClose(options);
      windows.delete(this.tradeState.id);
      if (this.tradeState.status==="open") void closeTrade(this.tradeState.id);
    }
  };
}

export function registerPlayerTrade() {
  TradeWindow=createTradeWindowClass();
  registerTradeQueries({chooseRecipient,onState:presentTrade});
  Hooks.on("renderPlayers",renderPlayerTradeButtons);
  Hooks.on("userConnected",(user,connected)=>{if (!connected) onTradeUserDisconnected(user,presentTrade);});
}
