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
  if (!mc) return "No comprobado";
  if (mc.available === false) return "No disponible";
  const owned = [];
  if (mc.java) owned.push(mc.profileName ? `Java (${mc.profileName})` : "Java");
  if (mc.bedrock) owned.push("Bedrock");
  if (mc.dungeons) owned.push("Dungeons");
  if (mc.dungeons2) owned.push("Dungeons II");
  if (mc.legends) owned.push("Legends");
  if (owned.length > 0) return owned.join(" · ");
  if (mc.gamePass) return "Solo a través de Game Pass";
  return "Sin licencia propia";
}

function syncText(sync) {
  if (!sync?.at) return "Todavía no se ha sincronizado la biblioteca.";
  const parts = [];
  parts.push(`Última sincronización: ${formatDateTime(sync.at)} (${ago(sync.at)}).`);
  parts.push(`${Number(sync.total) || 0} juegos de Xbox en la biblioteca.`);
  if (Number(sync.matched) > 0) {
    parts.push(`${sync.matched} ya estaban en tu biblioteca y no se duplican.`);
  }
  if (Number(sync.added) > 0 || Number(sync.updated) > 0) {
    parts.push(`En la última pasada: ${Number(sync.added) || 0} nuevos, ${Number(sync.updated) || 0} actualizados.`);
  }
  if (Number(sync.removed) > 0) parts.push(`${sync.removed} retirados.`);
  return parts.join(" ");
}

function flowCard(flow) {
  const children = [
    { type: "text", text: flow.userCode || "—", bold: true, size: "lg" },
    { type: "text", text: "Abre la página de Microsoft y escribe este código.", size: "sm", tone: "muted" },
  ];
  if (flow.verificationUri) {
    children.push(link("Abrir la página de Microsoft", flow.verificationUri));
  }
  children.push({
    type: "text",
    text: `El código caduca el ${formatDateTime(flow.expiresAt)}.`,
    size: "sm",
    tone: "muted",
  });
  return { type: "card", title: "Código de inicio de sesión", children };
}

