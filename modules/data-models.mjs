import {equipmentCraftMaterial,SACRED_TYPES} from './rules/sacred-objects.mjs';
import { ARMOR_ENCUMBRANCE_PENALTIES } from "./rules/equipment-resolver.mjs";
import {npcCurrentTrait, npcBookSkillRows} from "./rules/npc-summary.mjs";
import {TRUDVANG} from "./config.mjs";
import {EFFECT_RULE_KEYS} from "./rules/effect-rule-changes.mjs";
import {naturalWeaponQualification} from "./rules/damage-qualifications.mjs";

const fields = foundry.data.fields;

const string = (initial = "") => new fields.StringField({required: true, nullable: false, initial});
const html = () => new fields.HTMLField({required: true, nullable: false, initial: ""});
const integer = (initial = 0, options = {}) => new fields.NumberField({
  required: true,
  nullable: false,
  integer: true,
  initial,
  ...options
});
const number = (initial = 0, options = {}) => new fields.NumberField({
  required: true,
  nullable: false,
  initial,
  ...options
});
const boolean = (initial = false) => new fields.BooleanField({required: true, nullable: false, initial});
const schema = definition => new fields.SchemaField(definition);
const damageQualificationSchema = () => schema({nature: string("normal"), delivery: string("other"), type: string("other"), protection: string("normal"), material: string(), armorReduction: integer(0,{min:0})});
// Legacy worlds may hold weapon ranges as strings (the sheet wrote raw text before
// type="number" inputs). Foundry runs field clean() during DataModel construction,
// so coercing here heals those documents at load time — otherwise they fail
// validation and are dropped from the collection entirely (invisible to migrations).
class CoercedIntegerField extends fields.NumberField {
  clean(value, options) {
    if (typeof value === "string") {
      const match = value.trim().match(/-?\d+/);
      value = match ? Number.parseInt(match[0], 10) : 0;
    }
    return super.clean(value, options);
  }
}
const coercedInteger = (initial = 0, options = {}) => new CoercedIntegerField({
  required: true,
  nullable: false,
  integer: true,
  initial,
  ...options
});

function traitSchema() {
  return schema({
    charisma: integer(0),
    constitution: integer(0),
    dexterity: integer(0),
    intelligence: integer(0),
    perception: integer(0),
    psyche: integer(0),
    strength: integer(0)
  });
}

function effectiveTraitSchema() {
  return schema({
    charisma: integer(0, {persisted: false}),
    constitution: integer(0, {persisted: false}),
    dexterity: integer(0, {persisted: false}),
    intelligence: integer(0, {persisted: false}),
    perception: integer(0, {persisted: false}),
    psyche: integer(0, {persisted: false}),
    strength: integer(0, {persisted: false})
  });
}

function resource(initialValue, initialMax, {temporary = false, trackMaximum = false} = {}) {
  return schema({
    value: number(initialValue),
    max: number(initialMax),
    current: number(initialValue, {persisted: false}),
    ...(temporary ? {temporary: number(0)} : {}),
    ...(temporary && trackMaximum ? {temporaryMax:number(0,{min:0}),temporaryMaxAtValue:number(-1,{min:-1})} : {}),
    ...(trackMaximum ? {maxAtValue:number(0,{min:0}),modifierAtValue:number(0),maximumOnlyAtValue:number(null,{nullable:true})} : {})
  });
}

function combatPool() {
  return schema({
    spent: integer(-1, {min: -1}),
    // Free CP are used independently by each hand, but movement spends them for both.
    weaponSpent: integer(0, {min: 0}),
    offHandSpent: integer(0, {min: 0}),
    max: integer(0, {persisted: false}),
    current: integer(0, {persisted: false})
  });
}

function combatPoolsSchema() {
  return schema({
    free: combatPool(),
    battleExperience: combatPool(),
    armedFighting: combatPool(),
    unarmedFighting: combatPool(),
    attacksParries: combatPool(),
    combatActions: combatPool(),
    brawling: combatPool(),
    wrestling: combatPool(),
    shieldParry: combatPool(),
    oneHandedLightWeapons: combatPool(),
    oneHandedLightWeaponsOffHand: combatPool(),
    oneHandedHeavyWeapons: combatPool(),
    oneHandedHeavyWeaponsOffHand: combatPool(),
    throwingWeapons: combatPool(),
    throwingWeaponsOffHand: combatPool(),
    twoHandedWeapons: combatPool(),
    crossbow: combatPool(),
    bowsSlings: combatPool()
  });
}

