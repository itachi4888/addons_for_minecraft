/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/elements/air.js   (FASE 2 / PARTE 2)
 * ============================================================================
 *  Nómadas Aire: 5 técnicas activas + 2 pasivas sobre combat_physics.js,
 *  Chi/XP de database.js / hud.js y gestos táctiles de main.js.
 *
 *  Activas:
 *    air_gust     Ráfaga de Viento -> cono Dot Product, empuje masivo, apaga fuego
 *    air_sphere   Esfera de Aire   -> hold: speed + jump_boost (escala 1 bloque)
 *    air_jump     Salto Aéreo      -> impulso vertical (variante aérea)
 *    air_cut      Corte de Viento  -> proyectil invisible ultrarrápido (multi-hit)
 *    air_vacuum   Vacío / Asfixia  -> hold: levita, ciega y daña progresivamente
 *
 *  Pasivas:
 *    air_nofall   -> slow_falling invisible al caer (inmunidad a caída)
 *    air_speed    -> speed permanente
 * ============================================================================
 */

import { world, system } from "@minecraft/server";
import { registerAbility } from "../registry.js";
import { getData, hasPassive, isValidEntity } from "../database.js";
import { flash } from "../hud.js";
import {
  PARTICLES,
  coneTargets,
  dealDamage,
  distanceSq,
  emitParticle,
  extinguishFlames,
  getAimDirection,
  getAimOrigin,
  hasLaunchGrace,
  horizontalDir,
  isSolidBlock,
  launchPlayer,
  launchProjectile,
  pushEntity,
  safeEffect,
  safeSound,
  setOnFireSafe,
  vecAdd,
  vecScale,
} from "../combat_physics.js";

let registered = false;

/** playerId -> entityId objetivo del Vacío */
const vacuumTargets = new Map();

/** Registra las 5 técnicas de Aire y el chequeo ligero de pasivas. */
export function registerAir() {
  if (registered) return;
  registered = true;
  registerAirAbilities();
  system.runInterval(tickAirPassives, 20);
}

