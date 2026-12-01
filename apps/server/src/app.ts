import { Hono } from "hono";
import { SUPPORTED_SCHEMA_VERSION } from "@silver-guide/runtime";

/**
 * Hono アプリ本体。起動処理（index.ts）と分け、テストでは app.request() で呼ぶ。
 */
export function createApp() {
  const app = new Hono();

  // 稼働確認。認証情報・本文・内部エラーを返さない。
  app.get("/health", (c) => c.json({ status: "ok", schemaVersion: SUPPORTED_SCHEMA_VERSION }));

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((_err, c) => c.json({ error: "internal_error" }, 500));

  return app;
}
