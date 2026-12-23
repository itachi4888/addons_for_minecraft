/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/elements/water.js  (FASE 2 / PARTE 1)
 * ============================================================================
 *  Tribu Agua: 5 técnicas activas + 2 pasivas, conectadas al selector táctil
 *  y al sistema de Chi de database.js / main.js mediante registry.js.
 *
 *  Técnicas (ABILITIES en database.js):
 *    water_whip    Látigo de Agua   -> proyectil interpolado, empuja y daña
 *    water_wall    Muro de Hielo    -> 3x3 de hielo temporal (5 s)
 *    water_spikes  Estacas de Hielo -> proyectil veloz + lentitud
 *    water_wave    Ola Propulsora   -> impulso en tierra/agua + cono frontal
 *    water_blood   Sangre Control   -> SOLO de noche con LUNA LLENA
 *
 *  Pasivas (PASSIVES en database.js):
 *    water_breath  Respiración Acuática -> minecraft:water_breathing en agua
 *    water_swim    Nado Veloz           -> minecraft:speed leve en agua
 *
 *  Mobile: sin bucles permanentes nuevos salvo un chequeo de pasivas cada
 *  1 s (20 ticks) y un máximo de 2 proyectiles por técnica.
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
  emitParticle,
  getAimDirection,
  getAimOrigin,
  hasLaunchGrace,
  healPlayer,
  horizontalDir,
  isFullMoonNight,
  launchPlayer,
  launchProjectile,
  pushEntity,
  raiseTemporaryBlock,
  safeEffect,
  safeSound,
  vecAdd,
  vecScale,
} from "../combat_physics.js";

let registered = false;

/** Registra las 5 técnicas de Agua y arranca el chequeo ligero de pasivas. */
export function registerWater() {
  if (registered) return;
  registered = true;
  registerWaterAbilities();
  system.runInterval(tickWaterPassives, 20);
}

