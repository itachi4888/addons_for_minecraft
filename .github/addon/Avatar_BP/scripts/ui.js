/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/ui.js
 * ============================================================================
 *  Menús táctiles (ActionFormData / ModalFormData) pensados para móviles:
 *   - Botones grandes de 2 líneas (título + descripción corta).
 *   - Textos concisos para que no se desborden en pantallas de 6".
 *   - Iconos de textura en cada botón.
 *
 *  Menús incluidos:
 *   1. Bienvenida / elegir camino (con confirmación anti-toque accidental).
 *   2. Menú de Maestría (perfil, equipar técnicas, ver técnicas, reiniciar).
 *   3. Panel de Admin (Avatar único / varios Avatares).
 * ============================================================================
 */

import { system } from "@minecraft/server";
import { ActionFormData, ModalFormData, FormCancelationReason } from "@minecraft/server-ui";
import {
  ELEMENTS,
  ELEMENT_ORDER,
  ABILITIES,
  MAX_LEVEL,
  MAX_SLOTS,
  getData,
  getPool,
  getPassivePool,
  xpToNext,
  setupPlayer,
  setSlots,
  getBlockingAvatarName,
  getAvatarOwners,
  isMultiAvatarAllowed,
  setMultiAvatarAllowed,
  clearAllAvatars,
  isAdmin,
  isValidEntity,
  ensureScroll,
} from "./database.js";
import { sound, flash } from "./hud.js";
import { tryActivateAvatarState, isAvatarStateActive, getAvatarStateSecondsLeft } from "./avatar_state.js";

// ---------------------------------------------------------------------------
//  UTILIDADES
// ---------------------------------------------------------------------------

const wait = (ticks) => new Promise((resolve) => system.runTimeout(resolve, ticks));

/** Jugadores que ya tienen un menú abierto (evita menús duplicados por toques repetidos). */
const openMenus = new Set();

/**
 * Muestra un formulario reintentando si el jugador está "ocupado"
 * (chat abierto, otro menú, pantalla de pausa...). Esencial en móvil.
 */
export async function showForm(player, form, retries = 12) {
  for (let i = 0; i <= retries; i++) {
    if (!isValidEntity(player)) return { canceled: true };
    let res;
    try {
      res = await form.show(player);
    } catch (e) {
      return { canceled: true };
    }
    if (res.canceled && res.cancelationReason === FormCancelationReason.UserBusy) {
      await wait(20);
      continue;
    }
    return res;
  }
  return { canceled: true };
}

/** Evita abrir dos menús a la vez para el mismo jugador. */
async function guarded(player, fn) {
  if (openMenus.has(player.id)) return;
  openMenus.add(player.id);
  try {
    await fn();
  } catch (e) {
    console.warn(`[Avatar] Error en menú: ${e}`);
  } finally {
    openMenus.delete(player.id);
  }
}

/** Línea de barra de progreso con 10 segmentos. */
function bar(value, max) {
  const n = max <= 0 ? 0 : Math.max(0, Math.min(10, Math.round((value / max) * 10)));
  return `§a${"|".repeat(n)}§8${"|".repeat(10 - n)}`;
}

// ---------------------------------------------------------------------------
//  1. MENÚ DE BIENVENIDA
// ---------------------------------------------------------------------------

/**
 * Abre el menú de bienvenida.
 * @param {Player} player
 * @param {{reset?: boolean, onDone?: (ok: boolean) => void}} opts
 */
export function openWelcomeMenu(player, opts = {}) {
  return guarded(player, () => runWelcome(player, opts));
}

