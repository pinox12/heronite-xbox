// Banco de pruebas de la extensión Microsoft / Xbox.
//
// No habla con Microsoft ni con Xbox: `makeCtx` simula las llamadas del host
// (`ctx.call`) y las respuestas HTTP, y comprueba lo que la extensión pide,
// guarda y publica. Se ejecuta con `node tests/test.mjs` (o `npm test`).

import assert from "node:assert/strict";

import { invalidateXsts } from "../xbox-store/src/auth.js";
import {
  minecraftBedrockEntry,
  minecraftJavaEntry,
  wantedTitle,
  webStoreUrl,
  xboxEntry,
} from "../xbox-store/src/catalog.js";
import { runSync, signOut } from "../xbox-store/src/sync.js";
import { onCommand } from "../xbox-store/main.js";

// ---------------------------------------------------------------------------
// Simulador del host.

let nextXuid = 1000;

function json(data, status = 200) {
  return { status, body: JSON.stringify(data) };
}

function isoIn(hours) {
  return new Date(Date.now() + hours * 3600e3).toISOString();
}

function makeCtx(options = {}) {
  const ctx = {
    titles: options.titles ?? [],
    library: options.library ?? [],
    minecraft: options.minecraft ?? null,
    minutes: options.minutes ?? {},
    account: options.account ?? { xuid: String(nextXuid++), gamertag: "Player" },
    settings: {
      clientId: "client-1",
      minecraftLauncher: "",
      dedupe: true,
      windowsStore: false,
      includeApps: false,
      minecraft: true,
      ...(options.settings ?? {}),
    },
    state: { ...(options.storage ?? {}) },
    secret: { msRefreshToken: "refresh-1", ...(options.secrets ?? {}) },
    calls: [],
    synced: [],
    syncCalls: [],
    removed: [],
    badges: [],
    notifications: [],
    opened: [],
    surfaces: [],
    logs: [],
    data: {},
  };

  function fakeGet(args) {
    const url = String(args.url);
    if (url.includes("titlehub.xboxlive.com")) {
      const parsed = new URL(url);
      const skip = Number(parsed.searchParams.get("skipItems") ?? 0);
      const max = Number(parsed.searchParams.get("maxItems") ?? 1000);
      return json({ titles: ctx.titles.slice(skip, skip + max) });
    }
    if (url.includes("api.minecraftservices.com/entitlements/mcstore")) {
      if (!ctx.minecraft) return json({ error: "forbidden" }, 403);
      const items = (ctx.minecraft.names ?? []).map((name) => ({ name }));
      return json({ items });
    }
    if (url.includes("api.minecraftservices.com/minecraft/profile")) {
      return ctx.minecraft?.profile ? json(ctx.minecraft.profile) : json({}, 404);
    }
    throw new Error(`GET inesperado: ${url}`);
  }

  function fakePost(args) {
    const url = String(args.url);
    if (url.includes("login.microsoftonline.com")) {
      return json({ access_token: "ms-access", refresh_token: "refresh-2", expires_in: 3600 });
    }
    if (url.includes("user.auth.xboxlive.com")) {
      return json({
        Token: "user-token",
        NotAfter: isoIn(24),
        DisplayClaims: { xui: [{ uhs: "uhs-1" }] },
      });
    }
    if (url.includes("xsts.auth.xboxlive.com")) {
      return json({
        Token: "xsts-token",
        NotAfter: isoIn(4),
        DisplayClaims: {
          xui: [{ uhs: "uhs-1", xid: ctx.account.xuid, gtg: ctx.account.gamertag }],
        },
      });
    }
    if (url.includes("api.minecraftservices.com/authentication/login_with_xbox")) {
      return ctx.minecraft ? json({ access_token: "mc-token" }) : json({ error: "forbidden" }, 403);
    }
    if (url.includes("userstats.xboxlive.com/batch")) {
      let body = args.body;
      if (typeof body === "string") {
        try {
          body = JSON.parse(body);
        } catch {
          body = {};
        }
      }
      const stats = (body?.stats ?? []).map((stat) => ({
        titleid: stat.titleid,
        value: Number(ctx.minutes[stat.titleid] ?? 0),
      }));
      return json({ statlistscollection: [{ stats }] });
    }
    throw new Error(`POST inesperado: ${url}`);
  }

  ctx.call = async (name, args = {}) => {
    ctx.calls.push(name);
    switch (name) {
      case "settings.get":
        return ctx.settings[args.key];
      case "secrets.has":
        return typeof ctx.secret[args.key] === "string" && ctx.secret[args.key].length > 0;
      case "secrets.get":
        return ctx.secret[args.key] ?? null;
      case "secrets.set":
        ctx.secret[args.key] = String(args.value);
        return true;
      case "secrets.delete":
        delete ctx.secret[args.key];
        return true;
      case "storage.get":
        return ctx.state[args.key] ?? null;
      case "storage.set":
        ctx.state[args.key] = args.value;
        return true;
      case "storage.delete":
        delete ctx.state[args.key];
        return true;
      case "games.query":
        return Number(args.offset) === 0 ? ctx.library : [];
      case "store.sync":
        ctx.syncCalls.push(args.games);
        ctx.synced.push(...args.games);
        return { added: args.games.length, updated: 0 };
      case "store.removeOwned":
        ctx.removed.push(...args.keys);
        return { removed: args.keys.length };
      case "data.setGame":
        ctx.badges.push({ ...args });
        return true;
      case "data.set":
        ctx.data[args.key] = args.value;
        return true;
      case "ui.notify":
        ctx.notifications.push(args);
        return true;
      case "ui.openSurface":
        ctx.surfaces.push(args.surface);
        return true;
      case "auth.openBrowser":
        ctx.opened.push(String(args.url));
        return true;
      case "log.warn":
      case "log.debug":
        ctx.logs.push(args.message);
        return true;
      case "http.get":
        return fakeGet(args);
      case "http.post":
        return fakePost(args);
      default:
        throw new Error(`llamada al host inesperada: ${name}`);
    }
  };

  return ctx;
}

