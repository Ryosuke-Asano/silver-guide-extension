import { randomUUID } from "node:crypto";
import { serve } from "@hono/node-server";
import { createFixtureCompiler, createLlmCompiler, createOpenAiCompatProvider, type Compiler } from "@silver-guide/compiler";
import { DEV_GUIDES } from "@silver-guide/fixtures";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./db/database.ts";
import { Store } from "./db/store.ts";
import { ConversionService } from "./services/conversions.ts";
import { loadAllowlist } from "./sources/allowlist.ts";
import { SessionStore } from "./db/session-store.ts";
import { createLineApiClient, createMockLineClient } from "./line/client.ts";
import { createIdTokenVerifier } from "./line/id-token.ts";
import { registerLiff } from "./line/liff.ts";
import { LineProcessor } from "./line/processor.ts";
import { registerLineWebhook } from "./line/webhook.ts";
import { ResearchLog } from "./services/research.ts";
import { startPurgeJob } from "./services/retention.ts";
import { registerDevPreview } from "./http/dev-preview.ts";
import { registerStatic } from "./http/static.ts";

const config = loadConfig();
const db = openDatabase(config.databasePath);
const store = new Store(db);
const sessions = new SessionStore(db);
const allowlist = loadAllowlist(config.allowlistPath);

// Compiler の組み立て（段階4・D-12）。LLM の4項目がそろっていれば LLM 版を使い、
// なければ開発環境では架空ガイドの fixture、本番では「未設定」。
const llm = config.llm;
const llmReady = Boolean(llm.provider && llm.model && llm.baseUrl && llm.apiKey);
const compiler: Compiler = llm.provider && llm.model && llm.baseUrl && llm.apiKey
  ? createLlmCompiler({
      provider: createOpenAiCompatProvider({ baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model }),
      allow: (candidate) => allowlist.has(candidate),
    })
  : config.allowFictional
    ? createFixtureCompiler(DEV_GUIDES)
    : async () => ({ kind: "unsupported", reason: "compiler_not_configured" });

const conversions = new ConversionService({
  store,
  compiler,
  allowlist,
  now: Date.now,
  newId: randomUUID,
  gsPath: config.gsPath,
  ...(config.autoPublish ? { autoPublish: { allowFictional: config.allowFictional } } : {}),
});

// アクセストークンがなければ、返信は記録するだけのモックにする（実LINEの検証にはならない）。
const lineClient = config.line.accessToken
  ? createLineApiClient({ accessToken: config.line.accessToken })
  : createMockLineClient();
const processor = new LineProcessor({
  store,
  sessions,
  client: lineClient,
  now: Date.now,
  newId: randomUUID,
  ttlMs: config.sessionTtlMs,
  liffUrl: config.line.liffId ? `https://liff.line.me/${config.line.liffId}` : null,
  research: new ResearchLog(db),
});

const app = createApp({
  store,
  conversions,
  appOrigin: config.appOrigin,
  devPreview: config.devPreview,
  lineBotBasicId: config.line.botBasicId,
  secureCookies: config.appOrigin.startsWith("https://"),
  now: Date.now,
  extend: (a) => {
    registerLineWebhook(a, { channelSecret: config.line.channelSecret, accept: (body) => processor.accept(body) });
    registerLiff(a, {
      sessions,
      store,
      now: Date.now,
      liffId: config.line.liffId,
      verify: config.line.loginChannelId ? createIdTokenVerifier({ channelId: config.line.loginChannelId }) : null,
    });
    if (config.devPreview) registerDevPreview(a, { store, now: Date.now, newId: randomUUID });
    if (config.webDist) registerStatic(a, config.webDist, { devPreview: config.devPreview });
  },
});

startPurgeJob(db, {
  now: Date.now,
  intervalMs: config.purgeIntervalMs,
  policy: { auditRetentionMs: config.auditRetentionMs },
  log: (r) => console.log(`purged expired data: ${JSON.stringify(r)}`),
});
// 再起動前に受け取って処理していないイベントを処理する。
void processor.drain();

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`silver-guide server listening on http://localhost:${info.port}`);
  console.log(`  origin=${config.appOrigin} allowlist=${allowlist.urls.length} devPreview=${config.devPreview} fictional=${config.allowFictional} autoPublish=${config.autoPublish}`);
  console.log(
    `  line: webhook=${config.line.channelSecret ? "on" : "設定待ち"} reply=${lineClient.mode} liff=${config.line.liffId ? "on" : "設定待ち"}`,
  );
  console.log(`  llm: ${llmReady ? `${llm.provider}/${llm.model}` : "未設定（fixture か未設定の Compiler）"}`);
});
