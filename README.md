# heronite-xbox

**Microsoft / Xbox** store extension for [Heronite](https://github.com/RafaelGoulartB/Heronite):
a Microsoft account, the Xbox/Game Pass library and Minecraft, without
duplicating games that already come from Steam, Epic or GOG.

- The extension package is in [`xbox-store/`](xbox-store/).
- Setup, Entra configuration and limitations:
  [`xbox-store/README.md`](xbox-store/README.md).
- The work plan: [`PLAN.md`](PLAN.md) (in Spanish, as originally written).
- The Phase 0 research (the real `store.sync`, `auth.oauth` and launch
  behavior): [`docs/FASE-0-HALLAZGOS.md`](docs/FASE-0-HALLAZGOS.md).

In Heronite 2.1.0 an extension's install plan is saved but not executed yet:
the Xbox games added are informational, and Minecraft: Java Edition opens with
its launcher if you configure its path. The details are in the extension
README.

```sh
heronite-rs ext check xbox-store
heronite-rs --ext-dev xbox-store
heronite-rs ext pack xbox-store dist
```

## Tests

The test bench simulates the host calls (`ctx.call`) and the Microsoft, Xbox
and Minecraft responses: it needs no account and no network. It requires
Node 18 or later and only uses the standard library.

```sh
node tests/test.mjs   # or: npm test
```

It covers the sync, deduplication with Steam/Epic/GOG, the "Xbox" badge, hidden
games, Minecraft aliases, the Java Edition launcher, an empty history, account
changes, `openStore` and sign-out.

GPL-3.0 license. Not affiliated with Microsoft.
