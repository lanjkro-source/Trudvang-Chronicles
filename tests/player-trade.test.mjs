
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import Handlebars from "handlebars";
import {registerTradeQueries} from "../modules/player-trade.mjs";
import {checkTradeOffer,commitTrade,tradeActors} from "../modules/trade-inventory.mjs";

function owner(id) {
  return {id,active:true,viewedScene:"test"};
}

function actor(id,user,{silver=0,token}={}) {
  return {
    id,uuid:token?"Scene.test.Token."+token.id+".Actor."+id:"Actor."+id,name:id,
    documentName:"Actor",type:token?"npc":"character",isToken:Boolean(token),token,
    system:{money:{silver}},items:new Map(),canUserModify:other=>other===user || other?.isGM
  };
}

function item(actor,id,quantity,type="gear",system={}) {
  const data={_id:id,name:id,type,img:"icons/"+id+".webp",system:{quantity,equipped:true,...system}};
  const doc={...data,documentName:"Item",id,parent:actor,toObject:()=>structuredClone(data)};
  actor.items.set(id,doc);
  return doc;
}

function fixtures() {
  const gm={...owner("gm"),isGM:true}, alice=owner("alice"), bob=owner("bob");
  const users=new Map([gm,alice,bob].map(user=>[user.id,user]));
  users.activeGM=gm;
  const scene={documentName:"Scene",id:"test"};
  const token={documentName:"Token",id:"bob-token",parent:scene};
  const left=actor("alice-character",alice,{silver:12});
  const right=actor("bob-npc",bob,{token});
  token.actor=right;
  token.actorId=right.id;
  scene.tokens=[{actor:left},token];
  gm.viewedScene="another-scene";
  const writes=[];
  globalThis.CONFIG={queries:{}};
  globalThis.game={user:gm,users,scenes:new Map([[scene.id,scene]])};
  globalThis.foundry={
    utils:{fromUuidSync:uuid=>scene.tokens.find(token=>token.actor?.uuid===uuid)?.actor},
    documents:{modifyBatch:async operations=>{
      writes.push(operations);
      return operations.map(()=>[{}]);
    }}
  };
  return {gm,alice,bob,left,right,writes,token,scene};
}

const namespace="trudvang-chronicles.trade.";

test("a private exchange resets approval on edits and commits two matching confirmations once",async ()=>{
  const {gm,alice,bob,left,right,writes,token}=fixtures();
  item(left,"arrow",5);
  item(right,"book",1);
  registerTradeQueries({chooseRecipient:async()=>null,onState:()=>{}});
  const command=CONFIG.queries[namespace+"command"];
  let invitation;
  const delivered=[];
  alice.query=async (query,data)=>{
    assert.equal(query,namespace+"verify");
    return data.challenge==="agreed-request" && data.actorUuid===left.uuid && data.sceneId==="test";
  };
  bob.query=async (query,data)=>{
    if (query===namespace+"state") {
      delivered.push(data);
      return;
    }
    assert.equal(query,namespace+"invite");
    invitation=data;
    assert.equal(data.authorityId,gm.id);
    assert.equal(await command({action:"verifyInvitation",id:data.id,key:data.key}),true);
    return {actorUuid:right.uuid};
  };
  const request={action:"invite",senderId:alice.id,userId:bob.id,actorUuid:left.uuid,sceneId:"test"};
  assert.equal((await command({...request,challenge:"forged"})).status,"unavailable");
  bob.viewedScene="other";
  assert.equal((await command({...request,challenge:"agreed-request"})).status,"sceneMismatch");
  bob.viewedScene="test";
  const response=await command({...request,challenge:"agreed-request"});
  assert.equal(response.status,"open");
  const leftCommand=(action,revision,offer)=>command({id:response.id,key:response.key,action,revision,offer});
  const rightCommand=(action,revision,offer)=>command({id:response.id,key:invitation.key,action,revision,offer});
  alice.query=async (query,data)=>{
    assert.equal(query,namespace+"state");
    delivered.push(data);
  };
  assert.equal((await command({id:response.id,key:"forged",action:"offer"})).status,"unavailable");
  const afterOffer=await leftCommand("offer",0,{items:[{id:"arrow",quantity:2}],coins:{silver:4}});
  assert.equal(afterOffer.revision,1);
  assert.deepEqual(afterOffer.own.offer.items[0],{id:"arrow",name:"arrow",img:"icons/arrow.webp",quantity:2});
  assert.equal((await leftCommand("approve",1)).own.approved,true);
  assert.equal(writes.length,0);

  const afterEdit=await rightCommand("offer",0,{items:[{id:"book",quantity:1}]});
  assert.equal(afterEdit.revision,2);
  assert.equal(afterEdit.other.approved,false);
  assert.equal((await rightCommand("approve",1)).error,"revised");
  const confirmation=await Promise.all([leftCommand("approve",2),rightCommand("approve",2)]);
  assert.equal(confirmation.at(-1).status,"completed");
  assert.equal((await rightCommand("approve",2)).status,"completed");
  assert.equal(writes.length,1);
  const operations=writes[0];
  const updates=operations.filter(op=>op.action==="update");
  assert.deepEqual(updates.find(op=>op.documentName==="Actor").updates[0],{
    _id:left.id,"system.money.copper":0,"system.money.silver":8,"system.money.gold":0
  });
  assert.deepEqual(updates.find(op=>op.documentName==="Token").updates[0],{
    _id:token.id,"delta.system.money.copper":0,"delta.system.money.silver":4,"delta.system.money.gold":0
  });
  assert.equal(updates.find(op=>op.documentName==="Token").parent,token.parent);
  assert.deepEqual(updates.find(op=>op.documentName==="Item").updates,[{_id:"arrow","system.quantity":3}]);
  assert.deepEqual(operations.find(op=>op.action==="delete").ids,["book"]);
  const incoming=operations.find(op=>op.action==="create" && op.parent===right).data[0];
  assert.equal(incoming.system.quantity,2);
  assert.equal(incoming.system.equipped,false);
  assert.equal(incoming._id,undefined);
  assert.ok(delivered.some(entry=>entry.state.status==="completed"));
  assert.ok(delivered.every(entry=>entry.state.own.userId!==entry.state.other.userId));
});

