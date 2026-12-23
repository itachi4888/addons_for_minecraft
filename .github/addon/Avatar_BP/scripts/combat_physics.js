/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/combat_physics.js   (FASE 2 / PARTE 1)
 * ============================================================================
 *  Motor de físicas vectoriales para móvil (Bedrock 1.21.50+, JS puro ES2020).
 *
 *  Resuelve los tres problemas típicos de los addons de bending en Pocket
 *  Edition:
 *    1. Tunneling: los proyectiles rápidos se mueven por SUBPASOS interpolados
 *       (LERP) y comprueban la distancia punto-segmento, nunca solo el punto
 *       final. Así no atraviesan mobs aunque el teléfono baje a 20 FPS.
 *    2. Puntería táctil: hitbox ampliada a radius = 1.3 + radio del proyectil.
 *    3. Bloques temporales: levantar/restaurar muros y pilares con try/catch
 *       y system.runTimeout, sin dejar bloques basura en el mundo.
 *
 *  Límites estrictos para no calentar el teléfono:
 *    - Máximo 12 proyectiles simultáneos (global).
 *    - Máximo 10 subpasos por proyectil y tick.
 *    - Máximo 20 partículas por ventana de 10 ticks (global).
 *    - Máximo 64 bloques temporales activos (global).
 *    - El bucle de físicas SOLO corre mientras haya proyectiles vivos.
 *
 *  Contrato: no toca DynamicProperties nuevas; usa getData(player).rt para
 *  estado de runtime y grantXp() de hud.js para XP por impacto / baja.
 * ============================================================================
 */

import { world, system } from "@minecraft/server";
import { getData, isValidEntity } from "./database.js";
import { grantXp } from "./hud.js";

// ---------------------------------------------------------------------------
//  CONSTANTES DE RENDIMIENTO Y JUGABILIDAD
// ---------------------------------------------------------------------------

/** Hitbox ampliada para compensar la puntería con el pulgar en móvil. */
export const HIT_RADIUS = 1.3;

const MAX_PROJECTILES = 12;
const MAX_SUBSTEPS = 10;
const MAX_PARTICLES_PER_WINDOW = 20;
const PARTICLE_WINDOW_TICKS = 10;
const MAX_TEMP_BLOCKS = 64;
const PHYSICS_INTERVAL = 2; // ticks entre pasos de físicas

const NON_SOLID = {
  "minecraft:air": true,
  "minecraft:cave_air": true,
  "minecraft:void_air": true,
  "minecraft:water": true,
  "minecraft:flowing_water": true,
  "minecraft:lava": true,
  "minecraft:flowing_lava": true,
};

/** Partículas personalizadas (Fase 3) con fallback automático si faltan. */
export const PARTICLES = {
  water: ["avatar:water_whip", "minecraft:water_splash_particle_manual"],
  ice: ["avatar:water_whip", "minecraft:dripping_water"],
  earth: ["avatar:earth_rock", "minecraft:large_smoke"],
  rock: ["avatar:earth_rock", "minecraft:critical_hit_emitter"],
  fire: ["avatar:fire_blast", "minecraft:basic_flame_particle"],
  lightning: ["avatar:lightning_bolt", "minecraft:portal"],
  air: ["avatar:air_swirl", "minecraft:white_smoke"],
  smoke: ["minecraft:large_smoke", "minecraft:white_smoke"],
  hit: ["minecraft:critical_hit_emitter", "minecraft:large_smoke"],
  heal: ["avatar:state_aura", "minecraft:heart"],
  fallback: "minecraft:large_smoke",
};

// ---------------------------------------------------------------------------
//  MATEMÁTICA VECTORIAL (sin objetos pesados, apta para QuickJS)
// ---------------------------------------------------------------------------

