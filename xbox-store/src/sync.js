// The whole sync: account -> title history -> Minecraft -> store.sync, with
// duplicates linked instead of created twice.

import { AuthError, clearSession, hasSession } from "./auth.js";
import { fetchAccount, fetchMinutes, fetchTitles } from "./xbox.js";
import { fetchMinecraft } from "./minecraft.js";
import {
  minecraftAliases,
  minecraftBedrockEntry,
  minecraftDungeons2Entry,
  minecraftDungeonsEntry,
  minecraftJavaEntry,
  minecraftLegendsEntry,
  wantedTitle,
  webStoreUrl,
  xboxEntry,
} from "./catalog.js";
import { readSettings } from "./settings.js";
import {
  clearStorage,
  loadAccount,
  loadSync,
  publishLastSync,
  publishStatus,
  saveAccount,
  saveSync,
} from "./state.js";
import { breathe, clip, errText, formatDateTime, normalizeTitle } from "./util.js";

const LIBRARY_PAGE = 500;
/** `store.sync` refuses more than 5.000 games; leave room for Minecraft. */
const MAX_GAMES = 4950;

/** The message a person can act on for `e` (short enough for a banner). */
export function userFacingError(e) {
  return clip(errText(e), 300);
}

/** A store copied into the library ranks higher than a sideloaded one. */
function rank(store) {
  if (store === "xbox") return 3;
  if (store === "sideload") return 1;
  return 2;
}

/**
 * Every game not owned by this extension, by normalized title, preferring the
 * native Xbox entry (so it is not badged) and then a real store over a
 * sideloaded one.
 */
async function libraryIndex(ctx) {
  const byTitle = new Map();
  for (let offset = 0; ; offset += LIBRARY_PAGE) {
    const page = await ctx.call("games.query", { projection: [], limit: LIBRARY_PAGE, offset });
    const games = Array.isArray(page) ? page : [];
    for (const game of games) {
      const appName = String(game?.appName ?? "");
      // The extension's own entries are not duplicates of themselves.
      if (appName.startsWith("ext-xbox-") || !game?.key) continue;
      const title = normalizeTitle(game.title);
      if (!title) continue;
      const store = String(game.store ?? "");
      const hidden = game.hidden === true;
      const before = byTitle.get(title);
      const beforeHidden = before?.hidden === true;
      // A visible card is always worth more than a hidden one; among equals, a
      // real store beats a sideloaded copy and the native Xbox library wins.
      if (!before || (beforeHidden && !hidden) || (beforeHidden === hidden && rank(store) > rank(before.store))) {
        byTitle.set(title, { key: String(game.key), store, hidden });
      }
    }
    if (games.length < LIBRARY_PAGE) break;
    await breathe(offset + LIBRARY_PAGE, LIBRARY_PAGE);
  }
  return byTitle;
}

/**
 * A sync already under way: a background run and a click share one, so the
 * history is not read and written twice at once.
 */
let inFlight = null;

