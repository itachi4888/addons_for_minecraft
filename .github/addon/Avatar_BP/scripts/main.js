/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/main.js   (ENTRADA DEL ADDON)
 * ============================================================================
 *  Motor central (FASE 1 + FASE 2):
 *   - Bienvenida automática al entrar por primera vez.
 *   - Entrada 100% táctil mediante el "Pergamino de Control":
 *
 *       Toque                              -> lanza la técnica activa
 *       Mantener pulsado                   -> técnicas "hold" (vuelo, relámpago...)
 *       Agachado + toque                   -> rota a la siguiente técnica
 *       Agachado + mirar ABAJO + toque     -> variante "ground" (suelo / escudo)
 *       Mirar ARRIBA + saltar + toque      -> variante "air" (movilidad aérea)
 *       Agachado + mirar ARRIBA + toque    -> abre el Menú de Maestría
 *
 *   - Regeneración de Chi + HUD cada 5 ticks (NO cada tick).
 *   - Bucle de "hold" cada 2 ticks SOLO mientras alguien mantiene una técnica.
 *   - Persistencia automática cada 5 s.
 *
 *  FASE 2: combat_physics.js + elements/{water,earth,fire,air,non_bender}.js
 *  registran las 20 técnicas activas con registerAbility() (ver registry.js).
 * ============================================================================
 */

import { world, system, Player } from "@minecraft/server";
import {
  SCROLL_ID,
  RESET_ID,
  ELEMENTS,
  getData,
  saveData,
  flushAll,
  dropCache,
  getActiveAbility,
  rotateSlot,
  regenChi,
  spendChi,
  addChi,
  setRegenPaused,
  isChiBlocked,
  chiBlockSecondsLeft,
  setCooldown,
  getCooldownLeft,
  isHoldingScroll,
  ensureScroll,
  resetPlayer,
  setLevel,
  isValidEntity,
} from "./database.js";
import { getHandler } from "./registry.js";
import { flash, sound, updateHud, clearHudState, grantXp } from "./hud.js";
// FASE 2: físicas vectoriales + los 5 elementos (20 técnicas activas)
import { registerWater } from "./elements/water.js";
import { registerEarth } from "./elements/earth.js";
import { registerFire } from "./elements/fire.js";
import { registerAir } from "./elements/air.js";
import { registerNonBender } from "./elements/non_bender.js";
import {
  registerAvatarState,
  tryActivateAvatarState,
  isAvatarStateActive,
  deactivateAvatarState,
} from "./avatar_state.js";

registerWater();
registerEarth();
registerFire();
registerAir();
registerNonBender();
registerAvatarState();
import { openWelcomeMenu, openMasteryMenu } from "./ui.js";

// ---------------------------------------------------------------------------
//  AJUSTES (todos pensados para ahorrar batería / CPU en móviles)
// ---------------------------------------------------------------------------

const HUD_INTERVAL = 5; //       ticks entre regeneración de Chi + HUD
const SAVE_INTERVAL = 100; //    ticks entre guardados automáticos (5 s)
const HOLD_INTERVAL = 2; //      ticks del bucle de técnicas "hold" (solo si hay alguna activa)
const INPUT_DEBOUNCE = 4; //     ticks mínimos entre dos toques (evita dobles disparos)

const PITCH_MENU = -75; //       mirar casi vertical hacia arriba (agachado) = menú
const PITCH_GROUND = 55; //      mirar hacia abajo (agachado) = variante suelo
const PITCH_AIR = -45; //        mirar hacia arriba (saltando) = variante aire

/** Último tick de entrada por jugador (anti doble toque) */
const lastInput = new Map();

/** Ejecuta código de terceros sin que una excepción rompa el motor. */
function safe(label, fn) {
  try {
    fn();
  } catch (e) {
    console.warn(`[Avatar] Error en ${label}: ${e}`);
  }
}

// ---------------------------------------------------------------------------
//  LECTURA DE ENTRADA TÁCTIL
// ---------------------------------------------------------------------------

/**
 * Interpreta postura + mirada del jugador en el momento del toque.
 * @returns {{kind: "menu"|"rotate"|"cast", variant?: "normal"|"ground"|"air"}}
 */
