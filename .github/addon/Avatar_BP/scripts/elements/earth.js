/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/elements/earth.js  (FASE 2 / PARTE 1)
 * ============================================================================
 *  Reino Tierra: 5 técnicas activas + 2 pasivas, conectadas al selector táctil
 *  y al sistema de Chi de database.js / main.js mediante registry.js.
 *
 *  Técnicas (ABILITIES en database.js):
 *    earth_throw   Lanzar Roca      -> levanta un bloque de tierra y lo dispara
 *    earth_pillar  Pilar Defensivo  -> columna de piedra temporal (8 s)
 *    earth_quake   Onda Sísmica     -> cono frontal: daño, empuje y revelado
 *    earth_armor   Armadura de Roca -> absorción + resistencia (10 s)
 *    earth_metal   Metal Control    -> atrae o repele metal/armadura detectada
 *
 *  Pasivas (PASSIVES en database.js):
 *    earth_stable  Resistencia al Empuje -> amortigua impulse horizontal externo
 *    earth_cushion Caída Amortiguada     -> slow_falling al caer (con cooldown)
 *
 *  Ningún bloque del mundo se modifica de forma permanente: los cambios pasan
 *  por raiseTemporaryBlock / removeTemporaryBlock con system.runTimeout.
 * ============================================================================
 */

import { world, system } from "@minecraft/server";
import { registerAbility } from "../registry.js";
import { getData, hasPassive, isValidEntity } from "../database.js";
import { flash } from "../hud.js";
import {
  EARTH_BLOCKS,
  PARTICLES,
  coneTargets,
  dealDamage,
  emitParticle,
  getAimDirection,
  getAimOrigin,
  hasLaunchGrace,
  horizontalDir,
  launchProjectile,
  pushEntity,
  radialTargets,
  raiseTemporaryBlock,
  removeTemporaryBlock,
  raycastSurface,
  safeEffect,
  safeSound,
  vecAdd,
  vecScale,
  vecSub,
} from "../combat_physics.js";

let registered = false;

/** Registra las 5 técnicas de Tierra y arranca el chequeo ligero de pasivas. */
export function registerEarth() {
  if (registered) return;
  registered = true;
  registerEarthAbilities();
  system.runInterval(tickEarthPassives, 5);
}