export function vecAdd(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vecSub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vecScale(v, s) {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

/** Interpolación lineal entre dos puntos (t = 0..1). */
export function vecLerp(a, b, t) {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export function vecLen(v) {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}

export function vecDot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vecNorm(v) {
  const len = vecLen(v);
  if (len < 0.00001) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/** Solo componente horizontal normalizada (para empujes y muros). */
export function horizontalDir(v) {
  const len = Math.sqrt(v.x * v.x + v.z * v.z);
  if (len < 0.00001) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: 0, z: v.z / len };
}

export function distanceSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

/** Punto más cercano de un segmento AB a un punto P (para anti-tunneling). */
function closestPointOnSegment(a, b, p) {
  const ab = vecSub(b, a);
  const lenSq = ab.x * ab.x + ab.y * ab.y + ab.z * ab.z;
  if (lenSq < 0.00001) return a;
  const ap = vecSub(p, a);
  let t = (ap.x * ab.x + ap.y * ab.y + ap.z * ab.z) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return vecLerp(a, b, t);
}

/** Ojo del jugador (origen de mirada y de los proyectiles). */
export function getAimOrigin(player) {
  try {
    return player.getHeadLocation();
  } catch (e) {
    return player.location;
  }
}

/** Dirección normalizada de la cámara del jugador (100% táctil). */
export function getAimDirection(player) {
  try {
    return vecNorm(player.getViewDirection());
  } catch (e) {
    return { x: 0, y: 0, z: 1 };
  }
}

// ---------------------------------------------------------------------------
//  PARTÍCULAS CON PRESUPUESTO GLOBAL (ANTI-LAG MÓVIL)
// ---------------------------------------------------------------------------

let particleWindowStart = -1;
let particlesInWindow = 0;

/**
 * Emite hasta `count` partículas respetando el límite global por ventana.
 * Nunca lanza excepciones (si un nombre de partícula no existe en esa versión
 * de Bedrock, prueba el fallback y luego ignora).
 */
export function emitParticle(dimension, candidates, location, count = 1) {
  if (!dimension || !location) return 0;
  const now = system.currentTick;
  if (now - particleWindowStart >= PARTICLE_WINDOW_TICKS) {
    particleWindowStart = now;
    particlesInWindow = 0;
  }
  const free = MAX_PARTICLES_PER_WINDOW - particlesInWindow;
  if (free <= 0) return 0;

  const list = Array.isArray(candidates) ? candidates : [candidates];
  const toEmit = Math.min(count, free);
  let done = 0;

  for (let i = 0; i < toEmit; i++) {
    let emitted = false;
    for (let j = 0; j < list.length; j++) {
      try {
        dimension.spawnParticle(list[j], location);
        emitted = true;
        break;
      } catch (e) {
        /* nombre no soportado: probar siguiente */
      }
    }
    if (!emitted) {
      try {
        dimension.spawnParticle(PARTICLES.fallback, location);
      } catch (e) {
        /* motor sin partículas: ignorar */
      }
    }
    done++;
  }
  particlesInWindow += done;
  return done;
}

/** Reproduce un sonido sin romper el hilo del script. */
export function safeSound(player, soundId, pitch = 1, volume = 1) {
  try {
    player.playSound(soundId, { pitch, volume });
  } catch (e) {
    /* sonido no disponible */
  }
}

/** Aplica un efecto sin romper el hilo del script. */
export function safeEffect(entity, effectId, durationTicks, options = {}) {
  if (!isValidEntity(entity)) return false;
  try {
    entity.addEffect(effectId, durationTicks, {
      amplifier: options.amplifier || 0,
      showParticles: options.showParticles !== false,
    });
    return true;
  } catch (e) {
    return false;
  }
}

// ---------------------------------------------------------------------------
//  DAÑO, CURACIÓN Y EMPUJE (USAN LAS DYNAMIC PROPERTIES DE LA FASE 1)
// ---------------------------------------------------------------------------

/** Cura al jugador usando el componente de salud (sin ítems ni comandos). */
export function healPlayer(player, amount) {
  if (!isValidEntity(player) || amount <= 0) return false;
  try {
    const health = player.getComponent("minecraft:health");
    if (!health) return false;
    health.setCurrentValue(Math.min(health.getEffectiveMax(), health.currentValue + amount));
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Inflige daño a una entidad y conecta impactos / bajas con grantXp().
 * Devuelve { applied, killed }.
 */
export function dealDamage(target, amount, attacker) {
  if (!isValidEntity(target) || amount <= 0) return { applied: false, killed: false };
  // Fase 3: multiplicador x2.5 si el atacante está en Estado Avatar.
  if (attacker && isValidEntity(attacker)) {
    try {
      if (typeof attacker.hasTag === "function" && attacker.hasTag("avatar:in_avatar_state")) {
        amount = amount * 2.5;
      }
    } catch (e) {
      /* ignore */
    }
  }
  let applied = false;
  let killed = false;
  let before = 1;

  try {
    const health = target.getComponent("minecraft:health");
    if (health) before = health.currentValue;
  } catch (e) {
    /* entidad sin componente de salud */
  }

  try {
    applied = target.applyDamage(amount);
  } catch (e) {
    try {
      const health = target.getComponent("minecraft:health");
      if (health) {
        const next = Math.max(0, health.currentValue - amount);
        health.setCurrentValue(next);
        applied = true;
      }
    } catch (e2) {
      applied = false;
    }
  }

  try {
    const health = target.getComponent("minecraft:health");
    killed = !isValidEntity(target) || (health && health.currentValue <= 0 && before > 0);
  } catch (e) {
    killed = !isValidEntity(target);
  }

  // XP elemental por impacto y baja (preparación de la Fase 3)
  if (applied && attacker && isValidEntity(attacker) && getData(attacker).setup) {
    try {
      grantXp(attacker, killed ? 12 : 2);
    } catch (e) {
      /* no interrumpir el combate por un error de XP */
    }
  }
  return { applied, killed };
}

/** Empuja una entidad en dirección horizontal normalizada + altura. */
export function pushEntity(target, dir, horizontal = 0.6, vertical = 0.2) {
  if (!isValidEntity(target)) return false;
  const d = horizontalDir(dir);
  try {
    target.applyKnockback(d.x, d.z, horizontal, vertical);
    return true;
  } catch (e) {
    try {
      target.applyImpulse({ x: d.x * horizontal * 0.1, y: vertical * 0.1, z: d.z * horizontal * 0.1 });
      return true;
    } catch (e2) {
      return false;
    }
  }
}

/**
 * Impulsa al jugador (Ola Propulsora, etc.) y marca una ventana de gracia
 * para que la pasiva earth_stable no frene un impulso intencional.
 */
export function launchPlayer(player, dir, horizontal, vertical, graceTicks = 30) {
  if (!isValidEntity(player)) return false;
  getData(player).rt.launchGraceUntil = system.currentTick + graceTicks;
  return pushEntity(player, dir, horizontal, vertical);
}

/** ¿El jugador está dentro de una ventana de impulso intencional? */
export function hasLaunchGrace(player) {
  return system.currentTick < (getData(player).rt.launchGraceUntil || 0);
}

// ---------------------------------------------------------------------------
//  CONSULTAS DE CONO FRONTAL (DOT PRODUCT) Y ÁREA RADIAL
// ---------------------------------------------------------------------------

function queryEntities(dimension, location, radius) {
  try {
    return dimension.getEntities({ location, maxDistance: radius });
  } catch (e) {
    return [];
  }
}

/**
 * Entidades dentro de un cono frontal (Dot Product) con límite de objetivos.
 * Por defecto excluye jugadores (PvE); `includePlayers: true` los incluye.
 */
export function coneTargets(origin, direction, range, minDot, options = {}) {
  const dim = options.dimension;
  if (!dim) return [];
  const dir = vecNorm(direction);
  const list = queryEntities(dim, origin, range + HIT_RADIUS);
  const found = [];

  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isValidEntity(e)) continue;
    if (!options.includePlayers && e.typeId === "minecraft:player") continue;
    if (options.excludeId && e.id === options.excludeId) continue;

    let center;
    try {
      center = vecAdd(e.location, { x: 0, y: 0.8, z: 0 });
    } catch (e2) {
      continue;
    }
    const delta = vecSub(center, origin);
    const dist = vecLen(delta);
    if (dist > range + HIT_RADIUS || dist < 0.001) continue;
    const dot = vecDot(dir, vecNorm(delta));
    if (dot < minDot) continue;
    found.push({ entity: e, center, distance: dist, dot });
    if (found.length >= (options.limit || 12)) break;
  }
  found.sort((a, b) => a.distance - b.distance);
  return found;
}

/** Entidades dentro de un radio (para ondas sísmicas / anillos). */
export function radialTargets(origin, radius, options = {}) {
  const dim = options.dimension;
  if (!dim) return [];
  const list = queryEntities(dim, origin, radius + HIT_RADIUS);
  const found = [];

  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isValidEntity(e)) continue;
    if (!options.includePlayers && e.typeId === "minecraft:player") continue;
    if (options.excludeId && e.id === options.excludeId) continue;
    const dist = Math.sqrt(distanceSq(origin, vecAdd(e.location, { x: 0, y: 0.8, z: 0 })));
    if (dist > radius + HIT_RADIUS) continue;
    found.push({ entity: e, distance: dist });
    if (found.length >= (options.limit || 12)) break;
  }
  found.sort((a, b) => a.distance - b.distance);
  return found;
}

// ---------------------------------------------------------------------------
//  BLOQUES TEMPORALES (try/catch + system.runTimeout)
// ---------------------------------------------------------------------------

/** key -> { dimension, location, originalTypeId } */
const tempBlocks = new Map();

function blockKey(dimension, loc) {
  return `${dimension.id}|${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`;
}

function blockPos(loc) {
  return { x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) };
}

