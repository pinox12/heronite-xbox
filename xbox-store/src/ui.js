// The "Microsoft / Xbox" page: sign in (device code), account status, sync
// and sign out. It answers at once; the only waiting is network, which is not
// counted in the 50 ms a surface turn has.

import { hasSession, pollDeviceCode, startDeviceCode } from "./auth.js";
import { fetchAccount } from "./xbox.js";
import { fetchMinecraft } from "./minecraft.js";
import { readSettings } from "./settings.js";
import { loadAccount, loadSync, publishStatus, saveAccount } from "./state.js";
import { runSync, signOut, userFacingError } from "./sync.js";
import { ago, errText, formatDateTime } from "./util.js";

function button(action, label, variant = "secondary", icon = "", disabled = false, confirm = "") {
  const node = { type: "button", label, action, variant, disabled };
  if (icon) node.icon = icon;
  if (confirm) node.confirm = confirm;
  return node;
}

function link(label, url, icon = "external-link") {
  return { type: "link", label, url, icon };
}

/** What the page keeps in its state: no `known`/`badged` lists. */
function summarize(sync) {
  if (!sync || typeof sync !== "object") return null;
  return {
    at: sync.at,
    total: sync.total,
    matched: sync.matched,
    added: sync.added,
    updated: sync.updated,
    removed: sync.removed,
  };
}

async function readState(ctx) {
  const [settings, account, sync, connected] = await Promise.all([
    readSettings(ctx),
    loadAccount(ctx),
    loadSync(ctx),
    hasSession(ctx),
  ]);
  return { settings, account, sync: summarize(sync), connected };
}

function minecraftText(mc) {
  if (!mc) return "Not checked";
  if (mc.available === false) return "Not available";
  const owned = [];
  if (mc.java) owned.push(mc.profileName ? `Java (${mc.profileName})` : "Java");
  if (mc.bedrock) owned.push("Bedrock");
  if (mc.dungeons) owned.push("Dungeons");
  if (mc.dungeons2) owned.push("Dungeons II");
  if (mc.legends) owned.push("Legends");
  if (owned.length > 0) return owned.join(" · ");
  if (mc.gamePass) return "Game Pass only";
  return "No owned license";
}

function syncText(sync) {
  if (!sync?.at) return "The library has not been synced yet.";
  const parts = [];
  parts.push(`Last sync: ${formatDateTime(sync.at)} (${ago(sync.at)}).`);
  parts.push(`${Number(sync.total) || 0} Xbox games in the library.`);
  if (Number(sync.matched) > 0) {
    parts.push(`${sync.matched} were already in your library and are not duplicated.`);
  }
  if (Number(sync.added) > 0 || Number(sync.updated) > 0) {
    parts.push(`Last run: ${Number(sync.added) || 0} new, ${Number(sync.updated) || 0} updated.`);
  }
  if (Number(sync.removed) > 0) parts.push(`${sync.removed} removed.`);
  return parts.join(" ");
}

function flowCard(flow) {
  const children = [
    { type: "text", text: flow.userCode || "—", bold: true, size: "lg" },
    { type: "text", text: "Open the Microsoft page and enter this code.", size: "sm", tone: "muted" },
  ];
  if (flow.verificationUri) {
    children.push(link("Open the Microsoft page", flow.verificationUri));
  }
  children.push({
    type: "text",
    text: `The code expires on ${formatDateTime(flow.expiresAt)}.`,
    size: "sm",
    tone: "muted",
  });
  return { type: "card", title: "Sign-in code", children };
}