function body(s) {
  const out = [];

  if (!s.settings?.clientId) {
    out.push({
      type: "banner",
      tone: "warning",
      title: "Falta el Client ID de Entra",
      text:
        "Crea una aplicación en Microsoft Entra (cuentas personales, public client) y pega su Application (client) ID en los ajustes de esta extensión. Los pasos están en el README.",
    });
  }
  if (s.notice) out.push({ type: "banner", tone: "success", text: s.notice });
  if (s.error) out.push({ type: "banner", tone: "danger", title: "No se pudo completar", text: s.error });

  if (!s.connected) {
    out.push({
      type: "section",
      title: "Cuenta Microsoft",
      children: [
        {
          type: "text",
          text:
            "Inicia sesión con la cuenta con la que juegas en Xbox. Se abre la página de Microsoft y se pide un código; la contraseña nunca pasa por Heronite.",
        },
      ],
    });
    if (s.flow) out.push(flowCard(s.flow));

    const actions = [];
    if (s.flow) {
      actions.push(button("cancelFlow", "Cancelar", "secondary", "x"));
    } else {
      actions.push(button("signin", "Iniciar sesión con Microsoft", "primary", "log-in", !s.settings?.clientId));
    }
    out.push({ type: "row", gap: "tight", wrap: true, children: actions });

    out.push({
      type: "section",
      title: "Qué se sincroniza",
      children: [
        {
          type: "text",
          size: "sm",
          tone: "muted",
          text:
            "El historial de títulos de Xbox (lo que la cuenta ha jugado y lo que tiene Game Pass) y los entitlements de Minecraft. Xbox no ofrece una lista pública de todo lo comprado, así que la biblioteca puede quedarse corta con juegos nunca iniciados.",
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
    accountChildren.push({ type: "text", size: "sm", tone: "muted", text: `Cuenta comprobada ${ago(account.at)}.` });
  }
  if (account.minecraft?.available === false && account.minecraft?.reason) {
    accountChildren.push({ type: "banner", tone: "warning", text: account.minecraft.reason });
  }
  out.push({ type: "section", title: "Cuenta", children: accountChildren });

  const libraryChildren = [
    { type: "text", text: syncText(s.sync) },
    {
      type: "text",
      size: "sm",
      tone: "muted",
      text:
        "Los juegos que ya tienes en Steam, Epic o GOG no se duplican: su tarjeta recibe la insignia Xbox y el menú Abrir ficha en Microsoft Store. Los que ya muestra la biblioteca nativa de Xbox tampoco se duplican. En Heronite 2.1.0 las entradas nuevas son informativas: el plan de instalación se guarda, pero Install todavía no lo ejecuta. Minecraft: Java Edition se abre con el lanzador oficial si indicas su ruta en los ajustes.",
    },
  ];
  if (account.minecraft?.java && !s.settings?.minecraftLauncher) {
    libraryChildren.push({
      type: "banner",
      tone: "info",
      title: "Lanzador de Minecraft",
      text:
        "Java Edition está en tu cuenta, pero para abrirlo desde Heronite indica la ruta del lanzador oficial en los ajustes de la extensión.",
    });
  }
  out.push({ type: "section", title: "Biblioteca", children: libraryChildren });

  out.push({
    type: "row",
    gap: "tight",
    wrap: true,
    children: [
      button("sync", "Sincronizar ahora", "primary", "refresh"),
      button("refresh", "Actualizar cuenta", "secondary", "user"),
      button(
        "signout",
        "Cerrar sesión",
        "danger",
        "log-out",
        false,
        "Se borrarán de la biblioteca los juegos añadidos por Xbox y los tokens guardados.",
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
    text: account.gamertag ? `Conectado como ${account.gamertag}.` : "Cuenta de Xbox conectada.",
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
      await ctx.call("log.debug", { message: `abrir el navegador: ${errText(e)}` });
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
    return frame({ ...s, error: "El inicio de sesión ya no está activo. Pulsa Iniciar sesión." });
  }
  if (Date.now() > flow.expiresAt) {
    return frame({ ...s, flow: null, error: "El código caducó. Pide uno nuevo." });
  }

  let answer;
  try {
    answer = await pollDeviceCode(ctx, flow);
  } catch (e) {
    const errors = (Number(flow.errors) || 0) + 1;
    if (errors >= 6) {
      return frame({ ...s, flow: null, error: `No se pudo comprobar el código: ${userFacingError(e)}` });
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

  let notice = "Sesión iniciada.";
  let error = null;
  let account = null;
  try {
    account = await refreshAccount(ctx);
  } catch (e) {
    error = `Sesión iniciada, pero no se pudo leer el perfil: ${userFacingError(e)}`;
  }
  try {
    const result = await runSync(ctx, { trigger: "manual" });
    const linked = result.matched > 0 ? ` · ${result.matched} ya en tu biblioteca` : "";
    notice = `Sesión iniciada. ${result.entries} juegos sincronizados${linked}.`;
  } catch (e) {
    error = `Sesión iniciada, pero la sincronización falló: ${userFacingError(e)}`;
  }
  account = (await loadAccount(ctx)) ?? account;
  const sync = summarize(await loadSync(ctx));
  return frame({ ...s, flow: null, connected: true, account, sync, notice, error });
}

async function syncFromSurface(ctx, s) {
  try {
    const result = await runSync(ctx, { trigger: "manual" });
    const linked = result.matched > 0 ? ` · ${result.matched} ya en tu biblioteca` : "";
    const added = result.added > 0 ? ` · ${result.added} nuevos` : "";
    return frame({
      ...s,
      account: (await loadAccount(ctx)) ?? s.account,
      sync: summarize(await loadSync(ctx)),
      notice: `Sincronizados ${result.entries} juegos${added}${linked}.`,
      error: null,
    });
  } catch (e) {
    return frame({ ...s, error: userFacingError(e) });
  }
}

async function refreshFromSurface(ctx, s) {
  try {
    const account = await refreshAccount(ctx);
    return frame({ ...s, account, notice: "Cuenta actualizada.", error: null });
  } catch (e) {
    return frame({ ...s, error: userFacingError(e) });
  }
}

async function signOutFromSurface(ctx, s) {
  try {
    await signOut(ctx);
    const fresh = await readState(ctx);
    return frame({ ...fresh, notice: "Sesión cerrada.", error: null });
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