function restoreTemporaryBlock(key) {
  const entry = tempBlocks.get(key);
  if (!entry) return false;
  tempBlocks.delete(key);
  try {
    const block = entry.dimension.getBlock(entry.location);
    if (block) block.setBlockType(entry.originalType);
    return true;
  } catch (e) {
    /* chunk descargado o bloque ya cambiado por otro sistema */
    return false;
  }
}

/** Restaura TODOS los bloques temporales (útil al recargar / limpiar). */
export function restoreAllTemporaryBlocks() {
  const keys = Array.from(tempBlocks.keys());
  for (let i = 0; i < keys.length; i++) restoreTemporaryBlock(keys[i]);
  return keys.length;
}

/**
 * Cambia un bloque de forma temporal y lo restaura `durationTicks` después.
 * Nunca sobrescribe otro bloque temporal activo ni rompe el script.
 * Devuelve true si el bloque fue levantado.
 */
export function raiseTemporaryBlock(dimension, location, blockTypeId, durationTicks) {
  if (!dimension || !location || !blockTypeId) return false;
  const pos = blockPos(location);
  const key = blockKey(dimension, pos);
  if (tempBlocks.has(key)) return false;

  if (tempBlocks.size >= MAX_TEMP_BLOCKS) {
    restoreTemporaryBlock(tempBlocks.keys().next().value);
  }

  let block;
  try {
    block = dimension.getBlock(pos);
  } catch (e) {
    return false;
  }
  if (!block) return false;

  let originalType;
  try {
    originalType = block.typeId;
  } catch (e) {
    return false;
  }
  if (originalType === blockTypeId) return false;

  try {
    block.setBlockType(blockTypeId);
  } catch (e) {
    return false;
  }

  tempBlocks.set(key, {
    dimension,
    location: pos,
    originalType: originalType || "minecraft:air",
  });

  try {
    system.runTimeout(() => restoreTemporaryBlock(key), Math.max(1, durationTicks));
  } catch (e) {
    restoreTemporaryBlock(key);
  }
  return true;
}