function registerWaterAbilities() {
  // -------------------------------------------------------------------------
  //  1. LÁTIGO DE AGUA (tap)
  // -------------------------------------------------------------------------
  registerAbility("water_whip", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const origin = getAimOrigin(player);
      const dir = getAimDirection(player);
      const range = variant === "air" ? 20 : variant === "ground" ? 10 : 15;
      const damage = 4 + data.level * 0.35;

      launchProjectile({
        player,
        origin,
        direction: dir,
        speed: 0.95,
        range,
        radius: variant === "ground" ? 0.55 : 0.35,
        damage,
        knockback: 0.7,
        particle: PARTICLES.water,
        hitParticle: PARTICLES.water,
        emitEvery: 2,
        onHit(target) {
          safeEffect(target, "minecraft:slowness", 40, { amplifier: 0 });
        },
      });
      safeSound(player, "random.orb", 0.9);
      flash(player, "§bLátigo de Agua", 20);
    },
  });

  // -------------------------------------------------------------------------
  //  2. MURO DE HIELO (tap) - 3x3 temporal que se derrite en 5 s (100 ticks)
  // -------------------------------------------------------------------------
  registerAbility("water_wall", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const dim = player.dimension;
      const h = horizontalDir(getAimDirection(player));
      const right = { x: -h.z, y: 0, z: h.x };
      const base = vecAdd(player.location, vecScale(h, variant === "ground" ? 2.4 : 3.2));
      const bx = Math.floor(base.x);
      const by = Math.floor(base.y);
      const bz = Math.floor(base.z);

      let placed = 0;
      for (let row = -1; row <= 1; row++) {
        for (let col = 0; col < 3; col++) {
          const pos = {
            x: bx + Math.round(right.x * row),
            y: by + col,
            z: bz + Math.round(right.z * row),
          };
          if (raiseTemporaryBlock(dim, pos, "minecraft:ice", 100)) placed++;
        }
      }

      // Enemigos justo delante del muro quedan ralentizados y reciben daño leve
      const targets = coneTargets(getAimOrigin(player), h, 5, 0.3, {
        dimension: dim,
        excludeId: player.id,
        limit: 6,
      });
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        dealDamage(t.entity, 2 + data.level * 0.2, player);
        safeEffect(t.entity, "minecraft:slowness", 60, { amplifier: 1 });
      }

      emitParticle(dim, PARTICLES.ice, { x: bx + 0.5, y: by + 1, z: bz + 0.5 }, 3);
      safeSound(player, "random.pop", 0.85);
      flash(player, placed > 0 ? `§bMuro de Hielo §7(${placed} bloques · 5s)` : "§bMuro de Hielo", 25);
    },
  });

  // -------------------------------------------------------------------------
  //  3. ESTACAS DE HIELO (tap) - proyectil veloz con lentitud
  // -------------------------------------------------------------------------
  registerAbility("water_spikes", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const origin = getAimOrigin(player);
      const dir = getAimDirection(player);
      const damage = 6 + data.level * 0.4;
      const shots = variant === "ground" ? 2 : 1;

      for (let i = 0; i < shots; i++) {
        // Pequeña apertura en la variante de suelo (ráfaga corta)
        const spread = shots === 2 ? (i === 0 ? -0.1 : 0.1) : 0;
        const d = { x: dir.x + spread, y: dir.y, z: dir.z };
        launchProjectile({
          player,
          origin,
          direction: d,
          speed: 1.35,
          range: variant === "air" ? 26 : 20,
          radius: 0.3,
          damage,
          knockback: 0.25,
          slowness: 160, // 8 s de lentitud
          particle: PARTICLES.ice,
          hitParticle: PARTICLES.water,
          emitEvery: 1,
        });
      }
      safeSound(player, "random.click", 1.1);
      flash(player, "§bEstacas de Hielo", 20);
    },
  });

  // -------------------------------------------------------------------------
  //  4. OLA PROPULSORA (tap) - requiere estar en tierra o agua
  // -------------------------------------------------------------------------
  registerAbility("water_wave", {
    canUse(ctx) {
      const { player, variant } = ctx;
      if (!player.isInWater && !player.isOnGround && variant !== "ground") {
        return "§7Ola Propulsora: usa el Pergamino en tierra o agua";
      }
      return null;
    },
    cast(ctx) {
      const { player, data, variant } = ctx;
      const dir = getAimDirection(player);
      const h = horizontalDir(dir);
      const origin = getAimOrigin(player);

      // Impulso propio (la gracia evita que earth_stable lo frene)
      launchPlayer(player, h, variant === "ground" ? 1.15 : 0.85, variant === "ground" ? 0.6 : 0.35, 30);

      // Empuja y daña a los mobs del cono frontal
      const targets = coneTargets(origin, h, 7, 0.25, {
        dimension: player.dimension,
        excludeId: player.id,
        limit: 8,
      });
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        dealDamage(t.entity, 3 + data.level * 0.25, player);
        const away = {
          x: t.entity.location.x - player.location.x,
          y: 0,
          z: t.entity.location.z - player.location.z,
        };
        pushEntity(t.entity, away, 0.95, 0.3);
        safeEffect(t.entity, "minecraft:slowness", 50, { amplifier: 0 });
      }

      emitParticle(player.dimension, PARTICLES.water, player.location, 3);
      safeSound(player, "random.orb", 0.75);
      flash(player, "§b¡Ola Propulsora!", 25);
    },
  });

  // -------------------------------------------------------------------------
  //  5. SANGRE CONTROL (tap) - condición real: NOCHE + LUNA LLENA
  // -------------------------------------------------------------------------
  registerAbility("water_blood", {
    canUse(ctx) {
      const { player } = ctx;
      if (!isFullMoonNight()) {
        return "§cSangre Control: solo de noche con luna llena";
      }
      if (!nearestBloodTarget(player, 12)) {
        return "§7No hay criaturas a la vista para Sangre Control";
      }
      return null;
    },
    cast(ctx) {
      const { player, data } = ctx;
      const target = nearestBloodTarget(player, 12);
      if (!target) return;

      const res = dealDamage(target, 9 + data.level * 0.5, player);
      healPlayer(player, res.killed ? 5 : 3);
      emitParticle(target.dimension, PARTICLES.hit, vecAdd(target.location, { x: 0, y: 0.8, z: 0 }), 2);
      emitParticle(player.dimension, PARTICLES.heal, player.location, 1);
      safeSound(player, "random.orb", 0.6);
      flash(player, res.killed ? "§c§lSangre Control §7| §a¡Baja!" : "§c§lSangre Control §7| §a+3 ❤", 30);
    },
  });
}

function nearestBloodTarget(player, range) {
  const targets = coneTargets(getAimOrigin(player), getAimDirection(player), range, -1, {
    dimension: player.dimension,
    excludeId: player.id,
    limit: 1,
  });
  return targets.length > 0 ? targets[0].entity : null;
}

// ---------------------------------------------------------------------------
//  PASIVAS DE AGUA (1 chequeo ligero por segundo)
// ---------------------------------------------------------------------------
function tickWaterPassives() {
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
    if (!data.setup || (data.element !== "water" && data.element !== "avatar")) continue;
    if (!player.isInWater) continue;

    if (hasPassive(player, "water_breath")) {
      safeEffect(player, "minecraft:water_breathing", 60, { showParticles: false });
    }
    if (hasPassive(player, "water_swim")) {
      safeEffect(player, "minecraft:speed", 60, { amplifier: 1, showParticles: false });
    }
  }
}
