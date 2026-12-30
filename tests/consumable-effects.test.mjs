import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
const locales=Object.fromEntries(["fr","en"].map(l=>[l,JSON.parse(readFileSync(new URL(`../lang/${l}.json`,import.meta.url),"utf8"))]));
const get=(o,p)=>p.split(".").reduce((v,k)=>v?.[k],o);
const set=(o,p,v)=>{const parts=p.split("."),last=parts.pop();const parent=parts.reduce((v,k)=>v[k]??={},o);parent[last]=v?.replaceValue??v;};
const cards=[],messages=[],formulas=[];let results=[],nextId=0;
globalThis.foundry={utils:{randomID:()=>String(++nextId)},applications:{handlebars:{renderTemplate:async(path,data)=>{cards.push({path,data});return "card";}}},documents:{ActiveEffect:{implementation:{getEffectStart:()=>({time:game.time.worldTime})}}},data:{operators:{ForcedReplacement:{create:v=>({replaceValue:v})}}}};
globalThis.document={createElement:()=>({set textContent(v){this.value=String(v).replaceAll("<","&lt;");},get innerHTML(){return this.value;}})};
globalThis.game={time:{worldTime:0},i18n:{lang:"fr",localize:key=>get(locales[game.i18n.lang],key)??key,format:(key,args)=>String(get(locales[game.i18n.lang],key)??key).replace(/\{(\w+)\}/g,(_,k)=>args[k]??"")}};
globalThis.ChatMessage={getSpeaker:({actor})=>({actor:actor.id}),create:async data=>{messages.push(data);return data;}};
globalThis.Roll=class{constructor(formula){this.formula=formula;formulas.push(formula);}async evaluate(){this.total=results.shift()??2;return this;}};
const {executeConsequences,createConsequenceEffect,processConsequenceEffects}=await import("../modules/consequences.mjs");
const {applyConsumableConsequences}=await import("../modules/consumable-effects.mjs");
const {EXTRACT_EFFECTS,FIXED_EXTRACTS,consumablePolicy}=await import("../modules/rules/consumable-effects.mjs");
const {transformationProfile}=await import("../modules/rules/transformation-profile.mjs");
const {timedDivinityPoints,spendTimedDivinity}=await import("../modules/rules/timed-divinity.mjs");
const {consumeInventoryItem}=await import("../modules/consumables.mjs");
const {ruleTestsForDocument,annotateRuleTestDescription}=await import("../modules/rule-tests.mjs");
const {TRANSFORMATION_TEMPLATES}=await import("../modules/transformation-data.mjs");
function actor(){
 const a={id:"a",uuid:"Actor.a",name:"A",documentName:"Actor",type:"character",isOwner:true,effects:[],items:[],system:{resources:{body:{current:10,value:10,max:100},fear:{current:12,value:12,max:50},vitner:{current:0,value:0,max:20}},modifiers:{}},allApplicableEffects(){return this.effects;}};
 a._source={system:structuredClone(a.system)};
 a.update=async data=>{for(const[k,v]of Object.entries(data)){set(a,k,v);set(a._source,k,v);if(k==="system.resources.body.value")a.system.resources.body.current=v;if(k==="system.resources.fear.value")a.system.resources.fear.current=v;if(k==="system.resources.vitner.value")a.system.resources.vitner.current=v;}};
 a.createTrudvangEffect=async data=>{let e=a.effects.find(e=>e.system.stackId===data.system.stackId);if(e){Object.assign(e,structuredClone(data));return e;}e={...structuredClone(data),parent:a,id:foundry.utils.randomID()};e.update=async data=>{for(const[k,v]of Object.entries(data))set(e,k,v);};e.delete=async()=>{a.effects.splice(a.effects.indexOf(e),1);e.deleted=true;};a.effects.push(e);return e;};
 a.deleteEmbeddedDocuments=async(type,ids)=>{a.items=a.items.filter(i=>!ids.includes(i.id));};
 a.updateEmbeddedDocuments=async(type,updates)=>{for(const u of updates)for(const[k,v]of Object.entries(u))if(k!=="_id")set((type==="ActiveEffect"?a.effects:a.items).find(i=>i.id===u._id),k,v);};
 return a;
}
const item=id=>({id,name:id,img:"",type:(EXTRACT_EFFECTS[id]||FIXED_EXTRACTS[id])?"potion":"gear",system:{consequenceId:id,quantity:1,consumable:true}});
test("Breath of Gave heals on each elapsed minute, including the last, and never replays",async()=>{
 const a=actor(),p=TRANSFORMATION_TEMPLATES["holy-tenetnid-tablet-of-grace:breath-of-gave:6#effect"].periodic;
 const e=await createConsequenceEffect(a,{name:"Breath",stackId:"breath",stages:[{seconds:180,periodic:[{interval:p.interval,operations:[{operation:p.operation,formula:String(p.amount)}]}]}]});
 await processConsequenceEffects([e],180,{announce:false});assert.equal(a.system.resources.body.current,28);assert.equal(e.deleted,true);
 await processConsequenceEffects(a.effects,180,{announce:false});assert.equal(a.system.resources.body.current,28);
});
test("generic immediate consequences clamp healing and fear, permit negative health and use threshold-open formulas",async()=>{
 const a=actor();a.system.resources.body.current=-10;a.system.resources.body.value=-10;
 results=[5,30];formulas.length=0;
 const result=await executeConsequences({actor:a,operations:[{operation:"heal",formula:"1d10x>=6"},{operation:"fearReduction",formula:"1d10x>=10"}]});
 assert.equal(a.system.resources.body.current,-5);assert.equal(a.system.resources.fear.current,0);assert.deepEqual(formulas,["1d10x>=6","1d10x>=10"]);assert.equal(result.rows[1].amount,12);
 await executeConsequences({actor:a,operations:[{operation:"heal",formula:"999"},{operation:"resourceGain",resource:"vitner",formula:"30"}]});
 assert.equal(a.system.resources.body.current,100);assert.equal(a.system.resources.vitner.current,20);
 await assert.rejects(executeConsequences({actor:a,operations:[{operation:"arbitrary-code",formula:"0"}]}));
});
test("minokks reduces fear and creates only a descriptive resistance effect; lindwurm only describes and offers resistance",async()=>{
 const a=actor();results=[4];const result=await applyConsumableConsequences(item("MinokksHeart"),a);
 assert.equal(a.system.resources.fear.current,8);assert.equal(result.effects.length,1);const effect=result.effects[0];
 assert.equal(effect.duration.value,null);assert.equal(effect.system.changes.length,0);
 assert.equal(ruleTestsForDocument(effect)[0].sv,10);assert.equal(ruleTestsForDocument(effect)[0].trait,"psyche");assert.match(annotateRuleTestDescription(effect.description,effect),/roll-rule-test/);
 const lind=item("LindwurmRegeneratingHeart");a.items=[lind];messages.length=0;
 await consumeInventoryItem(lind,a);assert.equal(a.items.length,0);assert.equal(a.system.resources.body.current,10);assert.equal(a.effects.length,1);
 assert.equal(messages[0].flags["trudvang-chronicles"].consequenceTests[0].sv,16);assert.match(messages[0].content,/consequence-resistance/);
 game.i18n.lang="en";assert.match(annotateRuleTestDescription(effect.description,effect),/roll-rule-test/);game.i18n.lang="fr";
});
test("fairy dust uses one dose, rolls its bonus and duration once and never resolves wishes",async()=>{
 const a=actor(),dust=item("FairyDust");dust.system.quantity=7;a.items=[dust];results=[3,4];formulas.length=0;
 await consumeInventoryItem(dust,a);
 assert.equal(dust.system.quantity,6);assert.deepEqual(formulas,["1d3+1","1d5"]);assert.equal(a.effects[0].system.changes[0].value,"3");assert.equal(a.effects[0].duration.value,4);
});
test("all twelve extracts create selected-to-mild stages with equal durations and stage-specific descriptions",async()=>{
 for(const id of Object.keys(EXTRACT_EFFECTS)){
  const a=actor();results=[3,2];const r=await applyConsumableConsequences(item(id),a,{stage:{id:"strong"},durationRoll:{total:3}});
  const effect=r.effects[0],clock=effect.flags["trudvang-chronicles"].consequenceClock;
  assert.equal(clock.stages.length,3,id);assert.ok(clock.stages.every(s=>s.seconds===clock.stages[0].seconds),id);
  assert.equal(effect.description,game.i18n.localize(`TRUDVANG.Content.Item.${id}.Strong`));assert.ok(clock.stages.every(s=>!s.description.startsWith("TRUDVANG.")));
 }
});
test("farm sap uses one dose and heals immediately without an efficacy roll",async()=>{
 const a=actor(),sap=item("DrutpemmaSap");sap.system.quantity=2;a.items=[sap];results=[7];formulas.length=0;
 await consumeInventoryItem(sap,a);
 assert.equal(sap.system.quantity,1);assert.equal(a.system.resources.body.current,17);
 assert.deepEqual(formulas,["1d10"]);assert.equal(a.effects.length,0);
});
test("folfjoskante uses the Vigor trait steps and expires on its rolled hour",async()=>{
 const a=actor(),mushroom=item("Folfjoskante");a.items=[mushroom];game.time.worldTime=0;results=[3];
 await consumeInventoryItem(mushroom,a);
 assert.equal(a.items.length,0);
 for(const [initial,expected] of [[-4,-2],[0,1],[2,4],[6,8],[8,8]]){
  a.system.effective={traits:{strength:initial}};
  assert.equal(transformationProfile(a).traits.strength,expected);
 }
 a.system.effective.traits.strength=2;
 await processConsequenceEffects(a.effects,10800,{announce:false});
 assert.equal(transformationProfile(a).traits.strength,2);assert.equal(a.effects.length,0);
});
test("ramslok grants have separate clocks and the first expiring points are spent first",async()=>{
 const a=actor(),flower=item("RamslokFlower");flower.system.quantity=2;a.items=[flower];game.time.worldTime=0;
 a.system.resources.divinity={temporary:4};results=[4,5,1,7];formulas.length=0;
 await consumeInventoryItem(flower,a);await consumeInventoryItem(flower,a);
 assert.deepEqual(formulas,["1d6","1d10x>=10","1d6","1d10x>=10"]);
 assert.equal(a.effects.length,2);assert.equal(timedDivinityPoints(a),12);
 assert.equal(await spendTimedDivinity(a,6),0);assert.equal(timedDivinityPoints(a),6);
 game.time.worldTime=3600;
 await processConsequenceEffects(a.effects,game.time.worldTime,{announce:false});
 assert.equal(timedDivinityPoints(a),5);assert.equal(a.effects.length,1);
 assert.equal(await spendTimedDivinity(a,6),1);assert.equal(timedDivinityPoints(a),0);
 assert.equal(a.system.resources.divinity.temporary,4);game.time.worldTime=0;
});
test("prepared silvervender deals open-roll poison damage every hour until it expires",async()=>{
 const a=actor(),poison=item("Silvervandel");a.items=[poison];a.system.protection=99;game.time.worldTime=0;
 results=[2,3,4];formulas.length=0;await consumeInventoryItem(poison,a);
 assert.equal(a.system.resources.body.current,10);assert.ok(a.effects[0].statuses.includes("poison"));
 await processConsequenceEffects(a.effects,7200,{announce:false});
 assert.equal(a.system.resources.body.current,3);assert.equal(a.effects.length,0);
 assert.deepEqual(formulas,["1d6","1d10x>=10","1d10x>=10"]);
});
test("a whole-day jump processes seven Gaveblom ticks across all three stages once, then deletes the effect",async()=>{
 const a=actor();game.time.worldTime=0;results=Array(7).fill(2);
 const r=await applyConsumableConsequences(item("Gaveblom"),a,{stage:{id:"strong"}});const effect=r.effects[0];
 const outcome=await processConsequenceEffects(a.effects,86400,{announce:false});
 assert.equal(a.system.resources.body.current,24);assert.equal(outcome.get(a).rows.length,7);assert.equal(effect.deleted,true);
 await processConsequenceEffects(a.effects,86400,{announce:false});assert.equal(a.system.resources.body.current,24);
});
test("poison bypasses armor, boundary ticks precede expiration and policy stages replace previous flags",async()=>{
 const a=actor();a.system.protection=99;results=[];
 const p=await createConsequenceEffect(a,{name:"Poison",stackId:"p",stages:[{seconds:10,changes:[],policy:{damageFactors:{poison:0}},periodic:[{interval:10,operations:[{operation:"damage",formula:"2",ignoreArmor:true,damageType:"poison"}]}]},{seconds:10,changes:[],policy:{},periodic:[{interval:10,operations:[{operation:"damage",formula:"2",ignoreArmor:true,damageType:"poison"}]}]}]});
 await processConsequenceEffects(a.effects,10,{announce:false});assert.equal(a.system.resources.body.current,10);assert.equal(consumablePolicy(a).damageFactors.poison,undefined);
 await processConsequenceEffects(a.effects,20,{announce:false});assert.equal(a.system.resources.body.current,8);assert.equal(p.deleted,true);
});
test("clock cursors survive reload, early native expiry does not prematurely advance a stage, disabled clocks skip consequences and still expire",async()=>{
 const a=actor();const e=await createConsequenceEffect(a,{name:"Heal",stackId:"heal",stages:[{seconds:10,changes:[],periodic:[{interval:5,operations:[{operation:"heal",formula:"1"}]}]}]});
 await processConsequenceEffects(a.effects,5,{announce:false});assert.equal(a.system.resources.body.current,11);
 e.flags=JSON.parse(JSON.stringify(e.flags));await processConsequenceEffects(a.effects,5,{announce:false});assert.equal(a.system.resources.body.current,11);
 e.disabled=true;await processConsequenceEffects(a.effects,10,{announce:false});assert.equal(a.system.resources.body.current,11);assert.equal(e.deleted,true);
});

