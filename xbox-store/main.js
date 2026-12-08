// Microsoft / Xbox: a Heronite store extension.
//
// Handlers: the commands of the contextual palette and settings page, the
// account page, the cached status at startup, and the 6-hour background sync.

import { hasSession } from "./src/auth.js";
import { loadSync, publishCachedStatus, publishLastSync } from "./src/state.js";
import { runSync, signOut, userFacingError } from "./src/sync.js";
import { accountSurface } from "./src/ui.js";

async function syncNow(ctx) {
  if (!(await hasSession(ctx))) {
    await ctx.call("ui.notify", { message: "Inicia sesión con Microsoft en la página de la extensión." });
    await ctx.call("ui.openSurface", { surface: "account" });
    return { ok: false, reason: "no-session" };
  }
  try {
    const result = await runSync(ctx, { trigger: "manual" });
    const linked = result.matched > 0 ? ` · ${result.matched} ya en tu biblioteca` : "";
    await ctx.call("ui.notify", {
      message: `Microsoft / Xbox: ${result.entries} juegos sincronizados${linked}.`,
    });
    return { ok: true, entries: result.entries, matched: result.matched };
  } catch (e) {
    const message = userFacingError(e);
    await ctx.call("log.warn", { message: `sincronización: ${message}` });
    await ctx.call("ui.notify", { message: `Microsoft / Xbox: ${message}`, tone: "warning" });
    return { ok: false, error: message };
  }
}

async function signOutNow(ctx) {
  if (!(await hasSession(ctx))) {
    await ctx.call("ui.notify", { message: "No hay ninguna sesión de Microsoft abierta." });
    return { ok: true, already: true };
  }
  await signOut(ctx);
  await ctx.call("ui.notify", { message: "Sesión de Microsoft cerrada y juegos de Xbox retirados." });
  return { ok: true };
}

/** The Microsoft Store page of a game also on Xbox (the `game_menu` action). */
async function openStoreNow(ctx, gameKey) {
  const key = String(gameKey ?? "").trim();
  const sync = await loadSync(ctx);
  const page = key && sync?.pages && typeof sync.pages === "object" ? sync.pages[key] : "";
  if (!page) {
    await ctx.call("ui.notify", {
      message: "Este juego no tiene una ficha de Microsoft Store guardada. Sincroniza la biblioteca.",
    });
    return { ok: false, reason: "no-page" };
  }
  try {
    await ctx.call("auth.openBrowser", { url: String(page) });
    return { ok: true };
  } catch (e) {
    const message = userFacingError(e);
    await ctx.call("log.warn", { message: `abriendo la ficha de la Store: ${message}` });
    await ctx.call("ui.notify", { message: `No se pudo abrir la ficha: ${message}`, tone: "warning" });
    return { ok: false, error: message };
  }
}

export async function onCommand(payload, ctx) {
  const command = String(payload?.command ?? "");
  switch (command) {
    case "sync":
      return await syncNow(ctx);
    case "account":
      await ctx.call("ui.openSurface", { surface: "account" });
      return { ok: true };
    case "signOut":
      return await signOutNow(ctx);
    case "openStore":
      return await openStoreNow(ctx, payload?.gameKey);
    default:
      return { ok: false, reason: `comando desconocido: ${command}` };
  }
}

export async function onSurface(payload, ctx) {
  if (payload?.surface !== "account") return {};
  return await accountSurface(payload, ctx);
}

export async function onEvent({ name }, ctx) {
  if (name === "startup") {
    await publishCachedStatus(ctx);
  }
  return { ok: true };
}

export async function backgroundTick(_, ctx) {
  if (!(await hasSession(ctx))) return { ok: true, skipped: "sin sesión" };
  try {
    const result = await runSync(ctx, { trigger: "auto" });
    return { ok: true, entries: result.entries, matched: result.matched };
  } catch (e) {
    const message = userFacingError(e);
    await ctx.call("log.warn", { message: `sincronización en segundo plano: ${message}` });
    await publishLastSync(ctx, { tone: "warning", text: `No se pudo sincronizar: ${message}` });
    return { ok: false, error: message };
  }
}
