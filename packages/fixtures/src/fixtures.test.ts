import { sha256Hex, validateGuide } from "@silver-guide/schema";
import { describe, expect, it } from "vitest";
import { DEV_GUIDES } from "./index.ts";

describe.each(DEV_GUIDES.map((f) => [f.guide.guideId, f] as const))("%s", (_id, fixture) => {
  it("passes the publish-gate validation against its snapshot", () => {
    const result = validateGuide(fixture.guide, { snapshots: fixture.snapshots });
    expect(result.findings).toEqual([]);
    expect(result.publishable).toBe(true);
  });

  it("records the SHA-256 of each snapshot", async () => {
    for (const source of fixture.guide.sources) {
      const text = fixture.snapshots[source.id];
      expect(text, source.id).toBeDefined();
      expect(await sha256Hex(text!)).toBe(source.snapshotSha256);
    }
  });

  it("is clearly marked as fictional", () => {
    expect(fixture.guide.fictional).toBe(true);
    expect(fixture.guide.title).toContain("架空");
    expect(fixture.guide.plainTitle).toContain("架空");
    for (const text of Object.values(fixture.snapshots)) expect(text).toContain("架空");
  });
});

describe("DEV_GUIDES", () => {
  it("covers one form-type and one explanation-type page", () => {
    expect(DEV_GUIDES.map((f) => f.guide.sources[0]!.kind).sort()).toEqual(["explanation", "form"]);
  });
});
