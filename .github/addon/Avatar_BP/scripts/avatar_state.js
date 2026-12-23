/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/avatar_state.js   (FASE 3)
 * ============================================================================
 *  Estado Avatar completo (Bedrock Mobile 1.21.50+, JS puro ES2020):
 *
 *   - Activación DUAL:
 *       1) Automática (Supervivencia): si un Avatar recibe daño que lo deja
 *          a <= 3 HP (1.5 corazones), mitiga el golpe fatal y activa el
 *          Estado Avatar automáticamente (cooldown de 10 minutos guardado
 *          en DynamicProperty "av:as_cd").
 *       2) Manual: al alcanzar nivel 10+, mediante gesto táctil
 *          (Agacharse + Mirar totalmente abajo + Saltar) o desde el Menú
 *          de Maestría.
 *
 *   - Mecánicas durante 45 segundos (900 ticks):
 *       * Vuelo / levitación controlada hacia la mirada táctil, sin caída.
 *       * Poder Cósmico: daño x2.5, costo de Chi = 0, cooldowns a la mitad.
 *       * Aura Elemental orbital (agua, tierra, fuego y aire) + etiqueta
 *         "avatar:in_avatar_state" para ojos/tatuajes emisivos en el RP.
 * ============================================================================
 */

import { world, system } from "@minecraft/server";
import { getData, isValidEntity } from "./database.js";
import { flash, sound, updateHud } from "./hud.js";

export const AVATAR_STATE_DURATION = 900; // 45 s (20 ticks/s)
export const AVATAR_STATE_AUTO_COOLDOWN = 12000; // 10 min (20 * 600)
export const AVATAR_STATE_MIN_LEVEL = 10;
export const AVATAR_STATE_DAMAGE_MULT = 2.5;
export const AVATAR_STATE_LOW_HP = 3; // 1.5 corazones
export const AVATAR_STATE_TAG = "avatar:in_avatar_state";

const DP_AUTO_CD = "av:as_cd";
const TICK_INTERVAL = 2;
const AURA_INTERVAL = 4;

/** playerId -> { endTick, angle, nextAuraTick } */
const activeStates = new Map();
let stateLoopId = undefined;

function ensureLoop() {
  if (stateLoopId !== undefined) return;
  stateLoopId = system.runInterval(avatarStateTick, TICK_INTERVAL);
}

function stopLoopIfIdle() {
  if (activeStates.size > 0 || stateLoopId === undefined) return;
  system.clearRun(stateLoopId);
  stateLoopId = undefined;
}

/** ¿El jugador está actualmente en Estado Avatar? */
export function isAvatarStateActive(player) {
  if (!player) return false;
  const st = activeStates.get(player.id);
  if (!st) return false;
  if (system.currentTick >= st.endTick) {
    deactivateAvatarState(player, false);
    return false;
  }
  return true;
}

/** Segundos restantes del Estado Avatar (0 si no está activo). */
export function getAvatarStateSecondsLeft(player) {
  const st = activeStates.get(player.id);
  if (!st) return 0;
  return Math.max(0, Math.ceil((st.endTick - system.currentTick) / 20));
}

/** Tiempo restante de cooldown de la activación automática (en segundos). */
export function getAutoCooldownSecondsLeft(player) {
  try {
    const raw = player.getDynamicProperty(DP_AUTO_CD);
    const cdEnd = typeof raw === "number" ? raw : 0;
    const rem = cdEnd - system.currentTick;
    return rem > 0 ? Math.ceil(rem / 20) : 0;
  } catch (e) {
    return 0;
  }
}

function setAutoCooldown(player) {
  try {
    player.setDynamicProperty(DP_AUTO_CD, system.currentTick + AVATAR_STATE_AUTO_COOLDOWN);
  } catch (e) {
    /* ignore */
  }
}

/**
 * Intenta activar el Estado Avatar manualmente.
 * @returns {boolean} true si se activó.
 */
export function tryActivateAvatarState(player, force = false) {
  if (!isValidEntity(player)) return false;
  const data = getData(player);
  if (!force && data.element !== "avatar") {
    flash(player, "§cSolo el Avatar puede entrar en Estado Avatar", 40);
    sound(player, "note.bass", 0.7);
    return false;
  }
  if (!force && data.level < AVATAR_STATE_MIN_LEVEL) {
    flash(player, `§7Necesitas §bNivel ${AVATAR_STATE_MIN_LEVEL}+§7 para el Estado Avatar`, 40);
    sound(player, "note.bass", 0.7);
    return false;
  }
  if (isAvatarStateActive(player)) {
    const sec = getAvatarStateSecondsLeft(player);
    flash(player, `§b§lESTADO AVATAR §7ya activo (${sec}s)`, 30);
    return false;
  }

  activateAvatarState(player, false);
  return true;
}

