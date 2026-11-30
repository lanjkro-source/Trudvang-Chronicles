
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
    const button=document.createElement("button");
    button.type="button";
    button.className="trudvang-player-trade";
    button.title=game.i18n.format(key("PlayerButton"),{player:user.name});
    button.setAttribute("aria-label",button.title);
    button.innerHTML='<i class="fa-solid fa-right-left" aria-hidden="true"></i>';
    button.addEventListener("click",event=>{
      event.preventDefault();event.stopPropagation();
      void beginTrade(user);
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

function normalized(offer) {
  return {
    items:offer.items.map(({id,quantity})=>({id,quantity})),
    coins:Object.fromEntries(tradeCoins.map(coin=>[coin,offer.coins[coin]??0]))
  };
}

function sameOffer(left,right) {
  return JSON.stringify(normalized(left))===JSON.stringify(normalized(right));
}

function createTradeWindowClass() {
  const {ApplicationV2,HandlebarsApplicationMixin}=foundry.applications.api;
  return class TradeApplication extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS={
      classes:["trudvang","trade-window"],window:{resizable:true,icon:"fa-solid fa-right-left"},
      position:{width:660,height:"auto"},
      actions:{
        addItem(){this.addItem();},
        removeItem(_event,target){this.removeItem(target.dataset.itemId);},
        saveOffer(){return this.send("offer",{offer:normalized(this.draft)});},
        approve(){if (!this.dirty) return this.send("approve");},
        retract(){return this.send("retract");},
        cancel(){return this.close();}
      }
    };

    static PARTS={main:{template:"systems/trudvang-chronicles/templates/app/player-trade.hbs"}};

    constructor(state) {
      super({id:"trudvang-trade-"+state.id,window:{title:local("Title")}});
      this.tradeState=state;
      this.draft=structuredClone(state.own.offer);
    }

    get actor() { return foundry.utils.fromUuidSync(this.tradeState.own.actorUuid); }
    get dirty() { return !sameOffer(this.draft,this.tradeState.own.offer); }

    receive(state) {
      const wasDirty=this.dirty;
      this.tradeState=state;
      if (!wasDirty || sameOffer(this.draft,state.own.offer)) this.draft=structuredClone(state.own.offer);
      if (state.status==="open") void this.render({force:true});
    }

    async _prepareContext(options) {
      const base=await super._prepareContext(options);
      const {own,other}=this.tradeState, actor=this.actor, balance=actor?coinBalance(actor):{};
      const offered=new Set(this.draft.items.map(row=>row.id));
      const availableItems=Array.from(actor?.items??[]).filter(item=>canTradeItem(item)&&!offered.has(item.id))
        .map(({id,name})=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name,game.i18n.lang));
      const player=side=>game.users.get(side.userId)?.name;
      return {...base,own,other,ownPlayer:player(own),otherPlayer:player(other),availableItems,
        items:this.draft.items.map(row=>{
          const item=actor?.items.get(row.id);
          const quantity=item?itemQuantity(item):0;
          return {...row,max:quantity,wholeOnly:Boolean(item?.system.noajRelic?.enabled)};
        }),
        coins:tradeCoins.map(coin=>({coin,label:coinKeys[coin],quantity:this.draft.coins[coin],
          available:Math.max(0,balance[coin]??0),other:other.offer.coins[coin]})),
        dirty:this.dirty,busy:this.busy,status:this.statusKey()
      };
    }

    statusKey() {
      if (this.dirty) return key("Unsaved");
      if (this.tradeState.error) return key(this.tradeState.error);
      return key(this.tradeState.own.approved?"Waiting":"Review");
    }

    _onRender(context,options) {
      super._onRender(context,options);
      this.element.querySelector(".trade-own-offer")?.addEventListener("input",event=>{
        const target=event.target;
        if (target.dataset.coin) this.draft.coins[target.dataset.coin]=target.valueAsNumber;
        if (target.dataset.itemQuantity) {
          const row=this.draft.items.find(item=>item.id===target.dataset.itemQuantity);
          if (row) row.quantity=target.valueAsNumber;
        }
        this.refreshControls();
      });
      this.refreshControls();
    }

    refreshControls() {
      for (const [action,disabled] of [["approve",this.dirty],["saveOffer",!this.dirty],["retract",this.dirty]]) {
        const button=this.element.querySelector('[data-action="'+action+'"]');
        if (button) button.disabled=Boolean(this.busy || disabled);
      }
      for (const control of this.element.querySelectorAll(".trade-own-offer :is(input, select, button)")) {
        control.disabled=Boolean(this.busy);
      }
      const status=this.element.querySelector("[data-trade-status]");
      if (status) status.textContent=game.i18n.localize(this.statusKey());
    }

    addItem() {
      if (this.busy) return;
      const id=this.element.querySelector('[name="trade-item"]').value;
      const item=this.actor?.items.get(id);
      if (!canTradeItem(item) || this.draft.items.some(row=>row.id===id)) return;
      const quantity=item.system.noajRelic?.enabled?itemQuantity(item):1;
      this.draft.items.push({id,name:item.name,img:item.img,quantity});
      void this.render();
    }

    removeItem(id) {
      if (this.busy) return;
      this.draft.items=this.draft.items.filter(row=>row.id!==id);
      void this.render();
    }

    async send(action,payload={}) {
      if (this.busy) return;
      this.busy=true;
      this.refreshControls();
      try {
        const result=await sendTradeCommand(this.tradeState.id,{action,revision:this.tradeState.revision,...payload},presentTrade);
        if (!["open","completed","cancelled"].includes(result)) warn(result);
      } finally {
        this.busy=false;
        if (this.rendered && this.tradeState.status==="open") void this.render();
      }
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