test("environment protection neutralizes covered cold and sleepless penalties without erasing other conditions",async()=>{
 const {environmentActorValues}=await import("../modules/rules/environment.mjs");
 const a=actor();a.findKnowledgeItem=()=>null;
 await applyConsumableConsequences(item("FrostboarFat"),a,{stage:{id:"mild"}});
 const protectedValue=environmentActorValues(a,{temperature:"freezing",temperatureClothing:false});assert.equal(protectedValue.protection,4);assert.equal(protectedValue.frostbite,0);assert.equal(protectedValue.modifier,0);
 const intense=environmentActorValues(a,{temperature:"intense",temperatureClothing:false});assert.equal(intense.protection,0);assert.equal(intense.modifier,-6);
 await applyConsumableConsequences(item("Tungelin"),a,{stage:{id:"total"}});
 const sleepless=environmentActorValues(a,{sleep:"sleepless",wind:"storm"});assert.equal(sleepless.protection,2);assert.equal(sleepless.modifier,-2);
});
test("the native effect editor updates clock duration and changes without replaying entry operations",async()=>{
 const {editedConsequenceClock}=await import("../modules/rules/consumable-effects.mjs");
 const a=actor(),e=await createConsequenceEffect(a,{name:"X",stackId:"x",stages:[{seconds:10,changes:[],onEnter:[{operation:"heal",formula:"1"}]}]});
 const clock=editedConsequenceClock(e,{system:{stage:0,stages:[{label:"Edited",durationValue:3,durationUnit:"days",changes:[{key:"system.modifiers.protection",type:"add",value:"2"}]}]},duration:{value:3,units:"days"},start:{time:7}});
 assert.equal(clock.stages[0].seconds,259200);assert.equal(clock.stageStartedAt,7);assert.equal(clock.stages[0].changes[0].value,"2");assert.equal(a.system.resources.body.current,10);
 assert.equal(editedConsequenceClock(e,{duration:{value:null}}),null);
});

