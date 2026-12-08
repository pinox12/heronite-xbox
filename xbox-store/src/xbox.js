// Xbox Live: the account (its gamertag and XUID come with the XSTS token) and
// its title history, plus the minutes Xbox counted for each title.

import { AuthError, invalidateXsts, xstsToken } from "./auth.js";
import { getJson, postJson } from "./http.js";
import { cleanLine } from "./util.js";

/** What the title history is asked to carry (the same set Heronite uses). */
const DECORATIONS = "detail,achievement,image,scid,productId";
/** The most titles one history request returns. */
const MAX_ITEMS = 1000;
/** The most pages read, so a long history stays inside one call's budget. */
const MAX_PAGES = 4;
/** Titles per `userstats` request. */
const STATS_BATCH = 100;
/** The most titles whose play time is asked for (five requests). */
const STATS_TITLES = 500;

function xblHeaders(xsts, contract = "2") {
  return {
    Authorization: `XBL3.0 x=${xsts.uhs};${xsts.token}`,
    "x-xbl-contract-version": contract,
    Accept: "application/json",
    "Accept-Language": "en-US",
  };
}

/**
 * The account, as the XSTS token already says (`xui` carries the gamertag and
 * the XUID): no extra request, and it works even when the profile page is
 * hidden by a privacy setting.
 */
export async function fetchAccount(ctx) {
  const token = await xstsToken(ctx);
  return { xuid: token.xuid, gamertag: token.gamertag || "" };
}

/** `//host/x` and `http://host/x` as the https address the host accepts. */
export function imageOf(title) {
  const candidates = [title?.displayImage];
  const images = Array.isArray(title?.images) ? title.images : [];
  for (const kind of ["BoxArt", "Poster", "Tile"]) {
    const found = images.find(
      (image) => String(image?.type ?? "").toLowerCase() === kind.toLowerCase() && image?.url,
    );
    if (found) candidates.push(found.url);
  }
  for (const raw of candidates) {
    let url = String(raw ?? "").trim();
    if (url.startsWith("//")) url = `https:${url}`;
    if (/^https:\/\/[^\s]+$/i.test(url)) return url;
  }
  return "";
}

/** The Store product id of a title, when it has one (`9NKX70BBCDRN`). */
export function productIdOf(title) {
  const text = (value) => String(value ?? "").trim();
  return text(title?.productId) || text(title?.detail?.productId) || text(title?.detail?.storeId);
}

/** The Xbox title id as decimal text, when it is one. */
export function titleIdOf(title) {
  const id = String(title?.titleId ?? "").trim();
  return /^\d+$/.test(id) ? id : "";
}

/** The package family name of the PC version, when the title has one. */
export function pfnOf(title) {
  return cleanLine(title?.pfn ?? "");
}

/** The title's kind (`Game`, `App`, ...). */
export function kindOf(title) {
  return cleanLine(title?.type ?? title?.kind ?? "");
}

/** The devices the title runs on (`PC`, `XboxOne`, ...). */
export function devicesOf(title) {
  return (Array.isArray(title?.devices) ? title.devices : []).map((device) => cleanLine(device).toLowerCase());
}

/**
 * The title history, a page at a time. It is "what the account has played",
 * not everything it owns; the interface says so.
 */
export async function fetchTitles(ctx, { maxPages = MAX_PAGES, onPage } = {}) {
  const token = await xstsToken(ctx);
  if (!token.xuid) {
    throw new AuthError("Xbox no devolvió el XUID de la cuenta; vuelve a iniciar sesión.", "no_xuid");
  }

  const out = [];
  const seen = new Set();
  for (let page = 0; page < maxPages; page += 1) {
    const skip = page * MAX_ITEMS;
    const url =
      `https://titlehub.xboxlive.com/users/xuid(${encodeURIComponent(token.xuid)})` +
      `/titles/titlehistory/decoration/${DECORATIONS}` +
      `?maxItems=${MAX_ITEMS}&skipItems=${skip}`;

    const r = await getJson(ctx, url, xblHeaders(token));
    if (r.status === 404) break;
    if (r.status === 401) {
      invalidateXsts();
      throw new AuthError("La sesión de Xbox caducó. Vuelve a sincronizar.", "titlehub");
    }
    if (r.status === 429) {
      throw new AuthError("Xbox está limitando las peticiones; inténtalo en unos minutos.", "titlehub");
    }
    if (r.status !== 200) {
      throw new AuthError(`No se pudo leer el historial de Xbox (${r.status}).`, "titlehub");
    }

    const titles = Array.isArray(r.data?.titles) ? r.data.titles : [];
    let fresh = 0;
    for (const title of titles) {
      const id = titleIdOf(title) || pfnOf(title) || productIdOf(title);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(title);
      fresh += 1;
    }
    if (onPage) await onPage(out.length);
    // A page that brings nothing new means the server ignored `skipItems`;
    // asking again would only repeat it.
    if (titles.length < MAX_ITEMS || fresh === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return out;
}

/** The minutes `MinutesPlayed` counts for each title, by title id. */
export async function fetchMinutes(ctx, titles) {
  const wanted = titles.filter((title) => titleIdOf(title)).slice(0, STATS_TITLES);
  if (wanted.length === 0) return new Map();

  const token = await xstsToken(ctx);
  const minutes = new Map();
  for (let at = 0; at < wanted.length; at += STATS_BATCH) {
    const batch = wanted.slice(at, at + STATS_BATCH);
    const r = await postJson(
      ctx,
      "https://userstats.xboxlive.com/batch",
      {
        arrangebyfield: "xuid",
        xuids: [token.xuid],
        stats: batch.map((title) => ({ name: "MinutesPlayed", titleid: titleIdOf(title) })),
      },
      xblHeaders(token),
    );
    if (r.status !== 200) {
      // Play time is a bonus: the library syncs without it.
      if (r.status === 401) {
        invalidateXsts();
        throw new AuthError("La sesión de Xbox caducó. Vuelve a sincronizar.", "userstats");
      }
      break;
    }
    const lists = Array.isArray(r.data?.statlistscollection) ? r.data.statlistscollection : [];
    for (const list of lists) {
      for (const stat of Array.isArray(list?.stats) ? list.stats : []) {
        const id = String(stat?.titleid ?? "");
        const value = Number(stat?.value);
        if (id && value > 0) minutes.set(id, Math.round(value));
      }
    }
  }
  return minutes;
}