function readInput(player) {
  const pitch = player.getRotation().x; // -90 = arriba, +90 = abajo
  const sneaking = player.isSneaking;
  const jumping = player.isJumping === true;

  if (sneaking && pitch >= 70 && jumping) return { kind: "avatar_state" };
  if (sneaking && pitch <= PITCH_MENU) return { kind: "menu" };
  if (sneaking && pitch >= PITCH_GROUND) return { kind: "cast", variant: "ground" };
  if (sneaking) return { kind: "rotate" };

  const airborne = jumping || player.isOnGround === false;
  if (pitch <= PITCH_AIR && airborne) return { kind: "cast", variant: "air" };
  return { kind: "cast", variant: "normal" };
}

/** Contexto que reciben los manejadores de técnicas. */
function makeCtx(player, data, ability, variant, heldTicks = 0, valid = true) {
  return { player, data, ability, variant, heldTicks, valid };
}

// ---------------------------------------------------------------------------
//  VALIDACIÓN DE LANZAMIENTO
// ---------------------------------------------------------------------------

/** ¿La técnica tiene lógica implementada? (Fase 2 la registra) */
function isImplemented(ab, handler) {
  if (!handler) return false;
  if (ab.mode === "hold") return !!(handler.onHoldStart || handler.onHold || handler.onHoldRelease);
  return typeof handler.cast === "function";
}

/** Devuelve el motivo de rechazo (string) o null si se puede lanzar. */
function checkCast(player, data, ab, handler, ctx) {
  if (!isImplemented(ab, handler)) return "§7Técnica en preparación §8(Fase 2)";
  if (isChiBlocked(player)) return `§cChi BLOQUEADO §7(${chiBlockSecondsLeft(player)}s)`;
  const cd = getCooldownLeft(player, ab.id);
  if (cd > 0) return `§7Recargando... §e${Math.ceil(cd / 20)}s`;
  const cost = isAvatarStateActive(player) ? 0 : ab.chiCost;
  if (data.chi < cost) return `§cChi insuficiente §7(necesitas ${cost})`;
  if (handler.canUse) {
    let reason = null;
    safe(`canUse(${ab.id})`, () => {
      reason = handler.canUse(ctx) || null;
    });
    if (reason) return reason;
  }
  return null;
}

function deny(player, reason) {
  sound(player, "note.bass", 0.7);
  flash(player, reason, 30);
}

// ---------------------------------------------------------------------------
//  LANZAMIENTO DE TÉCNICAS "TAP" (un toque)
// ---------------------------------------------------------------------------

function castActive(player, data, variant) {
  const ab = getActiveAbility(player);
  if (!ab) {
    deny(player, "§7No tienes técnicas equipadas");
    return;
  }
  if (ab.mode === "hold") {
    beginHold(player, data, ab, variant);
    return;
  }

  const handler = getHandler(ab.id);
  const ctx = makeCtx(player, data, ab, variant);
  const reason = checkCast(player, data, ab, handler, ctx);
  if (reason) {
    deny(player, reason);
    return;
  }

  const asActive = isAvatarStateActive(player);
  const cost = asActive ? 0 : ab.chiCost;
  const cd = asActive ? Math.ceil(ab.cooldown / 2) : ab.cooldown;
  if (cost > 0) spendChi(player, cost);
  setCooldown(player, ab.id, cd);
  safe(`cast(${ab.id})`, () => handler.cast(ctx));
  updateHud(player, true);
}

// ---------------------------------------------------------------------------
//  TÉCNICAS "HOLD" (mantener pulsada la pantalla)
// ---------------------------------------------------------------------------

/** playerId -> { player, ab, variant, handler, startTick, lastTick } */
const holds = new Map();
let holdLoopId = undefined;

function startHoldLoop() {
  if (holdLoopId !== undefined) return;
  holdLoopId = system.runInterval(holdTick, HOLD_INTERVAL);
}

function stopHoldLoop() {
  if (holdLoopId === undefined) return;
  system.clearRun(holdLoopId);
  holdLoopId = undefined;
}

function beginHold(player, data, ab, variant) {
  if (holds.has(player.id)) return; // ya estaba canalizando (itemUse + itemStartUse)

  const handler = getHandler(ab.id);
  const ctx = makeCtx(player, data, ab, variant);
  const reason = checkCast(player, data, ab, handler, ctx);
  if (reason) {
    deny(player, reason);
    return;
  }

  const asActive = isAvatarStateActive(player);
  const cost = asActive ? 0 : ab.chiCost;
  if (cost > 0) spendChi(player, cost); // coste inicial
  const now = system.currentTick;
  holds.set(player.id, { player, ab, variant, handler, startTick: now, lastTick: now, paidCost: cost });
  setRegenPaused(player, true); // no regenerar mientras se canaliza
  sound(player, "random.orb", 0.7);

  if (handler.onHoldStart) safe(`onHoldStart(${ab.id})`, () => handler.onHoldStart(ctx));
  startHoldLoop();
}