async function runWelcome(player, opts = {}) {
  const reset = opts.reset === true;

  while (true) {
    const form = new ActionFormData().title(reset ? "§l§dREINICIAR CAMINO" : "§l§6AVATAR §8| §fElige");
    form.body(
      reset
        ? "§cTu nivel, XP y técnicas se reiniciarán.\n§7Elige tu nuevo camino:"
        : "§7Toca un camino para empezar tu aventura.\n§8Podrás cambiarlo con el Orbe de Reinicio."
    );

    for (const id of ELEMENT_ORDER) {
      const el = ELEMENTS[id];
      let sub = el.desc;
      if (id === "avatar") {
        const blocker = getBlockingAvatarName(player);
        if (blocker) sub = `§cOcupado: ${blocker}`;
      }
      form.button(`§l${el.color}${el.name}\n§r§7${sub}`, el.icon);
    }

    const res = await showForm(player, form);
    if (res.canceled) {
      player.sendMessage("§7Toca el §6Pergamino de Control §7para elegir tu camino.");
      if (opts.onDone) opts.onDone(false);
      return false;
    }

    const id = ELEMENT_ORDER[res.selection];
    const confirmed = await confirmElement(player, id);
    if (!confirmed) continue; // volvió atrás: reabrir lista

    const result = setupPlayer(player, id);
    if (!result.ok) {
      player.sendMessage(`§c[Avatar] §f${result.reason}`);
      sound(player, "note.bass", 0.8);
      continue;
    }

    ensureScroll(player);
    sound(player, "random.levelup", 1);
    const el = ELEMENTS[id];
    try {
      player.onScreenDisplay.setTitle(`${el.color}§l${el.name}`, {
        subtitle: "§eTu viaje comienza",
        fadeInDuration: 10,
        stayDuration: 60,
        fadeOutDuration: 20,
      });
    } catch (e) {
      /* jugador no válido */
    }
    player.sendMessage("§6[Avatar] §fControles con el §6Pergamino§f:");
    player.sendMessage("§e- Toque: §7lanzar técnica");
    player.sendMessage("§e- Agachado + toque: §7cambiar técnica");
    player.sendMessage("§e- Agachado + mirar arriba + toque: §7menú");
    if (opts.onDone) opts.onDone(true);
    return true;
  }
}

/** Pantalla de confirmación (evita elecciones por toques accidentales). */
async function confirmElement(player, id) {
  const el = ELEMENTS[id];
  const starters = getPool(id)
    .filter((a) => a.unlockLevel <= 1)
    .map((a) => `§e- ${a.name}`);

  let body = `${el.color}${el.name}\n§7${el.desc}\n\n§fTécnicas iniciales:\n${starters.join("\n")}`;
  if (id === "avatar") body += "\n\n§6Solo puede haber un Avatar por mundo.";
  if (id === "none") body += "\n\n§7Sin elemento: usas astucia y bloqueas el Chi enemigo.";

  const form = new ActionFormData()
    .title(`§l${el.color}${el.name}`)
    .body(body)
    .button("§l§aConfirmar", "textures/ui/check")
    .button("§l§cVolver", "textures/ui/cancel");

  const res = await showForm(player, form);
  return !res.canceled && res.selection === 0;
}

// ---------------------------------------------------------------------------
//  2. MENÚ DE MAESTRÍA
// ---------------------------------------------------------------------------

/** Abre el menú de Maestría (agachado + mirar arriba + tocar). */
export function openMasteryMenu(player) {
  return guarded(player, () => runMastery(player));
}

async function runMastery(player) {
  while (true) {
    const d = getData(player);
    if (!d.setup) return;
    const el = ELEMENTS[d.element];
    const pool = getPool(d.element);
    const next = xpToNext(d.level);
    const equipped = d.slots.map((id, i) => `§7${i + 1}.§e${ABILITIES[id].name}`).join("\n");

    const body =
      `${el.color}§l${el.name}\n` +
      `§fNivel §e${d.level}§7/${MAX_LEVEL}\n` +
      (d.level >= MAX_LEVEL ? "§6Nivel máximo\n" : `§fXP ${bar(d.xp, next)} §7${d.xp}/${next}\n`) +
      `§bChi máximo: §f${d.maxChi}\n` +
      `§fTécnicas: §e${d.unlocked.length}§7/${pool.length}\n\n` +
      `§l§fEquipadas:§r\n${equipped || "§8Ninguna"}`;

    const form = new ActionFormData().title("§l§6MAESTRÍA").body(body);

    // Los botones se registran con su acción para no depender de índices fijos
    const actions = [];
    if (d.element === "avatar") {
      const asSub = isAvatarStateActive(player)
        ? `§aActivo (${getAvatarStateSecondsLeft(player)}s)`
        : d.level >= 10
          ? "§eListo · 45s (x2.5 daño)"
          : "§7Requiere nivel 10+";
      form.button(`§l§bEstado Avatar\n§r${asSub}`, "textures/items/nether_star");
      actions.push("avatar_state");
    }
    form.button("§l§eEquipar técnicas\n§r§7Elige tus slots táctiles", "textures/items/book_enchanted");
    actions.push("equip");
    form.button("§l§bVer técnicas\n§r§7Desbloqueos y pasivas", "textures/items/book_normal");
    actions.push("view");
    form.button("§l§dReiniciar camino\n§r§7Cambia de elemento", "textures/ui/refresh_light");
    actions.push("reset");
    if (isAdmin(player)) {
      form.button("§l§6Admin\n§r§7Avatar único", "textures/ui/op");
      actions.push("admin");
    }
    form.button("§l§cCerrar", "textures/ui/cancel");
    actions.push("close");

    const res = await showForm(player, form);
    if (res.canceled) return;
    const action = actions[res.selection];

    if (action === "avatar_state") {
      tryActivateAvatarState(player, false);
      return;
    } else if (action === "equip") await runEquip(player);
    else if (action === "view") await runView(player);
    else if (action === "reset") {
      const yes = await confirmReset(player);
      if (yes) {
        await runWelcome(player, { reset: true });
        return;
      }
    } else if (action === "admin") await runAdmin(player);
    else return; // cerrar
  }
}

