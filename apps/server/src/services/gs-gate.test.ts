import { rmSync } from "node:fs";
import { SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { fixtureFailingGs, fixturePassingGs, writeGsDir } from "../test-support.ts";
import { gsGateAllows, loadGsFor } from "./gs-gate.ts";

const SOURCE_URL = SAKURA_MOVING.sources[0]!.url;
// fixture の evidence.quote がすべて含まれるスナップショット（捏造0を正しく検証できるように）
const SNAPSHOT: Record<string, string> = {
  [SAKURA_MOVING.sources[0]!.id]: [
    ...SAKURA_MOVING.fields.flatMap((field) => field.evidence.map((e) => e.quote)),
    ...SAKURA_MOVING.documents.flatMap((doc) => doc.evidence.map((e) => e.quote)),
    ...SAKURA_MOVING.nextActions.flatMap((action) => action.evidence.map((e) => e.quote)),
    ...SAKURA_MOVING.contacts.flatMap((contact) => contact.evidence.map((e) => e.quote)),
  ].join("\n"),
};

describe("gsGateAllows", () => {
  it("allows when the GS directory does not exist", () => {
    const result = gsGateAllows(SAKURA_MOVING, "/nonexistent/gs-dir", SNAPSHOT);
    expect(result).toEqual({ allowed: true, blockedReason: null });
  });

  it("allows when no GS matches the guide source", () => {
    const dir = writeGsDir({ "other.json": { ...(fixturePassingGs() as object), sourceUrl: "https://example.invalid/x" } });
    try {
      expect(gsGateAllows(SAKURA_MOVING, dir, SNAPSHOT).allowed).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("allows a guide that meets the gate", () => {
    const dir = writeGsDir({ "moving.json": fixturePassingGs() });
    try {
      const result = gsGateAllows(SAKURA_MOVING, dir, SNAPSHOT);
      expect(result.allowed).toBe(true);
      expect(result.blockedReason).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks a guide below the coverage threshold and reports why", () => {
    const dir = writeGsDir({ "moving.json": fixtureFailingGs() });
    try {
      const result = gsGateAllows(SAKURA_MOVING, dir, SNAPSHOT);
      expect(result.allowed).toBe(false);
      expect(result.blockedReason).toContain("coverage=");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips a broken GS file and still finds a valid one", () => {
    const dir = writeGsDir({ "broken.json": "{ not json", "moving.json": fixturePassingGs() });
    try {
      expect(loadGsFor(dir, SOURCE_URL)).not.toBeNull();
      expect(gsGateAllows(SAKURA_MOVING, dir, SNAPSHOT).allowed).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