/** The sync [`runSync`] runs; see there. */
async function doSync(ctx, { trigger = "manual" } = {}) {
  const settings = await readSettings(ctx);

  // Fail before the network work if there is no session at all.
  if (!(await hasSession(ctx))) {
    throw new AuthError("Inicia sesión con tu cuenta Microsoft.", "login_required");
  }

  const account = await fetchAccount(ctx);

  let minecraft = null;
  if (settings.minecraft) {
    try {
      minecraft = await fetchMinecraft(ctx);
    } catch (e) {
      await ctx.call("log.warn", { message: `Minecraft: ${errText(e)}` });
    }
  }

  const previous = await loadSync(ctx);
  const previousAccount = await loadAccount(ctx);
  const titles = await fetchTitles(ctx);

  // An empty answer with a known library is far more likely a broken answer
  // than every game disappearing: keep what was synced instead of deleting it.
  // A different account may really have an empty history, so it is not kept.
  const sameAccount = !previousAccount?.xuid || previousAccount.xuid === account.xuid;
  if (titles.length === 0 && sameAccount && Array.isArray(previous?.known) && previous.known.length > 0) {
    throw new AuthError("Xbox no devolvió títulos; la biblioteca no se ha cambiado.", "titlehub_empty");
  }

  const wanted = titles.filter((title) => wantedTitle(title, { all: settings.includeApps }));

  // Play time is a bonus (five requests at most): a failure only leaves it out.
  let minutes = new Map();
  if (wanted.length > 0) {
    try {
      minutes = await fetchMinutes(ctx, wanted);
    } catch (e) {
      await ctx.call("log.debug", { message: `tiempo de juego de Xbox: ${errText(e)}` });
    }
  }

  const library = settings.dedupe ? await libraryIndex(ctx) : new Map();

  const entries = [];
  const ids = new Set();
  const titlesUsed = new Set();
  const matched = new Set();
  const badged = new Set();
  /** game key -> Microsoft Store page, for the menu action of matched games. */
  const pages = new Map();

  const add = (entry, aliases = []) => {
    if (!entry || ids.has(entry.storeGameId) || entries.length >= MAX_GAMES) return false;
    ids.add(entry.storeGameId);
    titlesUsed.add(normalizeTitle(entry.title));
    for (const alias of aliases) if (alias) titlesUsed.add(alias);
    entries.push(entry);
    return true;
  };

  /**
   * Adds `entry`, or links it to the game of another store that has the same
   * title instead of duplicating it. `matchAlso` names further titles the
   * library may use for the same game; the aliases of a Minecraft entry keep
   * the history's ambiguous "Minecraft" title from shadowing it.
   */
  const place = (entry, aliases = [], matchAlso = []) => {
    if (!entry || ids.has(entry.storeGameId)) return false;
    const folded = normalizeTitle(entry.title);
    if (titlesUsed.has(folded)) {
      ids.add(entry.storeGameId);
      return false;
    }
    let hit = settings.dedupe ? library.get(folded) : null;
    if (!hit && settings.dedupe) {
      for (const other of matchAlso) {
        hit = library.get(other);
        if (hit) break;
      }
    }
    if (hit) {
      matched.add(hit.key);
      // Heronite's native Xbox library owns this card already: an Xbox badge
      // would only repeat the store it already shows. A hidden game stays
      // untouched (it is not shown anywhere).
      if (hit.store !== "xbox" && !hit.hidden) {
        badged.add(hit.key);
        const page = webStoreUrl(entry.extra?.productId);
        if (page) pages.set(hit.key, page);
      }
      ids.add(entry.storeGameId);
      titlesUsed.add(folded);
      for (const alias of aliases) if (alias) titlesUsed.add(alias);
      return false;
    }
    return add(entry, aliases);
  };

  // Minecraft first: its Java entry launches the official launcher, and a
  // title history entry for the same game must not shadow it.
  if (settings.minecraft && minecraft?.available) {
    if (minecraft.java) {
      place(
        minecraftJavaEntry({
          profileName: minecraft.profile?.name ?? "",
          windows: settings.windowsStore,
          launcher: settings.minecraftLauncher,
        }),
        minecraftAliases["minecraft-java"],
        // Steam sells Java Edition simply as "Minecraft".
        ["minecraft"],
      );
    }
    if (minecraft.bedrock) {
      place(minecraftBedrockEntry({ windows: settings.windowsStore }), minecraftAliases["minecraft-bedrock"]);
    }
    if (minecraft.dungeons) place(minecraftDungeonsEntry({ windows: settings.windowsStore }));
    if (minecraft.dungeons2) place(minecraftDungeons2Entry({ windows: settings.windowsStore }));
    if (minecraft.legends) place(minecraftLegendsEntry({ windows: settings.windowsStore }));
  }

  let index = 0;
  for (const title of wanted) {
    if (entries.length >= MAX_GAMES) break;
    await breathe(index);
    index += 1;

    place(
      xboxEntry(title, {
        windows: settings.windowsStore,
        minutes: minutes.get(String(title?.titleId ?? "")) || 0,
      }),
    );
  }

  const report = await ctx.call("store.sync", { games: entries });

  // Games this extension had and no longer syncs (unplayed, unowned, or now
  // matched to a game of another store): removed only if it added them.
  const current = new Set(entries.map((entry) => entry.storeGameId));
  const stale = (Array.isArray(previous?.known) ? previous.known : []).filter((id) => !current.has(id));
  let removed = 0;
  if (stale.length > 0) {
    try {
      const answer = await ctx.call("store.removeOwned", { keys: stale });
      removed = Number(answer?.removed) || 0;
    } catch (e) {
      await ctx.call("log.warn", { message: `quitando juegos de Xbox: ${errText(e)}` });
    }
  }

  // The "Xbox" badge on the games of other stores that are also on Xbox.
  const beforeBadged = new Set(Array.isArray(previous?.badged) ? previous.badged : []);
  for (const key of beforeBadged) {
    if (!badged.has(key)) {
      try {
        await ctx.call("data.setGame", { gameKey: key, key: "owned", value: null });
      } catch (e) {
        await ctx.call("log.debug", { message: `insignia ${key}: ${errText(e)}` });
      }
    }
  }
  for (const key of badged) {
    if (!beforeBadged.has(key)) {
      try {
        await ctx.call("data.setGame", { gameKey: key, key: "owned", value: true });
      } catch (e) {
        await ctx.call("log.debug", { message: `insignia ${key}: ${errText(e)}` });
      }
    }
  }

  const now = Date.now();
  const old = previousAccount;
  const gamertag = account.gamertag || (old?.xuid === account.xuid ? old.gamertag : "") || "";
  const saved = {
    xuid: account.xuid,
    gamertag,
    minecraft: minecraft
      ? {
          available: minecraft.available === true,
          reason: minecraft.reason || "",
          java: minecraft.java === true,
          bedrock: minecraft.bedrock === true,
          dungeons: minecraft.dungeons === true,
          dungeons2: minecraft.dungeons2 === true,
          legends: minecraft.legends === true,
          gamePass: minecraft.gamePass === true,
          profileName: minecraft.profile?.name || "",
        }
      : old?.minecraft ?? null,
    at: now,
  };
  await saveAccount(ctx, saved);

  const added = Number(report?.added) || 0;
  const updated = Number(report?.updated) || 0;
  const pageMap = {};
  for (const [key, url] of pages) pageMap[key] = url;
  const sync = {
    at: now,
    trigger,
    total: entries.length,
    matched: matched.size,
    added,
    updated,
    removed,
    known: entries.map((entry) => entry.storeGameId),
    badged: [...badged],
    pages: pageMap,
  };
  await saveSync(ctx, sync);

  const who = gamertag ? `Conectado como ${gamertag}.` : "Cuenta de Xbox conectada.";
  await publishStatus(ctx, { tone: "success", text: who });
  const linked = matched.size > 0 ? ` · ${matched.size} ya en tu biblioteca` : "";
  await publishLastSync(ctx, {
    tone: "info",
    text: `${formatDateTime(now)} · ${entries.length} juegos de Xbox${linked}.`,
  });

  return { gamertag, entries: entries.length, matched: matched.size, added, updated, removed, minecraft };
}

