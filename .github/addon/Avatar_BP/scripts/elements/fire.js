/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/elements/fire.js  (FASE 2 / PARTE 2)
 * ============================================================================
 *  Nación del Fuego: 5 técnicas activas + 2 pasivas sobre combat_physics.js,
 *  Chi/XP de database.js / hud.js y gestos táctiles de main.js.
 *
 *  Activas:
 *    fire_blast     Ráfaga Ígnea       -> cono Dot Product + setOnFire
 *    fire_jet       Propulsión         -> hold: impulso continuo + estela
 *    fire_ring      Anillo de Fuego    -> radial + destruye proyectiles
 *    fire_lightning Relámpago          -> hold 2.5 s (holdMin=50) + rayo masivo
 *    fire_redirect  Redirección        -> ventana 1.5 s: absorbe y devuelve
 *
 *  Pasivas:
 *    fire_immune    -> fire_resistance permanente
 *    fire_day       -> strength durante el día (world.getTimeOfDay())
 * ============================================================================
 */

import { world, system } from "@minecraft/server";
import { registerAbility } from "../registry.js";
import { getData, hasPassive, isValidEntity } from "../database.js";
import { flash } from "../hud.js";
import {
  PARTICLES,
  clearIncomingProjectiles,
  coneTargets,
  dealDamage,
  emitParticle,
  extinguishFlames,
  getAimDirection,
  getAimOrigin,
  healPlayer,
  horizontalDir,
  isDaytime,
  launchPlayer,
  launchProjectile,
  pushEntity,
  radialTargets,
  safeEffect,
  safeSound,
  setOnFireSafe,
  vecAdd,
  vecScale,
} from "../combat_physics.js";

let registered = false;

/** Ventana activa de Redirección: playerId -> tick de expiración */
const redirectUntil = new Map();

/** Registra las 5 técnicas de Fuego, sus pasivas y el detector de Redirección. */
export function registerFire() {
  if (registered) return;
  registered = true;
  registerFireAbilities();
  system.runInterval(tickFirePassives, 20);
  world.afterEvents.entityHurt.subscribe(handleRedirectHurt);
}

function registerFireAbilities() {
  // -------------------------------------------------------------------------
  //  1. RÁFAGA ÍGNEA (tap) - cono frontal Dot Product + incendio
  // -------------------------------------------------------------------------
  registerAbility("fire_blast", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const origin = getAimOrigin(player);
      const dir = getAimDirection(player);
      const range = variant === "ground" ? 6.5 : 9;
      const minDot = variant === "ground" ? 0.0 : 0.45;

      const targets = coneTargets(origin, dir, range, minDot, {
        dimension: player.dimension,
        excludeId: player.id,
        limit: 8,
      });
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        dealDamage(t.entity, 6 + data.level * 0.35, player);
        setOnFireSafe(t.entity, 4);
        pushEntity(t.entity, dir, 0.35, 0.15);
        emitParticle(player.dimension, PARTICLES.fire, t.center, 1);
      }
      emitParticle(player.dimension, PARTICLES.fire, vecAdd(origin, vecScale(dir, 2)), 2);
      safeSound(player, "random.orb", 0.6);
      flash(player, `§cRáfaga Ígnea §7(${targets.length})`, 20);
    },
  });

  // -------------------------------------------------------------------------
  //  2. PROPULSIÓN DE FUEGO (hold) - impulso en la mirada + estela de llamas
  // -------------------------------------------------------------------------
  registerAbility("fire_jet", {
    onHoldStart(ctx) {
      safeSound(ctx.player, "random.orb", 0.5);
      flash(ctx.player, "§cPropulsión §8(mantén el Pergamino)", 20);
    },
    onHold(ctx) {
      const { player, variant, heldTicks } = ctx;
      const dir = getAimDirection(player);
      const boost = variant === "air" ? 0.32 : 0.24;
      launchPlayer(player, dir, boost, variant === "air" ? 0.16 : 0.1, 8);

      if (heldTicks % 4 === 0) {
        emitParticle(player.dimension, PARTICLES.fire, vecAdd(player.location, vecScale(dir, -0.8)), 1);
      }
    },
  });

  // -------------------------------------------------------------------------
  //  3. ANILLO DE FUEGO (tap / variante suelo) - radial + mata proyectiles
  // -------------------------------------------------------------------------
  registerAbility("fire_ring", {
    cast(ctx) {
      const { player, data, variant } = ctx;
      const center = vecAdd(player.location, { x: 0, y: 0.5, z: 0 });
      const radius = variant === "ground" ? 7 : 5.5;

      const targets = radialTargets(center, radius, {
        dimension: player.dimension,
        excludeId: player.id,
        limit: 10,
      });
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        dealDamage(t.entity, 7 + data.level * 0.3, player);
        setOnFireSafe(t.entity, 3);
        const away = {
          x: t.entity.location.x - player.location.x,
          y: 0,
          z: t.entity.location.z - player.location.z,
        };
        pushEntity(t.entity, horizontalDir(away), 1.25, 0.5);
      }

      const destroyed = clearIncomingProjectiles(player.dimension, center, radius, player.id);
      emitParticle(player.dimension, PARTICLES.fire, center, 3);
      safeSound(player, "note.bass", 0.5);
      flash(
        player,
        `§c¡Anillo de Fuego! §7(${targets.length} enemigos${destroyed ? ` · ${destroyed} proyectiles` : ""})`,
        30
      );
    },
  });

  // -------------------------------------------------------------------------
  //  4. RELÁMPAGO (hold 2.5 s = holdMin 50 ticks) - rayo de altísimo alcance
  // -------------------------------------------------------------------------
  registerAbility("fire_lightning", {
    onHoldStart(ctx) {
      safeSound(ctx.player, "random.orb", 0.5);
      flash(ctx.player, "§eCargando Relámpago... §7(mantén 2.5s)", 30);
    },
    onHold(ctx) {
      const { player, heldTicks } = ctx;
      if (heldTicks % 10 === 0) {
        safeSound(player, "random.click", 0.8);
        emitParticle(player.dimension, PARTICLES.lightning, vecAdd(getAimOrigin(player), { x: 0, y: 0.6, z: 0 }), 1);
      }
    },
    onHoldRelease(ctx) {
      const { player, data, valid } = ctx;
      if (!valid) {
        flash(player, "§7Relámpago cancelado §8(mantén 2.5s)", 25);
        return;
      }
      const origin = getAimOrigin(player);
      const dir = getAimDirection(player);
      launchProjectile({
        player,
        origin,
        direction: dir,
        speed: 4,
        range: 60,
        radius: 0.7,
        damage: 24 + data.level * 0.8,
        knockback: 1.2,
        maxHits: 6,
        particle: PARTICLES.lightning,
        hitParticle: PARTICLES.lightning,
        emitEvery: 1,
        onHit(target) {
          setOnFireSafe(target, 6);
        },
      });
      emitParticle(player.dimension, PARTICLES.lightning, origin, 2);
      safeSound(player, "note.bass", 0.35);
      flash(player, "§c§l¡RELÁMPAGO!", 35);
    },
  });

  // -------------------------------------------------------------------------
  //  5. REDIRECCIÓN DE RELÁMPAGO (tap) - ventana defensiva de 1.5 s
  // -------------------------------------------------------------------------
  registerAbility("fire_redirect", {
    canUse(ctx) {
      if (redirectUntil.has(ctx.player.id)) return "§7Redirección ya está activa";
      return null;
    },
    cast(ctx) {
      const { player } = ctx;
      redirectUntil.set(player.id, system.currentTick + 30); // 1.5 s
      safeEffect(player, "minecraft:fire_resistance", 30, { showParticles: false });
      safeSound(player, "random.orb", 1.2);
      flash(player, "§c§lRedirección §7| §e¡Devuelve fuego y rayos! (1.5s)", 30);
    },
  });
}

