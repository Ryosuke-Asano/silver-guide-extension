import { randomUUID } from "node:crypto";
import { serve } from "@hono/node-server";
import { createFixtureCompiler, type Compiler } from "@silver-guide/compiler";
import { DEV_GUIDES } from "@silver-guide/fixtures";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./db/database.ts";
import { Store } from "./db/store.ts";
import { ConversionService } from "./services/conversions.ts";
import { loadAllowlist } from "./sources/allowlist.ts";
import { registerDevPreview } from "./http/dev-preview.ts";
import { registerStatic } from "./http/static.ts";

const config = loadConfig();
const store = new Store(openDatabase(config.databasePath));
const allowlist = loadAllowlist(config.allowlistPath);

// 実ページの Compiler は段階4。それまでは開発環境でだけ架空ガイドの fixture を使う。
const compiler: Compiler = config.allowFictional
  ? createFixtureCompiler(DEV_GUIDES)
  : async () => ({ kind: "unsupported", reason: "compiler_not_configured" });

const conversions = new ConversionService({ store, compiler, allowlist, now: Date.now, newId: randomUUID });

const app = createApp({
  store,
  conversions,
  appOrigin: config.appOrigin,
  devPreview: config.devPreview,
  secureCookies: config.appOrigin.startsWith("https://"),
  now: Date.now,
  extend: (a) => {
    if (config.devPreview) registerDevPreview(a, { store, now: Date.now, newId: randomUUID });
    if (config.webDist) registerStatic(a, config.webDist);
  },
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`silver-guide server listening on http://localhost:${info.port}`);
  console.log(`  origin=${config.appOrigin} allowlist=${allowlist.urls.length} devPreview=${config.devPreview} fictional=${config.allowFictional}`);
});
