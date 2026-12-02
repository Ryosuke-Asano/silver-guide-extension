import { DEV_GUIDES, SAKURA_MOVING } from "@silver-guide/fixtures";
import { describe, expect, it } from "vitest";
import { createFixtureCompiler } from "./compiler.ts";
import { normalizeSourceUrl } from "./url.ts";

describe("normalizeSourceUrl", () => {
  it("normalizes host case and drops the fragment", () => {
    expect(normalizeSourceUrl(" https://Sakura-City.INVALID/procedures/moving-in#top ")).toEqual({
      ok: true,
      url: "https://sakura-city.invalid/procedures/moving-in",
    });
  });

  it("keeps the query string", () => {
    expect(normalizeSourceUrl("https://example.invalid/p?id=1")).toEqual({
      ok: true,
      url: "https://example.invalid/p?id=1",
    });
  });

  it.each([
    ["", "invalid_url"],
    ["not a url", "invalid_url"],
    ["http://example.invalid/", "not_https"],
    ["javascript:alert(1)", "not_https"],
    ["file:///etc/passwd", "not_https"],
    ["https://user:pass@example.invalid/", "credentials"],
    ["https://example.invalid:8443/", "port"],
    [`https://example.invalid/${"a".repeat(2048)}`, "too_long"],
  ])("rejects %s", (raw, reason) => {
    expect(normalizeSourceUrl(raw)).toEqual({ ok: false, reason });
  });
});

describe("createFixtureCompiler", () => {
  const compile = createFixtureCompiler(DEV_GUIDES);

  it("returns the fictional guide for its source URL, marked as fixture", async () => {
    const r = await compile({ url: "https://sakura-city.invalid/procedures/moving-in" });
    expect(r.kind).toBe("compiled");
    if (r.kind !== "compiled") return;
    expect(r.origin).toBe("fixture");
    expect(r.guide).toEqual(SAKURA_MOVING);
    expect(Object.keys(r.snapshots)).toEqual(["sakura_moving_page"]);
  });

  it("returns a copy, so callers cannot change the fixture", async () => {
    const r = await compile({ url: "https://sakura-city.invalid/procedures/moving-in" });
    if (r.kind !== "compiled") throw new Error("expected compiled");
    r.guide.title = "changed";
    expect(SAKURA_MOVING.title).not.toBe("changed");
  });

  it("reports other URLs as unsupported", async () => {
    expect(await compile({ url: "https://example.invalid/other" })).toEqual({
      kind: "unsupported",
      reason: "no_fixture",
    });
  });
});