test('giving an extract uses the recipient trait and creates its stages only on the recipient',async()=>{
 const source=actor(),recipient=actor();recipient.getTraitValue=()=>5;source.getTraitValue=()=>-10;
 const extract={...item('Gaveblom'),actor:source,system:{...item('Gaveblom').system,strength:10,duration:'1 heure'}};
 source.items.push(extract);results=[5];formulas.length=0;
 const used=await consumeInventoryItem(extract,recipient,{inventoryActor:source,extractChoice:{traitKey:'constitution'}});
 assert.equal(used.remaining,0);assert.equal(source.items.length,0);assert.equal(source.effects.length,0);
 assert.equal(recipient.effects.length,1);assert.equal(recipient.effects[0].system.stages.length,2);
 assert.deepEqual(formulas,['1d20']);
});


async function exposure(a,tail='disease-carrier:0'){
 const {beginDiseaseIncubation}=await import('../modules/disease-resistance.mjs'),sourceId='holy-haminges-power-of-trolls:'+tail;
 return beginDiseaseIncubation({name:'Aura',img:'aura',flags:{'trudvang-chronicles':{transformation:{key:sourceId+'#exposure',sourceId,ruleTestContext:{sourceId,kind:'divine'}}}}},a);
}
test('entry automatically applies incubation; leaving the zone does not prevent its subsequent fever',async()=>{
 for(const [tail,penalty]of [['disease-carrier:0',-2],['contagious:4',-4]]){
  game.time.worldTime=0;const a=actor();results=[2,3];const disease=await exposure(a,tail);
  assert.equal(a.effects.length,1);assert.deepEqual(disease.system.changes,[]);assert.equal(disease.flags['trudvang-chronicles'].consequenceTests.length,1);
  assert.equal(await exposure(a,tail),null);assert.equal(disease.flags['trudvang-chronicles'].auraRecipient,undefined);
  game.time.worldTime=120;await processConsequenceEffects(a.effects,120,{announce:false});assert.equal(disease.system.changes[0].value,String(penalty));assert.deepEqual(disease.flags['trudvang-chronicles'].consequenceTests,[]);
  game.time.worldTime=120+3*86400;await processConsequenceEffects(a.effects,game.time.worldTime,{announce:false});assert.equal(a.effects.length,0);
 }
});
test('successful incubation resistance replaces incubation with one-day immunity, blocking new exposure',async()=>{
 const {withDiseaseResistance}=await import('../modules/disease-resistance.mjs');game.time.worldTime=0;const a=actor();results=[2,3];const disease=await exposure(a);
 await withDiseaseResistance(disease,0,a,async()=>({success:true}));assert.equal(disease.deleted,true);assert.equal(a.effects.length,1);assert.equal(a.effects[0].flags['trudvang-chronicles'].diseaseOutcome.kind,'immunity');
 assert.equal(await exposure(a),null);game.time.worldTime=86400;await processConsequenceEffects(a.effects,86400,{announce:false});assert.equal(a.effects.length,0);assert.ok(await exposure(a));
});
test('failed or cancelled incubation resistance preserves incubation without granting a second attempt after failure',async()=>{
 const {withDiseaseResistance}=await import('../modules/disease-resistance.mjs');game.time.worldTime=0;const a=actor();results=[2,3];const disease=await exposure(a);
 await withDiseaseResistance(disease,0,a,async()=>null);assert.equal(disease.flags['trudvang-chronicles'].diseaseIncubation.resolved,false);
 await withDiseaseResistance(disease,0,a,async()=>({success:false}));assert.deepEqual(disease.flags['trudvang-chronicles'].consequenceTests,[]);
 let rolled=false;await withDiseaseResistance(disease,0,a,async()=>{rolled=true;return {success:true};});assert.equal(rolled,false);assert.equal(a.effects[0],disease);
});
test('concurrent zone-entry events create only one incubation and its dice are not rerolled',async()=>{
 game.time.worldTime=0;const a=actor();formulas.length=0;results=[2,3];
 await Promise.all([exposure(a),exposure(a),exposure(a)]);assert.equal(a.effects.length,1);assert.deepEqual(formulas,['1d6','1d6']);
});
test('Lord of the Flies bursts only the remaining boils each day and ends at depletion, including large time jumps',async()=>{
 game.time.worldTime=0;const a=actor();results=[1,5];const disease=await exposure(a,'lord-of-the-flies:6');
 assert.equal(disease.flags['trudvang-chronicles'].consequenceClock.stages[1].periodic[0].budget.remaining,5);
 results=[3,6];game.time.worldTime=60+2*86400;await processConsequenceEffects(a.effects,game.time.worldTime,{announce:false});
 assert.equal(a.system.resources.body.current,0);assert.equal(disease.deleted,true);assert.equal(a.effects.length,0);
 const before=a.system.resources.body.current;await processConsequenceEffects(a.effects,game.time.worldTime,{announce:false});assert.equal(a.system.resources.body.current,before);
});

