import { randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { SUPPORTED_SCHEMA_VERSION } from "@silver-guide/runtime";
import type { Store } from "./db/store.ts";
import { guidePage, notFoundPage, withdrawnPage } from "./http/pages.ts";
import { RateLimiter } from "./http/rate-limit.ts";
import type { ConversionService } from "./services/conversions.ts";
import { lookupPublicGuide } from "./services/guides.ts";

export const OWNER_COOKIE = "sg_owner";
const OWNER_TTL_SECONDS = 24 * 60 * 60;
const CODE_PATTERN = /^[2-9a-hjkmnp-z]{10}$/;

/** 依頼者の画面から送られる計測イベント。どれも「送信成功」を意味しない。 */
export const CLIENT_EVENTS = ["share_screen_viewed", "link_copied", "line_share_opened"] as const;

export interface AppDeps {
  store: Store;
  conversions: ConversionService;
  appOrigin: string;
  devPreview: boolean;
  /** LINE 公式アカウントのベーシックID。未設定ならガイドページの LINE 導線は「準備中」。 */
  lineBotBasicId?: string | null;
  secureCookies: boolean;
  now: () => number;
  /**
   * 変換処理の実行方法（既定は非同期に実行）。試験で差し替える。
   * Promise を返すと、応答の前に conversionWaitMs まで完了を待つ。
   */
  runInBackground?: (task: () => Promise<void>) => Promise<void> | void;
  /** 「ガイドを作る」の応答の前に、変換の完了を待つ最長時間（既定2秒）。終わらなければ「処理中」で返す。 */
  conversionWaitMs?: number;
  /** 追加のルート（開発用プレビュー・静的配信）を登録する。 */
  extend?: (app: Hono) => void;
}

/**
 * Hono アプリ本体。起動処理（index.ts）と分け、テストでは app.request() で呼ぶ。
 */
export function createApp(deps: AppDeps) {
  const app = new Hono();
  const background =
    deps.runInBackground ??
    ((task: () => Promise<void>) => {
      const running = task().catch(() => undefined);
      return running;
    });
  const conversionWaitMs = deps.conversionWaitMs ?? 2000;
  /** 依頼者の画面に返す形：公開済みならガイドURLを添える（POST・GET で同じ形にする）。 */
  const withShareUrl = <V extends { guide?: { code: string } | null }>(view: V) => ({
    ...view,
    shareUrl: view.guide ? `${deps.appOrigin}/p/${view.guide.code}` : null,
  });
  const conversionLimiter = new RateLimiter(20, 10 * 60 * 1000, deps.now);
  const globalConversionLimiter = new RateLimiter(300, 10 * 60 * 1000, deps.now);
  const eventLimiter = new RateLimiter(600, 10 * 60 * 1000, deps.now);

  app.use("*", secureHeaders({ referrerPolicy: "no-referrer", xFrameOptions: "DENY" }));

  // 検索エンジンに載せない。ガイドは家族から届いたリンクで開くもので、検索で見つける前提にしない。
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Robots-Tag", "noindex, nofollow");
  });
  app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));

  // 稼働確認。認証情報・本文・内部エラーを返さない。
  app.get("/health", (c) => c.json({ status: "ok", schemaVersion: SUPPORTED_SCHEMA_VERSION }));

  const ownerToken = (c: Context, create: boolean): string | null => {
    const existing = getCookie(c, OWNER_COOKIE);
    if (existing && /^[A-Za-z0-9_-]{43}$/.test(existing)) return existing;
    if (!create) return null;
    const token = randomBytes(32).toString("base64url");
    setCookie(c, OWNER_COOKIE, token, {
      httpOnly: true,
      sameSite: "Lax",
      secure: deps.secureCookies,
      path: "/api/conversions",
      maxAge: OWNER_TTL_SECONDS,
    });
    return token;
  };

  app.post("/api/conversions", bodyLimit({ maxSize: 4 * 1024, onError: (c) => c.json({ error: "too_large" }, 413) }), async (c) => {
    const body = await c.req.json().catch(() => null);
    const url = body && typeof body === "object" && typeof (body as { url?: unknown }).url === "string" ? (body as { url: string }).url : null;
    if (url === null) return c.json({ error: "url_required" }, 400);
    const token = ownerToken(c, true)!;
    if (!conversionLimiter.take(token) || !globalConversionLimiter.take("all")) {
      return c.json({ error: "too_many_requests" }, 429);
    }
    const { id, needsProcessing } = deps.conversions.request(token, url);
    if (needsProcessing) {
      // 短時間で終わる変換（承認済みガイドの再利用・架空ガイド）は、待ってから結果を返す。
      // 長くかかる場合は「処理中」で返し、処理はそのまま続ける（画面が状態を確認しに来る）。
      const running = background(() => deps.conversions.process(id));
      if (running) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          running,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, conversionWaitMs);
          }),
        ]);
        clearTimeout(timer);
      }
    }
    c.header("Cache-Control", "no-store");
    return c.json(withShareUrl(deps.conversions.view(id, token)!), 202);
  });

  app.get("/api/conversions/:id", (c) => {
    const token = ownerToken(c, false);
    const view = token ? deps.conversions.view(c.req.param("id"), token) : null;
    c.header("Cache-Control", "no-store");
    if (!view) return c.json({ error: "not_found" }, 404);
    return c.json(withShareUrl(view));
  });

  app.get("/api/guides/:code", (c) => {
    const code = c.req.param("code");
    const found = CODE_PATTERN.test(code) ? lookupPublicGuide(deps.store, code) : { kind: "not_found" as const };
    if (found.kind === "withdrawn") return c.json({ error: "withdrawn" }, 410);
    if (found.kind !== "available") return c.json({ error: "not_found" }, 404);
    return c.json({ ...found.summary, shareUrl: `${deps.appOrigin}/p/${code}` });
  });

  app.get("/p/:code", (c) => {
    const code = c.req.param("code");
    const found = CODE_PATTERN.test(code) ? lookupPublicGuide(deps.store, code) : { kind: "not_found" as const };
    c.header("Cache-Control", "no-store");
    if (found.kind === "withdrawn") return c.html(withdrawnPage(), 410);
    if (found.kind !== "available") return c.html(notFoundPage(), 404);
    // ページを開いたことは開始（L0）ではない。
    deps.store.audit("guide_page_viewed", deps.now(), { guideId: found.row.guideId, guideVersion: found.row.version });
    const evalParam = c.req.query("e");
    const evalToken = evalParam && /^E-[A-Z0-9]{6}$/.test(evalParam) ? evalParam : null;
    return c.html(
      guidePage(found.summary, { devPreview: deps.devPreview, lineBotBasicId: deps.lineBotBasicId ?? null, evalToken }),
    );
  });

  app.post("/api/events", bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: "too_large" }, 413) }), async (c) => {
    if (!eventLimiter.take("all")) return c.json({ error: "too_many_requests" }, 429);
    const body = (await c.req.json().catch(() => null)) as { name?: unknown; code?: unknown } | null;
    const name = body?.name;
    const code = body?.code;
    if (typeof name !== "string" || !(CLIENT_EVENTS as readonly string[]).includes(name)) {
      return c.json({ error: "unknown_event" }, 400);
    }
    if (typeof code !== "string" || !CODE_PATTERN.test(code)) return c.json({ error: "unknown_guide" }, 400);
    const found = lookupPublicGuide(deps.store, code);
    if (found.kind !== "available") return c.json({ error: "unknown_guide" }, 400);
    deps.store.audit(name, deps.now(), { guideId: found.row.guideId, guideVersion: found.row.version });
    return c.body(null, 204);
  });

  deps.extend?.(app);

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((_err, c) => c.json({ error: "internal_error" }, 500));

  return app;
}