function body(s) {
  const out = [];

  if (!s.settings?.clientId) {
    out.push({
      type: "banner",
      tone: "warning",
      title: "Entra Client ID missing",
      text:
        "Create an application in Microsoft Entra (personal accounts, public client) and paste its Application (client) ID in this extension's settings. The steps are in the README.",
    });
  }
  if (s.notice) out.push({ type: "banner", tone: "success", text: s.notice });
  if (s.error) out.push({ type: "banner", tone: "danger", title: "Could not complete", text: s.error });

  if (!s.connected) {
    out.push({
      type: "section",
      title: "Microsoft account",
      children: [
        {
          type: "text",
          text:
            "Sign in with the account you play Xbox with. The Microsoft page opens and asks for a code; the password never goes through Heronite.",
        },
      ],
    });
    if (s.flow) out.push(flowCard(s.flow));

    const actions = [];
    if (s.flow) {
      actions.push(button("cancelFlow", "Cancel", "secondary", "x"));
    } else {
      actions.push(button("signin", "Sign in with Microsoft", "primary", "log-in", !s.settings?.clientId));
    }
    out.push({ type: "row", gap: "tight", wrap: true, children: actions });

    out.push({
      type: "section",
      title: "What gets synced",
      children: [
        {
          type: "text",
          size: "sm",
          tone: "muted",
          text:
            "The Xbox title history (what the account has played and what it has through Game Pass) and the Minecraft entitlements. Xbox does not offer a public list of everything bought, so the library may be short on games that were never started.",
        },
      ],
    });
    return out;
  }

  const account = s.account ?? {};
  const kv = [
    { label: "Gamertag", value: account.gamertag || "—" },
    { label: "XUID", value: account.xuid || "—" },
    { label: "Minecraft", value: minecraftText(account.minecraft), tone: account.minecraft?.available === false ? "warning" : "neutral" },
  ];
  const accountChildren = [{ type: "kv", items: kv }];
  if (account.at) {
    accountChildren.push({ type: "text", size: "sm", tone: "muted", text: `Account checked ${ago(account.at)}.` });
  }
  if (account.minecraft?.available === false && account.minecraft?.reason) {
    accountChildren.push({ type: "banner", tone: "warning", text: account.minecraft.reason });
  }
  out.push({ type: "section", title: "Account", children: accountChildren });

  const libraryChildren = [
    { type: "text", text: syncText(s.sync) },
    {
      type: "text",
      size: "sm",
      tone: "muted",
      text:
        "Games you already have on Steam, Epic or GOG are not duplicated: their card gets the Xbox badge and the Open Microsoft Store page menu. Games already shown by the native Xbox library are not duplicated either. In Heronite 2.1.0 the new entries are informational: the install plan is saved, but Install does not run it yet. Minecraft: Java Edition opens with the official launcher if you set its path in the settings.",
    },
  ];
  if (account.minecraft?.java && !s.settings?.minecraftLauncher) {
    libraryChildren.push({
      type: "banner",
      tone: "info",
      title: "Minecraft launcher",
      text:
        "Java Edition is on your account, but to open it from Heronite set the path of the official launcher in the extension settings.",
    });
  }
  out.push({ type: "section", title: "Library", children: libraryChildren });

  out.push({
    type: "row",
    gap: "tight",
    wrap: true,
    children: [
      button("sync", "Sync now", "primary", "refresh"),
      button("refresh", "Refresh account", "secondary", "user"),
      button(
        "signout",
        "Sign out",
        "danger",
        "log-out",
        false,
        "The games added by Xbox and the saved tokens will be removed from the library.",
      ),
    ],
  });

  return out;
}

function frame(s) {
  return {
    surface: { kind: "page", title: "Microsoft / Xbox", body: body(s) },
    state: s,
  };
}

/** The account and Minecraft state again, saved for the page and settings. */
async function refreshAccount(ctx) {
  const profile = await fetchAccount(ctx);
  let minecraft = null;
  try {
    minecraft = await fetchMinecraft(ctx, { force: true });
  } catch (e) {
    await ctx.call("log.warn", { message: `Minecraft: ${errText(e)}` });
  }
  const before = await loadAccount(ctx);
  const account = {
    xuid: profile.xuid,
    gamertag: profile.gamertag || (before?.xuid === profile.xuid ? before.gamertag : "") || "",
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
      : before?.minecraft ?? null,
    at: Date.now(),
  };
  await saveAccount(ctx, account);
  await publishStatus(ctx, {
    tone: "success",
    text: account.gamertag ? `Signed in as ${account.gamertag}.` : "Xbox account connected.",
  });
  return account;
}

async function startFlow(ctx, s) {
  if (s.flow && Date.now() < s.flow.expiresAt) return frame(s);
  try {
    const flow = await startDeviceCode(ctx);
    const url = flow.verificationUriComplete || flow.verificationUri;
    try {
      await ctx.call("auth.openBrowser", { url });
    } catch (e) {
      // The code and the link are on the page: the browser is a shortcut.
      await ctx.call("log.debug", { message: `opening the browser: ${errText(e)}` });
    }
    const next = { ...s, flow: { ...flow, errors: 0 }, error: null, notice: null };
    return {
      ...frame(next),
      effects: [{ effect: "schedule", delay_ms: flow.intervalMs, action: "poll" }],
    };
  } catch (e) {
    return frame({ ...s, flow: null, error: userFacingError(e) });
  }
}