/** Absorbe daño ígneo/rayo durante la ventana y lo refleja hacia la mirada. */
function handleRedirectHurt(ev) {
  const player = ev.hurtEntity;
  if (!player || player.typeId !== "minecraft:player") return;
  const until = redirectUntil.get(player.id);
  if (!until || system.currentTick > until) {
    if (until) redirectUntil.delete(player.id);
    return;
  }
  const cause = String(ev.damageSource && ev.damageSource.cause ? ev.damageSource.cause : "");
  const fiery =
    cause.indexOf("fire") >= 0 ||
    cause.indexOf("lava") >= 0 ||
    cause.indexOf("lightning") >= 0 ||
    cause.indexOf("projectile") >= 0;
  if (!fiery) return;

  redirectUntil.delete(player.id); // una devolución por ventana
  healPlayer(player, ev.damage || 0);
  clearIncomingProjectiles(player.dimension, vecAdd(player.location, { x: 0, y: 0.8, z: 0 }), 5, player.id);

  const data = getData(player);
  const origin = getAimOrigin(player);
  const dir = getAimDirection(player);
  launchProjectile({
    player,
    origin,
    direction: dir,
    speed: 1.6,
    range: 24,
    radius: 0.5,
    damage: 10 + data.level * 0.4 + (ev.damage || 0) * 0.5,
    knockback: 0.6,
    particle: PARTICLES.fire,
    hitParticle: PARTICLES.fire,
    onHit(target) {
      setOnFireSafe(target, 5);
    },
  });
  emitParticle(player.dimension, PARTICLES.lightning, origin, 2);
  safeSound(player, "note.bass", 0.7);
  flash(player, "§c§l¡Redirección! §7Daño absorbido y devuelto", 30);
}

// ---------------------------------------------------------------------------
//  PASIVAS DE FUEGO (1 segundo)
// ---------------------------------------------------------------------------
function tickFirePassives() {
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
    if (!data.setup || (data.element !== "fire" && data.element !== "avatar")) continue;

    if (hasPassive(player, "fire_immune")) {
      safeEffect(player, "minecraft:fire_resistance", 60, { showParticles: false });
    }
    if (hasPassive(player, "fire_day") && isDaytime()) {
      safeEffect(player, "minecraft:strength", 60, { amplifier: 0, showParticles: false });
    }
  }
}
