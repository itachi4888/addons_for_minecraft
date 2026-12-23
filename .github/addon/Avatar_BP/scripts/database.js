/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/database.js
 * ============================================================================
 *  Capa de datos del addon (FASE 1).
 *
 *  Responsabilidades:
 *   1. Catálogo estático: elementos, técnicas (5 por elemento) y pasivas.
 *   2. Persistencia REAL con player.setDynamicProperty / world.setDynamicProperty.
 *   3. Caché en memoria por jugador (evita leer dynamic properties en cada tick).
 *   4. Sistema de Chi (gasto, regeneración, bloqueo, cooldowns).
 *   5. Progresión base (XP / niveles / desbloqueos).
 *   6. Control de "1 Avatar por mundo" (con opción de admin para permitir varios).
 *
 *  JavaScript puro ES2020 -> compatible con QuickJS de Minecraft Bedrock 1.21.50+
 * ============================================================================
 */

import { world, system, ItemStack } from "@minecraft/server";

// ---------------------------------------------------------------------------
//  CONSTANTES GENERALES
// ---------------------------------------------------------------------------

export const SCROLL_ID = "avatar:bending_scroll"; // Ítem catalizador
export const RESET_ID = "avatar:reset_token"; //     Ítem de reinicio
export const MAX_LEVEL = 50; //                      Nivel máximo
export const MAX_SLOTS = 5; //                       Slots táctiles de técnicas
export const TAG_PREFIX = "av_"; //                  Tags: av_water, av_fire...

/** Claves de dynamic properties del JUGADOR */
const K = {
  SETUP: "av:setup",
  ELEMENT: "av:element",
  LEVEL: "av:level",
  XP: "av:xp",
  MAX_CHI: "av:maxChi",
  CHI: "av:chi",
  UNLOCKED: "av:unlocked",
  SLOTS: "av:slots",
  ACTIVE: "av:activeSlot",
  AVATAR_STATE: "av:avatarState",
  AVATAR_CD: "av:avatarCdUntil",
};

/** Claves de dynamic properties del MUNDO */
const W = {
  OWNERS: "av:avatarOwners", //  JSON: [{id, name}]
  MULTI: "av:multiAvatar", //    boolean: permitir varios Avatares
};

// ---------------------------------------------------------------------------
//  CATÁLOGO DE ELEMENTOS
// ---------------------------------------------------------------------------

/**
 * color: código § del HUD  |  tag: texto corto del HUD  |  icon: textura UI
 * base/perLevel: Chi máximo = base + (nivel-1) * perLevel
 * regen/regenPerLevel: Chi por segundo = regen + nivel * regenPerLevel
 */
export const ELEMENTS = {
  water: {
    id: "water",
    name: "Tribu Agua",
    tag: "AGUA",
    color: "§b",
    icon: "textures/items/bucket_water",
    desc: "Fluidez, hielo y control.",
    chi: { base: 100, perLevel: 4, regen: 3.0, regenPerLevel: 0.08 },
  },
  earth: {
    id: "earth",
    name: "Reino Tierra",
    tag: "TIERRA",
    color: "§a",
    icon: "textures/blocks/dirt",
    desc: "Fuerza, defensa y roca.",
    chi: { base: 110, perLevel: 4, regen: 2.6, regenPerLevel: 0.08 },
  },
  fire: {
    id: "fire",
    name: "Nación del Fuego",
    tag: "FUEGO",
    color: "§c",
    icon: "textures/items/fireball",
    desc: "Poder y agresividad.",
    chi: { base: 100, perLevel: 4, regen: 2.8, regenPerLevel: 0.09 },
  },
  air: {
    id: "air",
    name: "Nómadas Aire",
    tag: "AIRE",
    color: "§f",
    icon: "textures/items/feather",
    desc: "Velocidad y libertad.",
    chi: { base: 90, perLevel: 4, regen: 3.4, regenPerLevel: 0.1 },
  },
  none: {
    id: "none",
    name: "No Maestro",
    tag: "NO MAESTRO",
    color: "§7",
    icon: "textures/items/iron_sword",
    desc: "Astucia y bloqueo de Chi.",
    chi: { base: 60, perLevel: 2, regen: 2.2, regenPerLevel: 0.05 },
  },
  avatar: {
    id: "avatar",
    name: "El Avatar",
    tag: "AVATAR",
    color: "§6",
    icon: "textures/items/nether_star",
    desc: "Domina los 4 elementos.",
    chi: { base: 150, perLevel: 6, regen: 3.5, regenPerLevel: 0.12 },
  },
};

