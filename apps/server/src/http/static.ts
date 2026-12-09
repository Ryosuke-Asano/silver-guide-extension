import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";

/**
 * ビルド済みの Web（apps/web/dist）を配信する。画面のパスは index.html を返す。
 * 開発用プレビューの画面は、プレビューが有効なときだけ配信する（無効なら 404）。
 */
export function registerStatic(app: Hono, distDir: string, options: { devPreview: boolean }): void {
  const root = resolve(distDir);
  if (!existsSync(resolve(root, "index.html"))) throw new Error(`WEB_DIST has no index.html: ${root}`);
  const rel = relative(process.cwd(), root) || ".";
  app.use("/assets/*", serveStatic({ root: rel }));
  const pages = options.devPreview ? ["/", "/dev/preview"] : ["/"];
  for (const path of pages) app.get(path, serveStatic({ root: rel, path: "index.html" }));
}
