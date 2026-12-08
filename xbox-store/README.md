# Microsoft / Xbox for Heronite

A store extension for [Heronite](https://github.com/RafaelGoulartB/Heronite):
sign in with a Microsoft account, read the Xbox library (title history and
Game Pass) and the Minecraft entitlements, and add it to the Heronite library
with `store.sync`.

Not affiliated with Microsoft. It uses Xbox Live and Minecraft endpoints that
are not an official public API and may change without notice.

## What it does

- **Microsoft Entra device code** sign-in: the Microsoft page opens, you enter
  a code, and the password never goes through Heronite.
- Syncs the **Xbox title history** (what has been played and what is on Game
  Pass) with cover art and a link to its Microsoft Store page.
- Adds **Minecraft: Java Edition** (which opens with the official launcher if
  you set its path) and, when the account owns them, **Bedrock**, **Dungeons**,
  **Dungeons II** and **Legends** as informational entries (with their Store
  page), plus the Minecraft/Game Pass data.
- **Does not duplicate** games already in the library from Steam, Epic or GOG:
  instead it marks their card with the **Xbox** badge and adds **Open Microsoft
  Store page** to its menu.
- Syncs in the background every 6 hours; removing games or signing out also
  cleans up what the extension added.
- **Minecraft: Java Edition** opens with the official launcher if you set its
  path in the settings (Heronite 2.1.0 only opens `http(s)` URLs as browser
  games, not `minecraft://`); without a path, it is listed as an informational
  entry. The rest of the Xbox games are listed as not installed, with an
  install plan that points to their Store page; on **Windows**, Heronite also
  shows installed Xbox games through its native integration.

Heronite does not localize extension text: this extension ships English
strings.

## Installation

The package lives in the repository's `xbox-store/` folder. With the Heronite
CLI, from the repository root:

```sh
heronite-rs ext check xbox-store          # checks the manifest and permissions
heronite-rs --ext-dev xbox-store          # reload on save (close Heronite first)
```

To build the package:

```sh
heronite-rs ext pack xbox-store dist
```

and in Heronite: ☰ → Add-ons → Extensions → Install from file…

## Configuration: the Entra Client ID

The extension cannot register a Microsoft application for you. Each user (or
the package publisher) needs their own **Application (client) ID**:

1. Go to <https://entra.microsoft.com> → **App registrations** → **New
   registration**.
2. Name: for example `Heronite Xbox`.
3. **Supported account types**: *Personal Microsoft accounts only*.
4. **Redirect URI**: not needed for the device code flow. If the portal
   requires one, choose *Public client/native* and
   `https://login.microsoftonline.com/common/oauth2/nativeclient`.
5. In **Authentication** → **Advanced settings**, set **Allow public client
   flows** = *Yes*.
6. In **API permissions**, if available, add the delegated permission
   **Xbox Live → XboxLive.signin**. If the portal does not offer it, that is
   fine: the scope is requested during consent.
7. Copy the **Application (client) ID** and paste it in Heronite → Settings →
   Extensions → Microsoft / Xbox → **Entra Client ID**.

### Minecraft (optional)

`api.minecraftservices.com` returns **403** to new applications until
Microsoft approves access to the Minecraft API. The rest of the Xbox library
works the same; the extension says so on the account page. To request access,
use Microsoft/Mojang's Minecraft API access request form.

## Usage

1. Open **Microsoft / Xbox** in the sidebar (or the *Microsoft / Xbox account*
   command).
2. Press **Sign in with Microsoft**, enter the code on the Microsoft page and
   wait: the library is synced for the first time when it finishes.
3. **Sync now** runs the sync again; the command with the same name is in the
   command palette.
4. **Sign out** deletes the tokens from the keyring and removes the games the
   extension added.

Useful settings:

- **Minecraft launcher (path)**: absolute path of the executable or script
  that opens the official launcher, for example
  `/usr/bin/minecraft-launcher` on Linux or
  `C:\Program Files (x86)\Minecraft Launcher\MinecraftLauncher.exe` on
  Windows. If you use Flatpak, point it to a script that runs
  `flatpak run com.mojang.Minecraft`. Without a path, Java Edition is only
  listed.
- **Don't duplicate games already in the library**: if you turn it off, every
  Xbox title creates its own card even if it already exists on Steam.
- **This computer runs Windows**: saves the install plan as a Microsoft Store
  app link (`ms-windows-store://`) instead of the web page. Leave it off on
  Linux.
- **Include apps and console-only games**: by default only games with a PC
  version are added; turn it on to also see apps and console titles.

## What is saved and what is not

- The Microsoft **refresh token** lives in the system keyring (`secrets.*`).
  The Xbox tokens (user and XSTS) are short-lived and only in memory. None of
  that is written to `storage`, a log or the interface.
- `storage` only holds the account summary (gamertag, XUID, Minecraft state),
  the last sync summary and, for games that are already in another store, the
  link to their Xbox page that the card menu opens.
- A game's Xbox badge is a `true` per game in the published data (`[[data]]`).
  The host keeps it across restarts and, if you use Heronite Sync, it travels
  with your library; it is cleared on sign-out.
- There is no telemetry. Requests only go to `login.microsoftonline.com`,
  `*.xboxlive.com` and `api.minecraftservices.com`.

## Known limits

- **Heronite 2.1.0 does not run an extension's install plan**: the `handoff`
  plan is saved on the game, but the Install button of a new entry answers that
  there is no install action. Until the host runs it, the Xbox games added are
  informational; Minecraft: Java Edition does open with its launcher if you set
  its path. For games that already exist in another store, use **Open Microsoft
  Store page** in the card menu.
- **A browser game only accepts `http(s)`**: `minecraft://` is not an address
  Heronite opens as a game; hence the path to the launcher executable.
- **Xbox does not publish "everything bought"**: the title history is what the
  account has played (plus Game Pass). A game bought and never started may not
  appear.
- **Linux has no Xbox app**: outside Minecraft Java (with the launcher
  configured), Xbox games can only be listed and linked. Those also on Steam
  are played from their Steam entry (Proton).
- **Dungeons II needs Microsoft Gaming Services**: it does not start with
  Proton on Linux; the extension only lists it as an informational entry with
  its Store page.
- Local installation detection is not included: it would need folder
  permissions and adds nothing on Linux.
- The Xbox/Minecraft endpoints are the ones community clients use; there is no
  official support for third parties.

## Development

```sh
heronite-rs ext check .
heronite-rs --ext-dev .        # with HERONITE_DISABLE_EXTENSIONS=0
```

Structure:

```text
extension.toml      manifest, permissions and settings
main.js             Heronite handlers
src/auth.js         device code, refresh and Xbox Live -> XSTS chain
src/xbox.js         profile and paginated titlehub
src/minecraft.js    login_with_xbox, entitlements and profile
src/catalog.js      titles -> store.sync entries
src/sync.js         orchestration, dedupe and removal
src/ui.js           account page and status
src/state.js        storage and status lines
src/http.js         JSON/form requests
src/settings.js     settings
src/util.js         text, dates and normalized titles
```

The Phase 0 research is in `../docs/FASE-0-HALLAZGOS.md`, outside the package
(Heronite does not accept files other than the manifest, modules, assets,
README, LICENSE or icon).

## License

GPL-3.0. See [LICENSE](LICENSE).

Microsoft, Xbox, Minecraft and related trademarks are the property of
Microsoft Corporation. This extension is not affiliated with or endorsed by
Microsoft.
