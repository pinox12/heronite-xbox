# Microsoft / Xbox para Heronite

Extensión de tienda para [Heronite](https://github.com/RafaelGoulartB/Heronite):
inicia sesión con una cuenta Microsoft, lee la biblioteca de Xbox (historial de
títulos y Game Pass) y los entitlements de Minecraft, y la añade a la
biblioteca de Heronite con `store.sync`.

No está afiliada a Microsoft. Usa endpoints de Xbox Live y Minecraft que no
son una API pública oficial y pueden cambiar sin aviso.

## Qué hace

- Inicio de sesión con **device code** de Microsoft Entra: se abre la página de
  Microsoft, escribes un código y la contraseña nunca pasa por Heronite.
- Sincroniza el **historial de títulos de Xbox** (lo jugado y lo de Game Pass)
  con portada y el enlace a su ficha de la Microsoft Store.
- Añade **Minecraft: Java Edition** (que se abre con el lanzador oficial si
  configuras su ruta) y, si la cuenta los posee, **Bedrock**, **Dungeons**,
  **Dungeons II** y **Legends** como entradas informativas (con su ficha de la
  Store), además de los datos de Minecraft/Game Pass.
- **No duplica** juegos que ya están en la biblioteca desde Steam, Epic o GOG:
  en su lugar marca su tarjeta con la insignia **Xbox** y añade **Abrir ficha en
  Microsoft Store** a su menú.
- Sincroniza en segundo plano cada 6 horas; borrar juegos o cerrar sesión
  limpia también lo que añadió la extensión.
- **Minecraft: Java Edition** se abre con el lanzador oficial si indicas su
  ruta en los ajustes (Heronite 2.1.0 solo abre URL `http(s)` como juego de
  navegador, no `minecraft://`); sin ruta, se lista como entrada informativa.
  El resto de juegos de Xbox se listan como no instalados, con un plan de
  instalación que apunta a su ficha de la Store; en **Windows**, Heronite ya
  muestra además los juegos de Xbox instalados con su integración nativa.

## Instalación

El paquete está en la carpeta `xbox-store/` del repositorio. Con el CLI de
Heronite, desde la raíz del repositorio:

```sh
heronite-rs ext check xbox-store          # comprueba el manifiesto y los permisos
heronite-rs --ext-dev xbox-store          # prueba con recarga al guardar (cierra Heronite antes)
```

Para generar el paquete:

```sh
heronite-rs ext pack xbox-store dist
```

y en Heronite: ☰ → Add-ons → Extensions → Install from file…

## Configuración: el Client ID de Entra

La extensión no puede registrar una aplicación de Microsoft por ti. Cada
usuario (o el publicador del paquete) necesita su propio **Application
(client) ID**:

1. Entra en <https://entra.microsoft.com> → **App registrations** → **New
   registration**.
2. Nombre: por ejemplo `Heronite Xbox`.
3. **Supported account types**: *Personal Microsoft accounts only*.
4. **Redirect URI**: no hace falta para device code. Si el portal obliga,
   elige *Public client/native* y `https://login.microsoftonline.com/common/oauth2/nativeclient`.
5. En **Authentication** → **Advanced settings**, activa **Allow public client
   flows** = *Yes*.
6. En **API permissions**, si está disponible, añade el permiso delegado
   **Xbox Live → XboxLive.signin**. Si el portal no lo ofrece, no pasa nada:
   el scope se pide en el consentimiento.
7. Copia el **Application (client) ID** y pégalo en Heronite → Ajustes →
   Extensiones → Microsoft / Xbox → **Client ID de Entra**.

### Minecraft (opcional)

La API de `api.minecraftservices.com` responde **403** a las aplicaciones
nuevas hasta que Microsoft aprueba el acceso a la API de Minecraft. El resto de
la biblioteca de Xbox funciona igual; la extensión te lo dice en la página de
la cuenta. Para pedir el acceso, usa el formulario de solicitud de acceso a la
API de Minecraft de Microsoft/Mojang.

## Uso

1. Abre **Microsoft / Xbox** en la barra lateral (o el comando *Cuenta de
   Microsoft / Xbox*).
2. Pulsa **Iniciar sesión con Microsoft**, escribe el código en la página de
   Microsoft y espera: al terminar se sincroniza la biblioteca por primera vez.
3. **Sincronizar ahora** repite la sincronización; el comando del mismo nombre
   está en la paleta de comandos.
4. **Cerrar sesión** borra los tokens del keyring y retira los juegos que añadió
   la extensión.

Ajustes útiles:

- **Lanzador de Minecraft (ruta)**: ruta absoluta del ejecutable o script que
  abre el lanzador oficial, por ejemplo `/usr/bin/minecraft-launcher` en Linux
  o `C:\Program Files (x86)\Minecraft Launcher\MinecraftLauncher.exe` en
  Windows. Si usas Flatpak, apunta a un script que ejecute
  `flatpak run com.mojang.Minecraft`. Sin ruta, Java Edition solo se lista.
- **No duplicar juegos que ya están en la biblioteca**: si lo apagas, cada
  título de Xbox crea su propia tarjeta aunque ya exista en Steam.
- **Este equipo es Windows**: guarda el plan de instalación como enlace a la
  app de Microsoft Store (`ms-windows-store://`) en vez de la ficha web. En
  Linux déjalo apagado.
- **Incluir aplicaciones y juegos solo de consola**: por defecto solo se añaden
  juegos con versión de PC; actívalo para ver también apps y títulos de consola.

## Qué se guarda y qué no

- El **refresh token** de Microsoft vive en el keyring del sistema
  (`secrets.*`). Los tokens de Xbox (usuario y XSTS) son de corta duración y
  solo están en memoria. Nada de eso se escribe en `storage`, en un log ni en la
  interfaz.
- En `storage` solo hay el resumen de la cuenta (gamertag, XUID, estado de
  Minecraft), el de la última sincronización y, para los juegos que ya están en
  otra tienda, el enlace a su ficha de Xbox que abre el menú de la tarjeta.
- La insignia Xbox de un juego es un `true` por juego en los datos publicados
  (`[[data]]`). El host lo conserva entre reinicios y, si usas Heronite Sync,
  viaja con tu biblioteca; al cerrar sesión se borra.
- No hay telemetría. Las peticiones van solo a
  `login.microsoftonline.com`, `*.xboxlive.com` y `api.minecraftservices.com`.

## Límites conocidos

- **Heronite 2.1.0 no ejecuta el plan de instalación de las extensiones**: el
  plan `handoff` se guarda en la ficha del juego, pero el botón Install de una
  entrada nueva responde que no hay acción de instalación. Hasta que el host lo
  ejecute, los juegos de Xbox añadidos son informativos; Minecraft: Java Edition
  sí se abre con su lanzador si configuras su ruta. En los juegos que ya existen
  en otra tienda, usa **Abrir ficha en Microsoft Store** en el menú de la
  tarjeta.
- **Un juego de navegador solo admite `http(s)`**: `minecraft://` no es una
  dirección que Heronite abra como juego; de ahí la ruta al ejecutable del
  lanzador.
- **Xbox no publica "todo lo comprado"**: el historial de títulos es lo que la
  cuenta ha jugado (más Game Pass). Un juego comprado y nunca iniciado puede no
  aparecer.
- **Linux no tiene app de Xbox**: fuera de Minecraft Java (con el lanzador
  configurado), los juegos de Xbox solo se pueden listar y enlazar. Los que
  también estén en Steam se juegan desde su entrada de Steam (Proton).
- **Dungeons II necesita Microsoft Gaming Services**: en Linux no arranca con
  Proton; la extensión solo lo lista como entrada informativa con su ficha.
- La detección de instalaciones locales no está incluida: requeriría permisos
  de carpeta y no aporta nada en Linux.
- Los endpoints de Xbox/Minecraft son los que usan clientes comunitarios; no
  hay soporte oficial para terceros.

## Desarrollo

```sh
heronite-rs ext check .
heronite-rs --ext-dev .        # con HERONITE_DISABLE_EXTENSIONS=0
```

Estructura:

```text
extension.toml      manifiesto, permisos y ajustes
main.js             handlers de Heronite
src/auth.js         device code, refresh y cadena Xbox Live -> XSTS
src/xbox.js         perfil y titlehub paginado
src/minecraft.js    login_with_xbox, entitlements y perfil
src/catalog.js      títulos -> entradas de store.sync
src/sync.js         orquestación, dedupe y borrado
src/ui.js           página de cuenta y estado
src/state.js        storage y líneas de estado
src/http.js         peticiones JSON/form
src/settings.js     ajustes
src/util.js         texto, fechas y títulos normalizados
```

La investigación de la Fase 0 está en `../docs/FASE-0-HALLAZGOS.md`, fuera del
paquete (Heronite no acepta archivos que no sean del manifiesto, módulos,
assets, README, LICENSE o icono).

## Licencia

GPL-3.0. Ver [LICENSE](LICENSE).

Microsoft, Xbox, Minecraft y las marcas relacionadas son propiedad de
Microsoft Corporation. Esta extensión no está afiliada ni respaldada por
Microsoft.
