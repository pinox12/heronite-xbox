// Turning Xbox titles and Minecraft entitlements into `store.sync` entries.
//
// The Xbox app installs packages and Heronite reads them natively on Windows;
// this extension only lists what is on the account. So its Xbox entries do not
// claim to be installed: each carries a handoff plan to its Microsoft Store
// page, for a Heronite that executes it (2.1.0 stores the plan but its Install
// button still says the game has no install action). Minecraft: Java Edition is
// the exception: it runs through the official launcher the user points to.

import { cleanLine, clip } from "./util.js";
import { devicesOf, imageOf, kindOf, pfnOf, productIdOf, titleIdOf } from "./xbox.js";

/** Title kinds left out unless the user asks for apps and console titles. */
const NOT_GAMES = new Set(["application", "app", "dlc", "addon", "add-on", "demo", "gamecontent", "unknown"]);
/** Kinds that are never a game entry, not even with "include apps" on. */
const NEVER = new Set(["dlc", "addon", "add-on", "demo", "gamecontent", "unknown"]);

/**
 * A game of the title history: `type` says Game (an empty type is accepted)
 * and, unless `all` is set, it must have a PC version (a console-only title
 * cannot be installed or run by a PC launcher). `all` adds apps and
 * console-only titles, never DLC or demos.
 */
export function wantedTitle(title, { all = false } = {}) {
  const kind = kindOf(title).toLowerCase();
  if (title?.detail?.isDlc === true) return false;
  if (kind !== "" && NEVER.has(kind)) return false;
  if (all) return true;
  if (kind !== "" && NOT_GAMES.has(kind)) return false;
  return devicesOf(title).includes("pc");
}

/** The name Xbox gives a title, without the platform it appends. */
export function cleanTitle(name) {
  let out = cleanLine(name);
  for (const tag of ["(PC)", "(Windows)", "for Windows 10", "- Windows 10", "Windows 10 Edition"]) {
    out = out.replace(tag, "");
  }
  return out.replace(/[™®]/g, "").replace(/\s+/g, " ").trim();
}

/** The Microsoft Store web page of `productId`; the only kind `auth.openBrowser` opens. */
export function webStoreUrl(productId) {
  const id = String(productId ?? "").trim();
  return id ? `https://www.microsoft.com/store/apps/${encodeURIComponent(id)}` : "";
}

function storeHandoff(productId, windows) {
  const uri = productId
    ? windows
      ? `ms-windows-store://pdp/?productid=${encodeURIComponent(productId)}`
      : webStoreUrl(productId)
    : "https://www.xbox.com/games/store";
  return { kind: "handoff", uri, label: "Abrir en Microsoft Store" };
}

/** A title of the Xbox history as a store entry. */
export function xboxEntry(title, { windows = false, minutes = 0 } = {}) {
  const name = clip(cleanTitle(title?.name), 300);
  const titleId = titleIdOf(title);
  const pfn = pfnOf(title);
  const productId = productIdOf(title);
  const id = titleId || pfn || productId;
  if (!name || !id) return null;

  const pc = devicesOf(title).includes("pc");
  const entry = {
    storeGameId: `xbox-title-${id}`,
    title: name,
    installed: false,
    // What makes the game runnable on this computer; unknown for console-only.
    launch: { kind: "none" },
    installPlan: storeHandoff(productId, windows),
    extra: { titleId: titleId || id, kind: kindOf(title) || "Game" },
  };
  if (pc) entry.platform = "windows";
  const cover = imageOf(title);
  if (cover) entry.coverUrl = cover;
  if (productId) entry.extra.productId = productId;
  if (pfn) entry.extra.pfn = pfn;
  if (minutes > 0) entry.playtimeMins = minutes;
  return entry;
}

/**
 * Other names the title history uses for a Minecraft entry, already
 * normalized (`util.normalizeTitle`), so the same game is not added twice.
 */
export const minecraftAliases = {
  "minecraft-java": ["minecraft", "minecraft java"],
  "minecraft-bedrock": ["minecraft", "minecraft bedrock"],
};

/**
 * Minecraft: Java Edition, owned through the Minecraft entitlements.
 *
 * Heronite's browser launch (`StoreLaunchKind::Uri`) only accepts http(s)
 * addresses, so `minecraft://` would fail: the game starts only with the path
 * of the official launcher (or a script that opens it), which the user sets.
 * Without that path the entry is informational, with a handoff to the official
 * download page.
 */
export function minecraftJavaEntry({ profileName = "", windows = false, launcher = "" } = {}) {
  const path = String(launcher ?? "").trim();
  // A .exe/.bat launcher is a Windows program even if the switch is off.
  const windowsExe = /\.(exe|bat|cmd|msi|lnk)$/i.test(path);
  const entry = {
    storeGameId: "minecraft-java",
    title: "Minecraft: Java Edition",
    platform: windows || windowsExe ? "windows" : "linux",
    extra: { minecraft: "java" },
  };
  if (profileName) entry.extra.profileName = profileName;
  if (path) {
    entry.installed = true;
    entry.launch = { kind: "exec", path };
    return entry;
  }
  entry.installed = false;
  entry.launch = { kind: "none" };
  entry.installPlan = {
    kind: "handoff",
    uri: "https://www.minecraft.net/en-us/download",
    label: "Abrir la página de descarga",
  };
  return entry;
}

/** Minecraft for Windows (Bedrock), only when the account owns it. */
export function minecraftBedrockEntry({ windows = false } = {}) {
  return {
    storeGameId: "minecraft-bedrock",
    title: "Minecraft (Bedrock Edition)",
    installed: false,
    platform: "windows",
    launch: { kind: "none" },
    installPlan: storeHandoff("9NBLGGH2JHXJ", windows),
    extra: { minecraft: "bedrock", productId: "9NBLGGH2JHXJ" },
  };
}

/** Minecraft Dungeons, only when the account owns it (Windows/PC). */
export function minecraftDungeonsEntry({ windows = false } = {}) {
  return {
    storeGameId: "minecraft-dungeons",
    title: "Minecraft Dungeons",
    installed: false,
    platform: "windows",
    launch: { kind: "none" },
    installPlan: storeHandoff("9NB6BVL3MTG4", windows),
    extra: { minecraft: "dungeons", productId: "9NB6BVL3MTG4" },
  };
}

/** Minecraft Dungeons II, only when the account owns it (Windows/PC). */
export function minecraftDungeons2Entry({ windows = false } = {}) {
  return {
    storeGameId: "minecraft-dungeons-ii",
    title: "Minecraft Dungeons II",
    installed: false,
    platform: "windows",
    launch: { kind: "none" },
    installPlan: storeHandoff("9P5786PJB9RP", windows),
    extra: { minecraft: "dungeons2", productId: "9P5786PJB9RP" },
  };
}

/** Minecraft Legends, only when the account owns it (Windows/PC). */
export function minecraftLegendsEntry({ windows = false } = {}) {
  return {
    storeGameId: "minecraft-legends",
    title: "Minecraft Legends",
    installed: false,
    platform: "windows",
    launch: { kind: "none" },
    installPlan: storeHandoff("9NF0D13RPX5L", windows),
    extra: { minecraft: "legends", productId: "9NF0D13RPX5L" },
  };
}
