# Fase 0: hallazgos verificados en el código de Heronite

Este documento cierra la Fase 0 del [PLAN](../PLAN.md) leyendo el código fuente de
Heronite (rama `main`, versión 2.1.0) y sus extensiones oficiales. Sustituye los
puntos marcados **[VERIFICAR]** por lo que el host hace realmente.

## 1. Heronite ya tiene Xbox nativo (en Windows)

El plan daba por hecho que Heronite no traía Xbox/Microsoft Store. **Ya no es
cierto en 2.1.0**:

- `crates/xbox` lee los paquetes de la Microsoft Store y de PC Game Pass que el
  usuario tiene instalados, con `MicrosoftGame.config` o `xboxservices.config`,
  y calcula su tamaño.
- `app/src/services/xbox_library.rs` los lleva a la Colección y, si el usuario
  inicia sesión, añade tiempo de juego, logros, arte y los juegos de PC del
  historial que no están instalados.
- La página `Xbox` de Heronite muestra esos juegos y permite abrir la app de
  Xbox. Todo esto está apagado en Linux (`Feature::XboxStore` solo existe en
  Windows).
- Esa integración usa **el registro de aplicación de Heronite**
  (`c8d70a4c-7469-4f4a-8dea-f98a3d12fe0c`, OAuth con PKCE en `login.live.com`) y
  su propio archivo cifrado. El código dice expresamente que el registro de otro
  programa no se debe tomar prestado.

Consecuencia para la extensión:

1. En **Windows** la extensión no debe duplicar lo que ya hace Heronite. Los
   juegos instalados aparecen con `store = "xbox"`; la extensión los detecta por
   título, no crea otra tarjeta y **no les pone la insignia Xbox** (ya son Xbox).
2. En **Linux** no hay integración nativa: la extensión es la única forma de
   ver la cuenta y el historial.
3. La extensión usa **su propio registro de Entra** con device code. No reutiliza
   el Client ID de Heronite.

## 2. Esquema real de `store.sync`

Definido en `crates/ext/src/store_sync.rs` y aplicado por
`app/src/services/extensions/library_write.rs`.

```jsonc
{
  "games": [
    {
      "storeGameId": "string",      // obligatorio, estable para siempre
      "title": "string",
      "installed": false,           // Play si true, Install si false
      "installPath": "/ruta",       // opcional
      "playtimeMins": 120,          // opcional
      "coverUrl": "https://...",    // opcional, solo https
      "platform": "windows|linux|browser", // opcional, texto libre
      "launch": {                   // StoreLaunchKind
        "kind": "exec", "path": "/abs", "args": [], "cwd": "/opcional"
        // o { "kind": "uri", "uri": "esquema://..." }
        // o { "kind": "steam", "app_id": 1234 }
        // o { "kind": "emulator", "emulator_id": "...", "rom_path": "..." }
        // o { "kind": "none" }
      },
      "installPlan": {              // solo se guarda si installed = false
        "kind": "handoff", "uri": "https://...", "label": "opcional"
        // o { "kind": "download", "urls": ["https://..."], "dest_subdir": "...", "sha256": "..." }
        // o { "kind": "script", "handler": "...", "args": {} }
        // o { "kind": "copy", "handle_id": "...", "rel": "..." }
      },
      "extra": {}                   // opcional, se guarda en el overlay
    }
  ]
}
```

- Devuelve `{ added, updated, skippedRemoved, removed }`.
- Máximo 5.000 juegos por llamada.
- El `app_name` lo calcula el host: `ext-<store>-<fnv1a64(store, storeGameId)>`.
  El `store` sale de `[library] store`; no se puede elegir desde el script.
- Un juego eliminado por el usuario queda marcado en `removed.json` y no vuelve
  a aparecer en sincronizaciones siguientes.
- `store.removeOwned({ keys })` acepta el `key` del juego, su `app_name` o su
  `storeGameId`. Solo borra juegos que añadió esa misma extensión.