/** Finaliza una técnica hold (soltar pantalla, sin Chi, límite, etc.). */
function endHold(player, reason) {
  const h = holds.get(player.id);
  if (!h) return;
  holds.delete(player.id);
  setRegenPaused(player, false);

  const held = system.currentTick - h.startTick;
  const valid = held >= (h.ab.holdMin || 0);
  const data = getData(player);

  if (h.handler.onHoldRelease) {
    const ctx = makeCtx(player, data, h.ab, h.variant, held, valid);
    safe(`onHoldRelease(${h.ab.id})`, () => h.handler.onHoldRelease(ctx));
  }

  if (valid) {
    const cd = isAvatarStateActive(player) ? Math.ceil(h.ab.cooldown / 2) : h.ab.cooldown;
    setCooldown(player, h.ab.id, cd);
  } else {
    if (h.paidCost > 0) addChi(player, h.paidCost); // cancelada antes de tiempo: reembolso
    setCooldown(player, h.ab.id, Math.min(h.ab.cooldown, 10));
  }
  if (reason) flash(player, reason, 30);
  if (holds.size === 0) stopHoldLoop();
}

/** Barra de carga / estado mostrada mientras se mantiene la técnica. */
function holdBar(player, h, held) {
  const data = getData(player);
  const ab = h.ab;
  let text;
  if ((ab.holdMin || 0) > 10) {
    const ratio = Math.min(1, held / ab.holdMin);
    const n = Math.round(ratio * 10);
    const color = ratio >= 1 ? "§a" : "§e";
    text = `§e${ab.name} §7[${color}${"|".repeat(n)}§8${"|".repeat(10 - n)}§7] ${
      ratio >= 1 ? "§a¡LISTO! Suelta" : "§eCargando..."
    }`;
  } else {
    text = `§e${ab.name} §7| §bChi: ${Math.floor(data.chi)}/${data.maxChi} §8(mantén)`;
  }
  flash(player, text, HOLD_INTERVAL + 4);
}

/** Bucle de canalización: se ejecuta cada 2 ticks SOLO si hay técnicas hold activas. */
function holdTick() {
  const now = system.currentTick;
  for (const [id, h] of holds) {
    const player = h.player;
    if (!isValidEntity(player)) {
      holds.delete(id);
      continue;
    }
    const held = now - h.startTick;
    const dt = now - h.lastTick;
    h.lastTick = now;

    if (!isHoldingScroll(player)) {
      endHold(player, "§7Soltaste el Pergamino");
      continue;
    }
    if (isChiBlocked(player)) {
      endHold(player, "§cChi BLOQUEADO");
      continue;
    }
    if (held >= h.ab.holdMax) {
      endHold(player, "§7Límite de canalización");
      continue;
    }
    if (h.ab.chiPerSecond > 0 && !spendChi(player, (h.ab.chiPerSecond * dt) / 20)) {
      endHold(player, "§cSin Chi");
      continue;
    }

    if (h.handler.onHold) {
      const ctx = makeCtx(player, getData(player), h.ab, h.variant, held, held >= (h.ab.holdMin || 0));
      safe(`onHold(${h.ab.id})`, () => h.handler.onHold(ctx));
    }
    holdBar(player, h, held);
  }
  if (holds.size === 0) stopHoldLoop();
}

// ---------------------------------------------------------------------------
//  TOQUE SOBRE EL PERGAMINO
// ---------------------------------------------------------------------------

function handleScrollUse(player) {
  if (!isValidEntity(player)) return;

  // Anti doble disparo (itemUse + itemUseOn + itemStartUse llegan casi juntos)
  const now = system.currentTick;
  if (now - (lastInput.get(player.id) ?? -100) < INPUT_DEBOUNCE) return;
  lastInput.set(player.id, now);

  const data = getData(player);
  if (!data.setup) {
    openWelcomeMenu(player); // aún no eligió camino
    return;
  }

  const input = readInput(player);

  if (input.kind === "avatar_state") {
    tryActivateAvatarState(player, false);
    return;
  }

  if (input.kind === "menu") {
    sound(player, "random.pop", 1.2);
    openMasteryMenu(player);
    return;
  }

  if (input.kind === "rotate") {
    const ab = rotateSlot(player);
    if (!ab) {
      deny(player, "§7No tienes técnicas equipadas");
      return;
    }
    const el = ELEMENTS[data.element] || ELEMENTS.none;
    sound(player, "random.orb", 0.8 + data.active * 0.15);
    flash(
      player,
      `${el.color}» §e${ab.name} §7(${data.active + 1}/${data.slots.length}) §8${ab.mode === "hold" ? "Mantén" : "Toca"}`,
      35
    );
    saveData(player); // persiste el slot activo
    return;
  }

  castActive(player, data, input.variant);
}