test("unavailable objects, duplicates, overspending and stale offers produce no writes",async ()=>{
  const {alice,bob,left,right,writes,scene}=fixtures();
  const arrows=item(left,"arrow",5);
  item(left,"fist",1,"weapon",{category:"natural"});
  item(left,"runeSword",1,"weapon",{sacred:{enabled:true}});
  item(left,"relic",2,"gear",{noajRelic:{enabled:true}});
  const offer=(id,quantity)=>({items:[{id,quantity}]});
  assert.equal(checkTradeOffer(left,offer("arrow",6)),null);
  assert.equal(checkTradeOffer(left,offer("fist",1)),null);
  assert.equal(checkTradeOffer(left,offer("runeSword",1)),null);
  assert.equal(checkTradeOffer(left,offer("relic",1)),null);
  assert.equal(checkTradeOffer(left,{items:[{id:"arrow",quantity:2},{id:"arrow",quantity:2}]}),null);
  assert.equal(checkTradeOffer(left,{items:[],coins:{silver:13}}),null);
  const agreed=checkTradeOffer(left,offer("arrow",2));
  arrows.system.quantity=4;
  const sides=[
    {actorUuid:left.uuid,userId:alice.id,offer:agreed},
    {actorUuid:right.uuid,userId:bob.id,offer:{items:[]}}
  ];
  assert.equal(await commitTrade(sides,scene.id),"changed");
  scene.tokens.pop();
  assert.equal(await commitTrade(sides,scene.id),"actorUnavailable");
  assert.deepEqual(writes,[]);
});


test("the scene list deduplicates linked tokens and excludes actors outside the scene",()=>{
  const {gm,alice,bob,left,right,scene}=fixtures();
  const absent=actor("absent",bob);
  bob.character=absent;
  game.actors=[left,right,absent];
  scene.tokens.push({actor:left},{actor:null});
  assert.deepEqual(tradeActors(gm,scene),[left,right]);
  assert.deepEqual(tradeActors(alice,scene),[left]);
  assert.deepEqual(tradeActors(bob,scene),[right]);
});

