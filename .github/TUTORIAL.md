# Tutorial — Avatar: Four Elements PE (.mcaddon)

Guía rápida para instalar y jugar el addon en **Minecraft Bedrock (celular / Windows)**.
Requiere **Minecraft Bedrock 1.21.50 o superior** con **scripts / Beta APIs** activados.

---

## 1. Descarga UN solo .mcaddon

En esta página de Release verás dos archivos adjuntos. **Elige uno** (no hace falta descomprimirlo):

| Archivo | Qué es |
| --- | --- |
| `Avatar_Four_Elements_PE.mcaddon` | **Versión más completa** (recomendada para probar): Fase 2 completa (25 técnicas y 10 pasivas con físicas y partículas), HUD, menú de Maestría, variantes de suelo/aire, 3 idiomas, comandos de prueba. |
| `Avatar-Four-Elements-PE-Phase-1.mcaddon` | **Fase 1**, más sencilla: un Avatar por mundo por defecto y selector de técnicas. |

Cada `.mcaddon` ya trae dentro el **Behavior Pack (BP)** y el **Resource Pack (RP)** enlazados. No instales los dos a la vez en el mismo mundo: son dos versiones del mismo addon.

---

## 2. Abrir el archivo con Minecraft

**Android**
1. Descarga el `.mcaddon` (Chrome / navegador).
2. Ábrelo desde **Descargas** tocando el archivo → **Abrir con → Minecraft**.
3. Si no sale la opción, ábrelo desde la app **Archivos** → **Compartir → Minecraft**.
4. Minecraft mostrará *"Paquete importado correctamente"* (importa BP y RP juntos).

**iPhone / iPad (iOS)**
1. Guarda el `.mcaddon` en la app **Archivos** (en *Descargas* o *iCloud Drive*).
2. Mantén pulsado el archivo → **Compartir** → **Minecraft**.
3. Confirma la importación.

**Windows**
1. Descarga el `.mcaddon` y haz **doble clic**: se abre Minecraft y lo importa automáticamente.

> En consolas (Xbox / PlayStation / Switch) no se puede abrir un `.mcaddon` directamente desde el dispositivo; se importa desde la versión de Windows o mediante un mundo de Realms.

---

## 3. Activar los packs en el mundo (⚠️ paso que más se salta)

**Importar no es activar.** Después de importar:

1. En Minecraft ve a **Jugar** → toca el **lápiz** de tu mundo (o crea uno nuevo).
2. En el menú de la izquierda abre **Paquetes de comportamiento** → **Mis paquetes** → activa:
   - `§6Avatar: Four Elements PE [BP]` (versión completa) **o** `Avatar: Four Elements PE - Behavior` (Fase 1).
3. Abre **Paquetes de recursos** → **Mis paquetes** → activa el pack de recursos correspondiente:
   - `§6Avatar: Four Elements PE [RP]` **o** `Avatar: Four Elements PE - Resources`.
   - Si tienes otros resource packs, deja el de Avatar al final de la lista.
4. En **Ajustes del mundo → Juego**, activa **Activar scripts** / **Beta APIs** (dentro de *Experimentales* si no aparece en Juego). Sin esto el addon no arranca.
5. Toca **Guardar** y entra al mundo.

---

## 4. Primeros pasos dentro del juego

1. Al entrar por primera vez se abre automáticamente el **menú de bienvenida**: elige tu elemento (**Agua, Tierra, Fuego, Aire, No Maestro o Avatar**).
2. Recibirás el **Pergamino de Control** en el **slot 1 de la barra rápida** (hotbar). Tenlo seleccionado para jugar.
3. Arriba de la barra de experiencia verás el **HUD**: elemento, nivel y **Chi**. El Chi se regenera solo con el tiempo.
4. También recibes un objeto de reinicio (**Orbe de Reinicio** / **Pergamino de Reinicio**) para volver a abrir el menú de elemento sin borrar tu progreso.

> Si no aparece el menú al entrar: agáchate, mira hacia arriba y toca el Pergamino de Control; o usa el objeto de reinicio; o ejecuta `/scriptevent avatar:menu`.

---

## 5. Controles táctiles (Pergamino de Control en la mano)

### Versión `Avatar_Four_Elements_PE.mcaddon` (completa)

