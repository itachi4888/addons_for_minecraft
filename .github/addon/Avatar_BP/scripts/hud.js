/**
 * ============================================================================
 *  AVATAR: FOUR ELEMENTS PE  -  scripts/hud.js
 * ============================================================================
 *  HUD táctil en tiempo real (ActionBar sobre la barra de experiencia).
 *
 *  Formato base (cabe en pantallas de 6"):
 *    §b[AGUA] §fNv.5 §7| §eLátigo de Agua §7| §bChi: 85/100
 *
 *  Optimización móvil:
 *   - El HUD se refresca cada 5 ticks (lo llama main.js) y SOLO reenvía el
 *     texto si cambió o si pasaron 40 ticks (el ActionBar dura ~3 s).
 *   - Los mensajes temporales (flash) tienen prioridad sobre el HUD.
 * ============================================================================
 */

import { system } from "@minecraft/server";
import {
  ELEMENTS,
  getData,
  getActiveAbility,
  isChiBlocked,
  chiBlockSecondsLeft,
  getCooldownLeft,
  isValidEntity,
  addXp,
} from "./database.js";

/** playerId -> tick hasta el cual un mensaje temporal tiene prioridad */
const flashUntil = new Map();
/** playerId -> { text, tick } último HUD enviado */
const lastHud = new Map();

/** Reproduce un sonido solo para ese jugador (nunca lanza excepciones). */
export function sound(player, soundId, pitch = 1, volume = 1) {
  try {
    player.playSound(soundId, { pitch, volume });
  } catch (e) {
    /* sonido inexistente o jugador no válido */
  }
}

/** Muestra un mensaje temporal en el ActionBar (tiene prioridad sobre el HUD). */
export function flash(player, text, ticks = 40) {
  try {
    player.onScreenDisplay.setActionBar(text);
    flashUntil.set(player.id, system.currentTick + ticks);
    lastHud.delete(player.id);
  } catch (e) {
    /* jugador no válido */
  }
}

/** Construye la línea del HUD para un jugador (o null si aún no eligió elemento). */
export function buildHudText(player) {
  const d = getData(player);
  if (!d.setup) return null;
  const el = ELEMENTS[d.element] || ELEMENTS.none;

  // Prefijo: elemento + nivel
  const tag = d.avatarState ? "§6§l[ESTADO AVATAR]§r" : `${el.color}[${el.tag}]`;
  let text = `${tag} §fNv.${d.level} §7| `;

  // Técnica activa (+ cooldown si no está lista)
  const ab = getActiveAbility(player);
  if (ab) {
    text += `§e${ab.name}`;
    const cd = getCooldownLeft(player, ab.id);
    if (cd > 0) text += ` §8${Math.ceil(cd / 20)}s`;
  } else {
    text += "§8Sin técnica";
  }

  // Chi (o aviso de bloqueo)
  text += " §7| ";
  if (isChiBlocked(player)) {
    text += `§cChi BLOQUEADO ${chiBlockSecondsLeft(player)}s`;
  } else {
    const low = d.chi < d.maxChi * 0.2;
    text += `${low ? "§c" : "§b"}Chi: ${Math.floor(d.chi)}/${d.maxChi}`;
  }
  return text;
}

/** Actualiza el ActionBar del jugador respetando prioridad y anti-spam. */
export function updateHud(player, force = false) {
  if (!isValidEntity(player)) return;
  const now = system.currentTick;
  if ((flashUntil.get(player.id) || 0) > now) return;

  const text = buildHudText(player);
  if (!text) return;

  const last = lastHud.get(player.id);
  if (!force && last && last.text === text && now - last.tick < 40) return;

  try {
    player.onScreenDisplay.setActionBar(text);
    lastHud.set(player.id, { text, tick: now });
  } catch (e) {
    /* jugador no válido */
  }
}

/** Limpia el estado del HUD de un jugador que se desconecta. */
export function clearHudState(playerId) {
  flashUntil.delete(playerId);
  lastHud.delete(playerId);
}

/**
 * Entrega XP (impacto exitoso, bajas...) y muestra el aviso de subida de nivel.
 * Las técnicas de la Fase 2 deben llamar a esta función.
 */
export function grantXp(player, amount) {
  const res = addXp(player, amount);
  if (!res || res.leveled <= 0) return res;

  sound(player, "random.levelup", 1, 1);
  try {
    const names = res.newAbilities.map((a) => a.name).join(", ");
    player.onScreenDisplay.setTitle(`§6¡NIVEL ${res.level}!`, {
      subtitle: names ? `§eNueva técnica: ${names}` : "§bTu Chi máximo aumentó",
      fadeInDuration: 5,
      stayDuration: 60,
      fadeOutDuration: 15,
    });
  } catch (e) {
    /* jugador no válido */
  }
  lastHud.delete(player.id);
  return res;
}
