// What the extension keeps between runs, in `storage` (never tokens: those go
// to `secrets`), and the two status lines shown in its settings.

import { formatDateTime } from "./util.js";

const ACCOUNT_KEY = "account";
const SYNC_KEY = "sync";

export async function loadAccount(ctx) {
  const value = await ctx.call("storage.get", { key: ACCOUNT_KEY });
  return value && typeof value === "object" ? value : null;
}

export async function saveAccount(ctx, account) {
  try {
    await ctx.call("storage.set", { key: ACCOUNT_KEY, value: account });
  } catch (e) {
    await ctx.call("log.warn", { message: `guardando la cuenta: ${e}` });
  }
}

export async function loadSync(ctx) {
  const value = await ctx.call("storage.get", { key: SYNC_KEY });
  return value && typeof value === "object" ? value : null;
}

export async function saveSync(ctx, sync) {
  try {
    await ctx.call("storage.set", { key: SYNC_KEY, value: sync });
  } catch (e) {
    await ctx.call("log.warn", { message: `guardando la sincronización: ${e}` });
  }
}

export async function clearStorage(ctx) {
  for (const key of [ACCOUNT_KEY, SYNC_KEY]) {
    try {
      await ctx.call("storage.delete", { key });
    } catch {
      // Nothing kept is the same as nothing to delete.
    }
  }
}

export async function publishStatus(ctx, value) {
  await ctx.call("data.set", { key: "status", value });
}

export async function publishLastSync(ctx, value) {
  await ctx.call("data.set", { key: "last_sync", value });
}

/** The status lines again from what was kept, without touching the network. */
export async function publishCachedStatus(ctx) {
  const [connected, account, sync] = await Promise.all([
    ctx.call("secrets.has", { key: "msRefreshToken" }),
    loadAccount(ctx),
    loadSync(ctx),
  ]);
  if (!connected) {
    await publishStatus(ctx, { tone: "muted", text: "Sin sesión: inicia sesión con tu cuenta Microsoft." });
  } else {
    const who = account?.gamertag ? `Conectado como ${account.gamertag}` : "Cuenta Microsoft conectada";
    await publishStatus(ctx, { tone: "success", text: `${who}.` });
  }
  if (sync?.at) {
    const games = Number(sync.total) || 0;
    const matched = Number(sync.matched) || 0;
    const extra = matched > 0 ? ` · ${matched} ya estaban en la biblioteca` : "";
    await publishLastSync(ctx, { tone: "info", text: `${formatDateTime(sync.at)} · ${games} juegos${extra}.` });
  } else {
    await publishLastSync(ctx, { tone: "muted", text: "Todavía no se ha sincronizado la biblioteca." });
  }
}
