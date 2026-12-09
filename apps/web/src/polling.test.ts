import { describe, expect, it } from "vitest";
import { nextPollDelay } from "./polling.ts";

describe("nextPollDelay", () => {
  it("checks quickly at first while processing, then backs off", () => {
    expect(nextPollDelay("processing", 0)).toBe(300);
    expect(nextPollDelay("processing", 9)).toBe(300);
    expect(nextPollDelay("processing", 10)).toBe(1500);
  });

  it("checks slowly while waiting for review", () => {
    expect(nextPollDelay("awaiting_review", 0)).toBe(5000);
  });

  it("stops once there is a result", () => {
    for (const s of ["available", "unsupported", "failed", "withdrawn"] as const) expect(nextPollDelay(s, 0)).toBeNull();
  });
});