/** Orden en que se muestran en el menú de bienvenida */
export const ELEMENT_ORDER = ["water", "earth", "fire", "air", "none", "avatar"];

/** Elementos "puros" que componen el pool del Avatar */
const PURE_ELEMENTS = ["water", "earth", "fire", "air"];

// ---------------------------------------------------------------------------
//  CATÁLOGO DE TÉCNICAS
// ---------------------------------------------------------------------------
/**
 * Campos:
 *  id          identificador único (lo usa registry.js en la Fase 2)
 *  element     elemento propietario
 *  name        nombre mostrado en HUD / menús (corto para pantallas de 6")
 *  desc        descripción corta
 *  unlockLevel nivel necesario
 *  chiCost     Chi al lanzar (en "hold": coste inicial)
 *  cooldown    ticks de enfriamiento (20 ticks = 1 s)
 *  mode        "tap" (un toque) | "hold" (mantener pulsado)
 *  holdMax     (hold) duración máxima en ticks
 *  holdMin     (hold) mínimo de ticks para que se considere válido
 *  chiPerSecond(hold) coste continuo de Chi por segundo
 */
const A = (id, element, name, desc, unlockLevel, chiCost, cooldown, extra = {}) => ({
  id,
  element,
  name,
  desc,
  unlockLevel,
  chiCost,
  cooldown,
  mode: "tap",
  ...extra,
});

export const ABILITIES = {
  // ------------------------------ AGUA ------------------------------------
  water_whip: A("water_whip", "water", "Látigo de Agua", "Rayo de agua: empuja y daña.", 1, 8, 10),
  water_wall: A("water_wall", "water", "Muro de Hielo", "Muro 3x3 que se derrite en 5s.", 3, 20, 60),
  water_spikes: A("water_spikes", "water", "Estacas de Hielo", "Proyectil veloz con lentitud.", 6, 15, 30),
  water_wave: A("water_wave", "water", "Ola Propulsora", "Te impulsa sobre tierra o agua.", 10, 25, 80),
  water_blood: A("water_blood", "water", "Sangre Control", "Solo con luna llena de noche.", 15, 40, 200),

  // ------------------------------ TIERRA ----------------------------------
  earth_throw: A("earth_throw", "earth", "Lanzar Roca", "Levanta y dispara un bloque.", 1, 10, 15),
  earth_pillar: A("earth_pillar", "earth", "Pilar Defensivo", "Columna de piedra elevada.", 3, 15, 40),
  earth_quake: A("earth_quake", "earth", "Onda Sísmica", "Lanza enemigos y revela.", 6, 30, 100),
  earth_armor: A("earth_armor", "earth", "Armadura de Roca", "Resistencia y absorción.", 10, 35, 300),
  earth_metal: A("earth_metal", "earth", "Metal Control", "Atrae o repele metal.", 15, 25, 80),

  // ------------------------------ FUEGO -----------------------------------
  fire_blast: A("fire_blast", "fire", "Ráfaga Ígnea", "Cono de fuego frontal.", 1, 12, 20),
  fire_jet: A("fire_jet", "fire", "Propulsión", "Vuelo corto: mantén pulsado.", 3, 5, 20, {
    mode: "hold",
    holdMax: 160,
    holdMin: 4,
    chiPerSecond: 12,
  }),
  fire_ring: A("fire_ring", "fire", "Anillo de Fuego", "Explosión radial defensiva.", 6, 30, 100),
  fire_lightning: A("fire_lightning", "fire", "Relámpago", "Mantén 2.5s sin moverte.", 10, 50, 200, {
    mode: "hold",
    holdMax: 120,
    holdMin: 50,
    chiPerSecond: 0,
  }),
  fire_redirect: A("fire_redirect", "fire", "Redirección", "Devuelve rayo y fuego.", 15, 20, 100),

  // ------------------------------ AIRE ------------------------------------
  air_gust: A("air_gust", "air", "Ráfaga de Viento", "Empuje masivo en área.", 1, 10, 30),
  air_sphere: A("air_sphere", "air", "Esfera de Aire", "Velocidad x3: mantén pulsado.", 3, 4, 30, {
    mode: "hold",
    holdMax: 400,
    holdMin: 4,
    chiPerSecond: 6,
  }),
  air_jump: A("air_jump", "air", "Salto Aéreo", "Impulso vertical masivo.", 6, 12, 40),
  air_vacuum: A("air_vacuum", "air", "Vacío", "Drena salud: mantén pulsado.", 10, 6, 60, {
    mode: "hold",
    holdMax: 160,
    holdMin: 10,
    chiPerSecond: 10,
  }),
  air_cut: A("air_cut", "air", "Corte de Viento", "Proyectil invisible veloz.", 15, 14, 20),

  // ------------------------------ NO MAESTRO ------------------------------
  none_chiblock: A("none_chiblock", "none", "Bloqueo de Chi", "Tus golpes bloquean Chi 8s.", 1, 5, 100),
  none_boomerang: A("none_boomerang", "none", "Búmeran", "Golpea y regresa a ti.", 3, 5, 40),
  none_acrobat: A("none_acrobat", "none", "Salto Acrobático", "Voltereta larga y ágil.", 5, 6, 40),
  none_smoke: A("none_smoke", "none", "Bomba de Humo", "Nube que te oculta.", 8, 10, 120),
  none_strike: A("none_strike", "none", "Estocada Precisa", "Golpe crítico que ignora parte de la armadura.", 8, 8, 25),
};

