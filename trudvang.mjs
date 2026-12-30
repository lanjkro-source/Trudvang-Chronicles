import {registerJornDarknessCanvas} from "./modules/jorn-darkness-canvas.mjs";
import {registerSpellZoneSupport} from './modules/spell-zones.mjs';
import {registerSacredHooks,registerSacredSockets} from './modules/sacred-objects.mjs';
import { TRUDVANG } from "./modules/config.mjs";
import { TrudvangActor } from "./modules/documents/actor.mjs";
import { TrudvangItem } from "./modules/documents/item.mjs";
import { TrudvangCombat } from "./modules/documents/combat.mjs";
import { TrudvangRollTable, registerExtractStageDirectoryIcon } from "./modules/documents/roll-table.mjs";
import {TrudvangGroupSheet} from "./modules/sheets/group-sheet.mjs";
import { TrudvangCharacterSheet, TrudvangNpcSheet, registerActorEffectDurationHooks } from "./modules/sheets/actor-sheet.mjs";
import { TrudvangItemSheet,registerMagicSheetAvailabilityHooks } from "./modules/sheets/item-sheet.mjs";
import { TrudvangEffectSheet } from "./modules/sheets/effect-sheet.mjs";
import {TrudvangCreatureAbilityItemSheet} from "./modules/sheets/creature-ability-sheet.mjs";
import { registerHandlebarsHelpers } from "./modules/helpers.mjs";
import {migrateImportedTokenNameDefaults, registerTokenNameOptions} from "./modules/token-names.mjs";
import { generateRandomName } from "./modules/name-tables.mjs";
import { ensureGenericSituationMacro, ensureTraitSituationMacro, ensureUtilityMacros, importStarterContent, repairKnowledgePacks, syncImportedKnowledgeItems } from "./modules/content-importer.mjs";
import {rollGenericDamage, rollGenericFear, requestGenericSituationRoll} from "./modules/generic-rolls.mjs";
import {advanceDay, advanceDuration, advanceWorldTime} from "./modules/world-time.mjs";
import {useExtract} from "./modules/extract-roll.mjs";
import {executeConsequences,createConsequenceEffect,announceConsequences} from "./modules/consequences.mjs";
import {requestEnvironmentRoll} from "./modules/environment-request.mjs";
import { registerChatListeners } from "./modules/chat.mjs";
import { registerCombatDockSupport } from "./modules/combat-dock.mjs";
import { registerItemImageDirectoryHook, registerPortraitDirectoryHook, registerPortraitSocket, registerTokenPortraitMenu, shareImage } from "./modules/portrait.mjs";
import {registerCompendiumIcons} from "./modules/compendium-capacity-icons.mjs";
import { ACTOR_DATA_MODELS, ITEM_DATA_MODELS } from "./modules/data-models.mjs";
import { configureEffects, registerEffectHooks } from "./modules/effects.mjs";
import {registerActorStatusHooks} from "./modules/actor-statuses.mjs";
import { applyPalette } from "./modules/palette.mjs";
import { registerCombatHooks } from "./modules/combat.mjs";
import { rollGenericSituation, requestTraitSituationRoll } from "./modules/dice.mjs";
import { requestSkillRoll } from "./modules/skill-roll-request.mjs";
import {registerShareContextMenus} from "./modules/chat-sharing.mjs";
import {registerTransformationHooks} from "./modules/transformations.mjs";
import {registerMaintainedSpellTracking} from "./modules/maintained-spell-tracking.mjs";
import {registerAuraSupport} from "./modules/aura.mjs";
import {registerDamageEnrichers} from "./modules/damage-icons.mjs";
import {migrateDamageQualifications} from "./modules/damage-qualification-migration.mjs";
import {registerSharedConsumptionSocket} from './modules/shared-consumption.mjs';
import {removeObsoletePurificationMarkers} from "./modules/water-purification.mjs";
import {registerRoundResistanceHooks} from './modules/round-resistance.mjs';
import {registerInventoryCanvasDrop} from './modules/inventory-canvas-drop.mjs';
import {registerInventoryTransferSocket,recoverInventoryTransfers} from './modules/inventory-transfer.mjs';