- `installed`, `playtimeMins` y `installPlan` se conservan entre sincronizaciones:
  el plan se descarta cuando el juego pasa a `installed = true`.

### Consecuencia para "deduplicar con Steam"

`store.sync` **siempre crea una entrada propia** (`ext-xbox-...`); no puede
adoptar un juego existente de Steam ni el de la integración nativa de Xbox. Para
no duplicar, esta extensión:

1. lee la biblioteca con `games.query` (incluidos los juegos ocultos, para no
   resucitarlos como una tarjeta nueva);
2. si un título de Xbox coincide (título normalizado) con un juego que no es
   suyo, no lo envía a `store.sync`;
3. marca ese juego con `data.setGame({ gameKey, key: "owned", value: true })`, y
   la insignia `[[contributes.card_badges]]` muestra "Xbox" en su tarjeta.
   Excepciones: si la tarjeta ya es de Xbox (`store = "xbox"`, la integración
   nativa), no se marca (sería repetir la misma tienda); si el juego está
   oculto, tampoco (no se muestra en ninguna parte). Steam vende Java Edition
   como "Minecraft", así que la entrada de Java Edition también busca ese
   nombre antes de crear una tarjeta propia.

## 3. `[library]` (plugin de tienda)

```toml
[permissions.library]
store = true
read = ["games", "hidden"]

[library]
store = "xbox"          # 2-24 letras minúsculas, dígitos y guiones
name = "Microsoft / Xbox"
playtime = "raise"      # o "initial"
install = ["handoff"]   # "download" | "handoff"
```

`store = true` sin `[library]` es un error de manifiesto, y viceversa.

## 4. `auth.oauth` en la práctica

No hay un flujo OAuth integrado con redirect. `auth.oauth = true` solo habilita:

- `auth.openBrowser({ url })`, que abre un `https://` en el navegador del
  sistema. Requiere un gesto del usuario (clic, comando).
- El host entrega `heronite://ext/<id>/...` como evento `uri` si el manifiesto
  declara `[activation] on = ["uri"]` y `[contributes] uri = true`. El payload
  es `{ path, query }`.

Por eso la extensión usa **device code** (RFC 8628): no necesita redirect URI
ni registrar `heronite://`; el usuario escribe un código en
`microsoft.com/link`. Ventaja adicional: funciona igual en Linux y Windows.

`[permissions.auth] web_login` no sirve aquí: guarda cookies de una página, no
tokens OAuth.

## 5. Lanzar: qué admite de verdad

- `launch.start` solo lanza un juego que ya está en la biblioteca.
- `StoreLaunchKind::uri` acaba en `browser_url` del sideload y el host lo trata
  como **juego de navegador**: `build_browser` (en
  `crates/launch/src/plan/build.rs`) solo acepta `http(s)://` o un host sin
  esquema. `minecraft://` **no** se abre: Play responde "Unsupported browser
  game URL".
- `StoreLaunchKind::exec` exige una ruta absoluta y existente; sin
  `[permissions.files]` la extensión no puede descubrirla.
- `games.addLocal` exige un handle de carpeta concedido por el usuario; no sirve
  para detectar instalaciones automáticamente.
- La extensión no puede saber si un juego de Xbox está instalado: en Windows lo
  sabe la integración nativa, que lee los paquetes.

Decisiones de lanzamiento de la v1:

| Caso | Linux | Windows |
| --- | --- | --- |
| Minecraft Java | `exec` con la ruta del lanzador que configura el usuario, `installed: true`; sin ruta, `launch: none`, `installed: false` y plan `handoff` a la página de descarga | igual |
| Bedrock/Dungeons/Dungeons II/Legends poseídos | entradas `launch: none`, `installed: false`, plan `handoff` a su ficha | igual, con `ms-windows-store://` si el ajuste está activo |
| Juego del historial de Xbox | `launch: none`, `installed: false`, plan `handoff` a la ficha web | `launch: none`, `installed: false`, plan `handoff` a `ms-windows-store://` |
| Juego instalado en Windows | lo lleva Heronite nativo; la extensión no crea tarjeta | igual |
| Juego ya en Steam/Epic/GOG | no se duplica; insignia Xbox y menú "Abrir ficha en Microsoft Store" | igual |