/** Quita un bloque temporalmente (para "levantar" roca y lanzarla). */
export function removeTemporaryBlock(dimension, location, durationTicks) {
  return raiseTemporaryBlock(dimension, location, "minecraft:air", durationTicks);
}

/** ¿Es un bloque sólido (no aire ni líquido)? */
export function isSolidBlock(dimension, location) {
  try {
    const b = dimension.getBlock(location);
    return !!b && !NON_SOLID[b.typeId];
  } catch (e) {
    return false;
  }
}

/**
 * Raycast manual escalonado para encontrar la primera superficie sólida.
 * Devuelve { location, blockType, distance } o null.
 */
export function raycastSurface(dimension, origin, direction, maxDistance, step = 0.5) {
  if (!dimension || !origin || !direction) return null;
  const dir = vecNorm(direction);
  let traveled = 0.4; // ignorar el bloque bajo los pies del jugador
  while (traveled <= maxDistance) {
    const p = {
      x: Math.floor(origin.x + dir.x * traveled),
      y: Math.floor(origin.y + dir.y * traveled),
      z: Math.floor(origin.z + dir.z * traveled),
    };
    try {
      const block = dimension.getBlock(p);
      if (block && !NON_SOLID[block.typeId]) {
        return { location: p, blockType: block.typeId, distance: traveled };
      }
    } catch (e) {
      return null;
    }
    traveled += step;
  }
  return null;
}

