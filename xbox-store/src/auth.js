// Microsoft Entra (device code) -> Xbox Live user token -> XSTS.
//
// Tokens live in memory only, except the refresh token, which the host keeps
// in the system keyring through `secrets.*`. Nothing here is ever logged.

import { postForm, postJson } from "./http.js";
import { cleanLine, clip, errText } from "./util.js";

const AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPE = "XboxLive.signin offline_access openid profile";
const REFRESH_SECRET = "msRefreshToken";

/** How long an answer is trusted when it does not say (the real one lasts ~4 h). */
const XSTS_FALLBACK_MS = 45 * 60e3;
/** The margin before an XSTS answer's own end at which it is renewed. */
const XSTS_MARGIN_MS = 10 * 60e3;
/** How long a user token is trusted when it does not say (the real one lasts ~14 days). */
const USER_TOKEN_FALLBACK_MS = 6 * 3600e3;
/** The margin before a user token's own end at which it is renewed. */
const USER_TOKEN_MARGIN_MS = 10 * 60e3;
/** No answer is trusted for longer than this, whatever it says. */
const MAX_TOKEN_MS = 12 * 3600e3;

/** When a token that ends at `until` stops being used, with a fallback if it did not say. */
function expiry(until, margin, fallback) {
  const now = Date.now();
  const end = isFinite(until) ? until - margin : now + fallback;
  return Math.max(now + 60e3, Math.min(end, now + MAX_TOKEN_MS));
}

/** `text` as milliseconds, even with seven fractional digits (.NET sends them). */
function timestamp(text) {
  const trimmed = String(text ?? "").replace(/(\.\d{3})\d+/, "$1");
  const ms = Date.parse(trimmed);
  return isFinite(ms) ? ms : NaN;
}

export class AuthError extends Error {
  constructor(message, code = "auth") {
    super(cleanLine(message));
    this.name = "AuthError";
    this.code = code;
  }
}

/** Microsoft access token: `{ value, expiresAt }`. */
let microsoft = null;
/** Xbox Live user token: `{ token, uhs, expiresAt }` (one per Microsoft token chain). */
let userToken = null;
/** XSTS answers by relying party: `{ token, uhs, xuid, gamertag, expiresAt }`. */
const xsts = new Map();

export async function clientIdOf(ctx) {
  const value = await ctx.call("settings.get", { key: "clientId" });
  return String(value ?? "").trim();
}

export async function hasSession(ctx) {
  return (await ctx.call("secrets.has", { key: REFRESH_SECRET })) === true;
}

/** Drops the cached Xbox tokens: the next request makes new ones. */
export function invalidateXsts() {
  xsts.clear();
  userToken = null;
}

export async function clearSession(ctx) {
  microsoft = null;
  xsts.clear();
  userToken = null;
  try {
    await ctx.call("secrets.delete", { key: REFRESH_SECRET });
  } catch {
    // Already gone is what we wanted.
  }
}

function describeOAuth(r) {
  const data = r?.data ?? {};
  const detail = data.error_description || data.error || r?.body || "";
  return clip(detail, 300) || `Microsoft respondió ${r?.status ?? 0}.`;
}

function xstsMessage(r) {
  const code = Number(r?.data?.XErr ?? r?.data?.xerr ?? 0);
  const known = {
    2148916227: "Xbox suspendió esta cuenta por infringir sus normas.",
    2148916229: "La cuenta está restringida y un tutor debe dar permiso.",
    2148916233: "La cuenta no tiene perfil de Xbox. Créalo en xbox.com y vuelve a intentarlo.",
    2148916234: "La cuenta no ha aceptado los términos de servicio de Xbox.",
    2148916235: "Xbox no está disponible en la región de esta cuenta.",
    2148916236: "La cuenta necesita una verificación de edad.",
    2148916237: "La cuenta necesita una verificación de edad.",
    2148916238: "La cuenta es de un menor y necesita la aprobación de un tutor.",
  };
  if (code && known[code]) return `${known[code]} (Xbox ${code})`;
  if (code) return `Xbox rechazó la cuenta (Xbox ${code}).`;
  if (r?.status === 401) return "Xbox rechazó la cuenta (401). Puede que no tenga perfil de Xbox.";
  if (r?.status === 429) return "Xbox está limitando las peticiones; espera un momento.";
  return `Xbox no pudo autorizar la cuenta (${r?.status ?? 0}).`;
}

async function acceptTokens(ctx, data, { fresh = false } = {}) {
  if (data?.refresh_token) {
    try {
      await ctx.call("secrets.set", { key: REFRESH_SECRET, value: String(data.refresh_token) });
    } catch (e) {
      throw new AuthError(`No se pudo guardar la sesión en el keyring: ${errText(e)}`, "keyring");
    }
  }
  const expiresIn = Math.max(60, Number(data?.expires_in) || 3600);
  microsoft = {
    value: String(data.access_token),
    // A minute of margin so a token is never used as it expires.
    expiresAt: Date.now() + Math.max(30, expiresIn - 60) * 1000,
  };
  // A new sign-in may be another account; a refresh is not.
  if (fresh) userToken = null;
  xsts.clear();
}