/** Activa el Estado Avatar (manual o automático). */
export function activateAvatarState(player, isAuto = false) {
  if (!isValidEntity(player)) return;
  const now = system.currentTick;
  activeStates.set(player.id, {
    endTick: now + AVATAR_STATE_DURATION,
    angle: 0,
    nextAuraTick: now,
  });

  if (isAuto) {
    setAutoCooldown(player);
  }

  try {
    player.addTag(AVATAR_STATE_TAG);
  } catch (e) {
    /* ignore */
  }

  try {
    player.addEffect("slow_falling", AVATAR_STATE_DURATION, { amplifier: 0, showParticles: false });
    player.addEffect("resistance", 80, { amplifier: 3, showParticles: false });
    player.addEffect("regeneration", 100, { amplifier: 2, showParticles: false });
    player.addEffect("speed", AVATAR_STATE_DURATION, { amplifier: 1, showParticles: false });
  } catch (e) {
    /* ignore */
  }

  sound(player, "mob.enderdragon.growl", 0.9);
  sound(player, "random.totem", 0.8);
  flash(
    player,
    isAuto
      ? "§b§l¡ESTADO AVATAR! §e(Activación de Supervivencia · 45s)"
      : "§b§l¡ESTADO AVATAR! §e(Daño x2.5 · Chi 0 · 45s)",
    70
  );
  updateHud(player, true);
  ensureLoop();
}

/** Desactiva el Estado Avatar y limpia efectos/etiquetas. */
export function deactivateAvatarState(player, notify = true) {
  const had = activeStates.delete(player.id);
  if (!had) return;
  try {
    player.removeTag(AVATAR_STATE_TAG);
  } catch (e) {
    /* ignore */
  }
  if (notify && isValidEntity(player)) {
    sound(player, "random.fizz", 0.6);
    flash(player, "§7El Estado Avatar se ha desvanecido", 40);
    updateHud(player, true);
  }
  stopLoopIfIdle();
}

function spawnOrbitalAura(player, angle) {
  const dim = player.dimension;
  const loc = player.location;
  const radius = 1.45;
  const yBase = loc.y + 1.0;

  // 4 partículas orbitales (agua, tierra, fuego, aire) -> 4/tick max, cero lag.
  const particles = [
    "avatar:state_aura",
    "avatar:water_whip",
    "avatar:earth_rock",
    "avatar:fire_blast",
  ];

  for (let i = 0; i < 4; i++) {
    const a = angle + (i * Math.PI) / 2;
    const pos = {
      x: loc.x + Math.cos(a) * radius,
      y: yBase + Math.sin(a * 2) * 0.35,
      z: loc.z + Math.sin(a) * radius,
    };
    try {
      dim.spawnParticle(particles[i], pos);
    } catch (e) {
      try {
        dim.spawnParticle("minecraft:end_rod", pos);
      } catch (e2) {
        /* ignore */
      }
    }
  }
}

function avatarStateTick() {
  const now = system.currentTick;
  for (const [id, st] of activeStates.entries()) {
    const player = world.getEntity(id);
    if (!isValidEntity(player)) {
      activeStates.delete(id);
      continue;
    }

    if (now >= st.endTick) {
      deactivateAvatarState(player, true);
      continue;
    }

    // Vuelo controlado hacia la mirada táctil (suave y sin tirones).
    try {
      const view = player.getViewDirection();
      const speed = 0.28;
      if (player.isJumping) {
        player.applyImpulse({ x: view.x * speed, y: Math.max(0.18, view.y * speed + 0.14), z: view.z * speed });
      } else if (!player.isOnGround) {
        player.applyImpulse({ x: view.x * 0.16, y: view.y * 0.16 + 0.04, z: view.z * 0.16 });
      }
    } catch (e) {
      /* ignore */
    }

    if (now >= st.nextAuraTick) {
      st.angle += 0.55;
      st.nextAuraTick = now + AURA_INTERVAL;
      spawnOrbitalAura(player, st.angle);
    }
  }
  stopLoopIfIdle();
}

/**
 * Registra el listener de activación automática por daño crítico (<= 3 HP).
 */
export function registerAvatarState() {
  try {
    world.afterEvents.entityHurt.subscribe((ev) => {
      const entity = ev.hurtEntity;
      if (!isValidEntity(entity) || entity.typeId !== "minecraft:player") return;
      const data = getData(entity);
      if (data.element !== "avatar") return;
      if (isAvatarStateActive(entity)) return;

      let hp = 20;
      try {
        const health = entity.getComponent("minecraft:health");
        if (!health) return;
        hp = health.currentValue;
        if (hp > AVATAR_STATE_LOW_HP) return;
        if (getAutoCooldownSecondsLeft(entity) > 0) return;
        // Mitiga el golpe fatal devolviendo salud segura antes de activar.
        health.setCurrentValue(Math.min(health.getEffectiveMax(), 8));
      } catch (e) {
        return;
      }

      activateAvatarState(entity, true);
    });
  } catch (e) {
    console.warn("[Avatar] No se pudo suscribir entityHurt para Estado Avatar: " + e);
  }
}

export function activeAvatarStateCount() {
  return activeStates.size;
}
