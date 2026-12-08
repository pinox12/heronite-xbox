# Phase 0: findings verified in the Heronite code

This document closes Phase 0 of the [PLAN](../PLAN.md) by reading the Heronite
source (branch `main`, version 2.1.0) and its official extensions. It replaces
the points marked **[VERIFY]** with what the host actually does.

## 1. Heronite already has native Xbox support (on Windows)

The plan assumed Heronite did not ship Xbox/Microsoft Store support. **That is
no longer true in 2.1.0**:

- `crates/xbox` reads the Microsoft Store and PC Game Pass packages the user
  has installed, with `MicrosoftGame.config` or `xboxservices.config`, and
  computes their size.
- `app/src/services/xbox_library.rs` brings them into the Collection and, if
  the user signs in, adds play time, achievements, art and the PC games from the
  history that are not installed.
- Heronite's `Xbox` page shows those games and can open the Xbox app. All of
  this is disabled on Linux (`Feature::XboxStore` only exists on Windows).
- That integration uses **Heronite's own application registration**
  (`c8d70a4c-7469-4f4a-8dea-f98a3d12fe0c`, OAuth with PKCE at `login.live.com`)
  and its own encrypted file. The code explicitly says another program's
  registration must not be borrowed.

Consequence for the extension:

1. On **Windows** the extension must not duplicate what Heronite already does.
   Installed games appear with `store = "xbox"`; the extension detects them by
   title, does not create another card and **does not put the Xbox badge on
   them** (they already are Xbox).
2. On **Linux** there is no native integration: the extension is the only way
   to see the account and the history.
3. The extension uses **its own Entra registration** with device code. It does
   not reuse Heronite's Client ID.

## 2. The real `store.sync` schema

Defined in `crates/ext/src/store_sync.rs` and applied by
`app/src/services/extensions/library_write.rs`.

```jsonc
{
  "games": [
    {
      "storeGameId": "string",      // required, stable forever
      "title": "string",
      "installed": false,           // Play if true, Install if false
      "installPath": "/path",       // optional
      "playtimeMins": 120,          // optional
      "coverUrl": "https://...",    // optional, https only
      "platform": "windows|linux|browser", // optional, free text
      "launch": {                   // StoreLaunchKind
        "kind": "exec", "path": "/abs", "args": [], "cwd": "/optional"
        // or { "kind": "uri", "uri": "scheme://..." }
        // or { "kind": "steam", "app_id": 1234 }
        // or { "kind": "emulator", "emulator_id": "...", "rom_path": "..." }
        // or { "kind": "none" }
      },
      "installPlan": {              // only saved if installed = false
        "kind": "handoff", "uri": "https://...", "label": "optional"
        // or { "kind": "download", "urls": ["https://..."], "dest_subdir": "...", "sha256": "..." }
        // or { "kind": "script", "handler": "...", "args": {} }
        // or { "kind": "copy", "handle_id": "...", "rel": "..." }
      },
      "extra": {}                   // optional, saved in the overlay
    }
  ]
}
```

- Returns `{ added, updated, skippedRemoved, removed }`.
- At most 5,000 games per call.
- The host computes `app_name`: `ext-<store>-<fnv1a64(store, storeGameId)>`. The
  `store` comes from `[library] store`; the script cannot choose it.
- A game removed by the user is marked in `removed.json` and does not appear
  again in later syncs.
- `store.removeOwned({ keys })` accepts the game's `key`, its `app_name` or its
  `storeGameId`. It only removes games added by that same extension.
- `installed`, `playtimeMins` and `installPlan` are kept across syncs: the plan
  is discarded when the game becomes `installed = true`.

### Consequence for "deduplicating with Steam"

`store.sync` **always creates its own entry** (`ext-xbox-...`); it cannot adopt
an existing Steam game or one from the native Xbox integration. To avoid
duplicates, this extension:

1. reads the library with `games.query` (including hidden games, so they are
   not resurrected as a new card);
2. if an Xbox title matches (normalized title) a game that is not its own, it
   does not send it to `store.sync`;
3. marks that game with `data.setGame({ gameKey, key: "owned", value: true })`,
   and the `[[contributes.card_badges]]` badge shows "Xbox" on its card.
   Exceptions: if the card is already Xbox (`store = "xbox"`, the native
   integration), it is not marked (that would repeat the same store); if the
   game is hidden, it is not marked either (it is not shown anywhere). Steam
   sells Java Edition as "Minecraft", so the Java Edition entry also looks for
   that name before creating its own card.

## 3. `[library]` (store plugin)

