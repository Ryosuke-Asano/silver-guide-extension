import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** apps/server からの相対パスを絶対パスにする（src/ からでも dist/ からでも同じ結果になる）。 */
const fromServerRoot = (relative: string) => fileURLToPath(new URL(`../${relative}`, import.meta.url));

export interface ServerConfig {
  production: boolean;
  port: number;
  /** 公開URLの基点。ガイドURL（/p/<code>）の組み立てに使う。 */
  appOrigin: string;
  databasePath: string;
  allowlistPath: string;
  /** 開発用のLINE風プレビュー（D-07）。本番では有効にできない。 */
  devPreview: boolean;
  /** 架空ガイドの承認・公開を許すか。本番では許さない。 */
  allowFictional: boolean;
  /** 検査に通ったガイドを人の承認なしで公開する（D-11。既定は有効、AUTO_PUBLISH=0 で無効）。 */
  autoPublish: boolean;
  /** ビルド済みWeb（apps/web/dist）を配信する場合のパス。 */
  webDist: string | null;
  /** GS（正解データ）のディレクトリ（D-13）。既定はリポジトリの docs/gs。 */
  gsPath: string;
  /** LINE の設定。未設定の項目は null（「設定待ち」）。 */
  line: {
    channelSecret: string | null;
    accessToken: string | null;
    botBasicId: string | null;
    loginChannelId: string | null;
    liffId: string | null;
  };
  /** LLM の設定（D-12）。4項目そろわなければ LLM Compiler は使われない。 */
  llm: {
    provider: string | null;
    model: string | null;
    baseUrl: string | null;
    apiKey: string | null;
  };
  /** セッション・受信データの保存期間（D-01 初期案：作成から24時間）。 */
  sessionTtlMs: number;
  /** 監査ログ・変換履歴の保存期間（90日）。 */
  auditRetentionMs: number;
  purgeIntervalMs: number;
}

const optional = (v: string | undefined) => (v && v.trim().length > 0 ? v.trim() : null);

function positiveNumber(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`invalid ${name}: ${raw}`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const production = env.NODE_ENV === "production";
  const port = Number(optional(env.PORT) ?? 8787);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`invalid PORT: ${env.PORT}`);

  const devPreview = env.DEV_PREVIEW === "1";
  if (production && devPreview) throw new Error("DEV_PREVIEW must not be enabled in production");

  // .env の空欄は「未設定」として扱う。
  const fictionalFlag = optional(env.ALLOW_FICTIONAL_GUIDES);
  const allowFictional = fictionalFlag === null ? !production : fictionalFlag === "1";
  if (production && allowFictional) throw new Error("ALLOW_FICTIONAL_GUIDES must not be enabled in production");

  const allowlistPath =
    optional(env.ALLOWLIST_PATH) ?? fromServerRoot(production ? "config/allowed-sources.json" : "config/allowed-sources.dev.json");
  if (!existsSync(allowlistPath)) throw new Error(`allowlist not found: ${allowlistPath}`);

  const appOrigin = (optional(env.APP_ORIGIN) ?? `http://localhost:${port}`).replace(/\/+$/, "");
  if (production && !appOrigin.startsWith("https://")) throw new Error("APP_ORIGIN must be https in production");

  return {
    production,
    port,
    appOrigin,
    databasePath: optional(env.DATABASE_PATH) ?? fromServerRoot("data/silver-guide.sqlite"),
    allowlistPath,
    devPreview,
    allowFictional,
    autoPublish: optional(env.AUTO_PUBLISH) === null ? true : optional(env.AUTO_PUBLISH) === "1",
    webDist: optional(env.WEB_DIST),
    // fromServerRoot は apps/server 基点。リポジトリ直下の docs/gs までは2段上（../../docs/gs）。
    gsPath: optional(env.GS_PATH) ?? fromServerRoot("../../docs/gs"),
    line: {
      channelSecret: optional(env.LINE_CHANNEL_SECRET),
      accessToken: optional(env.LINE_CHANNEL_ACCESS_TOKEN),
      botBasicId: optional(env.LINE_BOT_BASIC_ID),
      loginChannelId: optional(env.LINE_LOGIN_CHANNEL_ID),
      liffId: optional(env.LIFF_ID),
    },
    llm: {
      provider: optional(env.LLM_PROVIDER),
      model: optional(env.LLM_MODEL),
      baseUrl: optional(env.LLM_BASE_URL),
      apiKey: optional(env.LLM_API_KEY),
    },
    sessionTtlMs: positiveNumber("SESSION_TTL_HOURS", env.SESSION_TTL_HOURS, 24) * 60 * 60 * 1000,
    auditRetentionMs: positiveNumber("AUDIT_TTL_DAYS", env.AUDIT_TTL_DAYS, 90) * 24 * 60 * 60 * 1000,
    purgeIntervalMs: positiveNumber("PURGE_INTERVAL_MINUTES", env.PURGE_INTERVAL_MINUTES, 10) * 60 * 1000,
  };
}