function skill(initial = 1) {
  return schema({value: integer(initial, {min: 0}), bonus: integer(0)});
}

function skillsSchema() {
  return schema({
    agility: skill(),
    care: skill(),
    entertainment: skill(),
    faith: skill(),
    fighting: skill(),
    knowledge: skill(),
    shadowArts: skill(),
    vitnerCraft: skill(),
    wilderness: skill()
  });
}

function effectiveSkillsSchema(initial = 1) {
  return schema({
    agility: integer(initial, {persisted: false}),
    care: integer(initial, {persisted: false}),
    entertainment: integer(initial, {persisted: false}),
    faith: integer(initial, {persisted: false}),
    fighting: integer(initial, {persisted: false}),
    knowledge: integer(initial, {persisted: false}),
    shadowArts: integer(initial, {persisted: false}),
    vitnerCraft: integer(initial, {persisted: false}),
    wilderness: integer(initial, {persisted: false})
  });
}

function rollModifiersSchema() {
  return schema({
    allActions: integer(0, {persisted: false}),
    visibility: integer(0, {persisted: false}),
    fogCombat: integer(0, {persisted: false}),
    combatActions: integer(0, {persisted: false}),
    movementActions: integer(0, {persisted: false}),
    attack: integer(0, {persisted: false}),
    rangedAttack: integer(0, {persisted: false}),
    parry: integer(0, {persisted: false}),
    initiative: integer(0, {persisted: false}),
    magic: integer(0, {persisted: false}),
    traits: effectiveTraitSchema(),
    skills: effectiveSkillsSchema(0)
  });
}

function moneySchema() {
  return schema({copper: integer(0), silver: integer(0), gold: integer(0)});
}

function actorCommonSchema() {
  return {
    portraits: new fields.ArrayField(string(), {required: true, initial: []}),
    traits: traitSchema(),
    effective: schema({
      traits: effectiveTraitSchema(),
      skills: effectiveSkillsSchema()
    }),
    modifiers: schema({
      rolls: rollModifiersSchema(),
      movement: integer(0, {persisted: false}),
      overloadMovement: integer(0, {persisted: false}),
      fogRangeDivisor: integer(1, {persisted: false}),
      protection: integer(0, {persisted: false}),
      recovery: integer(0, {persisted: false}),
      damage: integer(0, {persisted: false}),
      damageByUsage: schema(Object.fromEntries(["melee","ranged","throwing","natural"].map(key=>[key,integer(0,{persisted:false})]))),
      fearFactor: integer(0, {persisted: false}),
      bodyMax: integer(0, {persisted: false}),
      combatMax: integer(0, {persisted: false}),
      vitnerMax: integer(0, {persisted: false}),
      divinityMax: integer(0, {persisted: false}),
      bodyValue: integer(0, {persisted: false}),
      combatValue: integer(0, {persisted: false}),
      vitnerValue: integer(0, {persisted: false}),
      divinityValue: integer(0, {persisted: false}),
      raudValue: integer(0, {persisted: false}),
      fearValue: integer(0, {persisted: false})
    }),
    transformation: schema(Object.fromEntries(EFFECT_RULE_KEYS.map(key => [key,
      new fields.StringField({required: true, nullable: false, initial: "", persisted: false})]))),
    senses: new fields.ArrayField(schema({type:string("normal"),label:string(),range:number(null,{nullable:true,min:0}),enabled:boolean(true)}),
      {required:true,initial:[{type:"normal",label:"",range:null,enabled:true}]}),
    resources: schema({
      body: resource(32,32,{trackMaximum:true,temporary:true}),
      raud: resource(0, 0),
      fear: resource(0, 50),
      combat: resource(1, 1),
      vitner: resource(0, 0),
      divinity: resource(0, 0, {temporary: true})
    }),
    activeSpellCastingsMigrated: boolean(false),
    activeSpellCastings: new fields.ArrayField(schema({
      id: string(),
      itemId: string(),
      cost: integer(0, {min: 0}),
      startedAt: number(0),
      duration: string(),
      effectUuids: new fields.ArrayField(new fields.StringField({required: true}), {required: true, initial: []}),
      effectsApplied: boolean(false),
      targetAllocations: new fields.ArrayField(schema({targetUuid:string(), effectKey:string(), counts:new fields.ArrayField(schema({optionId:string(), count:integer(0,{min:0})}), {required:true,initial:[]})}), {required:true,initial:[]}),
      powerLevelCounts: new fields.ArrayField(new fields.NumberField({required: true, integer: true, min: 0}), {required: true, initial: []}),
      powerLevelSnapshot: new fields.ArrayField(schema({id: string(), index: integer(0, {min: 0}), description: string(), count: integer(0, {min: 0}), unitCost: integer(0, {min: 0})}), {required: true, initial: []})
    }), {required: true, initial: []}),
    combatPools: combatPoolsSchema(),
    // Bare-hands weapon-action counter (p317: max 4 unarmed actions per round).
    // The transient humanoid-natural item cannot persist it, so it lives here.
    unarmedActionsSpent: integer(0, {min: 0}),
    initiative: schema({base: integer(0), current: integer(0)}),
    movement: schema({base: integer(10), current: integer(10)}),
    rest: schema({healthRecoveryNights: integer(0, {min: 0})}),
    // -1 means the dying character has not yet rolled their final life-spark duration.
    survivalRounds: integer(-1),
    // Persists the 51+ fear state until fear has fallen back to 40 or less.
    fearInsane: boolean(false),
    money: moneySchema(),
    notes: html(),
    damage: schema({taken: number(0), penalty: integer(0), level: string("light")}),
    fearPenalty: integer(0),
    fearFactorModifier: integer(0),
    damageDefenses: new fields.ArrayField(schema({source: string(), nature: string(), delivery: string(), type: string(), material: string(), stage: string("afterArmor"), factor: number(1, {min: 0}), disabled: boolean(false)}), {required: true, initial: []}),
    protection: integer(0),
    persistenceInWild: integer(10),
    buildCost: integer(0)
  };
}

