import { escapeHtml, renderTemplate } from "./helpers.mjs";
import {actorPortraitSelectionUpdate, actorPortraitSources, normalizePortraitSources} from "./actor-portraits.mjs";

const SYSTEM_ID = "trudvang-chronicles";
const SOCKET_CHANNEL = `system.${SYSTEM_ID}.showPortrait`;
let socketRegistered = false;

function canEditPortraits(actor) {
  return Boolean(actor?.isOwner && !(actor.compendium ?? game.packs?.get(actor.pack))?.locked);
}

async function availablePortraits(actor) {
  const sources = actorPortraitSources(actor);
  // TEMPORARY WORLD MIGRATION — Bestiary actors imported in 0.65.0 only stored
  // the first portrait. Offer their remaining source images without changing
  // the saved avatar, token texture or any customized gallery.
  const bestiaryId = actor.flags?.[SYSTEM_ID]?.bestiaryId;
  if (bestiaryId && !actor.system?.portraits?.length) {
    const {BESTIARY_ENTRIES} = await import("./bestiary-catalog-data.mjs");
    const entry = BESTIARY_ENTRIES.find(row => row.id === bestiaryId);
    return normalizePortraitSources([...sources, ...(entry?.actor.system.portraits ?? [])]);
  }
  return sources;
}

function portraitGalleryHTML(actor, sources, {managing = false, sheet = actor.img} = {}) {
  const text = key => escapeHtml(game.i18n.localize(`TRUDVANG.Portrait.${key}`));
  const attribute = value => escapeHtml(value).replaceAll('"', "&quot;");
  return sources.map((src, index) => {
    const name = escapeHtml(game.i18n.format("TRUDVANG.Portrait.Numbered", {number: index + 1}));
    const selected = src === sheet;
    return `<div class="portrait-choice${selected ? " selected" : ""}" data-portrait-index="${index}">
      ${managing ? `<img src="${attribute(src)}" alt="${name}" loading="lazy">`
        : `<label class="portrait-choice-preview"><input type="radio" name="sharePortrait" value="${index}" ${selected ? "checked" : ""}><img src="${attribute(src)}" alt="${name}" loading="lazy"></label>`}
      <span class="portrait-choice-name" title="${attribute(src)}">${name}</span>
      ${managing ? `<div class="portrait-use-options">
        <label><input type="radio" name="sheetPortrait" value="${index}" ${src === sheet ? "checked" : ""}>${text("Sheet")}</label>
      </div><button type="button" class="portrait-remove" data-remove-portrait="${index}" title="${text("Remove")}" aria-label="${text("Remove")}" ${sources.length === 1 ? "disabled" : ""}><i class="fas fa-trash" aria-hidden="true"></i></button>` : ""}
    </div>`;
  }).join("");
}

/** Manage the sheet portrait and gallery; cancellation does not save any change. */
export async function manageActorPortraits(actor) {
  if (!canEditPortraits(actor)) return false;
  let sources = await availablePortraits(actor);
  let sheet = actor.img;
  const DialogClass = foundry.applications.api.DialogV2;
  class PortraitGalleryDialog extends DialogClass {
    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      const grid = root.querySelector(".portrait-grid");
      const readSelections = () => {
        sheet = sources[Number(root.querySelector('[name="sheetPortrait"]:checked')?.value)] ?? sheet;
      };
      const refresh = () => { grid.innerHTML = portraitGalleryHTML(actor, sources, {managing: true, sheet}); };
      grid.addEventListener("change", () => {
        readSelections();
        grid.querySelectorAll(".portrait-choice").forEach(card => card.classList.toggle("selected", sources[Number(card.dataset.portraitIndex)] === sheet));
      });
      grid.addEventListener("click", event => {
        const button = event.target.closest("[data-remove-portrait]");
        if (!button || sources.length <= 1) return;
        readSelections();
        sources.splice(Number(button.dataset.removePortrait), 1);
        if (!sources.includes(sheet)) sheet = sources[0];
        refresh();
      });
      root.querySelector("[data-add-portrait]").addEventListener("click", () => {
        const Picker = foundry.applications.apps.FilePicker.implementation;
        new Picker({type: "image", current: sheet, callback: src => {
          readSelections();
          sources = normalizePortraitSources([...sources, src]);
          refresh();
        }}).browse();
      });
    }
  }
  const answered = await PortraitGalleryDialog.wait({
    window: {title: game.i18n.format("TRUDVANG.Portrait.GalleryTitle", {actor: actor.name}), resizable: true},
    classes: ["trudvang", "portrait-picker-window"], position: {width: 640},
    content: `<div class="trudvang roll-dialog portrait-dialog portrait-manager">
      <p>${escapeHtml(game.i18n.localize("TRUDVANG.Portrait.GalleryHint"))}</p>
      <div class="portrait-grid">${portraitGalleryHTML(actor, sources, {managing: true, sheet})}</div>
      <button type="button" data-add-portrait><i class="fas fa-plus" aria-hidden="true"></i> ${escapeHtml(game.i18n.localize("TRUDVANG.Portrait.Add"))}</button>
    </div>`,
    buttons: [{action: "save", label: game.i18n.localize("TRUDVANG.Portrait.Save"), default: true,
      callback: (event, button, dialog) => {
        const root = button.form ?? dialog.element;
        return actorPortraitSelectionUpdate(actor, {sources,
          sheet: sources[Number(root.querySelector('[name="sheetPortrait"]:checked')?.value)]});
      }}, {action: "cancel", label: game.i18n.localize("TRUDVANG.Action.Cancel"), callback: () => false}],
    modal: false, rejectClose: false
  });
  if (!answered || !canEditPortraits(actor)) return false;
  return actor.update(answered);
}