test("accepting an invitation renders a trade window and transfers items and coins", {timeout:3000}, async ()=>{
  const {gm,alice,bob,left,right,token,scene}=fixtures();
  game.user=bob;
  item(right,"arrow",3);
  right.system.money.silver=8;
  bob.character=actor("bob-npc",bob);
  game.i18n={lang:"en",localize:key=>key,format:key=>key};
  const spare=actor("spare",bob);
  scene.tokens.unshift({actor:spare});
  game.actors=[actor("absent",bob),spare,bob.character];
  globalThis.canvas={scene};
  const hooks=new Map();
  globalThis.Hooks={on:(event,callback)=>hooks.set(event,callback)};
  globalThis.document={createElement:tag=>({tag,attributes:{},
    setAttribute(key,value){this.attributes[key]=value;},addEventListener(){},
    set textContent(value){this.innerHTML=value.replaceAll("&","&amp;").replaceAll("<","&lt;");}
  })};
  globalThis.ui={notifications:{warn:()=>assert.fail("Unexpected trade warning")}};
  token.name="Bob's token";
  const {promise:rendered,resolve:onRender}=Promise.withResolvers();
  class ApplicationV2 {
    constructor({id}){this.id=id;}
    get state(){return 2;}
    async _prepareContext(){return {};}
    async render(options){
      onRender({instance:this,context:await this._prepareContext(options)});
      return this;
    }
  }
  let nextStackAmount=2, state;
  const commands=[];
  foundry.applications={api:{
    ApplicationV2,HandlebarsApplicationMixin:base=>base,
    DialogV2:{wait:({content,buttons})=>{
      if (buttons[0].action==="transfer") {
        const amounts={item0:nextStackAmount,copper:0,silver:3,gold:0};
        return buttons[0].callback(null,{form:{elements:{namedItem:name=>({valueAsNumber:amounts[name]})}}});
      }
      assert.ok(content.includes(">"+spare.name+"</option>"));
      assert.ok(content.includes('value="'+right.uuid+'" selected>'));
      assert.ok(!content.includes('Actor.absent'));
      return buttons[0].callback(null,{form:{elements:{actor:{value:right.uuid}}}});
    }}
  }};
  gm.query=async (name,request)=>{
    assert.equal(name,namespace+"command");
    if (request.action==="verifyInvitation") return true;
    commands.push(request);
    assert.equal(request.revision,state.revision);
    if (request.action==="offer") {
      const offer=checkTradeOffer(right,request.offer);
      assert.ok(offer);
      state={...state,revision:state.revision+1,version:state.version+1,own:{...state.own,offer}};
    } else {
      assert.equal(request.action,"approve");
      state={...state,version:state.version+1,own:{...state.own,approved:true}};
    }
    return state;
  };
  const {registerPlayerTrade}=await import("../modules/player-trade-ui.mjs");
  registerPlayerTrade();
  let icon;
  const playerRow={dataset:{userId:alice.id},querySelector:()=>null,append:element=>{icon=element;}};
  hooks.get("renderPlayers")(null,{querySelectorAll:()=>[playerRow]});
  assert.equal(icon.tag,"a");
  assert.equal(icon.attributes.role,"button");
  assert.equal(icon.className,"trudvang-player-trade");
  const id="recipient-test", key="invitation-test";
  const accepted=await CONFIG.queries[namespace+"invite"]({
    id,key,sceneId:scene.id,authorityId:gm.id,senderId:alice.id,actorUuid:left.uuid,actorName:left.name
  });
  assert.deepEqual(accepted,{actorUuid:right.uuid});
  const offer={items:[],coins:{copper:0,silver:0,gold:0}};
  state={id,status:"open",version:1,revision:0,
    own:{userId:bob.id,actorName:token.name,actorUuid:right.uuid,offer},
    other:{userId:alice.id,actorName:left.name,actorUuid:left.uuid,offer}
  };
  assert.equal(CONFIG.queries[namespace+"state"]({authorityId:gm.id,key,state}),true);
  const {instance,context}=await rendered;
  assert.equal(instance.state,2);
  assert.equal(context.own.actorName,token.name);
  assert.equal(context.other.actorName,left.name);
  const handlebars=Handlebars.create();
  handlebars.registerHelper("localize",key=>key);
  const template=await readFile(new URL("../templates/app/player-trade.hbs",import.meta.url),"utf8");

  const render=handlebars.compile(template);
  const html=render(context);
  assert.match(html,/Bob&#x27;s token/);
  assert.equal([...html.matchAll(/<section class="trade-offer">/g)].length,3);
  assert.match(html,/data-action="transferCoins"/);
  assert.match(html,/data-action="approve"[^>]*>\s*TRUDVANG.Trade.Accept/);
  assert.match(html,/data-action="cancel"/);
  assert.match(html,/data-side="inventory" data-item-id="arrow"/);

  const actions=instance.constructor.DEFAULT_OPTIONS.actions;
  const row={dataset:{side:"inventory",itemId:"arrow"},setAttribute:(attribute,value)=>{
    assert.equal(attribute,"aria-pressed");
    assert.equal(value,"true");
  }};
  actions.selectItem.call(instance,null,row);
  await actions.giveItems.call(instance);
  assert.deepEqual(commands[0].offer.items,[{id:"arrow",quantity:2}]);
  assert.equal(instance.itemLists().inventory[0].quantity,1);
  assert.equal(instance.itemLists().given[0].quantity,2);

  await actions.transferCoins.call(instance);
  assert.equal(commands[1].offer.coins.silver,3);
  const silver=(await instance._prepareContext({})).coins[1];
  assert.deepEqual(silver,{label:"TRUDVANG.Field.CoinSilver",inventory:5,given:3,received:0});

  nextStackAmount=1;
  let type,payload,allowed=false;
  const transfer={
    setData:(mime,data)=>{type=mime;payload=data;},
    getData:mime=>mime===type?payload:"",
    get types(){return [type];}
  };
  instance.startDrag({target:{closest:()=>({dataset:{side:"given",itemId:"arrow"}})},dataTransfer:transfer});
  const drop={
    target:{closest:()=>({dataset:{tradeDrop:"inventory"}})},
    dataTransfer:transfer,preventDefault:()=>{allowed=true;}
  };
  instance.dragOver(drop);
  assert.ok(allowed);
  assert.equal(transfer.dropEffect,"move");
  await instance.dropItems(drop);
  assert.deepEqual(commands[2].offer.items,[{id:"arrow",quantity:1}]);
  assert.equal(instance.itemLists().inventory[0].quantity,2);

  await actions.approve.call(instance);
  assert.equal(commands[3].action,"approve");
  assert.equal(instance.editLocked,true);
  assert.match(render(await instance._prepareContext({})),/TRUDVANG.Trade.Retract/);
});