// Títulos de ejemplo, con la forma que devuelve titlehub.
function title(overrides = {}) {
  return {
    titleId: "1",
    name: "Halo Infinite",
    type: "Game",
    devices: ["PC", "XboxOne"],
    productId: "9AAAAAAA",
    displayImage: "https://store-images.s-microsoft.com/image/apps.1",
    detail: { isDlc: false },
    ...overrides,
  };
}

function byTitle(ctx, name) {
  return ctx.synced.find((game) => game.title === name);
}

// ---------------------------------------------------------------------------
// Pruebas.

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("sincroniza títulos de PC y Minecraft, y deja fuera apps, DLC y consola", async () => {
  const ctx = makeCtx({
    titles: [
      title({ titleId: "1", name: "Halo Infinite", productId: "9AAAAAAA" }),
      title({ titleId: "2", name: "Forza Horizon 5", productId: "9BBBBBBB", devices: ["PC"] }),
      title({ titleId: "3", name: "Solo consola", devices: ["XboxOne"] }),
      title({ titleId: "4", name: "Una app", type: "Application" }),
      title({ titleId: "5", name: "Un DLC", detail: { isDlc: true } }),
    ],
    minutes: { "1": 120 },
    minecraft: { names: ["game_minecraft"], profile: { name: "Steve" } },
  });

  const result = await runSync(ctx);

  assert.equal(result.entries, 3);
  assert.deepEqual(
    ctx.synced.map((game) => game.title),
    ["Minecraft: Java Edition", "Halo Infinite", "Forza Horizon 5"],
  );

  const java = byTitle(ctx, "Minecraft: Java Edition");
  assert.equal(java.installed, false);
  assert.deepEqual(java.launch, { kind: "none" });
  assert.equal(java.installPlan.uri, "https://www.minecraft.net/en-us/download");
  assert.equal(java.extra.profileName, "Steve");

  const halo = byTitle(ctx, "Halo Infinite");
  assert.equal(halo.installed, false);
  assert.deepEqual(halo.launch, { kind: "none" });
  assert.equal(halo.platform, "windows");
  assert.equal(halo.playtimeMins, 120);
  assert.equal(halo.coverUrl, "https://store-images.s-microsoft.com/image/apps.1");

  assert.equal(ctx.syncCalls.length, 1);
  assert.equal(ctx.state.sync.total, 3);
  assert.equal(ctx.state.sync.known.length, 3);
  assert.equal(ctx.data.status.tone, "success");
  assert.match(ctx.data.last_sync.text, /3 juegos de Xbox/);
});

