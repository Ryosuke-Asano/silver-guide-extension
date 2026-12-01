import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "./index.ts";

describe("schema", () => {
  it("exposes the IR schema version", () => {
    expect(SCHEMA_VERSION).toBe(1);
  });
});