function prepareEffectiveActorData(model) {
  // Book skill levels are the NPC's intrinsic values. Seed them before native
  // effects so override/multiply/upgrade use the same base as additive changes.
  for (const row of npcBookSkillRows(model.skillTree ?? [], {...TRUDVANG, localize: key => globalThis.game?.i18n?.localize(key) ?? key})) {
    if (row.kind === "skill" && row.skillKey && model.skills?.[row.skillKey]) model.skills[row.skillKey].value = row.value;
  }
  for (const key of Object.keys(model.effective.traits)) {
    model.effective.traits[key] = model.traitCurrent ? npcCurrentTrait(model, key) : Number(model.traits?.[key] || 0);
  }
  for (const key of Object.keys(model.effective.skills)) {
    const skill = model.skills?.[key];
    model.effective.skills[key] = Number(skill?.value || 0) + Number(skill?.bonus || 0);
  }
  for (const resource of Object.values(model.resources || {})) resource.current = Number(resource.value || 0);
}

export class CharacterData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...actorCommonSchema(),
      details: schema({
        race: string("human"),
        culture: string(),
        archetype: string(),
        nativeLanguage: string("rona"),
        religion: string(),
        age: integer(20, {min: 0}),
        height: string(),
        weight: string(),
        handedness: string("right")
      }),
      experience: schema({
        creationMode: boolean(false),
        creationTotal: integer(300),        creationSpent: integer(0),
        adventureAvailable: integer(0),
        adventureSpent: integer(0)
      }),
      skills: skillsSchema(),
      appearance: html(),
      history: html()
    };
  }

  prepareBaseData() {
    super.prepareBaseData();
    prepareEffectiveActorData(this);
  }
}