test('a resistance completed after incubation evolved cannot retroactively cure the disease',async()=>{
 const {withDiseaseResistance}=await import('../modules/disease-resistance.mjs');game.time.worldTime=0;const a=actor();results=[1,2];const disease=await exposure(a);
 let finish;const waiting=withDiseaseResistance(disease,0,a,()=>new Promise(resolve=>{finish=resolve;}));
 game.time.worldTime=60;await processConsequenceEffects(a.effects,60,{announce:false});finish({success:true});await waiting;
 assert.equal(a.effects.length,1);assert.equal(disease.system.changes[0].value,'-2');
});
test("dragon rose thorn wounds count prior doses, serialize concurrent hits, and reset after expiration",async()=>{
 const {applyWeaponDamageEffects}=await import("../modules/weapon-damage-effects.mjs");
 const a=actor(),scope="trudvang-chronicles";
 const wound=(id,impactDamage=1)=>applyWeaponDamageEffects({id,getFlag:(s,k)=>
   s===scope&&k==="weaponDamageEffects"?[{key:"DragonRosePoison"}]:undefined},a,{impactDamage});
 game.time.worldTime=0;
 cards.length=0;formulas.length=0;results=[2,2,2,2,2];
 await wound("armored",0);
 await wound("first");
 await Promise.all([wound("second"),wound("third")]);
 await wound("second");
 assert.deepEqual(cards.map(({data})=>data.strength),[0,1,2]);
 assert.deepEqual(formulas,["1d20","1d20","1d20"]);
 assert.equal(a.effects.length,1);
 assert.equal(a.effects[0].flags[scope].dragonRosePoison.doses,3);
 game.time.worldTime=3600;
 await wound("after-expiry");
 assert.equal(cards.at(-1).data.strength,0);
 assert.equal(a.effects[0].flags[scope].dragonRosePoison.doses,1);
 game.time.worldTime=0;
});

test("dragon rose poison counts legacy active effects and an application with several doses",async()=>{
 const {useExtract}=await import("../modules/extract-roll.mjs");
 const a=actor(),scope="trudvang-chronicles",poison=item("DragonRosePoison");
 game.time.worldTime=0;results=[2,2,2];
 await applyConsumableConsequences(poison,a,{stage:{id:"mild"}});
 assert.equal(a.effects[0].flags[scope].dragonRosePoison,undefined);
 const choice={traitKey:"constitution"};
 const multi={...poison,system:{...poison.system,strength:1}};
 await useExtract(multi,a,choice);
 assert.equal(cards.at(-1).data.strength,2);
 assert.equal(a.effects[0].flags[scope].dragonRosePoison.doses,3);
 await useExtract({...poison,uuid:"Actor.a.Item.extract"},a,choice);
 assert.equal(cards.at(-1).data.strength,3);
 assert.equal(a.effects[0].flags[scope].dragonRosePoison.doses,4);
});