function registerAirAbilities() {
  // -------------------------------------------------------------------------
  //  1. RÁFAGA DE VIENTO (tap) - empuje masivo + apaga llamas
  // -------------------------------------------------------------------------
  registerAbility("air_gust", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const origin = getAimOrigin(player);
      const dir = getAimDirection(player);
      const h = horizontalDir(dir);
      const range = variant === "ground" ? 10 : 8;

      const targets = coneTargets(origin, h, range, 0.05, {
        dimension: player.dimension,
        excludeId: player.id,
        limit: 10,
      });
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        dealDamage(t.entity, 2 + data.level * 0.15, player);
        pushEntity(t.entity, h, 1.8, 0.45);
        setOnFireSafe(t.entity, 0); // desactiva llamas
      }
      extinguishFlames(player.dimension, origin, h, 5);
      emitParticle(player.dimension, PARTICLES.air, vecAdd(origin, vecScale(h, 2)), 3);
      safeSound(player, "random.orb", 1.2);
      flash(player, `§f¡Ráfaga de Viento! §7(${targets.length})`, 25);
    },
  });

  // -------------------------------------------------------------------------
  //  2. ESFERA DE AIRE (hold) - velocidad alta + escalado de 1 bloque
  // -------------------------------------------------------------------------
  registerAbility("air_sphere", {
    onHoldStart(ctx) {
      safeSound(ctx.player, "random.orb", 1.3);
      flash(ctx.player, "§fEsfera de Aire §8(mantén para correr y escalar)", 20);
    },
    onHold(ctx) {
      const { player, heldTicks } = ctx;
      const data = getData(player);
      const now = system.currentTick;

      safeEffect(player, "minecraft:speed", 20, { amplifier: 2, showParticles: false });
      safeEffect(player, "minecraft:jump_boost", 20, { amplifier: 1, showParticles: false });

      if (heldTicks % 4 === 0) {
        emitParticle(player.dimension, PARTICLES.air, vecAdd(player.location, { x: 0, y: 0.6, z: 0 }), 1);
      }

      // Si hay un bloque sólido justo delante a la altura de los pies,
      // ayuda a salvar el escalón de 1 bloque sin atascarse en móvil.
      const h = horizontalDir(getAimDirection(player));
      const ahead = vecAdd(player.location, vecScale(h, 0.75));
      if (
        isSolidBlock(player.dimension, { x: Math.floor(ahead.x), y: Math.floor(player.location.y), z: Math.floor(ahead.z) }) &&
        !hasLaunchGrace(player) &&
        now >= (data.rt.sphereStepUntil || 0)
      ) {
        data.rt.sphereStepUntil = now + 6;
        try {
          player.applyImpulse({ x: h.x * 0.12, y: 0.28, z: h.z * 0.12 });
        } catch (e) {
          /* jump_boost ya basta para escalar */
        }
      }
    },
  });

  // -------------------------------------------------------------------------
  //  3. SALTO AÉREO (tap / variante aérea) - impulso vertical potente
  // -------------------------------------------------------------------------
  registerAbility("air_jump", {
    cast(ctx) {
      const { player, variant } = ctx;
      const h = horizontalDir(getAimDirection(player));
      launchPlayer(player, h, 0.45, variant === "ground" ? 1.2 : 1.65, 30);
      safeEffect(player, "minecraft:slow_falling", 60, { showParticles: false });
      emitParticle(player.dimension, PARTICLES.air, player.location, 2);
      safeSound(player, "random.orb", 1.4);
      flash(player, "§f¡Salto Aéreo!", 20);
    },
  });

  // -------------------------------------------------------------------------
  //  4. CORTE DE VIENTO (tap) - proyectil INVISIBLE ultrarrápido multi-hit
  // -------------------------------------------------------------------------
  registerAbility("air_cut", {
    cast(ctx) {
      const { player, data } = ctx;
      launchProjectile({
        player,
        origin: getAimOrigin(player),
        direction: getAimDirection(player),
        speed: 2.4,
        range: 34,
        radius: 0.5,
        damage: 7 + data.level * 0.4,
        knockback: 0.35,
        maxHits: 5, // corta a varios enemigos en línea recta
        particle: PARTICLES.air,
        hitParticle: PARTICLES.hit,
        emitEvery: 9999, // sin estela -> proyectil invisible
      });
      safeSound(player, "random.click", 1.3);
      flash(player, "§fCorte de Viento", 20);
    },
  });

  // -------------------------------------------------------------------------
  //  5. VACÍO / ASFIXIA (hold) - levita, ciega y daña progresivamente
  // -------------------------------------------------------------------------
  registerAbility("air_vacuum", {
    canUse(ctx) {
      const target = findVacuumTarget(ctx.player);
      if (!target) return "§7Vacío: no hay ningún objetivo a menos de 8 bloques";
      return null;
    },
    onHoldStart(ctx) {
      const target = findVacuumTarget(ctx.player);
      if (target) vacuumTargets.set(ctx.player.id, target.id);
      safeSound(ctx.player, "random.orb", 0.55);
      flash(ctx.player, "§f§lVacío §7(mantén para asfixiar)", 25);
    },
    onHold(ctx) {
      const { player, heldTicks } = ctx;
      let target = null;
      const id = vacuumTargets.get(player.id);
      if (id) {
        const found = world.getEntity(id);
        if (
          isValidEntity(found) &&
          distanceSq(vecAdd(found.location, { x: 0, y: 0.8, z: 0 }), getAimOrigin(player)) <= 100
        ) {
          target = found;
        }
      }
      if (!target) {
        target = findVacuumTarget(player);
        if (target) vacuumTargets.set(player.id, target.id);
      }
      if (!target) return;

      // Levitación ligera + ceguera/náuseas + daño progresivo (~8 HP/s)
      try {
        target.applyImpulse({ x: 0, y: 0.08, z: 0 });
      } catch (e) {
        /* sin impulso disponible */
      }
      safeEffect(target, "minecraft:blindness", 25, { showParticles: false });
      safeEffect(target, "minecraft:nausea", 25, { showParticles: false });
      dealDamage(target, 0.8, player);
      if (heldTicks % 6 === 0) {
        emitParticle(player.dimension, PARTICLES.air, vecAdd(target.location, { x: 0, y: 0.8, z: 0 }), 1);
      }
    },
    onHoldRelease(ctx) {
      vacuumTargets.delete(ctx.player.id);
    },
  });
}

function findVacuumTarget(player) {
  const targets = coneTargets(getAimOrigin(player), getAimDirection(player), 8, -0.3, {
    dimension: player.dimension,
    excludeId: player.id,
    limit: 1,
  });
  return targets.length > 0 ? targets[0].entity : null;
}

// ---------------------------------------------------------------------------
//  PASIVAS DE AIRE (1 segundo)
// ---------------------------------------------------------------------------
function tickAirPassives() {
  let players;
  try {
    players = world.getAllPlayers();
  } catch (e) {
    return;
  }
  for (let i = 0; i < players.length; i++) {
    const player = players[i];
    if (!isValidEntity(player)) continue;
    const data = getData(player);
    if (!data.setup || (data.element !== "air" && data.element !== "avatar")) continue;

    if (hasPassive(player, "air_nofall") && !player.isOnGround) {
      let vy = 0;
      try {
        vy = player.getVelocity().y;
      } catch (e) {
        continue;
      }
      if (vy < -0.8) {
        safeEffect(player, "minecraft:slow_falling", 35, { showParticles: false });
      }
    }
    if (hasPassive(player, "air_speed")) {
      safeEffect(player, "minecraft:speed", 60, { amplifier: 0, showParticles: false });
    }
  }
}