// ---------------------------------------------------------------------------
//  CATÁLOGO DE PASIVAS (2 por elemento; se implementan en la Fase 2)
// ---------------------------------------------------------------------------

export const PASSIVES = {
  water_breath: { id: "water_breath", element: "water", name: "Respiración Acuática", unlockLevel: 1 },
  water_swim: { id: "water_swim", element: "water", name: "Nado Veloz", unlockLevel: 5 },
  earth_stable: { id: "earth_stable", element: "earth", name: "Resistencia al Empuje", unlockLevel: 1 },
  earth_cushion: { id: "earth_cushion", element: "earth", name: "Caída Amortiguada", unlockLevel: 5 },
  fire_immune: { id: "fire_immune", element: "fire", name: "Inmunidad al Fuego", unlockLevel: 1 },
  fire_day: { id: "fire_day", element: "fire", name: "Poder Diurno", unlockLevel: 5 },
  air_nofall: { id: "air_nofall", element: "air", name: "Sin Daño de Caída", unlockLevel: 1 },
  air_speed: { id: "air_speed", element: "air", name: "Velocidad Permanente", unlockLevel: 5 },
  none_regen: { id: "none_regen", element: "none", name: "Espíritu Indomable", unlockLevel: 1 },
  none_stability: { id: "none_stability", element: "none", name: "Postura Firme", unlockLevel: 5 },
};

/** Devuelve las técnicas disponibles para un elemento (el Avatar tiene las 20). */
export function getPool(element) {
  const list = Object.values(ABILITIES);
  if (element === "avatar") return list.filter((a) => PURE_ELEMENTS.includes(a.element));
  return list.filter((a) => a.element === element);
}

/** Devuelve las pasivas de un elemento (el Avatar tiene las 8 de los 4 elementos). */
export function getPassivePool(element) {
  const list = Object.values(PASSIVES);
  if (element === "avatar") return list.filter((p) => p.element !== "none");
  return list.filter((p) => p.element === element);
}

// ---------------------------------------------------------------------------
//  UTILIDADES
// ---------------------------------------------------------------------------

/** Comprueba que una entidad sigue siendo válida (compatible con propiedad o método). */
export function isValidEntity(entity) {
  try {
    if (!entity) return false;
    const v = entity.isValid;
    return typeof v === "function" ? entity.isValid() : v !== false;
  } catch (e) {
    return false;
  }
}

/** Admin = OP o jugador con el tag "avatar_admin". */
export function isAdmin(player) {
  try {
    if (player.hasTag("avatar_admin")) return true;
    return typeof player.isOp === "function" ? player.isOp() : false;
  } catch (e) {
    return false;
  }
}

