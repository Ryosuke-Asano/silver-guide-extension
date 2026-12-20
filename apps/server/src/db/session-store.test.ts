import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { startSession, step } from "@silver-guide/runtime";
import { afterEach, describe, expect, it } from "vitest";
import { DAY_MS, purgeExpired } from "../services/retention.ts";
import { openDatabase } from "./database.ts";
import { SessionStore } from "./session-store.ts";
import { Store } from "./store.ts";

const T = Date.UTC(2026, 11, 8, 1, 0, 0);
const pinned = { guide: SAKURA_MOVING, version: 1, contentHash: "h" };
const POLICY = { auditRetentionMs: 90 * DAY_MS };

const newSession = (sessions: SessionStore, user: string, id: string, now = T) => {
  const { state } = startSession(pinned, { sessionId: id, now });
  sessions.insertSession({ lineUserId: user, state, researchToken: null, now });
  return state;
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("SessionStore: sessions", () => {
  it("saves and reloads the runtime state", () => {
    const sessions = new SessionStore(openDatabase(":memory:"));
    const state = newSession(sessions, "U1", "s1");
    const r = step(pinned, state, { type: "consent", choice: "start", revision: state.revision }, { now: T + 1000 });
    sessions.saveSession("s1", r.state, T + 1000);
    expect(sessions.getSession("s1")?.state).toEqual(r.state);
    expect(sessions.activeSession("U1", T + 2000)?.sessionId).toBe("s1");
  });

  it("separates users", () => {
    const sessions = new SessionStore(openDatabase(":memory:"));
    newSession(sessions, "U1", "s1");
    newSession(sessions, "U2", "s2");
    expect(sessions.activeSession("U1", T)?.sessionId).toBe("s1");
    expect(sessions.activeSession("U2", T)?.sessionId).toBe("s2");
    expect(sessions.activeSession("U3", T)).toBeNull();
  });

  it("does not treat ended or expired sessions as active", () => {
    const sessions = new SessionStore(openDatabase(":memory:"));
    const state = newSession(sessions, "U1", "s1");
    sessions.saveSession("s1", { ...state, status: "cancelled" }, T + 1);
    expect(sessions.activeSession("U1", T + 2)).toBeNull();
    newSession(sessions, "U1", "s2");
    expect(sessions.activeSession("U1", T + DAY_MS + 1)).toBeNull();
  });

  it("returns the latest memo only within the expiry", () => {
    const sessions = new SessionStore(openDatabase(":memory:"));
    const state = newSession(sessions, "U1", "s1");
    const memo = { kind: "l2_memo" as const, version: 1, createdAt: T, guideId: "g", guideVersion: 1, text: "メモ" };
    sessions.saveSession("s1", { ...state, status: "completed" }, T + 1, memo);
    expect(sessions.latestWithMemo("U1", T + 2)?.memo).toEqual(memo);
    expect(sessions.latestWithMemo("U1", T + DAY_MS)).toBeNull();
    expect(sessions.latestWithMemo("U2", T + 2)).toBeNull();
  });

  it("deletes all sessions of a user", () => {
    const sessions = new SessionStore(openDatabase(":memory:"));
    newSession(sessions, "U1", "s1");
    newSession(sessions, "U1", "s2");
    newSession(sessions, "U2", "s3");
    expect(sessions.deleteSessionsForUser("U1")).toBe(2);
    expect(sessions.getSession("s3")).not.toBeNull();
  });
});

describe("SessionStore: inbox", () => {
  it("rejects a duplicated webhookEventId", () => {
    const sessions = new SessionStore(openDatabase(":memory:"));
    const e = { eventId: "E1", lineUserId: "U1", payload: { type: "message" }, receivedAt: T, expiresAt: T + DAY_MS };
    expect(sessions.enqueue(e)).toBe(true);
    expect(sessions.enqueue(e)).toBe(false);
    expect(sessions.pending()).toHaveLength(1);
  });

  it("drops the event body once processed but remembers the id", () => {
    const sessions = new SessionStore(openDatabase(":memory:"));
    sessions.enqueue({ eventId: "E1", lineUserId: "U1", payload: { text: "住所" }, receivedAt: T, expiresAt: T + DAY_MS });
    sessions.finish("E1", "processed", T + 5);
    sessions.setReplyStatus("E1", "sent");
    expect(sessions.inboxStatus("E1")).toEqual({ status: "processed", replyStatus: "sent", hasPayload: false });
    expect(sessions.pending()).toEqual([]);
    expect(sessions.enqueue({ eventId: "E1", lineUserId: "U1", payload: {}, receivedAt: T, expiresAt: T + DAY_MS })).toBe(false);
  });

  it("keeps pending events across a restart of a file database", () => {
    const dir = mkdtempSync(join(tmpdir(), "sg-inbox-"));
    dirs.push(dir);
    const path = join(dir, "db.sqlite");
    const a = new SessionStore(openDatabase(path));
    a.enqueue({ eventId: "E1", lineUserId: "U1", payload: { n: 1 }, receivedAt: T, expiresAt: T + DAY_MS });
    a.db.close();
    const b = new SessionStore(openDatabase(path));
    expect(b.pending().map((p) => p.eventId)).toEqual(["E1"]);
    b.db.close();
  });
});

describe("purgeExpired (SG-16)", () => {
  it("deletes expired sessions and inbox rows, keeping the rest", () => {
    const db = openDatabase(":memory:");
    const sessions = new SessionStore(db);
    newSession(sessions, "U1", "old", T);
    newSession(sessions, "U2", "new", T + DAY_MS / 2);
    sessions.enqueue({ eventId: "E1", lineUserId: "U1", payload: {}, receivedAt: T, expiresAt: T + DAY_MS });
    const r = purgeExpired(db, T + DAY_MS, POLICY);
    expect(r).toMatchObject({ sessions: 1, inbox: 1 });
    expect(sessions.getSession("old")).toBeNull();
    expect(sessions.getSession("new")).not.toBeNull();
  });

  it("deletes audit events and conversions after the retention period", () => {
    const db = openDatabase(":memory:");
    const store = new Store(db);
    store.audit("guide_page_viewed", T);
    store.audit("guide_page_viewed", T + 10 * DAY_MS);
    store.insertConversion({ id: "c1", ownerHash: "o", requestedUrl: "https://x.invalid/", createdAt: T });
    const r = purgeExpired(db, T + 90 * DAY_MS + 1, POLICY);
    expect(r).toMatchObject({ auditEvents: 1, conversions: 1 });
    expect(store.auditEvents()).toHaveLength(1);
    expect(store.getConversion("c1")).toBeNull();
  });

  it("removes deleted personal data from the database file", () => {
    const dir = mkdtempSync(join(tmpdir(), "sg-purge-"));
    dirs.push(dir);
    const path = join(dir, "db.sqlite");
    const db = openDatabase(path);
    const sessions = new SessionStore(db);
    const state = newSession(sessions, "Uuniqueuser0000000000000000000000", "s1");
    sessions.saveSession(
      "s1",
      { ...state, answers: { new_address: { kind: "value", value: "ZZ-UNIQUE-ADDRESS-1234" } } },
      T + 1,
    );
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    purgeExpired(db, T + DAY_MS + 1, POLICY);
    db.close();
    const bytes = readFileSync(path).toString("latin1");
    expect(bytes).not.toContain("ZZ-UNIQUE-ADDRESS-1234");
    expect(bytes).not.toContain("Uuniqueuser0000000000000000000000");
  });
});