/** Bloques de tierra/piedra válidos para Lanzar Roca. */
export const EARTH_BLOCKS = {
  "minecraft:dirt": true,
  "minecraft:grass_block": true,
  "minecraft:coarse_dirt": true,
  "minecraft:stone": true,
  "minecraft:cobblestone": true,
  "minecraft:gravel": true,
  "minecraft:sand": true,
  "minecraft:sandstone": true,
  "minecraft:andesite": true,
  "minecraft:diorite": true,
  "minecraft:granite": true,
  "minecraft:podzol": true,
};

// ---------------------------------------------------------------------------
//  PROYECTILES INTERPOLADOS (ANTI-TUNNELING)
// ---------------------------------------------------------------------------

/** id -> proyectil activo */
const projectiles = new Map();
let nextProjectileId = 1;
let physicsLoopId = undefined;

function startPhysicsLoop() {
  if (physicsLoopId !== undefined) return;
  physicsLoopId = system.runInterval(physicsTick, PHYSICS_INTERVAL);
}

function stopPhysicsLoop() {
  if (physicsLoopId === undefined) return;
  system.clearRun(physicsLoopId);
  physicsLoopId = undefined;
}

/**
 * Lanza un proyectil controlado por script (sin entidades vanilla).
 *
 * @param {object} opt
 *   player      jugador lanzador
 *   origin      Vector3 inicial
 *   direction   Vector3 normalizado
 *   speed       bloques por tick
 *   range       alcance máximo en bloques
 *   damage      daño por impacto
 *   knockback   fuerza horizontal al impactar
 *   radius      radio del proyectil (se suma a HIT_RADIUS)
 *   particle    nombre o lista de partículas de estela
 *   hitParticle partículas al impactar
 *   hitPlayers  permitir golpear jugadores (default false)
 *   maxHits     impactos antes de desaparecer (default 1)
 *   slowness    ticks de lentitud al impactar (opcional)
 *   onHit       (target, point, projectile) => void (opcional)
 *   onEnd       (point, hitSomething) => void (opcional)
 *   returnToOwner  true -> curva y regresa al lanzador (búmeran)
 */
export function launchProjectile(opt) {
  if (!opt || !opt.player || !isValidEntity(opt.player)) return null;
  if (projectiles.size >= MAX_PROJECTILES) return null;

  const id = nextProjectileId++;
  const origin = opt.origin || getAimOrigin(opt.player);
  const dir = vecNorm(opt.direction || getAimDirection(opt.player));

  projectiles.set(id, {
    id,
    ownerId: opt.player.id,
    dimension: opt.player.dimension,
    pos: { x: origin.x, y: origin.y, z: origin.z },
    dir,
    speed: Math.max(0.2, opt.speed || 0.85),
    range: Math.max(2, opt.range || 16),
    traveled: 0,
    radius: opt.radius || 0.35,
    damage: opt.damage || 4,
    knockback: opt.knockback === undefined ? 0.6 : opt.knockback,
    particle: opt.particle || PARTICLES.water,
    hitParticle: opt.hitParticle || PARTICLES.hit,
    hitPlayers: opt.hitPlayers === true,
    maxHits: Math.max(1, opt.maxHits || 1),
    hits: 0,
    slowness: opt.slowness || 0,
    onHit: typeof opt.onHit === "function" ? opt.onHit : null,
    onEnd: typeof opt.onEnd === "function" ? opt.onEnd : null,
    hitIds: new Set(),
    lastTick: system.currentTick,
    emitEvery: opt.emitEvery || 2,
    tickCount: 0,
    returnToOwner: opt.returnToOwner === true,
    returning: false,
    maxTravel: opt.maxTravel || Math.max(4, (opt.range || 16) * 2.4),
  });

  startPhysicsLoop();
  return id;
}

