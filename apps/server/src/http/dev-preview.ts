import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { startSession, step, type PinnedGuide, type SessionEvent, type SessionState } from "@silver-guide/runtime";
import type { Store } from "../db/store.ts";
import { lookupPublicGuide } from "../services/guides.ts";

/**
 * 開発用のLINE風プレビュー（D-07）。DEV_PREVIEW=1 のときだけ登録する。
 * 会話はメモリ上だけで保持し、DB・監査ログには書かない。実LINEの検証の代わりにしない。
 */
export interface DevPreviewDeps {
  store: Store;
  now: () => number;
  newId: () => string;
  maxSessions?: number;
}

const EVENT_TYPES = new Set(["consent", "answer", "confirm", "command", "correct", "review", "saved", "text"]);

export function registerDevPreview(app: Hono, deps: DevPreviewDeps): void {
  const sessions = new Map<string, { pinned: PinnedGuide; state: SessionState }>();
  const max = deps.maxSessions ?? 100;
  const limit = bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.json({ error: "too_large" }, 413) });

  app.post("/dev/api/preview/sessions", limit, async (c) => {
    const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code : "";
    const found = lookupPublicGuide(deps.store, code);
    if (found.kind === "withdrawn") return c.json({ error: "withdrawn" }, 410);
    if (found.kind !== "available") return c.json({ error: "not_found" }, 404);
    const pinned: PinnedGuide = { guide: found.row.definition, version: found.row.version, contentHash: found.row.contentHash };
    const started = startSession(pinned, { sessionId: deps.newId(), now: deps.now() });
    if (sessions.size >= max) sessions.delete(sessions.keys().next().value!);
    sessions.set(started.state.sessionId, { pinned, state: started.state });
    return c.json({ sessionId: started.state.sessionId, outputs: started.outputs, status: started.state.status });
  });

  app.post("/dev/api/preview/sessions/:id/events", limit, async (c) => {
    const entry = sessions.get(c.req.param("id"));
    if (!entry) return c.json({ error: "not_found" }, 404);
    const body = (await c.req.json().catch(() => null)) as { event?: unknown } | null;
    const event = body?.event as SessionEvent | undefined;
    if (!event || typeof event !== "object" || !EVENT_TYPES.has((event as { type?: unknown }).type as string)) {
      return c.json({ error: "invalid_event" }, 400);
    }
    if (event.type === "text" && (typeof event.text !== "string" || event.text.length > 500)) {
      return c.json({ error: "invalid_event" }, 400);
    }

    // 版が失効していたら、本番と同じく進行中のセッションを止める。
    const current = deps.store.getVersion(entry.pinned.guide.guideId, entry.pinned.version);
    const effective: SessionEvent = current?.status === "revoked" ? { type: "guide_revoked" } : event;
    try {
      const r = step(entry.pinned, entry.state, effective, { now: deps.now() });
      entry.state = r.state;
      return c.json({ outputs: r.outputs, outcome: r.outcome, reason: r.reason, status: r.state.status });
    } catch {
      return c.json({ error: "invalid_event" }, 400);
    }
  });
}
