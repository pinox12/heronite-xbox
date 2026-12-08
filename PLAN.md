# PLAN: extensión "Microsoft / Xbox" para Heronite

Objetivo: una extensión de Heronite (https://github.com/RafaelGoulartB/Heronite/blob/main/docs/extension/extensions.md) que actúe como **tienda** (como Epic o GOG): iniciar sesión con la cuenta Microsoft, sincronizar la biblioteca (Minecraft, Minecraft Dungeons y juegos de Microsoft/Xbox) con `store.sync`, y en lo posible instalar/lanzar desde Heronite.

Estado de este documento: investigación basada en `docs/extension/extensions.md` https://github.com/RafaelGoulartB/Heronite/blob/main/docs/extension/extensions.md de Heronite, el wiki del proyecto, la documentación de Xbox y varios clientes de terceros. Todo lo marcado **[VERIFICAR]** no está confirmado y se resuelve en la Fase 0.

---

## 1. Hallazgos que condicionan el diseño

### 1.1 Plataforma: Linux primero, Windows también

- Heronite es un launcher nativo en Rust. El FAQ del wiki dice que corre en **Linux (x86_64) y Windows 10/11**.
- Heronite ya trae Steam, Epic, GOG, Amazon y (vía Wine) Battle.net, EA app, Ubisoft Connect y Rockstar. **No trae Xbox/Microsoft Store.**
- Consecuencia: en **Linux no existe la app de Xbox ni la Microsoft Store**. Una tienda Xbox en Linux sirve sobre todo para **listar la biblioteca**, **lanzar Minecraft Java** y **enlazar con la versión de Steam** de cada juego. En Windows se puede aspirar a más.

### 1.2 Estado de los juegos objetivo en Linux

| Juego | Situación |
|---|---|
| Minecraft Java | Funciona nativo (Java). Se lanza con el launcher oficial o con un launcher propio. |
| Minecraft Bedrock | Sin cliente oficial en Linux. Hay launchers de comunidad **[VERIFICAR]**; fuera de alcance de la primera versión. |
| Minecraft Dungeons (1) | En Steam, funciona en Proton (Platinum en ProtonDB, según TheSixthAxis, sep. 2026). |
| Minecraft Dungeons II | Salió el 29-sep-2026 y necesita Microsoft Gaming Services; con Proton daba pantalla negra. Mojang dijo estar trabajando en ello. **[VERIFICAR estado actual]** |
| Juegos de Xbox / Game Pass PC | Sin Xbox app en Linux. Solo funcionan los que estén en Steam/Epic/GOG y corran en Proton. |

### 1.3 Lo que permite el sistema de extensiones (documentado)

- Permiso `[permissions.library] store` y llamadas `store.sync` / `store.removeOwned`.
- `[permissions.auth]` con `oauth`, `web_login`, `secrets` (los secretos van al keyring del sistema).
- `[permissions.network] hosts = [...]` con lista blanca, `rate`, y `http.get/post/request`.
- `[permissions.background] every = "1h"` (mínimo 15 min) para refrescar en segundo plano.
- `contributes.uri` para manejar `heronite://ext/<id>/...` (pensado para respuestas OAuth).
- `[[settings]]` (campos `secret`, `button`, `status`, `info`, `link`, `view`...), `data.setGame` + `card_badges`, `launch.start`.

### 1.4 Lo que NO está documentado (hay que leer el código)

El doc de extensiones nombra `store.sync` pero **no describe**:
- El esquema del payload de `store.sync` (campos del juego, id, portada, estado instalado/no instalado).
- Cómo declara una tienda sus acciones "instalar", "desinstalar" y "lanzar".
- La forma exacta de la configuración `auth.oauth` (¿flujo con redirect `heronite://ext/<id>/...`? ¿device code?).
- Si `games.addLocal` / `launch.start` pueden arrancar un protocolo (`xbox://`, `ms-xbl-...`, `shell:AppsFolder\...`) en vez de un `.exe`.

### 1.5 Cadena de autenticación Microsoft → Xbox → Minecraft (verificada en docs y clientes de ejemplo)

1. **Registro de app en Microsoft Entra** (Azure), cuentas "Personal Microsoft accounts only", con un redirect URI. Es un paso único; el `client_id` es público.
2. **Token Microsoft** con scopes `Xboxlive.signin` y `Xboxlive.offline_access` (el segundo da refresh token).
3. **Token de usuario Xbox**: `POST https://user.auth.xboxlive.com/user/authenticate`, cabecera `x-xbl-contract-version: 1`, con `RpsTicket = "d=<access token>"`, `SiteName = user.auth.xboxlive.com`, `RelyingParty = http://auth.xboxlive.com`.
4. **XSTS**: `POST https://xsts.auth.xboxlive.com/xsts/authorize` con `SandboxId: RETAIL`, `UserTokens: [<token usuario>]`, `RelyingParty: http://xboxlive.com`. Devuelve el `uhs` (user hash) y el token. Caduca (la doc habla de ~4 h por defecto): hay que renovar.
5. **Biblioteca**: `GET https://titlehub.xboxlive.com/users/xuid(<xuid>)/titles/titleHistory/decoration/<decoraciones>` con `Authorization: XBL3.0 x=<uhs>;<xsts>` y `x-xbl-contract-version: 2` (algunos ejemplos usan otras versiones **[VERIFICAR]**). Decoraciones vistas en ejemplos: `GamePass`, `TitleHistory`, `Achievement`, `Stats`, `scid`.
6. **Minecraft**: otro XSTS con `RelyingParty: rp://api.minecraftservices.com/`, luego `POST https://api.minecraftservices.com/authentication/login_with_xbox` con `identityToken = "XBL3.0 x=<uhs>;<xsts>"`, luego `GET /entitlements/mcstore` y `GET /minecraft/profile` (Bearer).

Matices importantes:
- **Las apps nuevas de Azure necesitan pedir permiso a Microsoft para usar la API de Minecraft**; sin él, `api.minecraftservices.com` responde **403**. Hay que tramitarlo pronto (es un cuello de botella fuera de nuestro control).
- Titlehub es el **historial de títulos jugados**, no una "biblioteca comprada". No hay (que yo haya encontrado) una API pública simple de "todo lo que posees en la Microsoft Store". Para la lista de juegos poseídos hará falta combinar fuentes **[VERIFICAR]**: titlehub + entitlements de Minecraft + (en Windows) detección local.
- Game Pass: quien juega por Game Pass no "posee" Minecraft; aparece el entitlement `product_game_pass_pc` / `product_game_pass_ultimate`, no `game_minecraft`/`product_minecraft`.
- Código de error útil: `2148916233` = la cuenta no tiene perfil de Xbox.
- Estos endpoints de titlehub/XSTS son los que usan clientes comunitarios; el soporte oficial para terceros es limitado. Riesgo de cambios sin aviso y revisar términos de uso de Microsoft.

### 1.6 Límites del runtime de extensiones a respetar

- `onCommand`: 500 ms por turno / 30 s total. `onSurface`: 50 ms por turno. `backgroundTick`: 500 ms por turno / 300 s total.
- Red: 32 peticiones y 6 MB por llamada. Memoria 32 MB (hasta 128 con `memory = "64MB"`).
- `storage`: 5 MB por extensión. Texto en frames: límites y sin caracteres invisibles.
- Cinco fallos seguidos paran la extensión: nada de bucles largos; trocear con `setTimeout(0)` o usar `startJob`.
- Tokens: **solo en `secrets`** (keyring), nunca en `storage` ni en logs.

---

## 2. Arquitectura propuesta

```
heronite-ext-xbox/
  extension.toml
  main.js            # handlers: onCommand, onSurface, onEvent, backgroundTick
  src/
    auth.js          # OAuth Microsoft, refresh, cadena XBL -> XSTS
    xbox.js          # perfil, titlehub (paginado)
    minecraft.js     # login_with_xbox, entitlements, perfil
    catalog.js       # normalizar títulos -> formato de store.sync, filtrar "no juegos"
    sync.js          # orquestación: sync completo e incremental, dedupe con Steam
    ui.js            # surfaces: login, estado, resultados de sync
  assets/            # icono, insignias
  README.md  LICENSE
```

Borrador de `extension.toml` (sintaxis a validar con `heronite-rs ext check`; las claves de `auth.oauth` y `library.store` son **[VERIFICAR]**):

```toml
api = 1
id = "xbox-store"
name = "Microsoft / Xbox"
version = "0.1.0"
author = "Pinox"
license = "GPL-3.0"          # coherente con Heronite (GPLv3) [VERIFICAR requisito]
description = "Biblioteca de Microsoft/Xbox y Minecraft."
main = "main.js"

[permissions.network]
hosts = [
  "login.microsoftonline.com", "login.live.com",
  "user.auth.xboxlive.com", "xsts.auth.xboxlive.com",
  "titlehub.xboxlive.com", "profile.xboxlive.com",
  "api.minecraftservices.com",
]
rate = "4/s"

[permissions.auth]
oauth = true                  # forma exacta: [VERIFICAR]
secrets = true

[permissions.library]
read = ["games"]
store = true                  # forma exacta: [VERIFICAR]

[permissions.background]
every = "6h"

[[contributes.commands]]
id = "sync"
label = "Sincronizar Microsoft/Xbox"
icon = "refresh"
```

Principio de datos: la extensión es la fuente de verdad solo de lo que **sabe de Microsoft**; la deduplicación con juegos que ya vienen de Steam/Epic/GOG se hace por `steamAppId` / título normalizado, y las entradas duplicadas se enlazan en lugar de crearse dos veces.

---

## 3. Fases

### Fase 0: Reconocimiento (antes de escribir lógica)
Tareas:
- Leer el código fuente de Heronite (workspace Cargo: `app/` y `crates/`) buscando: esquema de `store.sync`, `store.removeOwned`, cómo se registran acciones de tienda, y la implementación de `auth.oauth`.
- Leer `heronite-addons-official` (Library Exporter, Boot Video, Steam News) y `heronite-addons`; buscar si existe **alguna extensión de tipo tienda** como referencia.
- Confirmar el estado real de Windows (README vs FAQ).
- Comprobar si `games.addLocal`/`launch.start` admiten URIs/protocolos.
- Abrir una Discussion/Issue en el repo de Heronite para preguntar al autor por la API de tiendas (probablemente la forma más rápida de resolver 1.4).

Criterio de salida: documento corto con el esquema real de `store.sync`, el formato de `auth.oauth` y la decisión sobre lanzamiento.

### Fase 1: Esqueleto y bucle de desarrollo
- `heronite-rs ext new xbox-store --id xbox-store --name "Microsoft / Xbox"`.
- `heronite-rs ext check` limpio; `heronite-rs --ext-dev` con recarga al guardar (cerrar Heronite antes).
- Comando "Sincronizar" que solo escribe un `log.info`.

Criterio: la extensión aparece en la paleta de comandos y registra logs.

### Fase 2: Registro en Azure e inicio de sesión
- Crear el registro de aplicación en Entra (cuentas personales), definir redirect URI compatible con `heronite://ext/xbox-store/...` o activar flujo device code, según 1.4.
- Implementar login + refresh; guardar refresh token con `secrets`.
- Cerrar sesión (borra secretos y entradas `store.removeOwned`).

Criterio: login correcto, refresh funciona tras reiniciar Heronite, logout limpia todo.

### Fase 3: Cadena Xbox
- `auth.js`: token usuario → XSTS (`http://xboxlive.com`), cacheo en memoria con caducidad y renovación.
- `xbox.js`: perfil (gamertag, xuid).
- Manejo de errores conocidos (cuenta sin Xbox, 401/403, XSTS caducado).

Criterio: mostrar gamertag en la pantalla de estado.

### Fase 4: Sincronizar biblioteca
- Titlehub paginado respetando 32 peticiones/llamada y el rate limit; ejecutar con `startJob`/chunks.
- Filtrar lo que no sean juegos (apps, DLC) **[VERIFICAR campos de tipo en la respuesta]**.
- Normalizar a `store.sync`; portadas con art de titlehub o delegando en los proveedores de metadata de Heronite.
- Dedupe con Steam; marcar con `card_badges` el origen "Xbox".
- `store.removeOwned` para lo que ya no esté.

Criterio: tu biblioteca aparece en Heronite, sin duplicar lo de Steam, y una segunda sincronización es incremental y rápida.

### Fase 5: Minecraft
- Solicitar a Microsoft el permiso de la API de Minecraft (en cuanto tengas el `client_id`).
- Flujo `login_with_xbox` → `entitlements/mcstore` → `profile`.
- Reflejar propiedad: Java/Bedrock poseído vs. Game Pass; caso "Game Pass sin perfil: entra una vez al launcher oficial".
- Añadir entradas "Minecraft: Java Edition" y, si procede, Bedrock/Dungeons/Legends según entitlements (`game_legends` aparece en los ejemplos).

Criterio: las entradas de Minecraft reflejan correctamente lo que posee la cuenta.

### Fase 6: Instalar y lanzar (depende de la Fase 0)
- **Linux:** Minecraft Java vía launcher oficial (`MinecraftLauncher` como programa) o launcher propio; Dungeons (1) delegando en la entrada de Steam/Proton; resto de juegos Xbox: solo listado + enlace (sin lanzar).
- **Windows:** probar lanzamiento por protocolo/AppsFolder y detección de instalaciones locales de la app de Xbox, solo si la API lo permite.
- Decisión documentada por plataforma; botones deshabilitados con explicación cuando no aplique.

Criterio: cada juego muestra una acción coherente con su plataforma (jugar / abrir en Steam / solo informativo).

### Fase 7: Interfaz y segundo plano
- Página de ajustes: estado de la cuenta, última sincronización, botón "Sincronizar ahora", "Cerrar sesión".
- `backgroundTick` cada 6 h (mínimo permitido: 15 min) para refrescar tokens y sincronizar.
- Mensajes de error comprensibles; textos sin caracteres invisibles.

### Fase 8: Calidad y publicación
- Pruebas manuales con: cuenta sin Minecraft, con Java, con Game Pass, con cuenta sin perfil Xbox.
- `heronite-rs ext pack`; probar "Instalar desde archivo".
- README con aviso de que usa endpoints no oficiales y que no está afiliado a Microsoft.
- PR a `heronite-addons` (el índice fija el paquete por SHA-256).

---

## 4. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| API de `store.sync` poco documentada | Bloquea Fase 4 | Fase 0 + preguntar al autor |
| Aprobación de Microsoft para la API de Minecraft | Retrasa Fase 5 | Pedirla desde el principio |
| Endpoints de Xbox no oficiales o cambiantes | Roturas futuras | Aislar en `xbox.js`, errores claros, versionado de contrato |
| "Biblioteca" real no expuesta por una API simple | Lista incompleta | Combinar fuentes; documentar limitaciones |
| Linux sin Xbox app / Gaming Services en Proton | Juegos no lanzables | Alcance explícito por plataforma |
| Límites de turno (50/500 ms) | Fallos y parada de la extensión | Trocear trabajo, `startJob` |
| Tokens sensibles | Seguridad | Solo `secrets`, nunca logs |

---

## 5. Decisiones abiertas (necesito tu confirmación)

1. **Plataforma objetivo de la v1:** ¿Linux (CachyOS), Windows, o ambas?
2. **Alcance de la v1:** ¿solo listado + Minecraft Java, o también intentar lanzar juegos Xbox en Windows?
3. **Bedrock y Dungeons II:** ¿incluidos como entradas informativas aunque en Linux no se puedan lanzar?
4. **Cuenta de Azure/Entra:** ¿tienes una cuenta para registrar la app (y estás de acuerdo en solicitar el permiso de la API de Minecraft)?
5. **Licencia:** Heronite es GPL-3.0; confirmar si las extensiones del repo oficial deben ser compatibles.

---

## 6. Fuentes consultadas

- Heronite: `docs/extension/extensions.md`, wiki (Home, FAQ, Getting Started, Emulation, Environment Variables) y README del repositorio.
- Xbox: docs.xbox.com (autenticación web con cuenta Microsoft, XSTS) y referencia de title history.
- Ejemplos de terceros: den.dev (flujo Entra → XBL → XSTS), gists con titlehub/XSTS, `xbox-webapi` (Python).
- Minecraft: minecraft.wiki / wiki.vg (esquema de autenticación Microsoft y `entitlements/mcstore`) y clientes de código abierto.
- Compatibilidad en Linux: GamingOnLinux y TheSixthAxis (Dungeons y Dungeons II), Minecraft Feedback.