function registerEarthAbilities() {
  // -------------------------------------------------------------------------
  //  1. LANZAR ROCA (tap)
  // -------------------------------------------------------------------------
  registerAbility("earth_throw", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const dim = player.dimension;
      const origin = getAimOrigin(player);
      const dir = getAimDirection(player);

      // "Levanta" un bloque de tierra/piedra de la superficie visible y lo
      // restituye a los 6 s para no dejar agujeros permanentes en el mundo.
      const surface = raycastSurface(dim, origin, dir, 10);
      if (surface && EARTH_BLOCKS[surface.blockType]) {
        removeTemporaryBlock(dim, surface.location, 120);
        emitParticle(dim, PARTICLES.earth, vecAdd(surface.location, { x: 0.5, y: 0.5, z: 0.5 }), 1);
      }

      launchProjectile({
        player,
        origin,
        direction: dir,
        speed: 0.9,
        range: variant === "ground" ? 14 : 20,
        radius: 0.45,
        damage: 5 + data.level * 0.35,
        knockback: 0.75,
        particle: PARTICLES.rock,
        hitParticle: PARTICLES.earth,
        emitEvery: 3,
      });
      safeSound(player, "random.pop", 0.7);
      flash(player, "§aLanzar Roca", 20);
    },
  });

  // -------------------------------------------------------------------------
  //  2. PILAR DEFENSIVO (tap) - columna de piedra temporal (8 s)
  // -------------------------------------------------------------------------
  registerAbility("earth_pillar", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const dim = player.dimension;
      const h = horizontalDir(getAimDirection(player));
      const base = vecAdd(player.location, vecScale(h, 2.2));
      const bx = Math.floor(base.x);
      const by = Math.floor(base.y);
      const bz = Math.floor(base.z);
      const height = variant === "ground" ? 5 : 3 + Math.min(2, Math.floor(data.level / 10));

      let placed = 0;
      for (let y = 0; y < height; y++) {
        if (raiseTemporaryBlock(dim, { x: bx, y: by + y, z: bz }, "minecraft:stone", 160)) placed++;
      }

      // Mobs pegados a la base reciben daño y salen disparados hacia arriba
      const targets = radialTargets(vecAdd(player.location, { x: 0, y: 0.5, z: 0 }), 3.2, {
        dimension: dim,
        excludeId: player.id,
        limit: 6,
      });
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        dealDamage(t.entity, 3, player);
        pushEntity(t.entity, horizontalDir(vecSub(t.entity.location, player.location)), 0.35, 0.9);
      }

      emitParticle(dim, PARTICLES.earth, { x: bx + 0.5, y: by + 1, z: bz + 0.5 }, 3);
      safeSound(player, "note.bass", 0.8);
      flash(player, `§aPilar Defensivo §7(${placed} bloques · 8s)`, 25);
    },
  });

  // -------------------------------------------------------------------------
  //  3. ONDA SÍSMICA (tap) - cono frontal (Dot Product) + revelado
  // -------------------------------------------------------------------------
  registerAbility("earth_quake", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const origin = getAimOrigin(player);
      const h = horizontalDir(getAimDirection(player));
      const range = variant === "ground" ? 8 : 6.5;
      const minDot = variant === "ground" ? 0.0 : 0.2;

      const targets = coneTargets(origin, h, range, minDot, {
        dimension: player.dimension,
        excludeId: player.id,
        limit: 10,
      });
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        dealDamage(t.entity, 5 + data.level * 0.4, player);
        const away = horizontalDir(vecSub(t.entity.location, player.location));
        pushEntity(t.entity, away, 0.95, 0.85);
        // "Revela": partícula visible sobre cada enemigo + lentitud
        safeEffect(t.entity, "minecraft:slowness", 60, { amplifier: 0 });
        emitParticle(player.dimension, PARTICLES.earth, vecAdd(t.entity.location, { x: 0, y: 0.8, z: 0 }), 1);
      }

      emitParticle(player.dimension, PARTICLES.earth, player.location, 3);
      safeSound(player, "note.bass", 0.45);
      flash(player, `§a¡Onda Sísmica! §7(${targets.length} revelados)`, 30);
    },
  });

  // -------------------------------------------------------------------------
  //  4. ARMADURA DE ROCA (tap) - absorción + resistencia 10 s
  // -------------------------------------------------------------------------
  registerAbility("earth_armor", {
    cast(ctx) {
      const { player, data } = ctx;
      const amp = data.level >= 20 ? 3 : 2;
      safeEffect(player, "minecraft:absorption", 200, { amplifier: amp });
      safeEffect(player, "minecraft:resistance", 200, { amplifier: 1 });
      emitParticle(player.dimension, PARTICLES.earth, vecAdd(player.location, { x: 0, y: 0.6, z: 0 }), 3);
      safeSound(player, "random.orb", 0.7);
      flash(player, "§aArmadura de Roca §7(10s)", 30);
    },
  });

  // -------------------------------------------------------------------------
  //  5. METAL CONTROL (tap) - detecta armaduras / ítems metálicos
  //     default = atrae · variante ground = repele
  // -------------------------------------------------------------------------
  registerAbility("earth_metal", {
    canUse(ctx) {
      if (findMetalTargets(ctx.player, 9).length === 0) {
        return "§7Metal Control: no hay metal ni armaduras cerca";
      }
      return null;
    },
    cast(ctx) {
      const { player, data, variant } = ctx;
      const targets = findMetalTargets(player, 9);
      const repel = variant === "ground" || variant === "air";
      const damage = 2 + data.level * 0.3;

      for (let i = 0; i < targets.length && i < 6; i++) {
        const e = targets[i];
        const delta = vecSub(e.location, player.location);
        const dir = repel ? delta : vecScale(delta, -1); // repele = aleja, atrae = acerca
        dealDamage(e, damage, player);
        pushEntity(e, horizontalDir(dir), repel ? 1.05 : 0.75, repel ? 0.35 : 0.2);
        safeEffect(e, "minecraft:weakness", 80, { amplifier: 1 });
        emitParticle(player.dimension, PARTICLES.hit, vecAdd(e.location, { x: 0, y: 0.8, z: 0 }), 1);
      }
      safeSound(player, "note.bass", repel ? 0.6 : 1.15);
      flash(player, repel ? "§a§lMetal Control §7| §c¡Repelido!" : "§a§lMetal Control §7| §b¡Atraído!", 25);
    },
  });
}