/**
 * Open an actor portrait in a large popout window.
 *
 * V14 form is a single options object: `new ImagePopout({src, uuid,
 * window: {title}})` — the old positional `(src, {...})` form is deprecated
 * since V13 and removed in V15. The `globalThis.ImagePopout` fallback is kept
 * in a dead branch for older clients.
 */
export function openPortraitPopout({ src, title = "", uuid = "" } = {}) {
  if (!src) return null;
  const NamespacedPopout = foundry.applications?.apps?.ImagePopout;
  const popout = NamespacedPopout
    ? new NamespacedPopout({ src, uuid, window: { title } })
    : new globalThis.ImagePopout(src, { title, uuid });
  popout.render({ force: true });
  return popout;
}

/** Let players inspect a visible NPC's image from the scene. */
export function registerTokenPortraitMenu() {
  let removeMenu;
  const isVisible = token => token?.isVisible && token.visible !== false && !token.document.hidden;

  Hooks.on("canvasReady", canvas => {
    removeMenu?.();
    if (game.user?.isGM) return;
    const board = canvas.app?.canvas ?? document.getElementById("board");
    if (!board) return;

    const ContextMenu = foundry.applications.ux.ContextMenu.implementation;
    const controller = new AbortController();
    const options = {capture: true, signal: controller.signal};
    const host = document.createElement("div");
    host.style.position = "fixed";
    const anchor = document.createElement("div");
    anchor.className = "trudvang-token-portrait-anchor";
    host.append(anchor);
    document.body.append(host);
    let press;
    let menuToken;

    const portraitAt = token => {
      if (canvas.activeLayer !== canvas.tokens || !isVisible(token) || canvas.tokens.get(token.id) !== token) return null;
      return token.actor?.type === "npc" ? token.actor.img : null;
    };
    const menu = new ContextMenu(host, ".trudvang-token-portrait-anchor", [{
      label: game.i18n.localize("TRUDVANG.Portrait.ViewMenu"),
      icon: '<i class="fas fa-image" aria-hidden="true"></i>',
      onClick: () => openPortraitPopout({
        src: portraitAt(menuToken),
        title: game.i18n.localize("TRUDVANG.Portrait.CardTitle")
      })
    }], {fixed: true, relative: "cursor", closeOnSelect: true});

    const tokenUnderPointer = event => {
      const {x, y} = canvas.canvasCoordinatesFromClient({x: event.clientX, y: event.clientY});
      const contains = token => isVisible(token) && token.bounds.contains(x, y);
      // Foundry hover uses interaction permissions. Look under the pointer even
      // when the player has no permission to interact with this token.
      const hover = canvas.tokens.hover;
      return contains(hover) ? hover : canvas.tokens.placeables.findLast(contains);
    };
    const moved = (event, start) => Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5;
    board.addEventListener("contextmenu", event => {
      if (canvas.activeLayer === canvas.tokens && portraitAt(tokenUnderPointer(event))) event.preventDefault();
    }, options);
    board.addEventListener("pointerdown", event => {
      if (event.button !== 2 || canvas.activeLayer !== canvas.tokens) return;
      const token = tokenUnderPointer(event);
      press = portraitAt(token) ? {token, id: event.pointerId, x: event.clientX, y: event.clientY} : null;
    }, options);
    board.addEventListener("pointermove", event => {
      if (press?.id === event.pointerId && moved(event, press)) press = null;
    }, options);
    const cancelPress = () => { press = null; };
    board.addEventListener("pointercancel", cancelPress, options);
    board.addEventListener("pointerleave", cancelPress, options);
    board.addEventListener("pointerup", event => {
      if (event.button !== 2 || !press || press.id !== event.pointerId) return;
      const start = press;
      press = null;
      if (moved(event, start) || !portraitAt(start.token)) return;
      menuToken = start.token;
      void menu.render(anchor, {event}).catch(error => {
        console.error("Trudvang Chronicles | Token portrait menu could not be displayed", error);
      });
    }, options);

    removeMenu = () => {
      controller.abort();
      menuToken = null;
      void menu.close({animate: false});
      host.remove();
      removeMenu = undefined;
    };
  });
  Hooks.on("canvasTearDown", () => removeMenu?.());
}