test("no duplica un juego de Steam: lo marca y guarda su ficha de la Store", async () => {
  const ctx = makeCtx({
    titles: [title()],
    library: [{ key: "steam:halo", appName: "steam_halo", store: "steam", title: "Halo Infinite" }],
  });

  const result = await runSync(ctx);

  assert.equal(result.entries, 0);
  assert.equal(result.matched, 1);
  assert.equal(ctx.synced.length, 0);
  assert.deepEqual(ctx.badges, [{ gameKey: "steam:halo", key: "owned", value: true }]);
  assert.equal(ctx.state.sync.pages["steam:halo"], webStoreUrl("9AAAAAAA"));
  assert.deepEqual(ctx.state.sync.badged, ["steam:halo"]);
});

test("una tarjeta de la biblioteca nativa de Xbox no recibe la insignia", async () => {
  const ctx = makeCtx({
    titles: [title()],
    library: [{ key: "xbox:halo", appName: "xbox_halo", store: "xbox", title: "Halo Infinite" }],
  });

  const result = await runSync(ctx);

  assert.equal(result.matched, 1);
  assert.equal(ctx.badges.length, 0);
  assert.equal(ctx.state.sync.badged.length, 0);
  assert.equal(Object.keys(ctx.state.sync.pages).length, 0);
});

test("un juego oculto no recibe insignia; una tarjeta visible gana a la oculta", async () => {
  const hidden = makeCtx({
    titles: [title()],
    library: [{ key: "steam:halo", appName: "steam_halo", store: "steam", title: "Halo Infinite", hidden: true }],
  });
  await runSync(hidden);
  assert.equal(hidden.badges.length, 0);

  const both = makeCtx({
    titles: [title()],
    library: [
      { key: "steam:halo", appName: "steam_halo", store: "steam", title: "Halo Infinite", hidden: true },
      { key: "gog:halo", appName: "gog_halo", store: "gog", title: "Halo Infinite" },
    ],
  });
  await runSync(both);
  assert.deepEqual(both.badges, [{ gameKey: "gog:halo", key: "owned", value: true }]);
});

test("las entradas de la propia extensión no cuentan como duplicados", async () => {
  const ctx = makeCtx({
    titles: [title()],
    library: [
      { key: "sideload:1", appName: "ext-xbox-0123456789abcdef", store: "sideload", title: "Halo Infinite" },
    ],
  });

  const result = await runSync(ctx);

  assert.equal(result.entries, 1);
  assert.equal(ctx.badges.length, 0);
});

test("el historial \"Minecraft\" no eclipsa la entrada de Java Edition", async () => {
  const ctx = makeCtx({
    titles: [title({ titleId: "77", name: "Minecraft", devices: ["PC"] })],
    minecraft: { names: ["game_minecraft"], profile: { name: "Alex" } },
  });

  await runSync(ctx);

  assert.deepEqual(
    ctx.synced.map((game) => game.storeGameId),
    ["minecraft-java"],
  );
  assert.equal(ctx.state.sync.total, 1);
});

test("la ruta del lanzador decide cómo se abre Java Edition", () => {
  const linux = minecraftJavaEntry({ launcher: "/usr/bin/minecraft-launcher" });
  assert.equal(linux.platform, "linux");
  assert.equal(linux.installed, true);
  assert.deepEqual(linux.launch, { kind: "exec", path: "/usr/bin/minecraft-launcher" });

  const windows = minecraftJavaEntry({ launcher: "C:\\Games\\MinecraftLauncher.exe" });
  assert.equal(windows.platform, "windows");

  const informational = minecraftJavaEntry({});
  assert.equal(informational.installed, false);
  assert.equal(informational.installPlan.kind, "handoff");
});