La extensión no miente sobre `installed`: salvo Minecraft Java (con el
ejecutable del lanzador configurado), sus entradas son "no instaladas". El plan de
instalación apunta a la ficha de la Store, pero **Heronite 2.1.0 no lo ejecuta**:
`library_write.rs` lo guarda en `extInstallPlan` y ningún código de `actions.rs`
lo lee; `runtime.install` solo trata Steam/Epic y responde "This game has no
install action." Por eso la v1 es listado + Minecraft Java. En los juegos que ya
existen en otra tienda, el `game_menu` de la extensión abre su ficha web con
`auth.openBrowser` (solo HTTPS). Cuando el host empiece a ejecutar los planes,
Install abrirá la Store sin cambiar la extensión.

Para las entradas propias no se ofrece ese menú: el `when` de `game_menu` solo
puede leer datos por juego publicados con `data.setGame`, y escribirlos para
miles de entradas dispara `recompute_badges` en cada escritura; además no hay
`data.getGame` para que el comando resuelva la URL. Se guarda el mapa
`gameKey -> ficha` en `storage` solo para los juegos ya existentes en otra
tienda, que son pocos.

El dato `owned` lleva `sync = true`: el host lo guarda en el `synced.json` de la
extensión y lo vuelve a publicar al registrarla, así que la insignia y el menú
siguen ahí tras reiniciar (y viajan con Heronite Sync) sin esperar a la
siguiente sincronización. Al cerrar sesión se pone a `null` para cada juego
marcado y desaparecen.

El host no expone la plataforma al script, así que los ajustes tienen un
interruptor "Este equipo es Windows" (por defecto apagado) que elige entre
`ms-windows-store://pdp/?productid=...` y la ficha web en el plan de
instalación. Minecraft Java usa otro ajuste de texto con la ruta absoluta del
lanzador: se guarda como `launch: exec` y el host comprueba que el archivo
exista al pulsar Play.

## 6. Endpoints y datos confirmados

La cadena de la extensión coincide con la del código nativo de Heronite:

- OAuth de Microsoft (la extensión: device code en
  `login.microsoftonline.com/consumers`, scope `XboxLive.signin offline_access`).
- `POST user.auth.xboxlive.com/user/authenticate` con `RpsTicket: "d=<token>"`,
  `x-xbl-contract-version: 1`.
- `POST xsts.auth.xboxlive.com/xsts/authorize` con `SandboxId: "RETAIL"` y
  `RelyingParty: "http://xboxlive.com"`. Devuelve `Token`, `NotAfter` y
  `DisplayClaims.xui[0]` con `uhs`, `xid` (XUID) y `gtg` (gamertag); por eso la
  extensión **no** pide el perfil a `profile.xboxlive.com`.
- `GET titlehub.xboxlive.com/users/xuid(<xuid>)/titles/titlehistory/decoration/detail,achievement,image,scid,productId?maxItems=1000`
  con `Authorization: XBL3.0 x=<uhs>;<xsts>` y `x-xbl-contract-version: 2`.
  Las decoraciones van en minúsculas, como en el código nativo. El historial es
  lo jugado, no todo lo comprado.
- `POST userstats.xboxlive.com/batch` con `MinutesPlayed` (lotes de 100) para el
  tiempo de juego, también como el código nativo.
- Minecraft: XSTS con `RelyingParty: rp://api.minecraftservices.com/` →
  `POST api.minecraftservices.com/authentication/login_with_xbox` con
  `identityToken: "XBL3.0 x=<uhs>;<token>"` → `GET /entitlements/mcstore` y
  `GET /minecraft/profile` con Bearer.