/** Microsoft access token, refreshed with the keyring's refresh token. */
export async function microsoftToken(ctx) {
  if (microsoft && microsoft.expiresAt > Date.now()) return microsoft.value;

  const clientId = await clientIdOf(ctx);
  if (!clientId) throw new AuthError("Falta el Client ID de Entra en los ajustes de la extensión.", "no_client_id");

  const refreshToken = await ctx.call("secrets.get", { key: REFRESH_SECRET });
  if (!refreshToken) throw new AuthError("Inicia sesión con tu cuenta Microsoft.", "login_required");

  const r = await postForm(ctx, `${AUTHORITY}/token`, {
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: String(refreshToken),
    scope: SCOPE,
  });

  if (r.status !== 200 || !r.data?.access_token) {
    if (r.data?.error === "invalid_grant") {
      await clearSession(ctx);
      throw new AuthError("La sesión caducó o se revocó. Vuelve a iniciar sesión.", "expired");
    }
    if (r.data?.error === "invalid_client") {
      throw new AuthError("Microsoft no reconoce el Client ID. Revísalo en los ajustes.", "invalid_client");
    }
    throw new AuthError(`No se pudo renovar la sesión: ${describeOAuth(r)}`, "refresh");
  }

  await acceptTokens(ctx, r.data);
  return microsoft.value;
}

/**
 * The Xbox Live user token, reused until it ends. One Microsoft sign-in makes
 * one, and every XSTS relying party (the title history and Minecraft) uses it.
 */
async function xboxUserToken(ctx, accessToken) {
  if (userToken && userToken.expiresAt > Date.now()) return userToken;

  const user = await postJson(
    ctx,
    "https://user.auth.xboxlive.com/user/authenticate",
    {
      Properties: {
        AuthMethod: "RPS",
        SiteName: "user.auth.xboxlive.com",
        RpsTicket: `d=${accessToken}`,
      },
      RelyingParty: "http://auth.xboxlive.com",
      TokenType: "JWT",
    },
    { "x-xbl-contract-version": "1" },
  );

  if (user.status !== 200 || !user.data?.Token) {
    userToken = null;
    if (user.status === 401) {
      // The Microsoft token is not accepted: start over with a fresh one.
      microsoft = null;
      throw new AuthError("Xbox no aceptó el token de Microsoft. Vuelve a sincronizar.", "user_auth");
    }
    throw new AuthError(xstsMessage(user), "user_auth");
  }

  const uhs = user.data.DisplayClaims?.xui?.[0]?.uhs;
  if (!uhs) throw new AuthError("Xbox no devolvió el identificador de usuario.", "user_auth");

  userToken = {
    token: String(user.data.Token),
    uhs: String(uhs),
    expiresAt: expiry(timestamp(user.data.NotAfter), USER_TOKEN_MARGIN_MS, USER_TOKEN_FALLBACK_MS),
  };
  return userToken;
}

/** The XSTS token for `relyingParty`, cached in memory while it lasts. */
export async function xstsToken(ctx, relyingParty = "http://xboxlive.com") {
  const cached = xsts.get(relyingParty);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const user = await xboxUserToken(ctx, await microsoftToken(ctx));

  const answer = await postJson(
    ctx,
    "https://xsts.auth.xboxlive.com/xsts/authorize",
    {
      Properties: { SandboxId: "RETAIL", UserTokens: [user.token] },
      RelyingParty: relyingParty,
      TokenType: "JWT",
    },
    { "x-xbl-contract-version": "1" },
  );

  if (answer.status !== 200 || !answer.data?.Token) {
    throw new AuthError(xstsMessage(answer), "xsts");
  }

  const xui = answer.data.DisplayClaims?.xui?.[0] ?? {};
  const entry = {
    token: String(answer.data.Token),
    uhs: String(xui.uhs ?? user.uhs),
    xuid: String(xui.xid ?? ""),
    gamertag: cleanLine(xui.gtg ?? ""),
    expiresAt: expiry(timestamp(answer.data.NotAfter), XSTS_MARGIN_MS, XSTS_FALLBACK_MS),
  };
  xsts.set(relyingParty, entry);
  return entry;
}

/** Starts a device code sign-in: the code the user types at Microsoft. */
export async function startDeviceCode(ctx) {
  const clientId = await clientIdOf(ctx);
  if (!clientId) throw new AuthError("Falta el Client ID de Entra en los ajustes de la extensión.", "no_client_id");

  const r = await postForm(ctx, `${AUTHORITY}/devicecode`, { client_id: clientId, scope: SCOPE });
  if (r.status !== 200 || !r.data?.device_code) {
    throw new AuthError(`Microsoft no dio un código: ${describeOAuth(r)}`, "device_code");
  }

  const data = r.data;
  return {
    deviceCode: String(data.device_code),
    userCode: String(data.user_code ?? ""),
    verificationUri: String(data.verification_uri || "https://microsoft.com/link"),
    verificationUriComplete: data.verification_uri_complete ? String(data.verification_uri_complete) : "",
    expiresAt: Date.now() + (Number(data.expires_in) || 900) * 1000,
    intervalMs: Math.max(3, Number(data.interval) || 5) * 1000,
  };
}

/** One poll of a device code flow. */
export async function pollDeviceCode(ctx, flow) {
  const clientId = await clientIdOf(ctx);
  if (!clientId) throw new AuthError("Falta el Client ID de Entra en los ajustes de la extensión.", "no_client_id");

  const r = await postForm(ctx, `${AUTHORITY}/token`, {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    client_id: clientId,
    device_code: flow.deviceCode,
  });

  if (r.status === 200 && r.data?.access_token) {
    await acceptTokens(ctx, r.data, { fresh: true });
    return { state: "ok" };
  }

  switch (r.data?.error) {
    case "authorization_pending":
      return { state: "pending", intervalMs: flow.intervalMs || 5000 };
    case "slow_down":
      return { state: "pending", intervalMs: (Number(r.data?.interval) || 5) * 1000 + 2000 };
    case "authorization_declined":
      return { state: "declined", message: "Has rechazado el inicio de sesión en Microsoft." };
    case "expired_token":
    case "code_expired":
      return { state: "expired", message: "El código caducó. Pide uno nuevo." };
    default:
      return { state: "error", message: describeOAuth(r) };
  }
}