test("las entradas de Xbox usan el enlace de la Store según la plataforma", () => {
  const web = xboxEntry(title(), { windows: false });
  assert.equal(web.installPlan.uri, webStoreUrl("9AAAAAAA"));

  const storeApp = xboxEntry(title(), { windows: true });
  assert.equal(storeApp.installPlan.uri, "ms-windows-store://pdp/?productid=9AAAAAAA");

  const bedrock = minecraftBedrockEntry({ windows: true });
  assert.equal(bedrock.platform, "windows");
  assert.equal(bedrock.extra.productId, "9NBLGGH2JHXJ");
});

test("wantedTitle filtra apps, DLC, demos y títulos solo de consola", () => {
  assert.equal(wantedTitle(title()), true);
  assert.equal(wantedTitle(title({ devices: ["XboxOne"] })), false);
  assert.equal(wantedTitle(title({ devices: ["XboxOne"] }), { all: true }), true);
  assert.equal(wantedTitle(title({ type: "Application" })), false);
  assert.equal(wantedTitle(title({ type: "Application" }), { all: true }), true);
  assert.equal(wantedTitle(title({ detail: { isDlc: true } }), { all: true }), false);
  assert.equal(wantedTitle(title({ type: "Demo" }), { all: true }), false);
});

test("un historial vacío con la misma cuenta no borra la biblioteca", async () => {
  const ctx = makeCtx({ titles: [title()] });
  await runSync(ctx);
  const kept = ctx.state.sync;

  ctx.titles = [];
  await assert.rejects(runSync(ctx), (error) => error.code === "titlehub_empty");

  assert.equal(ctx.syncCalls.length, 1);
  assert.equal(ctx.removed.length, 0);
  assert.deepEqual(ctx.state.sync, kept);
});

test("otra cuenta con historial vacío retira lo que añadió la anterior", async () => {
  const ctx = makeCtx({
    titles: [],
    account: { xuid: "222", gamertag: "Nueva" },
    storage: {
      account: { xuid: "111", gamertag: "Antigua" },
      sync: { total: 1, known: ["xbox-title-1"], badged: ["steam:old"] },
    },
  });

  const result = await runSync(ctx);

  assert.equal(result.entries, 0);
  assert.deepEqual(ctx.removed, ["xbox-title-1"]);
  assert.deepEqual(ctx.badges, [{ gameKey: "steam:old", key: "owned", value: null }]);
  assert.equal(ctx.state.account.xuid, "222");
});

test("openStore abre la ficha guardada y avisa si no hay ninguna", async () => {
  const ctx = makeCtx({
    secrets: { msRefreshToken: null },
    storage: { sync: { pages: { "steam:halo": "https://www.microsoft.com/store/apps/9AAAAAAA" } } },
  });

  const ok = await onCommand({ command: "openStore", gameKey: "steam:halo" }, ctx);
  assert.equal(ok.ok, true);
  assert.deepEqual(ctx.opened, ["https://www.microsoft.com/store/apps/9AAAAAAA"]);

  const missing = await onCommand({ command: "openStore", gameKey: "steam:other" }, ctx);
  assert.equal(missing.ok, false);
  assert.match(ctx.notifications.at(-1).message, /Sincroniza/);
});

test("cerrar sesión retira juegos, insignias y lo guardado", async () => {
  const ctx = makeCtx({
    storage: {
      account: { xuid: "111", gamertag: "Antigua" },
      sync: { known: ["xbox-title-1", "xbox-title-2"], badged: ["steam:halo"] },
    },
  });

  await signOut(ctx);

  assert.deepEqual(ctx.removed, ["xbox-title-1", "xbox-title-2"]);
  assert.deepEqual(ctx.badges, [{ gameKey: "steam:halo", key: "owned", value: null }]);
  assert.equal("msRefreshToken" in ctx.secret, false);
  assert.equal("account" in ctx.state, false);
  assert.equal("sync" in ctx.state, false);
  assert.equal(ctx.data.status.tone, "muted");
});

test("una sincronización en curso se comparte en vez de repetirse", async () => {
  const ctx = makeCtx({ titles: [title()] });

  const first = runSync(ctx);
  const second = runSync(ctx);
  assert.equal(first, second);
  await first;

  assert.equal(ctx.syncCalls.length, 1);
});

// ---------------------------------------------------------------------------

for (const { name, fn } of tests) {
  invalidateXsts();
  await fn();
  console.log(`ok - ${name}`);
}
console.log(`\nok: ${tests.length} pruebas superadas`);
