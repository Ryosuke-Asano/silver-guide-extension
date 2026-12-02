import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 8799);
const tmpDir = join(import.meta.dirname, "tests", "e2e", ".tmp");
mkdirSync(tmpDir, { recursive: true });
// 実行ごとに新しいDBを使う。ワーカーは親プロセスの環境変数を引き継ぐ。
process.env.E2E_DATABASE_PATH ??= join(tmpDir, `e2e-${Date.now()}.sqlite`);
process.env.E2E_BASE_URL = `http://localhost:${port}`;

/**
 * E2E：ビルド済みのサーバーとWebを起動し、架空ガイドでモックの一巡を試す。
 * 実LINE・実ページ取得・実LLMは使わない（fixture試験）。
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL,
    locale: "ja-JP",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: "node apps/server/dist/index.js",
    url: `${process.env.E2E_BASE_URL}/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      PORT: String(port),
      APP_ORIGIN: process.env.E2E_BASE_URL,
      DATABASE_PATH: process.env.E2E_DATABASE_PATH,
      DEV_PREVIEW: "1",
      WEB_DIST: "apps/web/dist",
    },
  },
});