// ---------------------------------------------------------------------------
//  DETECCIÓN REAL DE METAL (armadura / arma / golem de hierro)
// ---------------------------------------------------------------------------
const METAL_KEYS = ["iron", "gold", "diamond", "netherite", "chainmail", "copper", "trident"];
const EQUIP_SLOTS = ["Mainhand", "Offhand", "Head", "Chest", "Legs", "Feet"];

function hasMetalEquipment(entity) {
  if (!isValidEntity(entity)) return false;
  if (entity.typeId === "minecraft:iron_golem") return true;
  try {
    const eq = entity.getComponent("minecraft:equippable");
    if (!eq) return false;
    for (let i = 0; i < EQUIP_SLOTS.length; i++) {
      const item = eq.getEquipment(EQUIP_SLOTS[i]);
      if (!item || !item.typeId) continue;
      const id = item.typeId.toLowerCase();
      for (let j = 0; j < METAL_KEYS.length; j++) {
        if (id.indexOf(METAL_KEYS[j]) >= 0) return true;
      }
    }
  } catch (e) {
    /* mob sin componente equippable */
  }
  return false;
}

function findMetalTargets(player, range) {
  const candidates = coneTargets(getAimOrigin(player), getAimDirection(player), range, -1, {
    dimension: player.dimension,
    excludeId: player.id,
    limit: 10,
  });
  const metal = [];
  for (let i = 0; i < candidates.length; i++) {
    if (hasMetalEquipment(candidates[i].entity)) metal.push(candidates[i].entity);
  }
  return metal;
}

// ---------------------------------------------------------------------------
//  PASIVAS DE TIERRA (cada 5 ticks, solo jugadores de Tierra / Avatar)
// ---------------------------------------------------------------------------
function tickEarthPassives() {
  const now = system.currentTick;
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
    if (!data.setup || (data.element !== "earth" && data.element !== "avatar")) continue;
    if (hasLaunchGrace(player)) continue; // no frenar impulsos propios (Ola, etc.)

    let vel;
    try {
      vel = player.getVelocity();
    } catch (e) {
      continue;
    }

    // earth_stable: amortigua velocidad horizontal externa inesperada
    if (hasPassive(player, "earth_stable")) {
      const speed = Math.sqrt(vel.x * vel.x + vel.z * vel.z);
      if (speed > 0.65 && now >= (data.rt.stableNext || 0)) {
        data.rt.stableNext = now + 6;
        try {
          player.applyImpulse({ x: -vel.x * 0.35, y: 0, z: -vel.z * 0.35 });
        } catch (e2) {
          /* sin impulso disponible */
        }
      }
    }

    // earth_cushion: caída amortiguada al empezar a bajar rápido
    if (hasPassive(player, "earth_cushion") && !player.isOnGround && vel.y < -0.7) {
      if (now >= (data.rt.cushionUntil || 0)) {
        data.rt.cushionUntil = now + 160; // 8 s entre activaciones
        safeEffect(player, "minecraft:slow_falling", 80, { showParticles: false });
        safeSound(player, "random.pop", 0.65);
        flash(player, "§aCaída Amortiguada", 20);
      }
    }
  }
}