/** Consume 1 Orbe de Reinicio del slot indicado. */
function consumeToken(player, slotIndex) {
  try {
    const inv = player.getComponent("minecraft:inventory");
    const c = inv && inv.container;
    if (!c) return;
    const item = c.getItem(slotIndex);
    if (!item || item.typeId !== RESET_ID) return;
    if (item.amount > 1) {
      item.amount -= 1;
      c.setItem(slotIndex, item);
    } else {
      c.setItem(slotIndex, undefined);
    }
  } catch (e) {
    console.warn(`[Avatar] No se pudo consumir el Orbe: ${e}`);
  }
}

function handleResetToken(player) {
  if (!isValidEntity(player)) return;
  const now = system.currentTick;
  if (now - (lastInput.get(player.id) ?? -100) < INPUT_DEBOUNCE) return;
  lastInput.set(player.id, now);

  const slot = player.selectedSlotIndex;
  const wasSetup = getData(player).setup;
  sound(player, "random.pop", 0.8);
  openWelcomeMenu(player, {
    reset: wasSetup,
    onDone: (ok) => {
      if (ok && wasSetup) consumeToken(player, slot);
    },
  });
}

/** Enruta cualquier uso de ítem a su manejador. */
function routeItem(player, itemStack) {
  if (!(player instanceof Player) || !itemStack) return;
  if (itemStack.typeId === SCROLL_ID) handleScrollUse(player);
  else if (itemStack.typeId === "avatar:air_glider") {
    const data = getData(player);
    const airborne = player.isOnGround === false || player.isGliding === true;
    const cost = isAvatarStateActive(player) ? 0 : 12;
    if (!airborne) {
      flash(player, "§bPlaneador: §7salta para impulsarte en el aire", 30);
      return;
    }
    if (data.chi < cost) {
      flash(player, "§cChi insuficiente §7(necesitas 12)", 30);
      sound(player, "note.bass", 0.6);
      return;
    }
    if (cost > 0) spendChi(player, cost);
    try {
      const v = player.getViewDirection();
      player.applyImpulse({ x: v.x * 0.55, y: 0.72, z: v.z * 0.55 });
      player.addEffect("slow_falling", 120, { amplifier: 0, showParticles: false });
      player.dimension.spawnParticle("avatar:air_swirl", player.location);
    } catch (e) {
      /* ignore */
    }
    sound(player, "mob.phantom.flap", 0.85);
    flash(player, "§f¡Impulso de Aire!", 20);
    updateHud(player, true);
  }
  else if (itemStack.typeId === RESET_ID) handleResetToken(player);
}

// Toque en el aire
world.afterEvents.itemUse.subscribe((ev) => routeItem(ev.source, ev.itemStack));

// Toque apuntando a un bloque (en móvil el botón de uso suele disparar esto)
world.afterEvents.itemUseOn.subscribe((ev) => routeItem(ev.source, ev.itemStack));

// Inicio de uso mantenido -> técnicas "hold"
if (world.afterEvents.itemStartUse) {
  world.afterEvents.itemStartUse.subscribe((ev) => {
    const player = ev.source;
    if (!(player instanceof Player) || !ev.itemStack || ev.itemStack.typeId !== SCROLL_ID) return;
    if (!isValidEntity(player) || player.isSneaking) return;
    const data = getData(player);
    if (!data.setup) return;
    const ab = getActiveAbility(player);
    if (!ab || ab.mode !== "hold") return;
    lastInput.set(player.id, system.currentTick);
    beginHold(player, data, ab, readInput(player).variant || "normal");
  });
}

// Soltar la pantalla -> terminar técnicas "hold"
function onRelease(ev) {
  const player = ev.source;
  if (!(player instanceof Player) || !ev.itemStack || ev.itemStack.typeId !== SCROLL_ID) return;
  endHold(player, null);
}
if (world.afterEvents.itemReleaseUse) world.afterEvents.itemReleaseUse.subscribe(onRelease);
if (world.afterEvents.itemStopUse) world.afterEvents.itemStopUse.subscribe(onRelease);