```toml
[permissions.library]
store = true
read = ["games", "hidden"]

[library]
store = "xbox"          # 2-24 lowercase letters, digits and hyphens
name = "Microsoft / Xbox"
playtime = "raise"      # or "initial"
install = ["handoff"]   # "download" | "handoff"
```

`store = true` without `[library]` is a manifest error, and vice versa.

## 4. `auth.oauth` in practice

There is no built-in OAuth flow with a redirect. `auth.oauth = true` only
enables:

- `auth.openBrowser({ url })`, which opens an `https://` address in the system
  browser. It requires a user gesture (click, command).
- The host delivers `heronite://ext/<id>/...` as a `uri` event if the manifest
  declares `[activation] on = ["uri"]` and `[contributes] uri = true`. The
  payload is `{ path, query }`.

That is why the extension uses the **device code** flow (RFC 8628): it needs
no redirect URI and does not register `heronite://`; the user types a code at
`microsoft.com/link`. Extra advantage: it works the same on Linux and Windows.

`[permissions.auth] web_login` does not help here: it stores cookies from a
page, not OAuth tokens.

## 5. Launching: what is really supported

- `launch.start` only launches a game that is already in the library.
- `StoreLaunchKind::uri` ends up in the sideload's `browser_url` and the host
  treats it as a **browser game**: `build_browser` (in
  `crates/launch/src/plan/build.rs`) only accepts `http(s)://` or a host
  without a scheme. `minecraft://` does **not** open: Play answers "Unsupported
  browser game URL".
- `StoreLaunchKind::exec` requires an absolute path that exists; without
  `[permissions.files]` the extension cannot discover it.
- `games.addLocal` requires a folder handle granted by the user; it is not
  usable to detect installations automatically.
- The extension cannot know whether an Xbox game is installed: on Windows the
  native integration knows, because it reads the packages.

v1 launch decisions:

| Case | Linux | Windows |
| --- | --- | --- |
| Minecraft Java | `exec` with the launcher path the user configures, `installed: true`; without a path, `launch: none`, `installed: false` and a `handoff` plan to the download page | same |
| Owned Bedrock/Dungeons/Dungeons II/Legends | `launch: none`, `installed: false`, `handoff` plan to their page | same, with `ms-windows-store://` if the setting is on |
| Xbox history game | `launch: none`, `installed: false`, `handoff` plan to the web page | `launch: none`, `installed: false`, `handoff` plan to `ms-windows-store://` |
| Game installed on Windows | handled by native Heronite; the extension creates no card | same |
| Game already on Steam/Epic/GOG | not duplicated; Xbox badge and "Open Microsoft Store page" menu | same |

The extension does not lie about `installed`: except for Minecraft Java (with
the launcher executable configured), its entries are "not installed". The
install plan points to the Store page, but **Heronite 2.1.0 does not run it**:
`library_write.rs` saves it in `extInstallPlan` and no code in `actions.rs`
reads it; `runtime.install` only handles Steam/Epic and answers "This game has
no install action." That is why v1 is listing + Minecraft Java. For games that
already exist in another store, the extension's `game_menu` opens their web
page with `auth.openBrowser` (HTTPS only). When the host starts running the
plans, Install will open the Store without changing the extension.

That menu is not offered for the extension's own entries: the `game_menu`
`when` can only read per-game data published with `data.setGame`, and writing
it for thousands of entries triggers `recompute_badges` on every write; there
is also no `data.getGame` for the command to resolve the URL. The
`gameKey -> page` map is saved in `storage` only for games that already exist
in another store, which are few.

The `owned` data key has `sync = true`: the host saves it in the extension's
`synced.json` and publishes it again when registering it, so the badge and the
menu stay there after a restart (and travel with Heronite Sync) without waiting
for the next sync. On sign-out it is set to `null` for each marked game and
they disappear.

The host does not expose the platform to the script, so the settings have a
"This computer runs Windows" switch (off by default) that chooses between
`ms-windows-store://pdp/?productid=...` and the web page in the install plan.
Minecraft Java uses another text setting with the launcher's absolute path: it
is saved as `launch: exec` and the host checks that the file exists when Play
is pressed.

## 6. Confirmed endpoints and data

The extension's chain matches Heronite's native code:

- Microsoft OAuth (the extension: device code at
  `login.microsoftonline.com/consumers`, scope `XboxLive.signin offline_access`).
- `POST user.auth.xboxlive.com/user/authenticate` with `RpsTicket: "d=<token>"`,
  `x-xbl-contract-version: 1`.