import {registerPlayerTrade} from "./modules/player-trade-ui.mjs";
import {registerNpcRollQueries} from "./modules/npc-roll-records.mjs";
import {registerDiseaseResistanceQuery} from "./modules/disease-resistance-chat.mjs";
import {registerTraitSituationQueries} from "./modules/trait-situation-request.mjs";

Hooks.once("init", () => {
  registerPlayerTrade();
  registerNpcRollQueries();
  registerTraitSituationQueries();
  registerDiseaseResistanceQuery();
  console.info("Trudvang Chronicles | Initializing");
  CONFIG.TRUDVANG = TRUDVANG;
  registerSacredHooks();
  registerTokenNameOptions();
  registerDamageEnrichers();
  configureEffects();
  registerAuraSupport();
  registerSpellZoneSupport();
  registerJornDarknessCanvas();
  registerEffectHooks();
  registerMagicSheetAvailabilityHooks();
  registerActorEffectDurationHooks();
  registerTransformationHooks();
  registerInventoryCanvasDrop();
  registerRoundResistanceHooks();
  registerMaintainedSpellTracking();
  registerActorStatusHooks();
  registerCombatHooks();
  // Directory context menus are built once at sidebar first render (before
  // ready), so this must be registered at init — a ready-time Hooks.on would
  // never fire. Socket setup stays in ready (needs game.socket).
  registerPortraitDirectoryHook();
  registerItemImageDirectoryHook();
  registerTokenPortraitMenu();
  registerShareContextMenus();
  registerCombatDockSupport();
  registerExtractStageDirectoryIcon();
  registerCompendiumIcons();
  Object.assign(CONFIG.Actor.dataModels, ACTOR_DATA_MODELS);
  Object.assign(CONFIG.Item.dataModels, ITEM_DATA_MODELS);
  CONFIG.Actor.trackableAttributes = {
    character: {
      bar: ["resources.body", "resources.combat", "resources.vitner", "resources.divinity"],
      value: ["resources.raud.value", "resources.fear.value"]
    },
    npc: {
      bar: ["resources.body", "resources.combat"],
      value: ["resources.fear.value"]
    },
    group: {bar: [], value: []}
  };
  CONFIG.Actor.documentClass = TrudvangActor;
  CONFIG.Item.documentClass = TrudvangItem;
  CONFIG.Combat.documentClass = TrudvangCombat;
  CONFIG.RollTable.documentClass = TrudvangRollTable;

  // Actor sheets — ApplicationV2
  const DocumentSheetConfig = foundry.applications?.apps?.DocumentSheetConfig;
  if (DocumentSheetConfig) {
    DocumentSheetConfig.registerSheet(foundry.documents.ActiveEffect, "trudvang-chronicles", TrudvangEffectSheet, {
      types: ["base", "effect"],
      makeDefault: true,
      label: "TRUDVANG.Sheets.Effect"
    });
    DocumentSheetConfig.registerSheet(foundry.documents.Actor, "trudvang-chronicles", TrudvangCharacterSheet, {
      types: ["character"],
      makeDefault: true,
      label: "TRUDVANG.Sheets.Character"
    });
    DocumentSheetConfig.registerSheet(foundry.documents.Actor, "trudvang-chronicles", TrudvangNpcSheet, {
      types: ["npc"],
      makeDefault: true,
      label: "TRUDVANG.Sheets.Npc"
    });
    DocumentSheetConfig.registerSheet(foundry.documents.Actor, "trudvang-chronicles", TrudvangGroupSheet, {
      types: ["group"], makeDefault: true, label: "TRUDVANG.Sheets.Group"
    });
  } else {
    // Fallback for V14 compatibility
    const actorSheet = foundry.appv1?.sheets?.ActorSheet ?? globalThis.ActorSheet;
    const ActorSheets = foundry.documents.collections.Actors;
    ActorSheets.unregisterSheet("core", actorSheet);
    ActorSheets.registerSheet("trudvang-chronicles", TrudvangCharacterSheet, {
      types: ["character"],
      makeDefault: true,
      label: "TRUDVANG.Sheets.Character"
    });
    ActorSheets.registerSheet("trudvang-chronicles", TrudvangNpcSheet, {
      types: ["npc"],
      makeDefault: true,
      label: "TRUDVANG.Sheets.Npc"
    });
  }

  // Item sheet — ApplicationV2
  if (DocumentSheetConfig) {
    DocumentSheetConfig.registerSheet(foundry.documents.Item, "trudvang-chronicles", TrudvangItemSheet, {
      types: Object.keys(ITEM_DATA_MODELS).filter(type => type !== "creatureAbility"),
      makeDefault: true,
      label: "TRUDVANG.Sheets.Item"
    });
    DocumentSheetConfig.registerSheet(foundry.documents.Item, "trudvang-chronicles", TrudvangCreatureAbilityItemSheet, {
      types: ["creatureAbility"], makeDefault: true, label: "TRUDVANG.Sheets.CreatureAbility"
    });
  } else {
    // Fallback for V14 compatibility
    const itemSheet = foundry.appv1?.sheets?.ItemSheet ?? globalThis.ItemSheet;
    const ItemSheets = foundry.documents.collections.Items;
    ItemSheets.unregisterSheet("core", itemSheet);
    ItemSheets.registerSheet("trudvang-chronicles", TrudvangItemSheet, {
      makeDefault: true,
      label: "TRUDVANG.Sheets.Item"
    });
  }

  game.settings.register("trudvang-chronicles", "starterContentVersion", {
    name: "TRUDVANG.Settings.StarterContentName",
    hint: "TRUDVANG.Settings.StarterContentHint",
    scope: "world",
    config: false,
    type: Number,
    default: 0
  });
  game.settings.register("trudvang-chronicles", "starterContentLocale", {
    name: "TRUDVANG.Settings.StarterContentName",
    scope: "world",
    config: false,
    type: String,
    default: ""
  });
  game.settings.register("trudvang-chronicles", "knowledgeSyncVersion", {
    name: "TRUDVANG.Settings.StarterContentName",
    scope: "world",
    config: false,
    type: Number,
    default: 0
  });
  game.settings.register("trudvang-chronicles", "initiativeChatMessages", {
    name: "TRUDVANG.Settings.InitiativeChatMessagesName",
    hint: "TRUDVANG.Settings.InitiativeChatMessagesHint",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register("trudvang-chronicles", "announceEffectExpiration", {
    name: "TRUDVANG.Settings.AnnounceEffectExpirationName",
    hint: "TRUDVANG.Settings.AnnounceEffectExpirationHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });
  game.settings.register("trudvang-chronicles", "announceEffectStages", {
    name: "TRUDVANG.Settings.AnnounceEffectStagesName",
    hint: "TRUDVANG.Settings.AnnounceEffectStagesHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });
  game.settings.register("trudvang-chronicles", "portraitForceAllDefault", {
    name: "TRUDVANG.Settings.PortraitForceAllName",
    hint: "TRUDVANG.Settings.PortraitForceAllHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false
  });
  game.settings.register("trudvang-chronicles", "colorPalette", {
    name: "TRUDVANG.Settings.PaletteName",
    hint: "TRUDVANG.Settings.PaletteHint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      default: "TRUDVANG.Settings.PaletteDefault",
      spring: "TRUDVANG.Settings.PaletteSpring",
      summer: "TRUDVANG.Settings.PaletteSummer",
      autumn: "TRUDVANG.Settings.PaletteAutumn",
      winter: "TRUDVANG.Settings.PaletteWinter"
    },
    default: "default",
    onChange: value => applyPalette(value)
  });

  applyPalette(game.settings.get("trudvang-chronicles", "colorPalette"));

  registerHandlebarsHelpers();

  // Public macro API: the generic situation-roll macro calls
  // `game.trudvang.rollGenericSituation()` (no actor required).
  game.trudvang = {useExtract, generateRandomName, rollGenericSituation, requestTraitSituationRoll, rollGenericDamage, rollGenericFear, requestGenericSituationRoll, advanceDay, advanceDuration, advanceWorldTime, requestEnvironmentRoll, requestSkillRoll, executeConsequences, createConsequenceEffect, announceConsequences, shareImage};

  const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

  class ReimportMenu extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "trudvang-reimport",
      tag: "form",
      classes: ["trudvang", "settings-menu"],
      position: { width: 470 },
      window: { title: "TRUDVANG.Settings.ReimportTitle" },
      form: {
        handler: ReimportMenu.#onSubmit,
        submitOnChange: false,
        closeOnSubmit: true
      }
    };
    static PARTS = {
      main: { template: "systems/trudvang-chronicles/templates/app/reimport-menu.hbs" }
    };
    async _prepareContext() {
      return {};
    }
    static async #onSubmit(event, form, formData, submitOptions) {
      return importStarterContent({force: true});
    }
  }
  try {
    game.settings.registerMenu("trudvang-chronicles", "reimportStarter", {
      name: "TRUDVANG.Settings.ReimportName",
      hint: "TRUDVANG.Settings.ReimportHint",
      icon: "fas fa-recycle",
      type: ReimportMenu,
      restricted: true
    });
  } catch (error) {
    console.error("Trudvang Chronicles | Could not register the starter-content reimport menu", error);
  }

  class RebuildPacksMenu extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "trudvang-rebuild-packs",
      tag: "form",
      classes: ["trudvang", "settings-menu"],
      position: { width: 470 },
      window: { title: "TRUDVANG.Settings.RebuildPacksTitle" },
      form: {
        handler: RebuildPacksMenu.#onSubmit,
        submitOnChange: false,
        closeOnSubmit: true
      }
    };
    static PARTS = {
      main: { template: "systems/trudvang-chronicles/templates/app/rebuild-packs-menu.hbs" }
    };
    async _prepareContext() {
      return {};
    }
    static async #onSubmit(event, form, formData, submitOptions) {
      return repairKnowledgePacks();
    }
  }
  try {
    game.settings.registerMenu("trudvang-chronicles", "rebuildKnowledgePacks", {
      name: "TRUDVANG.Settings.RebuildPacksName",
      hint: "TRUDVANG.Settings.RebuildPacksHint",
      icon: "fas fa-book-bookmark",
      type: RebuildPacksMenu,
      restricted: true
    });
  } catch (error) {
    console.error("Trudvang Chronicles | Could not register the compendium rebuild menu", error);
  }
});