export class NpcData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      ...actorCommonSchema(),
      tags: new fields.ArrayField(string(), {required: true, initial: []}),
      traitCurrent: schema(Object.fromEntries(["charisma", "constitution", "dexterity", "intelligence", "perception", "psyche", "strength"]
        .map(key => [key, new fields.NumberField({required: true, nullable: true, integer: true, initial: null})]))),
      details: schema({
        creatureType: string("humanoid"),
        race: string(),
        culture: string(),
        religion: string(),
        size: string("1t"),
        age: string(),
        fearFactor: string(),
        naturalArmor: integer(0, {min: 0}),
        combatActionRounds: integer(0, {min: 0}),
        // Bestiary morphology (humanoid/winged humanoid/quadruped/winged quadruped/bird/entity/other).
        type: string(),
        // Bestiary movement lines: {mode, cost, distance, max}. Cost is kept for
        // forward compatibility (current book lines only carry mode/distance/max).
        move: new fields.ArrayField(schema({
          mode: string(),
          cost: string(),
          distance: string(),
          max: string()
        }), {required: true, initial: []}),
        // Book body-point bounds; the played maximum lives in resources.body.
        bodyMin: integer(0, {min: 0}),
        bodyMax: integer(0, {min: 0}),
        // Book armor list: {name, protection, initiative modifier}.
        armor: new fields.ArrayField(schema({
          name: string(),
          protection: integer(0),
          initiative: integer(0)
        }), {required: true, initial: []}),
        summary: string(),
        environment: string(),
        source: schema({book: string(), page: integer(0, {min: 0})})
      }),
      skills: skillsSchema(),
      // Book skill tree (flat, tree-ordered): reference and roll rows on the NPC sheet for
      // creatures whose book skills are not embedded ability items. Empty default, so
      // existing worlds validate without any migration.
      skillTree: new fields.ArrayField(schema({
        name: string(),
        skillId: string(),
        catalogId: string(),
        value: integer(0),
        kind: new fields.StringField({required: true, nullable: false, initial: "skill", choices: ["skill", "discipline", "specialty"]})
      }), {required: true, initial: []}),
      // Creature attack lines: each line lists {attack name, value} pairs, exactly the
      // `attacks` shape of the bestiary source ([[{attack, value}, ...], ...]). A nested
      // ArrayField is safe here: the data is only stored and read (no sheet form editing
      // yet), and Foundry cleans/validates nested arrays recursively. Empty default, so
      // existing worlds validate without any migration.
      attacks: new fields.ArrayField(new fields.ArrayField(schema({
        attack: string(),
        itemId: string(),
        action: string(),
        mode: string(),
        distance: number(0, {min: 0}),
        value: integer(0),
        targetTrait: string("none"),
        successConsequence: string()
      }), {required: true, initial: []}), {required: true, initial: []}),
      combatCycle: schema({combatId: string(), round: integer(0, {min: 0}),
        remaining: integer(0, {min: 0}), max: integer(1, {min: 1}), generation: integer(0, {min: 0})}),
      usedPreparedActions: new fields.ArrayField(string(), {required: true, initial: []}),
      magic: schema({castingTarget: new fields.NumberField({required: true, nullable: true, initial: null}),
        unlimitedVitner: boolean(false)}),
      description: html()
    };
  }

  prepareBaseData() {
    super.prepareBaseData();
    prepareEffectiveActorData(this);
  }
}

function itemBaseSchema() {
  return {
    craftMaterial: string(),
    sacred: schema({enabled:boolean(false),creatorUuid:string(),invested:integer(0,{min:0}),current:integer(0,{min:0}),lastDay:integer(0),
      runes:new fields.ArrayField(schema({id:string(),sourceId:string(),level:integer(1,{min:1,max:5}),invested:integer(0,{min:0}),current:integer(0,{min:0}),uses:integer(0,{min:0})}),{required:true,initial:[]}),
      failed:new fields.ArrayField(schema({sourceId:string(),level:integer(1,{min:1,max:5})}),{required:true,initial:[]})}),
    quality: integer(2, {min: 0, max: 5}),
    magical: boolean(false),
    specialUse: string("none"),
    description: html(),
    source: string(),
    quantity: integer(1, {min: 0}),
    weight: number(0, {min: 0}),
    value: number(0, {min: 0})
  };
}

function equipmentSchema() {
  return {
    equipped: boolean(false),
    initiativeModifier: integer(0),
    protection: integer(0, {min: 0}),
    breach: schema({value: integer(0), max: integer(0, {min: 0})})
  };
}

