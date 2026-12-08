// Minecraft: login with Xbox, the Store entitlements and the Java profile.
// A new Microsoft app receives 403 from these endpoints until Microsoft
// approves it: that is reported, not thrown, so the rest of the sync goes on.

import { invalidateXsts, xstsToken } from "./auth.js";
import { getJson, postJson } from "./http.js";
import { cleanLine } from "./util.js";

let cache = null;

/** Whether the entitlements name `name` of the Minecraft Store. */
function has(names, ...wanted) {
  return wanted.some((w) => names.includes(w));
}

async function fetch(ctx) {
  const token = await xstsToken(ctx, "rp://api.minecraftservices.com/");

  const login = await postJson(
    ctx,
    "https://api.minecraftservices.com/authentication/login_with_xbox",
    { identityToken: `XBL3.0 x=${token.uhs};${token.token}` },
    {},
    20000,
  );

  if (login.status === 403) {
    return {
      available: false,
      reason: "Microsoft no ha autorizado la API de Minecraft para este Client ID.",
    };
  }
  if (login.status === 401) {
    invalidateXsts();
    return { available: false, reason: "Xbox rechazó la sesión de Minecraft; inténtalo de nuevo." };
  }
  if (login.status === 429) {
    return { available: false, reason: "La API de Minecraft está limitando las peticiones." };
  }
  if (login.status !== 200 || !login.data?.access_token) {
    return { available: false, reason: `La API de Minecraft respondió ${login.status}.` };
  }

  const headers = { Authorization: `Bearer ${String(login.data.access_token)}`, Accept: "application/json" };
  const [entitlements, profile] = await Promise.all([
    getJson(ctx, "https://api.minecraftservices.com/entitlements/mcstore", headers),
    getJson(ctx, "https://api.minecraftservices.com/minecraft/profile", headers),
  ]);

  if (entitlements.status === 401 || entitlements.status === 403) {
    return {
      available: false,
      reason: "Microsoft no ha autorizado la API de Minecraft para este Client ID.",
    };
  }

  const names = (Array.isArray(entitlements.data?.items) ? entitlements.data.items : [])
    .map((item) => String(item?.name ?? "").toLowerCase())
    .filter(Boolean);

  const javaProfile =
    profile.status === 200 && profile.data?.name
      ? { name: cleanLine(profile.data.name), id: String(profile.data.id ?? "") }
      : null;

  return {
    available: true,
    reason: "",
    names,
    java: has(names, "game_minecraft", "product_minecraft"),
    bedrock: names.some((name) => name.includes("bedrock")),
    dungeons: has(names, "game_dungeons", "product_dungeons"),
    // Dungeons II is new enough that the entitlement name is not settled:
    // accept any "dungeons" followed by 2/II.
    dungeons2: names.some((name) => /(?:^|_)dungeons?[_. -]?(?:2|ii|two)(?:_|$)/.test(name)),
    legends: has(names, "game_legends", "product_legends"),
    gamePass: names.some((name) => name.includes("game_pass") || name.includes("gamepass")),
    profile: javaProfile,
  };
}

/** The account's Minecraft state, asked again at most once an hour. */
export async function fetchMinecraft(ctx, { force = false } = {}) {
  const token = await xstsToken(ctx);
  const now = Date.now();
  if (!force && cache && cache.xuid === token.xuid && cache.expiresAt > now) {
    return cache.value;
  }
  const value = await fetch(ctx);
  cache = { xuid: token.xuid, expiresAt: now + 60 * 60e3, value };
  return value;
}