async function pollFlow(ctx, s) {
  const flow = s.flow;
  if (!flow) {
    return frame({ ...s, error: "The sign-in is no longer active. Press Sign in." });
  }
  if (Date.now() > flow.expiresAt) {
    return frame({ ...s, flow: null, error: "The code expired. Request a new one." });
  }

  let answer;
  try {
    answer = await pollDeviceCode(ctx, flow);
  } catch (e) {
    const errors = (Number(flow.errors) || 0) + 1;
    if (errors >= 6) {
      return frame({ ...s, flow: null, error: `Could not check the code: ${userFacingError(e)}` });
    }
    return {
      ...frame({ ...s, flow: { ...flow, errors } }),
      effects: [{ effect: "schedule", delay_ms: 6000, action: "poll" }],
    };
  }

  if (answer.state === "pending") {
    return {
      ...frame({ ...s, flow: { ...flow, errors: 0 } }),
      effects: [{ effect: "schedule", delay_ms: answer.intervalMs || flow.intervalMs || 5000, action: "poll" }],
    };
  }
  if (answer.state !== "ok") {
    return frame({ ...s, flow: null, error: answer.message });
  }

  let notice = "Signed in.";
  let error = null;
  let account = null;
  try {
    account = await refreshAccount(ctx);
  } catch (e) {
    error = `Signed in, but the profile could not be read: ${userFacingError(e)}`;
  }
  try {
    const result = await runSync(ctx, { trigger: "manual" });
    const linked = result.matched > 0 ? ` · ${result.matched} already in your library` : "";
    notice = `Signed in. ${result.entries} games synced${linked}.`;
  } catch (e) {
    error = `Signed in, but the sync failed: ${userFacingError(e)}`;
  }
  account = (await loadAccount(ctx)) ?? account;
  const sync = summarize(await loadSync(ctx));
  return frame({ ...s, flow: null, connected: true, account, sync, notice, error });
}

async function syncFromSurface(ctx, s) {
  try {
    const result = await runSync(ctx, { trigger: "manual" });
    const linked = result.matched > 0 ? ` · ${result.matched} already in your library` : "";
    const added = result.added > 0 ? ` · ${result.added} new` : "";
    return frame({
      ...s,
      account: (await loadAccount(ctx)) ?? s.account,
      sync: summarize(await loadSync(ctx)),
      notice: `Synced ${result.entries} games${added}${linked}.`,
      error: null,
    });
  } catch (e) {
    return frame({ ...s, error: userFacingError(e) });
  }
}

async function refreshFromSurface(ctx, s) {
  try {
    const account = await refreshAccount(ctx);
    return frame({ ...s, account, notice: "Account refreshed.", error: null });
  } catch (e) {
    return frame({ ...s, error: userFacingError(e) });
  }
}

async function signOutFromSurface(ctx, s) {
  try {
    await signOut(ctx);
    const fresh = await readState(ctx);
    return frame({ ...fresh, notice: "Signed out.", error: null });
  } catch (e) {
    return frame({ ...s, error: userFacingError(e) });
  }
}

export async function accountSurface({ phase, state, msg }, ctx) {
  let s = state && typeof state === "object" ? state : {};

  if (phase === "open") {
    s = await readState(ctx);
    // No account read yet (a session from a previous run): try once.
    if (s.connected && !s.account) {
      try {
        s.account = await refreshAccount(ctx);
      } catch (e) {
        s.error = userFacingError(e);
      }
    }
    return frame(s);
  }

  const action = String(msg?.action ?? "");
  switch (action) {
    case "signin":
      return await startFlow(ctx, s);
    case "poll":
      return await pollFlow(ctx, s);
    case "cancelFlow":
      return frame({ ...s, flow: null, error: null });
    case "sync":
      return await syncFromSurface(ctx, s);
    case "refresh":
      return await refreshFromSurface(ctx, s);
    case "signout":
      return await signOutFromSurface(ctx, s);
    default:
      return {};
  }
}