function endProjectile(id, point, hitSomething) {
  const p = projectiles.get(id);
  if (!p) return;
  projectiles.delete(id);
  if (p.onEnd) {
    try {
      p.onEnd(point || p.pos, hitSomething === true);
    } catch (e) {
      console.warn(`[Avatar] Error en onEnd de proyectil: ${e}`);
    }
  }
  if (projectiles.size === 0) stopPhysicsLoop();
}

/**
 * Comprueba colisiones a lo largo del segmento [from, to] (LERP + distancia
 * punto-segmento) usando la hitbox ampliada HIT_RADIUS.
 */
function sweepSegment(p, from, to) {
  const mid = vecLerp(from, to, 0.5);
  const hitDist = HIT_RADIUS + p.radius;
  const candidates = queryEntities(p.dimension, mid, hitDist + 1.5);

  for (let i = 0; i < candidates.length; i++) {
    const e = candidates[i];
    if (!isValidEntity(e) || p.hitIds.has(e.id)) continue;
    if (e.typeId === "minecraft:player" && !p.hitPlayers) continue;

    let center;
    try {
      center = vecAdd(e.location, { x: 0, y: 0.8, z: 0 });
    } catch (e2) {
      continue;
    }
    const closest = closestPointOnSegment(from, to, center);
    if (distanceSq(closest, center) > hitDist * hitDist) continue;

    p.hitIds.add(e.id);
    p.hits++;
    const res = dealDamage(e, p.damage, world.getEntity(p.ownerId));
    pushEntity(e, p.dir, p.knockback, 0.18);
    if (p.slowness > 0) safeEffect(e, "minecraft:slowness", p.slowness, { amplifier: 1 });
    emitParticle(p.dimension, p.hitParticle, closest, 1);
    if (p.onHit) {
      try {
        p.onHit(e, closest, p);
      } catch (e3) {
        console.warn(`[Avatar] Error en onHit de proyectil: ${e3}`);
      }
    }
    if (res.killed) emitParticle(p.dimension, PARTICLES.hit, closest, 1);
    if (p.hits >= p.maxHits) return { hit: true, point: closest };
  }
  return { hit: false, point: null };
}

/** Bucle de físicas: corre cada 2 ticks SOLO si hay proyectiles vivos. */
function physicsTick() {
  const now = system.currentTick;

  for (const [id, p] of projectiles) {
    if (!isValidEntity(world.getEntity(p.ownerId)) || !p.dimension) {
      projectiles.delete(id);
      continue;
    }
    const dt = Math.min(3, Math.max(1, now - p.lastTick));
    p.lastTick = now;
    p.tickCount++;

    // Búmeran: al llegar a la mitad del alcance, gira hacia el jugador
    if (p.returnToOwner) {
      const owner = world.getEntity(p.ownerId);
      if (isValidEntity(owner)) {
        const toOwner = vecSub(vecAdd(owner.location, { x: 0, y: 1.2, z: 0 }), p.pos);
        if (!p.returning && p.traveled >= p.range) p.returning = true;
        if (p.returning) {
          if (vecLen(toOwner) <= 1.6) {
            endProjectile(id, p.pos, false);
            continue;
          }
          p.dir = vecNorm(toOwner);
        }
      } else {
        endProjectile(id, p.pos, false);
        continue;
      }
    }

    const stepLen = p.speed * dt;
    const substeps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(stepLen / 0.45)));
    let terminated = false;

    for (let s = 1; s <= substeps; s++) {
      const t = s / substeps;
      const from = s === 1 ? p.pos : vecLerp(p.pos, vecAdd(p.pos, vecScale(p.dir, stepLen)), (s - 1) / substeps);
      const to = vecLerp(p.pos, vecAdd(p.pos, vecScale(p.dir, stepLen)), t);

      const res = sweepSegment(p, from, to);
      p.pos = to;
      p.traveled += stepLen / substeps;

      if (res.hit) {
        endProjectile(id, res.point, true);
        terminated = true;
        break;
      }
      // Colisión con bloque sólido (solo a partir del primer bloque recorrido)
      if (p.traveled > 1.2 && isSolidBlock(p.dimension, to)) {
        emitParticle(p.dimension, p.hitParticle, to, 1);
        endProjectile(id, to, false);
        terminated = true;
        break;
      }
      if (p.traveled >= p.maxTravel || (!p.returnToOwner && p.traveled >= p.range)) {
        endProjectile(id, to, false);
        terminated = true;
        break;
      }
    }
    if (terminated) continue;

    if (p.tickCount % p.emitEvery === 0) {
      emitParticle(p.dimension, p.particle, p.pos, 1);
    }
  }
  if (projectiles.size === 0) stopPhysicsLoop();
}

