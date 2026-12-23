/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/elements/non_bender.js (FASE 2 / PARTE 2)
 * ============================================================================
 *  No Maestro (estilo Ty Lee / Sokka): 5 técnicas activas + 2 pasivas.
 *
 *  Activas:
 *    none_chiblock   Bloqueo de Chi  -> drena Chi y bloquea técnicas 8 s
 *    none_boomerang  Búmeran         -> proyectil con curva que regresa
 *    none_smoke      Bomba de Humo   -> ceguera + invisibilidad y velocidad
 *    none_acrobat    Salto Acrobático-> impulso ágil de bajo coste
 *    none_strike     Estocada Precisa-> crítico que ignora parte de la armadura
 *
 *  Pasivas:
 *    none_regen      Espíritu Indomable -> +35% regeneración de Chi (database.js)
 *    none_stability  Postura Firme      -> resistencia aumentada al retroceso
 * ============================================================================
 */

import { world, system } from "@minecraft/server";
import { registerAbility } from "../registry.js";
import { blockChi, getData, hasPassive, isValidEntity } from "../database.js";
import { flash } from "../hud.js";
import {
  PARTICLES,
  coneTargets,
  dealDamage,
  emitParticle,
  getAimDirection,
  getAimOrigin,
  hasLaunchGrace,
  horizontalDir,
  launchPlayer,
  launchProjectile,
  pushEntity,
  radialTargets,
  safeEffect,
  safeSound,
  vecAdd,
  vecScale,
} from "../combat_physics.js";

let registered = false;

/** Registra las 5 técnicas de No Maestro y el chequeo de Postura Firme. */
export function registerNonBender() {
  if (registered) return;
  registered = true;
  registerNonBenderAbilities();
  system.runInterval(tickNonBenderPassives, 5);
}

