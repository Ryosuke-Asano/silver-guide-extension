import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

describe("server", () => {
  it("GET /health returns ok without secrets", async () => {
    const res = await createApp().request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", schemaVersion: 1 });
  });

  it("unknown routes return a generic 404", async () => {
    const res = await createApp().request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });
});