function magicSchema() {
  return {
    damageQualification: schema({nature:string("magical"),delivery:string("ranged"),type:string("other"),protection:string("normal"),material:string()}),
    damageQualificationNote: string(),
    level: integer(1, {min: 1, max: 5}),
    cost: integer(2, {min: 0}),
    modifier: integer(-2),
    summary: string(),
    swedishName: string(),
    powerLevels: new fields.ArrayField(schema({
      id: string(),
      cost: integer(0, {min: 0}),
      maxCount: new fields.NumberField({required: false, nullable: true, integer: true, min: 1, initial: null}),
      effect: string()
    }), {required: true, initial: []}),
    isRune: boolean(false),
    dailyActivation: string(),
    spellType: string("instant"),
    duration: string("Instant"),
    range: string("Personal"),
    weavingTime: string("1 action round"),
    // TEMPORARY WORLD MIGRATION: v0.41 stored activity and costs on each spell item.
    active: boolean(false),
    activeCost: integer(0, {min: 0}),
    activeCastCosts: new fields.ArrayField(new fields.NumberField({required: true, integer: true, min: 0}), {required: true, initial: []})
  };
}

class BaseItemData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return itemBaseSchema();
  }

  prepareDerivedData() {
    if(SACRED_TYPES.includes(this.parent?.type)){this.craftMaterial=equipmentCraftMaterial(this.parent);if(this.sacred?.enabled)this.specialUse='votive';}
    if (this.breach && Number.isFinite(Number(this.breach.value))) {
      this.protection = Math.ceil(Math.max(0, Number(this.breach.value)) / 10);
    }
  }
}

export class WeaponData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      ...equipmentSchema(),
      category: string("oneHandedLight"),
      material: string(),
      damageQualification: damageQualificationSchema(),
      combatSpecialty: string(),
      isThrowingWeapon: boolean(false),
      designedForThrowing: boolean(false),
      isUnarmed: boolean(false),
      hand: string("weapon"),
      damage: string("1d10"),
      openRoll: integer(10, {min: 0, max: 10}),
      strengthApplies: boolean(true),
      weaponActions: integer(4, {min: 0}),
      weaponActionsSpent: integer(0, {min: 0}),
      combatPointBonus: integer(0),
      combatPointBonusUsed: boolean(false),
      // Creature-specific reserves, optionally shared by several natural profiles.
      naturalCombatPool: string(),
      naturalCombatPoints: integer(0, {min: 0}),
      naturalCombatPointsSpent: integer(0, {min: 0}),
      damageBonus: integer(0),
      rangeSelection: string("short"),
      range: schema({short: coercedInteger(0), long: coercedInteger(0)})
    };
  }

  prepareDerivedData() {
    super.prepareDerivedData();
    if (this.category !== "natural") return;
    const profile = naturalWeaponQualification(this.parent?.name);
    if (!this.material) this.material = profile?.material ?? "natural";
    if (profile && this.damageQualification?.type === "other") {
      this.damageQualification.delivery = profile.damageQualification.delivery;
      this.damageQualification.type = profile.damageQualification.type;
    }
  }
}

export class ArmorData extends BaseItemData {
  static defineSchema() {
    return {
      material: string(),
      magicalProtection: boolean(false),
      ...super.defineSchema(),
      ...equipmentSchema(),
      heft: integer(0, {min: 0}),
      movementModifier: integer(0)
    };
  }

  prepareDerivedData() {
    super.prepareDerivedData();
    const key = Math.min(10, Math.max(0, Number(this.heft) || 0));
    const [initiative, movement] = ARMOR_ENCUMBRANCE_PENALTIES[key] ?? [0, 0];
    this.initiativeModifier = initiative;
    this.movementModifier = movement;
  }
}

export class ShieldData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      ...equipmentSchema(),
      material: string(),
      damageQualification: damageQualificationSchema(),
      damage: string("1d10"),
      openRoll: integer(0, {min: 0, max: 10}),
      weaponActions: integer(2, {min: 0}),
      weaponActionsSpent: integer(0, {min: 0}),
      combatPointBonus: integer(0),
      combatPointBonusUsed: boolean(false),
      damageBonus: integer(0),
      passiveProtection: integer(0, {min: 0})
    };
  }
}