async function postImageCard({src, title, uuid, cardLabel, speaker, flags}) {
  const content = await renderTemplate("systems/trudvang-chronicles/templates/chat/portrait-card.hbs", {src, title, uuid, cardLabel});
  return ChatMessage.create({content, ...(speaker && {speaker}), ...(flags && {flags})});
}

/** Post an image that everyone can reopen. GMs can also open it for connected players. */
export async function shareImage({src, title = "", uuid = "", forceAll = false} = {}) {
  if (!src) return null;
  const message = await postImageCard({src, title, uuid, cardLabel: "TRUDVANG.Portrait.ImageTitle"});
  if (message && forceAll && game.user?.isGM) openPortraitPopout({src, title, uuid}).shareImage();
  return message;
}

export function canShareItemImage(item) {
  return Boolean(item?.img && (game.user?.isGM || item.isOwner));
}

export async function shareItemImageDialog(item) {
  if (!canShareItemImage(item)) return false;
  const src = item.img;
  const title = item.name;
  const attribute = value => escapeHtml(value).replaceAll('"', "&quot;");
  const DialogClass = foundry.applications.api.DialogV2;
  const checked = game.user.isGM && game.settings?.get(SYSTEM_ID, "portraitForceAllDefault") ? "checked" : "";
  const content = `<div class="trudvang roll-dialog portrait-dialog">
    <div class="portrait-grid"><div class="portrait-choice"><img src="${attribute(src)}" alt="${attribute(title)}"></div></div>
    ${game.user.isGM ? `<label class="checkbox"><input type="checkbox" name="forceAll" ${checked}> ${escapeHtml(game.i18n.localize("TRUDVANG.Portrait.ForceAll"))}</label>` : ""}
  </div>`;
  const choice = await DialogClass.wait({
    window: {title: game.i18n.localize("TRUDVANG.Portrait.ShareImage")},
    classes: ["trudvang", "portrait-picker-window"], position: {width: 440}, content,
    buttons: [{action: "share", icon: "fas fa-image", label: game.i18n.localize("TRUDVANG.Portrait.Send"), default: true,
      callback: (event, button, dialog) => ({forceAll: Boolean((button.form ?? dialog.element).querySelector("[name=forceAll]")?.checked)})
    }, {action: "cancel", label: game.i18n.localize("TRUDVANG.Action.Cancel"), callback: () => false}],
    modal: false, rejectClose: false
  });
  return choice && canShareItemImage(item) ? shareImage({src, title, uuid: item.uuid, forceAll: choice.forceAll}) : false;
}

/**
 * Post an actor portrait to chat and, when requested by the GM, force the
 * large popout on every connected client. A non-GM `forceAll` request only
 * posts the chat card: the socket emit is silently skipped.
 */
export async function showActorPortrait(actor, { forceAll = false, src = actor?.img } = {}) {
  if (!actor) return null;
  if (!src) return null;
  forceAll = Boolean(forceAll && game.user?.isGM);
  const title = actor.name;
  const uuid = actor.uuid;
  // Legacy portrait clients also use the flag as a fallback for the live socket.
  const message = await postImageCard({src, title, uuid, cardLabel: "TRUDVANG.Portrait.CardTitle",
    speaker: ChatMessage.getSpeaker({actor}), flags: {[SYSTEM_ID]: {forceShowPortrait: forceAll}}});
  if (forceAll && game.user?.isGM) {
    openPortraitPopout({ src, title, uuid });
    console.info(`Trudvang Chronicles | Sharing portrait "${title}" with all connected players.`);
    game.socket?.emit(SOCKET_CHANNEL, { src, title, uuid });
  }
  return message;
}

/**
 * Ask which portrait to share: preview plus an opt-in checkbox that forces
 * the large display on every connected player. Cancel (or closing the
 * dialog) resolves false and posts nothing.
 */
