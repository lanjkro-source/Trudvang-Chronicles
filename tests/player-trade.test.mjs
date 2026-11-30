
import assert from "node:assert/strict";
import {test} from "node:test";
import {registerTradeQueries} from "../modules/player-trade.mjs";
import {checkTradeOffer,commitTrade} from "../modules/trade-inventory.mjs";

function owner(id) {
  return {id,active:true};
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
  const resolve=new Map([left,right].map(entry=>[entry.uuid,entry]));
  const writes=[];
  globalThis.CONFIG={queries:{}};
  globalThis.game={user:gm,users};
  globalThis.foundry={
    utils:{fromUuid:async uuid=>resolve.get(uuid)},
    documents:{modifyBatch:async operations=>{
      writes.push(operations);
      return operations.map(()=>[{}]);
    }}
  };
  return {gm,alice,bob,left,right,writes,token};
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
    return data.challenge==="agreed-request" && data.actorUuid===left.uuid;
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
  const request={action:"invite",senderId:alice.id,userId:bob.id,actorUuid:left.uuid};
  assert.equal((await command({...request,challenge:"forged"})).status,"unavailable");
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

  const afterEdit=await rightCommand("offer",1,{items:[{id:"book",quantity:1}]});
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
  const {alice,bob,left,right,writes}=fixtures();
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
  const result=await commitTrade([
    {actorUuid:left.uuid,userId:alice.id,offer:agreed},
    {actorUuid:right.uuid,userId:bob.id,offer:{items:[]}}
  ]);
  assert.equal(result,"changed");
  assert.deepEqual(writes,[]);
});
