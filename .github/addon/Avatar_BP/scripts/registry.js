/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/registry.js
 * ============================================================================
 *  Registro de manejadores de técnicas (punto de enganche de la FASE 2).
 *
 *  main.js decide CUÁNDO se lanza una técnica (toque, mantener, soltar,
 *  coste de Chi, cooldown...). Cada técnica registra aquí QUÉ hace:
 *
 *    registerAbility("water_whip", {
 *      canUse(ctx)        -> string | null   (motivo de rechazo opcional)
 *      cast(ctx)          -> técnicas "tap": se ejecuta al tocar
 *      onHoldStart(ctx)   -> técnicas "hold": al empezar a mantener
 *      onHold(ctx)        -> técnicas "hold": cada 2 ticks mientras se mantiene
 *      onHoldRelease(ctx) -> técnicas "hold": al soltar (ctx.heldTicks, ctx.valid)
 *    });
 *
 *  El contexto (ctx) que recibe cada callback:
 *    ctx.player      Player que lanza la técnica
 *    ctx.ability     definición del catálogo (ABILITIES[id])
 *    ctx.data        datos RPG del jugador (nivel, chi...)
 *    ctx.variant     "normal" | "ground" | "air"
 *                    (ground = mirar abajo + agacharse, air = mirar arriba + saltar)
 *    ctx.heldTicks   ticks mantenidos (solo técnicas hold)
 *    ctx.valid       true si se cumplió holdMin al soltar (solo onHoldRelease)
 * ============================================================================
 */

/** Mapa abilityId -> manejador */
const handlers = new Map();

/** Registra (o reemplaza) el manejador de una técnica. */
export function registerAbility(abilityId, handler) {
  handlers.set(abilityId, handler);
}

/** Devuelve el manejador de una técnica o undefined si aún no existe. */
export function getHandler(abilityId) {
  return handlers.get(abilityId);
}

/** ¿Hay un manejador registrado? */
export function hasHandler(abilityId) {
  return handlers.has(abilityId);
}

/** Cantidad de técnicas implementadas (útil para depurar). */
export function handlerCount() {
  return handlers.size;
}
