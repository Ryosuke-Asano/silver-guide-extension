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
  /** ビルド済みWeb（apps/web/dist）を配信する場合のパス。 */
  webDist: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const production = env.NODE_ENV === "production";
  const port = Number(env.PORT ?? 8787);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`invalid PORT: ${env.PORT}`);

  const devPreview = env.DEV_PREVIEW === "1";
  if (production && devPreview) throw new Error("DEV_PREVIEW must not be enabled in production");

  const allowFictional = env.ALLOW_FICTIONAL_GUIDES === undefined ? !production : env.ALLOW_FICTIONAL_GUIDES === "1";
  if (production && allowFictional) throw new Error("ALLOW_FICTIONAL_GUIDES must not be enabled in production");

  const allowlistPath =
    env.ALLOWLIST_PATH ?? fromServerRoot(production ? "config/allowed-sources.json" : "config/allowed-sources.dev.json");
  if (!existsSync(allowlistPath)) throw new Error(`allowlist not found: ${allowlistPath}`);

  const appOrigin = (env.APP_ORIGIN ?? `http://localhost:${port}`).replace(/\/+$/, "");
  if (production && !appOrigin.startsWith("https://")) throw new Error("APP_ORIGIN must be https in production");

  return {
    production,
    port,
    appOrigin,
    databasePath: env.DATABASE_PATH ?? fromServerRoot("data/silver-guide.sqlite"),
    allowlistPath,
    devPreview,
    allowFictional,
    webDist: env.WEB_DIST ?? null,
  };
}