/** Confirmación de reinicio. */
async function confirmReset(player) {
  const form = new ActionFormData()
    .title("§l§c¿Reiniciar?")
    .body("§fPerderás §cnivel, XP y técnicas§f.\n§7Solo se aplica cuando elijas un nuevo camino.")
    .button("§l§aContinuar", "textures/ui/check")
    .button("§l§cCancelar", "textures/ui/cancel");
  const res = await showForm(player, form);
  return !res.canceled && res.selection === 0;
}

/** Menú modal para asignar técnicas a los slots táctiles. */
async function runEquip(player) {
  const d = getData(player);
  const names = d.unlocked.map((id) => ABILITIES[id].name);
  const options = ["§8-- Vacío --", ...names];

  const form = new ModalFormData().title("§l§eEquipar técnicas");
  for (let i = 0; i < MAX_SLOTS; i++) {
    const current = d.slots[i] ? d.unlocked.indexOf(d.slots[i]) + 1 : 0;
    form.dropdown(`Slot ${i + 1}`, options, Math.max(0, current));
  }

  const res = await showForm(player, form);
  if (res.canceled || !res.formValues) return;

  const ids = [];
  for (let i = 0; i < MAX_SLOTS; i++) {
    const idx = res.formValues[i];
    if (typeof idx === "number" && idx > 0) ids.push(d.unlocked[idx - 1]);
  }
  if (setSlots(player, ids)) {
    sound(player, "random.orb", 1.3);
    flash(player, "§aTécnicas equipadas", 30);
  } else {
    sound(player, "note.bass", 0.8);
    player.sendMessage("§c[Avatar] §fDebes equipar al menos 1 técnica.");
  }
}

/** Lista de técnicas y pasivas con su estado de desbloqueo. */
async function runView(player) {
  const d = getData(player);
  let body = "§l§eTécnicas§r\n";
  for (const ab of getPool(d.element)) {
    const slot = d.slots.indexOf(ab.id);
    if (d.unlocked.includes(ab.id)) {
      body += `§a${ab.name} ${slot >= 0 ? `§7[slot ${slot + 1}]` : "§8[libre]"}\n`;
    } else {
      body += `§8${ab.name} §7(Nv.${ab.unlockLevel})\n`;
    }
  }
  body += "\n§l§bPasivas§r\n";
  const passives = getPassivePool(d.element);
  if (passives.length === 0) body += "§8Ninguna\n";
  for (const p of passives) {
    body += d.level >= p.unlockLevel ? `§a${p.name}\n` : `§8${p.name} §7(Nv.${p.unlockLevel})\n`;
  }

  const form = new ActionFormData().title("§l§bTécnicas").body(body).button("§l§aVolver", "textures/ui/check");
  await showForm(player, form);
}

// ---------------------------------------------------------------------------
//  3. PANEL DE ADMIN
// ---------------------------------------------------------------------------

async function runAdmin(player) {
  while (true) {
    const multi = isMultiAvatarAllowed();
    const owners = getAvatarOwners();
    const list = owners.length ? owners.map((o) => `§e- ${o.name}`).join("\n") : "§8Ninguno";

    const form = new ActionFormData()
      .title("§l§6ADMIN")
      .body(`§fVarios Avatares: ${multi ? "§aSÍ" : "§cNO"}\n\n§fAvatares actuales:\n${list}`)
      .button(`§l§eVarios Avatares\n§r§7Ahora: ${multi ? "ACTIVADO" : "DESACTIVADO"}`, "textures/ui/settings_glyph_color_2x")
      .button("§l§cLiberar plaza\n§r§7Quita a todos los Avatares", "textures/ui/trash")
      .button("§l§aVolver", "textures/ui/check");

    const res = await showForm(player, form);
    if (res.canceled || res.selection === 2) return;

    if (res.selection === 0) {
      setMultiAvatarAllowed(!multi);
      sound(player, "random.click", 1);
    } else if (res.selection === 1) {
      clearAllAvatars();
      sound(player, "random.orb", 0.8);
      player.sendMessage("§6[Avatar] §fPlaza de Avatar liberada. Los jugadores deberán reiniciar su camino para ser Avatar de nuevo.");
    }
  }
}