function registerNonBenderAbilities() {
  // -------------------------------------------------------------------------
  //  1. GOLPE DE BLOQUEO DE CHI (tap) - corto alcance, bloquea 8 s
  // -------------------------------------------------------------------------
  registerAbility("none_chiblock", {
    canUse(ctx) {
      const targets = closeTargets(ctx.player, 3.5, 3);
      if (targets.length === 0) return "§7Bloqueo de Chi: acércate a un objetivo";
      return null;
    },
    cast(ctx) {
      const { player, data } = ctx;
      const targets = closeTargets(player, 3.5, 3);
      const dir = getAimDirection(player);
      let blocked = 0;

      for (let i = 0; i < targets.length; i++) {
        const e = targets[i];
        dealDamage(e, 4 + data.level * 0.25, player);
        pushEntity(e, dir, 0.4, 0.15);
        emitParticle(player.dimension, PARTICLES.hit, vecAdd(e.location, { x: 0, y: 0.8, z: 0 }), 1);

        if (e.typeId === "minecraft:player") {
          const ed = getData(e);
          if (ed.setup) {
            ed.chi = Math.max(0, ed.chi - (12 + data.level));
            if (blockChi(e, 160)) {
              flash(e, "§c¡Tu Chi ha sido BLOQUEADO durante 8s!", 40);
              blocked++;
            }
          }
        } else {
          safeEffect(e, "minecraft:weakness", 80, { amplifier: 1 });
          blocked++;
        }
      }
      safeSound(player, "random.orb", 0.55);
      flash(player, blocked > 0 ? `§7¡Bloqueo de Chi! §b${blocked} afectado(s)` : "§7Bloqueo de Chi", 25);
    },
  });

  // -------------------------------------------------------------------------
  //  2. LANZAMIENTO DE BÚMERAN (tap) - curva y regresa al jugador
  // -------------------------------------------------------------------------
  registerAbility("none_boomerang", {
    cast(ctx) {
      const { player, data } = ctx;
      launchProjectile({
        player,
        origin: getAimOrigin(player),
        direction: getAimDirection(player),
        speed: 0.95,
        range: 9, // a los 9 bloques gira hacia el jugador
        maxTravel: 26,
        radius: 0.45,
        damage: 6 + data.level * 0.35,
        knockback: 0.5,
        maxHits: 2,
        returnToOwner: true,
        particle: PARTICLES.smoke,
        hitParticle: PARTICLES.hit,
        emitEvery: 2,
      });
      safeSound(player, "random.click", 1.0);
      flash(player, "§7Búmeran", 20);
    },
  });

  // -------------------------------------------------------------------------
  //  3. BOMBA DE HUMO (tap / variante suelo) - ceguera + sigilo
  // -------------------------------------------------------------------------
  registerAbility("none_smoke", {
    cast(ctx) {
      const { player, variant } = ctx;
      const center = vecAdd(player.location, { x: 0, y: 0.5, z: 0 });
      const radius = variant === "ground" ? 6 : 5;

      const targets = radialTargets(center, radius, {
        dimension: player.dimension,
        excludeId: player.id,
        limit: 8,
      });
      for (let i = 0; i < targets.length; i++) {
        safeEffect(targets[i].entity, "minecraft:blindness", 100, { showParticles: false });
      }

      safeEffect(player, "minecraft:invisibility", 100, { showParticles: false });
      safeEffect(player, "minecraft:speed", 100, { amplifier: 1, showParticles: false });
      emitParticle(player.dimension, PARTICLES.smoke, center, 3);
      safeSound(player, "random.orb", 0.7);
      flash(player, `§7§lBomba de Humo §8(${targets.length} cegados · 5s)`, 30);
    },
  });

  // -------------------------------------------------------------------------
  //  4. SALTO ACROBÁTICO (tap / variante aérea) - impulso ágil
  // -------------------------------------------------------------------------
  registerAbility("none_acrobat", {
    cast(ctx) {
      const { player, variant } = ctx;
      const dir = getAimDirection(player);
      launchPlayer(player, horizontalDir(dir), variant === "air" ? 1.25 : 1.0, 0.55, 30);
      safeEffect(player, "minecraft:speed", 60, { amplifier: 1, showParticles: false });
      emitParticle(player.dimension, PARTICLES.air, player.location, 1);
      safeSound(player, "random.pop", 1.3);
      flash(player, "§7¡Salto Acrobático!", 20);
    },
  });

  // -------------------------------------------------------------------------
  //  5. ESTOCADA PRECISA (tap) - daño crítico que ignora parte de la armadura
  // -------------------------------------------------------------------------
  registerAbility("none_strike", {
    canUse(ctx) {
      if (closeTargets(ctx.player, 3.2, 1, 0.15).length === 0) {
        return "§7Estocada Precisa: no hay objetivo a corto alcance";
      }
      return null;
    },
    cast(ctx) {
      const { player, data, variant } = ctx;
      const targets = closeTargets(player, 3.2, 1, 0.15);
      if (targets.length === 0) return;
      const e = targets[0];
      const dir = getAimDirection(player);

      // Daño aumentado para compensar la reducción de armadura del objetivo
      dealDamage(e, 14 + data.level * 0.6, player);
      safeEffect(e, "minecraft:weakness", 60, { amplifier: 1 });
      pushEntity(e, dir, 0.3, 0.1);
      emitParticle(player.dimension, PARTICLES.hit, vecAdd(e.location, { x: 0, y: 0.8, z: 0 }), 2);
      if (variant === "air") launchPlayer(player, horizontalDir(dir), 0.5, 0.15, 20);
      safeSound(player, "random.click", 0.8);
      flash(player, "§7§l¡Estocada Precisa! §cCrítico", 25);
    },
  });
}

function closeTargets(player, range, limit, minDot = 0.0) {
  return coneTargets(getAimOrigin(player), getAimDirection(player), range, minDot, {
    dimension: player.dimension,
    excludeId: player.id,
    includePlayers: true, // el Bloqueo de Chi y la Estocada también aplican a maestros
    limit,
  });
}

// ---------------------------------------------------------------------------
//  PASIVA none_stability (none_regen vive en database.js:getRegenPerSecond)
// ---------------------------------------------------------------------------
function tickNonBenderPassives() {
  const now = system.currentTick;
  let players;
  try {
    players = world.getAllPlayers();
  } catch (e) {
    return;
  }
  for (let i = 0; i < players.length; i++) {
    const player = players[i];
    if (!isValidEntity(player) || hasLaunchGrace(player)) continue;
    const data = getData(player);
    if (!data.setup || data.element !== "none") continue;
    if (!hasPassive(player, "none_stability")) continue;
    if (now < (data.rt.stabilityNext || 0)) continue;

    let vel;
    try {
      vel = player.getVelocity();
    } catch (e) {
      continue;
    }
    const speed = Math.sqrt(vel.x * vel.x + vel.z * vel.z);
    if (speed > 0.45) {
      data.rt.stabilityNext = now + 6;
      try {
        player.applyImpulse({ x: -vel.x * 0.5, y: 0, z: -vel.z * 0.5 });
      } catch (e2) {
        /* sin impulso disponible */
      }
    }
  }
}