| Gesto | Acción |
| --- | --- |
| **Tocar** el pergamino | Lanza / prepara la técnica activa |
| **Mantener pulsado** | Técnicas de mantenimiento (canalizadas) |
| **Agacharse + tocar** | Rota a la siguiente técnica |
| **Agacharse + mirar ABAJO + tocar** | Variante de suelo (defensa / escudo) |
| **Mirar ARRIBA + saltar + tocar** | Variante aérea (movilidad) |
| **Agacharse + mirar ARRIBA + tocar** | Abre el **Menú de Maestría** (equipar técnicas, ver técnicas, reiniciar camino, opciones de admin) |
| **Usar el Orbe de Reinicio** | Vuelve al menú para cambiar de elemento |

### Versión `Avatar-Four-Elements-PE-Phase-1.mcaddon` (Fase 1)

| Gesto | Acción |
| --- | --- |
| **Tocar** el pergamino | Prepara / usa la técnica seleccionada |
| **Agacharse + tocar** | Rota a la siguiente técnica |
| **Agacharse + mirar ARRIBA + tocar** | Abre el selector de técnicas |
| **Usar el Pergamino de Reinicio** | Vuelve al menú de elección de elemento |

> **Fase 3 completa ya activa en `Avatar_Four_Elements_PE.mcaddon`**:
> - **Estado Avatar** (`scripts/avatar_state.js`): activación **automática** si el Avatar queda a `<= 3 HP` (1.5 corazones, cooldown de 10 min) o **manual** desde el nivel 10+ (agacharse + mirar totalmente abajo + saltar, o botón en el Menú de Maestría). Dura **45 s**: vuelo controlado hacia la mirada, daño **x2.5**, Chi **0**, cooldowns a la mitad y aura elemental orbital. Prueba rápida: `/scriptevent avatar:avatarstate`.
> - **6 partículas personalizadas** (`avatar:water_whip`, `fire_blast`, `air_swirl`, `earth_rock`, `lightning_bolt`, `state_aura`).
> - **Modelos 3D y entidades**: **Bisonte Volador (Appa)** (`avatar:sky_bison`, domesticable con heno/manzanas, montura para 3 jugadores), **Lémur Alado (Momo)** (`avatar:winged_lemur`, domesticable y volador) y **Planeador de los Nómadas Aire** (`avatar:air_glider`, impulsa hacia arriba al tocar en el aire consumiendo Chi).
> - **Fase 2 completa incluida**: 25 técnicas activas y 10 pasivas sobre el motor de físicas vectoriales.

---

## 6. Comandos útiles (con trucos activados)

En la **versión completa**, escribiendo en el chat:

| Comando | Efecto |
| --- | --- |
| `/scriptevent avatar:menu` | Abre el menú de Maestría (o bienvenida) |
| `/scriptevent avatar:scroll` | Te entrega el Pergamino de Control |
| `/scriptevent avatar:reset` | Borra tu progreso y vuelve a la elección |
| `/scriptevent avatar:xp 500` | Te da 500 XP |
| `/scriptevent avatar:level 10` | Fija tu nivel en 10 |
| `/scriptevent avatar:chi` | Rellena todo tu Chi |

En la **versión Fase 1** (para el operador del mundo):

```text
/tag <jugador> add avatar_admin
/scriptevent avatar:config allow_multiple_avatars true
/scriptevent avatar:config clear_avatar
```

`allow_multiple_avatars true` permite más de un Avatar en el mundo (por defecto solo hay uno); `false` vuelve al modo de un solo Avatar; `clear_avatar` libera el cupo.

---

## 7. No funciona — soluciones rápidas

- **No aparece ningún menú ni HUD**: casi siempre faltó activar los packs **o** los scripts/Beta APIs en los ajustes del mundo (paso 3). Sal del mundo, activa todo y vuelve a entrar.
- **El pergamino no hace nada**: selecciónalo en la hotbar y cierra el chat antes de tocarlo.
- **No puedo abrir el `.mcaddon`**: vuelve a descargarlo y ábrelo desde *Archivos / Descargas* con **Compartir → Minecraft**; no lo renombres ni lo descomprimas.
- **Dos packs con el mismo nombre**: asegúrate de haber importado solo **una** versión y de activar su BP y su RP.
- **"Ya hay un Avatar en este mundo"**: es el modo por defecto de la Fase 1; usa `/scriptevent avatar:config allow_multiple_avatars true` o libera el cupo con `clear_avatar`.

---

Esta guía se publica automáticamente en las notas del Release cada vez que corre la acción **"Publicar addons .mcaddon"**.