Hooks.once("ready", async () => {
  registerSacredSockets();
  registerInventoryTransferSocket();
  registerSharedConsumptionSocket();
  await recoverInventoryTransfers();
  try { await removeObsoletePurificationMarkers(); }
  catch (error) { console.error("Trudvang Chronicles | Purification marker cleanup failed", error); }
  try { await migrateDamageQualifications(); }
  catch (error) { console.error("Trudvang Chronicles | Damage qualifier migration failed", error); }
  applyPalette(game.settings.get("trudvang-chronicles", "colorPalette"));
  registerChatListeners();
  registerPortraitSocket();
  if (game.user.isGM) {
    const traitKeys = Object.keys(TRUDVANG.traits);
    const affected = game.actors.filter(actor => actor.type === "character"
      && traitKeys.every(key => Number(actor.system.traits?.[key]) === -4)
      && Number(actor.system.experience?.creationSpent || 0) <= 0);
    for (const actor of affected) {
      const changes = Object.fromEntries(traitKeys.map(key => [`system.traits.${key}`, 0]));
      await actor.update(changes);
    }
    if (affected.length) ui.notifications.info(game.i18n.format("TRUDVANG.Notification.InvalidTraitsRepaired", {count: affected.length}));
    for (const actor of game.actors.filter(actor => actor.type === "character" && actor.system.experience?.creationMode)) await actor.syncCreationDefaults();
    try {
      await importStarterContent();
    } catch (error) {
      console.error("Trudvang Chronicles | Starter content import crashed outside its own guard", error);
    }
    try {
      await migrateImportedTokenNameDefaults();
    } catch (error) {
      console.error("Trudvang Chronicles | Token name defaults migration failed", error);
    }
    try {
      await ensureGenericSituationMacro();
    } catch (error) {
      console.error("Trudvang Chronicles | Generic situation macro crashed outside its own guard", error);
    }
    try {
      await ensureTraitSituationMacro();
      await ensureUtilityMacros();
    } catch (error) {
      console.error("Trudvang Chronicles | Trait situation macro crashed outside its own guard", error);
    }
    try {
      await syncImportedKnowledgeItems();
    } catch (error) {
      console.error("Trudvang Chronicles | Knowledge import sync crashed outside its own guard", error);
    }
  }
});