- Nombres de entitlement usados: `game_minecraft`/`product_minecraft` (Java),
  algo con `bedrock` (Bedrock), `game_dungeons`/`product_dungeons`,
  `game_dungeons_ii`/`product_dungeons_ii` (o cualquier `dungeons` seguido de
  `2`/`ii`, porque el nombre de Dungeons II aún no es estable) y
  `game_legends`/`product_legends`. Las fichas de la Store para las entradas
  informativas son las de Minecraft para Windows (`9NBLGGH2JHXJ`), Dungeons
  (`9NB6BVL3MTG4`), Dungeons II (`9P5786PJB9RP`) y Legends (`9NF0D13RPX5L`).
- Los títulos con `type = "Game"` y `devices` con `PC` son los que un PC puede
  instalar. Por defecto la extensión solo añade esos; el ajuste
  "Incluir aplicaciones y juegos solo de consola" enseña el resto.
- Código de error útil: `2148916233` = la cuenta no tiene perfil de Xbox;
  `2148916238` = restricciones familiares.

## 7. Límites y permisos confirmados

- `http.*` puede llevar cabeceras propias (`Authorization`, `x-xbl-contract-version`);
  solo están prohibidas `host`, `cookie`, `content-length`, `transfer-encoding`,
  `connection`, `proxy-*`.
- Presupuesto por llamada: 32 peticiones y 6 MiB. `backgroundTick`: 300 s.
- `[permissions.background] every` mínimo 15 min; `rate` máximo 10/s.
- `ui`, `settings`, `storage`, `data`, `log`, `assets`, `text` y `app` están
  siempre concedidos; no hay tabla de permisos para ellos.
- `[permissions.network] hosts` admite `*.xboxlive.com` (subdominios, no el
  dominio raíz). Los endpoints usados son todos subdominios.
- Los secretos (`secrets.*`) van al keyring del sistema y requieren
  `[permissions.auth] secrets = true`.
- `[[data]] key` debe empezar por minúscula y usar solo minúsculas, dígitos, `_`
  y `.` (por eso la clave es `last_sync`, no `lastSync`).
- Las cabeceras de un `schedule` son `delay_ms` y `action` (serde no renombra los
  campos de las variantes del enum).

## 8. Validación real

La CLI Linux extraída del AppImage 2.1.0
(`heronite-rs ext check xbox-store`) carga el manifiesto y **también importa y
compila los módulos**. Con esta extensión:

```text
Microsoft / Xbox 0.1.0 (xbox-store) by Pinox
ok: it would install
```

`heronite-rs ext pack xbox-store dist` genera
`xbox-store-0.1.0.heronite-ext` (SHA-256
`964e02628dd12766b7bc64879bf692fa2911b3b5e405a542f129290255d00146`). La lógica
se prueba además con el banco de pruebas del repositorio (`node tests/test.mjs`),
que simula `ctx.call`, la cadena XSTS (incluido el token de usuario reutilizado
entre relying parties), el titlehub, `userstats`, `store.sync`, la
deduplicación, la insignia, el menú "Abrir ficha en Microsoft Store" y las
acciones de la página.

## 9. Licencia

Heronite es GPL-3.0. Las extensiones corren en un proceso aparte y no enlazan
código con el launcher, así que no hay obligación técnica de GPL. Se usa
GPL-3.0 para alinearse con el plan y con el proyecto; el `LICENSE` incluido es
el texto de la GPL-3.0.

## 10. Lo que sigue dependiendo de terceros

- **Registro en Entra**: cada usuario (o el publicador) debe crear una app
  "Personal Microsoft accounts only" con *public client flows* y poner su
  Client ID en los ajustes. No se puede automatizar desde la extensión.
- **API de Minecraft**: una app nueva recibe `403` hasta que Microsoft aprueba
  el acceso. La extensión lo detecta y sigue funcionando sin la parte de
  Minecraft.
- **Titlehub** devuelve el historial de títulos jugados, no "todo lo comprado".
  La extensión lo documenta en la interfaz y combina titlehub + entitlements de
  Minecraft.