export async function showActorPortraitDialog(actor) {
  if (!actor) return false;
  const sources = await availablePortraits(actor);
  if (!sources.length) return false;
  const DialogClass = foundry.applications?.api?.DialogV2 ?? globalThis.DialogV2;
  const content = `
    <div class="trudvang roll-dialog portrait-dialog">
      <p>${escapeHtml(game.i18n.localize("TRUDVANG.Portrait.ShareHint"))}</p>
      <div class="portrait-grid">${portraitGalleryHTML(actor, sources)}</div>
      ${game.user?.isGM ? `<label class="checkbox"><input type="checkbox" name="forceAll" ${game.settings?.get(SYSTEM_ID, "portraitForceAllDefault") ? "checked" : ""}> ${escapeHtml(game.i18n.localize("TRUDVANG.Portrait.ForceAll"))}</label>` : ""}
    </div>`;
  const answered = await DialogClass.wait({
    window: { title: game.i18n.format("TRUDVANG.Portrait.DialogTitle", { actor: actor.name }) },
    classes: ["trudvang", "portrait-picker-window"], position: {width: 560},
    content,
    buttons: [
      {
        action: "share",
        icon: "fas fa-image",
        label: game.i18n.localize("TRUDVANG.Portrait.Send"),
        default: true,
        callback: (event, button, dialog) => {
          const root = button.form ?? dialog.element;
          return {src: sources[Number(root.querySelector('[name="sharePortrait"]:checked')?.value)] ?? actor.img,
            forceAll: Boolean(root.querySelector("[name=forceAll]")?.checked) };
        }
      },
      { action: "cancel", label: game.i18n.localize("TRUDVANG.Action.Cancel"), callback: () => false }
    ],
    modal: false,
    rejectClose: false
  });
  if (!answered) return false;
  return showActorPortrait(actor, answered);
}

function documentFromDirectoryEntry(collection, args) {
  // V14 calls visible(li) but onClick(event, li): scan every argument for a
  // usable directory row instead of assuming a fixed position.
  for (const arg of args) {
    const element = arg instanceof HTMLElement ? arg
      : arg?.target instanceof HTMLElement
        ? arg.target.closest("[data-entry-id], [data-document-id]") ?? arg.currentTarget ?? null
        : null;
    const id = element?.dataset?.documentId ?? element?.dataset?.entryId;
    const document = id ? collection?.get(id) : null;
    if (document) return document;
  }
  return null;
}

export function registerPortraitDirectoryHook() {
  // V13+ dispatches per-document hooks built by template literal:
  // Hooks.callAll(`get${documentName}ContextOptions`, application, menuItems).
  // For the Actors tab that is getActorContextOptions — the generic
  // getDocumentContextOptions name is never dispatched (it only appears in
  // JSDoc), and the V12 getActorDirectoryEntryContext no longer fires either.
  //
  // V14 also renamed the ContextMenuEntry fields — {name, condition, callback}
  // became {label, visible, onClick}, with `label` now required. Entries still
  // using the old names fail silently here, so keep the shapes below.
  //
  // Register at init (see trudvang.mjs), never in ready: these menus are built
  // once at first render, so a late listener never runs.
  Hooks.on("getActorContextOptions", (application, menuItems) => {
    if (!Array.isArray(menuItems)) return;
    menuItems.push({
      label: game.i18n.localize("TRUDVANG.Portrait.ShareMenu"),
      icon: '<i class="fas fa-image" aria-hidden="true"></i>',
      visible: (...args) => Boolean(documentFromDirectoryEntry(game.actors, args)),
      onClick: async (...args) => {
        const actor = documentFromDirectoryEntry(game.actors, args);
        if (actor) await showActorPortraitDialog(actor);
      }
    });
  });
}

export function registerItemImageDirectoryHook() {
  Hooks.on("getItemContextOptions", (application, menuItems) => {
    if (!Array.isArray(menuItems)) return;
    menuItems.push({
      label: game.i18n.localize("TRUDVANG.Portrait.ShareImage"),
      icon: '<i class="fas fa-image" aria-hidden="true"></i>',
      visible: (...args) => canShareItemImage(documentFromDirectoryEntry(game.items, args)),
      onClick: (...args) => shareItemImageDialog(documentFromDirectoryEntry(game.items, args))
    });
  });
}

export function registerPortraitSocket() {
  if (socketRegistered || !game.socket) return;
  socketRegistered = true;
  game.socket.on(SOCKET_CHANNEL, payload => {
    if (!payload?.src) return;
    console.info(`Trudvang Chronicles | Received shared portrait "${payload.title ?? ""}".`);
    try {
      openPortraitPopout({ src: payload.src, title: payload.title ?? "", uuid: payload.uuid ?? "" });
    } catch (error) {
      console.error("Trudvang Chronicles | Actor portrait could not be displayed", error);
    }
  });
}