// ---------------------------------------------------------------------------
//  ENTRADA / SALIDA DE JUGADORES
// ---------------------------------------------------------------------------

/**
 * @param {"join"|"respawn"|"reload"} mode
 */
function onPlayerReady(player, mode) {
  if (!isValidEntity(player)) return;
  const data = getData(player);

  ensureScroll(player); // el Pergamino siempre en el inventario (permite reabrir el menú)

  if (!data.setup) {
    openWelcomeMenu(player); // primera vez: menú de bienvenida táctil
    return;
  }

  if (mode === "respawn") {
    data.chi = data.maxChi; // reaparecer con Chi completo
    data.rt.cooldowns = {};
  }
  if (mode === "join") {
    player.sendMessage(`§6[Avatar] §fBienvenido de nuevo. §7Nv.${data.level} §8| §7Toca el Pergamino para jugar.`);
  }
  updateHud(player, true);
}

world.afterEvents.playerSpawn.subscribe((ev) => {
  const player = ev.player;
  const initial = ev.initialSpawn;
  // Pequeña espera: el cliente móvil necesita cargar el mundo antes de abrir formularios
  system.runTimeout(() => onPlayerReady(player, initial ? "join" : "respawn"), initial ? 60 : 20);
});

world.afterEvents.playerLeave.subscribe((ev) => {
  holds.delete(ev.playerId);
  lastInput.delete(ev.playerId);
  clearHudState(ev.playerId);
  dropCache(ev.playerId);
  if (holds.size === 0) stopHoldLoop();
});

// Jugadores ya conectados cuando se recarga el script (/reload)
system.runTimeout(() => {
  for (const p of world.getAllPlayers()) onPlayerReady(p, "reload");
}, 40);

// ---------------------------------------------------------------------------
//  BUCLES PRINCIPALES (escalonados para no calentar el teléfono)
// ---------------------------------------------------------------------------

// Regeneración de Chi + HUD: cada 5 ticks
system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const data = getData(player);
    if (!data.setup) continue;
    regenChi(player, HUD_INTERVAL);
    if (!holds.has(player.id)) updateHud(player);
  }
}, HUD_INTERVAL);

// Persistencia automática: cada 5 segundos
system.runInterval(() => safe("flushAll", flushAll), SAVE_INTERVAL);

// ---------------------------------------------------------------------------
//  COMANDOS DE ADMIN / PRUEBAS (vía /scriptevent)
// ---------------------------------------------------------------------------
/**
 *  /scriptevent avatar:menu          abre el menú de Maestría
 *  /scriptevent avatar:scroll        entrega el Pergamino de Control
 *  /scriptevent avatar:reset         borra tu progreso y abre la bienvenida
 *  /scriptevent avatar:xp 500        te da XP
 *  /scriptevent avatar:level 10      fija tu nivel
 *  /scriptevent avatar:chi           rellena tu Chi
 */
system.afterEvents.scriptEventReceive.subscribe(
  (ev) => {
    const player = ev.sourceEntity;
    if (!(player instanceof Player)) return;
    const n = parseInt(ev.message, 10);

    switch (ev.id) {
      case "avatar:menu":
        if (getData(player).setup) openMasteryMenu(player);
        else openWelcomeMenu(player);
        break;
      case "avatar:scroll":
        ensureScroll(player);
        break;
      case "avatar:reset":
        resetPlayer(player);
        openWelcomeMenu(player);
        break;
      case "avatar:xp":
        if (getData(player).setup && Number.isFinite(n)) {
          grantXp(player, n);
          player.sendMessage(`§6[Avatar] §f+${n} XP`);
        }
        break;
      case "avatar:avatarstate":
        if (isAvatarStateActive(player)) deactivateAvatarState(player, true);
        else tryActivateAvatarState(player, true);
        break;
      case "avatar:level":
        if (getData(player).setup && Number.isFinite(n)) {
          setLevel(player, n);
          player.sendMessage(`§6[Avatar] §fNivel fijado en §e${getData(player).level}`);
        }
        break;
      case "avatar:chi": {
        const d = getData(player);
        if (d.setup) d.chi = d.maxChi;
        break;
      }
      default:
        break;
    }
  },
  { namespaces: ["avatar"] }
);

console.warn("[Avatar: Four Elements PE] Fase 2 completa cargada: físicas vectoriales y 20 técnicas de Agua, Tierra, Fuego, Aire y No Maestro listas.");