export class GearData extends BaseItemData {
  static defineSchema() {
    return {...super.defineSchema(), equipped: boolean(false), consumable: boolean(false), consequenceId: string(),
      lightBright: number(0, {min: 0}), lightDim: number(0, {min: 0}),
      noajRelic: schema({enabled:boolean(),part:string(),creatureId:string(),originName:string(),
        tabletId:string(),ownerId:string(),broken:boolean(),boundOwners:new fields.ArrayField(string(),{initial:[]}),
        failedOwners:new fields.ArrayField(string(),{initial:[]})})};
  }

  prepareBaseData() {
    super.prepareBaseData();
    if (this.noajRelic.enabled) this.magical = true;
  }
}

export class PotionData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      consequenceId: string(),
      strength: integer(0),
      application: string("Drink"),
      duration: string(),
      effect: html(),
      appearance: string(),
      preparation: string(),
      usage: string(),
      efficacy: schema({
        mild: string(),
        moderate: string(),
        strong: string(),
        total: string()
      })
    };
  }
}

export class SpellData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      ...magicSchema(),
      catalogId: string(),
      tabletId: string(),
      tablet: string()
    };
  }

  prepareDerivedData() {
    prepareDefaultMagicQualification(this);
  }
}

export class TabletData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      catalogId: string(),
      customPowers: new fields.ArrayField(new fields.ObjectField({required:true,nullable:false,initial:{}}), {required:true,initial:[]}),
      level: integer(1, {min: 1, max: 5}),
      tabletType: string("vitner"),
      religion: string(),
      costTrait: string(),
      summary: string(),
      swedishName: string(),
      negation: string(),
      affinity: schema({
        hvitavitner: integer(0, {min: -1, max: 2}),
        vaagrivitner: integer(0, {min: -1, max: 2}),
        morkvitner: integer(0, {min: -1, max: 2})
      })
    };
  }
}

export class DivineFeatData extends BaseItemData {
  static defineSchema() {
    return {...super.defineSchema(), ...magicSchema(), catalogId: string(), tabletId: string(), tablet: string()};
  }

  prepareDerivedData() {
    prepareDefaultMagicQualification(this);
  }
}

function prepareDefaultMagicQualification(model) {
  const source = model.parent?._source?.system ?? {};
  if (source.damageQualification || model.catalogId) return;
  const range = String(model.range ?? "");
  model.damageQualification = {
    ...model.damageQualification,
    nature: "magical",
    delivery: /^(personal|personnelle|self|contact|touch|au toucher)/i.test(range) ? "melee" : "ranged",
    type: "other",
    protection: "normal"
  };
}

export class AbilityData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      kind: string("discipline"),
      parentSkill: string(),
      parentDiscipline: string(),
      costTrait: string(),
      catalogId: string(),
      summary: string(),
      // Tenace / Durable: still loses BP, but ignores the wound-level penalties.
      ignoreWoundPenalties: boolean(false),
      freeLevels: integer(0, {min: 0, max: 5}),
      level: integer(1, {min: 0, max: 5}),
      offHandLevel: integer(0, {min: 0, max: 5}),
      rollBonus: integer(1)
    };
  }
}

export class GroupData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {money: moneySchema(), notes: html()};
  }
}

export const ACTOR_DATA_MODELS = {character: CharacterData, npc: NpcData, group: GroupData};
export class CreatureAbilityData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {catalogId: string(), description: html(), summary: string(), damageQualification: schema({nature:string("magical"),delivery:string("other"),type:string("other"),protection:string("normal"),material:string()}), damageQualificationNote: string(),
      source: schema({book: string(), page: integer(0, {min: 0})}), ignoreWoundPenalties: boolean(false),
      vitnerCapacityBonus: integer(0), unlimitedVitner: boolean(false)};
  }
}
export const ITEM_DATA_MODELS = {
  weapon: WeaponData,
  armor: ArmorData,
  shield: ShieldData,
  gear: GearData,
  potion: PotionData,
  spell: SpellData,
  tablet: TabletData,
  divineFeat: DivineFeatData,
  ability: AbilityData,
  creatureAbility: CreatureAbilityData,
  effect: CreatureAbilityData
};
