// The extension's settings, read in one go and with the defaults the manifest
// declares (the host answers the default; the fallbacks cover an older host).

async function get(ctx, key) {
  return await ctx.call("settings.get", { key });
}

export async function readSettings(ctx) {
  const [clientId, minecraftLauncher, dedupe, windowsStore, includeApps, minecraft] = await Promise.all([
    get(ctx, "clientId"),
    get(ctx, "minecraftLauncher"),
    get(ctx, "dedupe"),
    get(ctx, "windowsStore"),
    get(ctx, "includeApps"),
    get(ctx, "minecraft"),
  ]);
  return {
    clientId: String(clientId ?? "").trim(),
    minecraftLauncher: String(minecraftLauncher ?? "").trim(),
    dedupe: dedupe !== false,
    windowsStore: windowsStore === true,
    includeApps: includeApps === true,
    minecraft: minecraft !== false,
  };
}