/**
 * Syncs the account's library. Throws when the account or Xbox cannot be read;
 * a Minecraft 403 only leaves Minecraft out.
 */
export function runSync(ctx, options = {}) {
  if (inFlight) return inFlight;
  inFlight = doSync(ctx, options).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Closes the session: secrets, games added, badges and what was kept. */
export async function signOut(ctx) {
  // A sync under way would write the account and library again after this.
  if (inFlight) {
    try {
      await inFlight;
    } catch {
      // Whatever it failed with, signing out goes on.
    }
  }
  const sync = await loadSync(ctx);

  const keys = Array.isArray(sync?.known) ? sync.known : [];
  if (keys.length > 0) {
    try {
      await ctx.call("store.removeOwned", { keys });
    } catch (e) {
      await ctx.call("log.warn", { message: `quitando juegos de Xbox: ${errText(e)}` });
    }
  }
  for (const key of Array.isArray(sync?.badged) ? sync.badged : []) {
    try {
      await ctx.call("data.setGame", { gameKey: key, key: "owned", value: null });
    } catch {
      // A game no longer in the library has no badge to clear.
    }
  }

  await clearSession(ctx);
  await clearStorage(ctx);
  await publishStatus(ctx, { tone: "muted", text: "Sin sesión: inicia sesión con tu cuenta Microsoft." });
  await publishLastSync(ctx, { tone: "muted", text: "Todavía no se ha sincronizado la biblioteca." });
}