/** Cantidad de proyectiles activos (diagnóstico / pruebas). */
export function activeProjectileCount() {
  return projectiles.size;
}

// ---------------------------------------------------------------------------
//  CONDICIÓN DE LUNA LLENA (SANGRE CONTROL)
// ---------------------------------------------------------------------------

/** true solo de noche (13000..23000 ticks) con luna llena (MoonPhase.FullMoon = 0). */
export function isFullMoonNight() {
  try {
    const time = world.getTimeOfDay();
    const phase = world.getMoonPhase();
    return time >= 13000 && time <= 23000 && phase === 0;
  } catch (e) {
    return false;
  }
}

/** true durante el día Bedrock (0..12500 y 23000..24000 ticks). */
export function isDaytime() {
  try {
    const time = world.getTimeOfDay();
    return time < 12500 || time > 23000;
  } catch (e) {
    return true;
  }
}

/** Enciende o apaga una entidad sin lanzar excepciones. */
export function setOnFireSafe(entity, seconds) {
  if (!isValidEntity(entity)) return false;
  try {
    entity.setOnFire(Math.max(0, seconds), false);
    return true;
  } catch (e) {
    return false;
  }
}

/** Apaga llamas de entidades y bloques de fuego en el cono frontal (tope 6). */
export function extinguishFlames(dimension, origin, direction, range) {
  if (!dimension) return 0;
  let cleared = 0;
  const h = horizontalDir(direction);
  const targets = coneTargets(origin, h, range, 0.0, { dimension, limit: 8 });
  for (let i = 0; i < targets.length; i++) {
    if (setOnFireSafe(targets[i].entity, 0)) cleared++;
  }
  const step = 0.75;
  for (let d = 1; d <= Math.min(range, 6) && cleared < 8; d += step) {
    const pos = vecAdd(origin, vecScale(h, d));
    pos.y = Math.floor(origin.y);
    pos.x = Math.floor(pos.x);
    pos.z = Math.floor(pos.z);
    try {
      const b = dimension.getBlock(pos);
      if (b && (b.typeId === "minecraft:fire" || b.typeId === "minecraft:soul_fire")) {
        b.setBlockType("minecraft:air");
        cleared++;
      }
    } catch (e) {
      /* chunk descargado o bloque protegido */
    }
  }
  return cleared;
}

const VANILLA_PROJECTILES = {
  "minecraft:arrow": true,
  "minecraft:spectral_arrow": true,
  "minecraft:trident": true,
  "minecraft:snowball": true,
  "minecraft:egg": true,
  "minecraft:small_fireball": true,
  "minecraft:fireball": true,
  "minecraft:shulker_bullet": true,
};

/**
 * Destruye proyectiles entrantes (tanto del motor script como proyectiles
 * vanilla) dentro de un radio.Usado por Anillo de Fuego y Redirección.
 * Devuelve cuántos proyectiles se eliminaron.
 */
export function clearIncomingProjectiles(dimension, origin, radius, ownerId) {
  if (!dimension || !origin) return 0;
  let destroyed = 0;

  // Proyectiles de nuestro motor (no propios)
  for (const [id, p] of projectiles) {
    if (p.ownerId === ownerId || p.dimension !== dimension) continue;
    if (distanceSq(p.pos, origin) > radius * radius) continue;
    endProjectile(id, p.pos, false);
    destroyed++;
  }

  // Proyectiles vanilla cercanos
  try {
    const entities = queryEntities(dimension, origin, radius + HIT_RADIUS);
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!VANILLA_PROJECTILES[e.typeId]) continue;
      if (distanceSq(vecAdd(e.location, { x: 0, y: 0.5, z: 0 }), origin) > radius * radius) continue;
      try {
        e.remove();
        destroyed++;
      } catch (e2) {
        /* ya desapareció */
      }
    }
  } catch (e) {
    /* consulta no disponible */
  }
  return destroyed;
}