- `POST xsts.auth.xboxlive.com/xsts/authorize` with `SandboxId: "RETAIL"` and
  `RelyingParty: "http://xboxlive.com"`. It returns `Token`, `NotAfter` and
  `DisplayClaims.xui[0]` with `uhs`, `xid` (XUID) and `gtg` (gamertag); that is
  why the extension does **not** request the profile from
  `profile.xboxlive.com`.
- `GET titlehub.xboxlive.com/users/xuid(<xuid>)/titles/titlehistory/decoration/detail,achievement,image,scid,productId?maxItems=1000`
  with `Authorization: XBL3.0 x=<uhs>;<xsts>` and `x-xbl-contract-version: 2`.
  The decorations are lowercase, as in the native code. The history is what has
  been played, not everything bought.
- `POST userstats.xboxlive.com/batch` with `MinutesPlayed` (batches of 100) for
  play time, also like the native code.
- Minecraft: XSTS with `RelyingParty: rp://api.minecraftservices.com/` →
  `POST api.minecraftservices.com/authentication/login_with_xbox` with
  `identityToken: "XBL3.0 x=<uhs>;<token>"` → `GET /entitlements/mcstore` and
  `GET /minecraft/profile` with Bearer.
- Entitlement names used: `game_minecraft`/`product_minecraft` (Java),
  anything with `bedrock` (Bedrock), `game_dungeons`/`product_dungeons`,
  `game_dungeons_ii`/`product_dungeons_ii` (or any `dungeons` followed by
  `2`/`ii`, because the Dungeons II name is not stable yet) and
  `game_legends`/`product_legends`. The Store pages for the informational
  entries are Minecraft for Windows (`9NBLGGH2JHXJ`), Dungeons
  (`9NB6BVL3MTG4`), Dungeons II (`9P5786PJB9RP`) and Legends (`9NF0D13RPX5L`).
- Titles with `type = "Game"` and `devices` containing `PC` are the ones a PC
  can install. By default the extension only adds those; the "Include apps and
  console-only games" setting shows the rest.
- Useful error code: `2148916233` = the account has no Xbox profile;
  `2148916238` = family restrictions.

## 7. Confirmed limits and permissions

- `http.*` may carry its own headers (`Authorization`, `x-xbl-contract-version`);
  only `host`, `cookie`, `content-length`, `transfer-encoding`, `connection`,
  `proxy-*` are forbidden.
- Per-call budget: 32 requests and 6 MiB. `backgroundTick`: 300 s.
- `[permissions.background] every` minimum 15 min; `rate` maximum 10/s.
- `ui`, `settings`, `storage`, `data`, `log`, `assets`, `text` and `app` are
  always granted; there is no permission table for them.
- `[permissions.network] hosts` accepts `*.xboxlive.com` (subdomains, not the
  root domain). The endpoints used are all subdomains.
- Secrets (`secrets.*`) go to the system keyring and require
  `[permissions.auth] secrets = true`.
- `[[data]] key` must start with a lowercase letter and use only lowercase
  letters, digits, `_` and `.` (that is why the key is `last_sync`, not
  `lastSync`).
- The headers of a `schedule` are `delay_ms` and `action` (serde does not
  rename the enum variant fields).

## 8. Real validation

The Linux CLI extracted from the 2.1.0 AppImage
(`heronite-rs ext check xbox-store`) loads the manifest and **also imports and
compiles the modules**. With this extension:

```text
Microsoft / Xbox 0.1.0 (xbox-store) by Pinox
ok: it would install
```

`heronite-rs ext pack xbox-store dist` generates
`xbox-store-0.1.0.heronite-ext` (SHA-256
`ad71accb44495537fad951f3da3619055291ed120fc4f750db1a2ab5517e2ff2`). The logic
is also tested with the repository's test bench (`node tests/test.mjs`), which
simulates `ctx.call`, the XSTS chain (including the user token reused across
relying parties), titlehub, `userstats`, `store.sync`, deduplication, the
badge, the "Open Microsoft Store page" menu and the page actions.

## 9. License

Heronite is GPL-3.0. Extensions run in a separate process and do not link code
with the launcher, so there is no technical GPL obligation. GPL-3.0 is used to
align with the plan and the project; the included `LICENSE` is the GPL-3.0
text.

## 10. What still depends on third parties

- **Entra registration**: each user (or the publisher) must create a
  "Personal Microsoft accounts only" app with *public client flows* and put its
  Client ID in the settings. It cannot be automated from the extension.
- **Minecraft API**: a new app receives `403` until Microsoft approves access.
  The extension detects it and keeps working without the Minecraft part.
- **Titlehub** returns the history of played titles, not "everything bought".
  The extension documents it in the interface and combines titlehub +
  Minecraft entitlements.