function readJson(player, key, fallback) {
  try {
    const raw = player.getDynamicProperty(key);
    if (typeof raw !== "string") return fallback;
    const parsed = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (e) {
    return fallback;
  }
}

function readNumber(player, key, fallback) {
  const v = player.getDynamicProperty(key);
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

// ---------------------------------------------------------------------------
//  FÓRMULAS DE PROGRESIÓN
// ---------------------------------------------------------------------------

/** XP necesaria para pasar del nivel `level` al siguiente. */
export function xpToNext(level) {
  return 80 + level * 45;
}

/** Chi máximo según elemento y nivel. */
export function computeMaxChi(element, level) {
  const c = (ELEMENTS[element] || ELEMENTS.none).chi;
  return c.base + (level - 1) * c.perLevel;
}

/** Chi regenerado por segundo (incluye multiplicadores de equipo / Estado Avatar). */
export function getRegenPerSecond(data) {
  const c = (ELEMENTS[data.element] || ELEMENTS.none).chi;
  let r = c.regen + data.level * c.regenPerLevel;
  // Pasiva none_regen: +35% de regeneración base para No Maestros
  if (data.element === "none" && data.level >= PASSIVES.none_regen.unlockLevel) r *= 1.35;
  r *= data.rt.regenMult || 1; //     Fase 4: trajes de las naciones
  if (data.avatarState) r *= 2; //    Fase 3: Estado Avatar
  return r;
}

// ---------------------------------------------------------------------------
//  CACHÉ + PERSISTENCIA DEL JUGADOR
// ---------------------------------------------------------------------------

/** Mapa playerId -> datos en memoria */
const cache = new Map();

function createDefaultData() {
  return {
    setup: false,
    element: "none",
    level: 1,
    xp: 0,
    maxChi: 60,
    chi: 60,
    unlocked: [],
    slots: [],
    active: 0,
    avatarState: false,
    avatarCdUntil: 0,
    /** Datos de runtime: NO se guardan en disco */
    rt: {
      cooldowns: {},
      chiBlockedUntil: 0,
      lastSpendTick: 0,
      regenPaused: false,
      regenMult: 1,
    },
  };
}

/** Lee todas las propiedades guardadas del jugador y las sanea. */
function loadFromProperties(player) {
  const d = createDefaultData();
  d.setup = player.getDynamicProperty(K.SETUP) === true;
  if (!d.setup) return d;

  const el = player.getDynamicProperty(K.ELEMENT);
  d.element = typeof el === "string" && ELEMENTS[el] ? el : "none";
  d.level = Math.min(MAX_LEVEL, Math.max(1, Math.floor(readNumber(player, K.LEVEL, 1))));
  d.xp = Math.max(0, Math.floor(readNumber(player, K.XP, 0)));
  d.maxChi = readNumber(player, K.MAX_CHI, computeMaxChi(d.element, d.level));
  d.chi = Math.min(d.maxChi, Math.max(0, readNumber(player, K.CHI, d.maxChi)));
  d.active = Math.max(0, Math.floor(readNumber(player, K.ACTIVE, 0)));
  d.avatarState = false; // El Estado Avatar nunca sobrevive a una reconexión
  d.avatarCdUntil = readNumber(player, K.AVATAR_CD, 0);

  const pool = getPool(d.element).map((a) => a.id);
  const unlocked = readJson(player, K.UNLOCKED, []);
  d.unlocked = Array.isArray(unlocked) ? unlocked.filter((id) => pool.includes(id)) : [];
  const slots = readJson(player, K.SLOTS, []);
  d.slots = Array.isArray(slots)
    ? slots.filter((id, i) => d.unlocked.includes(id) && slots.indexOf(id) === i).slice(0, MAX_SLOTS)
    : [];

  syncUnlocks(d); // por si se añadieron técnicas nuevas en una actualización
  if (d.active >= d.slots.length) d.active = 0;
  return d;
}

/** Obtiene los datos del jugador (caché o disco). */
export function getData(player) {
  let d = cache.get(player.id);
  if (!d) {
    d = loadFromProperties(player);
    cache.set(player.id, d);
  }
  return d;
}

/** Guarda INMEDIATAMENTE los datos del jugador en sus dynamic properties. */
export function saveData(player) {
  const d = cache.get(player.id);
  if (!d || !isValidEntity(player)) return;
  try {
    player.setDynamicProperty(K.SETUP, d.setup);
    if (!d.setup) return;
    player.setDynamicProperty(K.ELEMENT, d.element);
    player.setDynamicProperty(K.LEVEL, d.level);
    player.setDynamicProperty(K.XP, d.xp);
    player.setDynamicProperty(K.MAX_CHI, d.maxChi);
    player.setDynamicProperty(K.CHI, Math.floor(d.chi));
    player.setDynamicProperty(K.UNLOCKED, JSON.stringify(d.unlocked));
    player.setDynamicProperty(K.SLOTS, JSON.stringify(d.slots));
    player.setDynamicProperty(K.ACTIVE, d.active);
    player.setDynamicProperty(K.AVATAR_STATE, d.avatarState);
    player.setDynamicProperty(K.AVATAR_CD, d.avatarCdUntil);
  } catch (e) {
    console.warn(`[Avatar] Error guardando datos de ${player.name}: ${e}`);
  }
}

/** Guarda a todos los jugadores conectados (se llama cada 5 s desde main.js). */
export function flushAll() {
  for (const p of world.getAllPlayers()) {
    const d = cache.get(p.id);
    if (d && d.setup) saveData(p);
  }
}

/**
 * Libera la caché de un jugador que ya se desconectó.
 * (Los datos ya están en disco gracias a flushAll() cada 5 s y a los
 *  guardados inmediatos en cambios importantes: nivel, slots, elemento.)
 */
export function dropCache(playerId) {
  cache.delete(playerId);
}

// ---------------------------------------------------------------------------
//  TÉCNICAS: DESBLOQUEO, SLOTS Y ROTACIÓN
// ---------------------------------------------------------------------------

/**
 * Desbloquea toda técnica cuyo nivel requerido ya se cumple y auto-equipa
 * en slots libres. Devuelve el array de técnicas recién desbloqueadas.
 */
export function syncUnlocks(data) {
  const added = [];
  let pool = getPool(data.element);

  // El Avatar reparte sus slots automáticos entre los 4 elementos para poder
  // rotar y usar Agua, Tierra, Fuego y Aire desde el nivel 1.
  if (data.element === "avatar") {
    const byElement = { water: [], earth: [], fire: [], air: [] };
    for (const ab of pool) byElement[ab.element].push(ab);
    const mixed = [];
    for (let i = 0; i < 5; i++) {
      for (const el of PURE_ELEMENTS) {
        if (byElement[el][i]) mixed.push(byElement[el][i]);
      }
    }
    pool = mixed;
  }

  for (const ab of pool) {
    if (ab.unlockLevel <= data.level && !data.unlocked.includes(ab.id)) {
      data.unlocked.push(ab.id);
      added.push(ab);
      if (data.slots.length < MAX_SLOTS) data.slots.push(ab.id);
    }
  }
  return added;
}

/** Técnica activa (la del slot seleccionado) o null. */
export function getActiveAbility(player) {
  const d = getData(player);
  if (!d.setup || d.slots.length === 0) return null;
  return ABILITIES[d.slots[d.active % d.slots.length]] || null;
}

/** Rota al siguiente slot de técnica y devuelve la nueva técnica activa. */
export function rotateSlot(player) {
  const d = getData(player);
  if (d.slots.length === 0) return null;
  d.active = (d.active + 1) % d.slots.length;
  return ABILITIES[d.slots[d.active]] || null;
}

/** Reemplaza los slots equipados (valida que estén desbloqueadas, sin repetidos). */
export function setSlots(player, ids) {
  const d = getData(player);
  const clean = [];
  for (const id of ids) {
    if (d.unlocked.includes(id) && !clean.includes(id) && clean.length < MAX_SLOTS) clean.push(id);
  }
  if (clean.length === 0) return false;
  d.slots = clean;
  if (d.active >= clean.length) d.active = 0;
  saveData(player);
  return true;
}

/** ¿Tiene el jugador esta pasiva activa? (nivel suficiente y elemento compatible) */
export function hasPassive(player, passiveId) {
  const d = getData(player);
  const p = PASSIVES[passiveId];
  if (!d.setup || !p) return false;
  // El Avatar hereda las 8 pasivas de los 4 elementos, no las de No Maestro.
  const ok = d.element === "avatar" ? p.element !== "none" : d.element === p.element;
  return ok && d.level >= p.unlockLevel;
}

// ---------------------------------------------------------------------------
//  SISTEMA DE CHI
// ---------------------------------------------------------------------------

/** Los No Maestros no pueden ser bloqueados (no dependen del Chi elemental). */
export function isChiBlocked(player) {
  const d = getData(player);
  if (d.element === "none") return false;
  return system.currentTick < d.rt.chiBlockedUntil;
}

/** Segundos restantes de bloqueo de Chi (0 si no está bloqueado). */
export function chiBlockSecondsLeft(player) {
  const d = getData(player);
  const left = d.rt.chiBlockedUntil - system.currentTick;
  return left > 0 ? Math.ceil(left / 20) : 0;
}

/** Bloquea el Chi del jugador durante `ticks` (Bloqueo de Chi del No Maestro). */
export function blockChi(player, ticks) {
  const d = getData(player);
  if (!d.setup || d.element === "none") return false;
  d.rt.chiBlockedUntil = Math.max(d.rt.chiBlockedUntil, system.currentTick + ticks);
  return true;
}

/** Gasta Chi. Devuelve false (sin gastar nada) si no alcanza. */
export function spendChi(player, amount) {
  const d = getData(player);
  if (amount <= 0) return true;
  if (d.chi < amount) return false;
  d.chi -= amount;
  d.rt.lastSpendTick = system.currentTick;
  return true;
}

/** Añade Chi (sin pasar del máximo). */
export function addChi(player, amount) {
  const d = getData(player);
  d.chi = Math.min(d.maxChi, d.chi + amount);
}

/** Regenera Chi para `ticks` ticks transcurridos (llamado cada 5 ticks). */
export function regenChi(player, ticks) {
  const d = getData(player);
  if (!d.setup || d.rt.regenPaused) return;
  if (d.chi >= d.maxChi) return;
  if (isChiBlocked(player)) return;
  d.chi = Math.min(d.maxChi, d.chi + (getRegenPerSecond(d) * ticks) / 20);
}

/** Pausa / reanuda la regeneración (mientras se canaliza una técnica hold). */
export function setRegenPaused(player, paused) {
  getData(player).rt.regenPaused = paused;
}

// ---------------------------------------------------------------------------
//  COOLDOWNS
// ---------------------------------------------------------------------------

export function setCooldown(player, abilityId, ticks) {
  getData(player).rt.cooldowns[abilityId] = system.currentTick + ticks;
}

/** Ticks restantes de cooldown (0 = lista). */
export function getCooldownLeft(player, abilityId) {
  const until = getData(player).rt.cooldowns[abilityId] || 0;
  return Math.max(0, until - system.currentTick);
}

// ---------------------------------------------------------------------------
//  XP Y NIVELES
// ---------------------------------------------------------------------------

/**
 * Añade XP, sube de nivel si corresponde, aumenta Chi máximo y desbloquea
 * técnicas. Devuelve { leveled, level, newAbilities } o null.
 */
export function addXp(player, amount) {
  const d = getData(player);
  if (!d.setup || amount <= 0) return null;
  if (d.level >= MAX_LEVEL) return { leveled: 0, level: d.level, newAbilities: [] };

  d.xp += Math.floor(amount);
  let leveled = 0;
  while (d.level < MAX_LEVEL && d.xp >= xpToNext(d.level)) {
    d.xp -= xpToNext(d.level);
    d.level += 1;
    leveled += 1;
  }
  if (d.level >= MAX_LEVEL) d.xp = 0;

  let newAbilities = [];
  if (leveled > 0) {
    d.maxChi = computeMaxChi(d.element, d.level);
    d.chi = d.maxChi; // Recompensa: Chi completo al subir de nivel
    newAbilities = syncUnlocks(d);
    saveData(player);
  }
  return { leveled, level: d.level, newAbilities };
}

/** Fija el nivel directamente (comando de admin / pruebas). */
export function setLevel(player, level) {
  const d = getData(player);
  if (!d.setup) return null;
  d.level = Math.min(MAX_LEVEL, Math.max(1, Math.floor(level)));
  d.xp = 0;
  d.maxChi = computeMaxChi(d.element, d.level);
  d.chi = d.maxChi;
  const added = syncUnlocks(d);
  saveData(player);
  return added;
}

// ---------------------------------------------------------------------------
//  AVATAR ÚNICO POR MUNDO
// ---------------------------------------------------------------------------

function readOwners() {
  try {
    const raw = world.getDynamicProperty(W.OWNERS);
    const arr = typeof raw === "string" ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function writeOwners(list) {
  world.setDynamicProperty(W.OWNERS, JSON.stringify(list));
}

/** ¿Se permiten varios Avatares? (configurable por admin) */
export function isMultiAvatarAllowed() {
  return world.getDynamicProperty(W.MULTI) === true;
}

export function setMultiAvatarAllowed(value) {
  world.setDynamicProperty(W.MULTI, value === true);
}

/** Lista actual de Avatares registrados en el mundo. */
export function getAvatarOwners() {
  return readOwners();
}

/** Devuelve el nombre del Avatar que bloquea la plaza para `player`, o null si está libre. */
export function getBlockingAvatarName(player) {
  if (isMultiAvatarAllowed()) return null;
  const owners = readOwners();
  const other = owners.find((o) => o.id !== player.id);
  return other ? other.name : null;
}

/** Intenta reclamar el rol de Avatar. */
function claimAvatar(player) {
  const blocker = getBlockingAvatarName(player);
  if (blocker) return { ok: false, reason: `§c${blocker} §fya es el Avatar de este mundo.` };
  const owners = readOwners().filter((o) => o.id !== player.id);
  owners.push({ id: player.id, name: player.name });
  writeOwners(owners);
  return { ok: true };
}

/** Libera la plaza de Avatar de un jugador (por id). */
export function releaseAvatar(playerId) {
  writeOwners(readOwners().filter((o) => o.id !== playerId));
}

/** Libera TODAS las plazas de Avatar (acción de admin). */
export function clearAllAvatars() {
  writeOwners([]);
}

// ---------------------------------------------------------------------------
//  CREAR / REINICIAR PERSONAJE
// ---------------------------------------------------------------------------

function clearElementTags(player) {
  try {
    for (const t of player.getTags()) {
      if (t.startsWith(TAG_PREFIX)) player.removeTag(t);
    }
  } catch (e) {
    /* jugador no válido: ignorar */
  }
}

/**
 * Configura al jugador con el elemento elegido (nivel 1).
 * Devuelve { ok, reason? }. Valida la regla de 1 Avatar por mundo.
 */
export function setupPlayer(player, elementId) {
  if (!ELEMENTS[elementId]) return { ok: false, reason: "§cElemento inválido." };

  if (elementId === "avatar") {
    const claim = claimAvatar(player);
    if (!claim.ok) return claim;
  } else {
    releaseAvatar(player.id); // si antes era Avatar, libera la plaza
  }

  const d = createDefaultData();
  d.setup = true;
  d.element = elementId;
  d.level = 1;
  d.xp = 0;
  d.maxChi = computeMaxChi(elementId, 1);
  d.chi = d.maxChi;
  syncUnlocks(d);
  cache.set(player.id, d);

  clearElementTags(player);
  player.addTag(TAG_PREFIX + elementId);
  saveData(player);
  return { ok: true };
}

/** Borra por completo el progreso del jugador (vuelve a "sin elegir"). */
export function resetPlayer(player) {
  releaseAvatar(player.id);
  clearElementTags(player);
  for (const key of Object.values(K)) {
    try {
      player.setDynamicProperty(key, undefined);
    } catch (e) {
      /* propiedad inexistente */
    }
  }
  cache.set(player.id, createDefaultData());
}

// ---------------------------------------------------------------------------
//  ÍTEM CATALIZADOR
// ---------------------------------------------------------------------------

/** ¿Lleva el jugador el Pergamino en la mano seleccionada? */
export function isHoldingScroll(player) {
  try {
    const inv = player.getComponent("minecraft:inventory");
    const item = inv && inv.container ? inv.container.getItem(player.selectedSlotIndex) : undefined;
    return !!item && item.typeId === SCROLL_ID;
  } catch (e) {
    return false;
  }
}

/** Se asegura de que el jugador tenga el Pergamino (preferiblemente en el slot 1). */
export function ensureScroll(player) {
  try {
    const inv = player.getComponent("minecraft:inventory");
    if (!inv || !inv.container) return;
    const c = inv.container;
    for (let i = 0; i < c.size; i++) {
      const it = c.getItem(i);
      if (it && it.typeId === SCROLL_ID) return; // ya lo tiene
    }
    const scroll = new ItemStack(SCROLL_ID, 1);
    if (!c.getItem(0)) {
      c.setItem(0, scroll); // slot 1 de la hotbar
    } else {
      const leftover = c.addItem(scroll);
      if (leftover) player.dimension.spawnItem(leftover, player.location);
    }
  } catch (e) {
    console.warn(`[Avatar] No se pudo entregar el Pergamino: ${e}`);
  }
}
