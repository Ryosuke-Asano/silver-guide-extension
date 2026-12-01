import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

describe("loadConfig", () => {
  it("uses development defaults", () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ production: false, port: 8787, appOrigin: "http://localhost:8787", devPreview: false, allowFictional: true });
    expect(c.allowlistPath.replace(/\\/g, "/")).toMatch(/apps\/server\/config\/allowed-sources\.dev\.json$/);
    expect(c.databasePath.replace(/\\/g, "/")).toMatch(/apps\/server\/data\/silver-guide\.sqlite$/);
  });

  it("refuses the development preview in production", () => {
    expect(() =>
      loadConfig({ NODE_ENV: "production", DEV_PREVIEW: "1", ALLOWLIST_PATH: __filename, APP_ORIGIN: "https://x.example" }),
    ).toThrow(/DEV_PREVIEW/);
  });

  it("refuses fictional guides in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        ALLOW_FICTIONAL_GUIDES: "1",
        ALLOWLIST_PATH: __filename,
        APP_ORIGIN: "https://x.example",
      }),
    ).toThrow(/ALLOW_FICTIONAL_GUIDES/);
  });

  it("requires https and an existing allowlist in production", () => {
    expect(() => loadConfig({ NODE_ENV: "production", ALLOWLIST_PATH: __filename, APP_ORIGIN: "http://x.example" })).toThrow(/https/);
    expect(() => loadConfig({ NODE_ENV: "production", APP_ORIGIN: "https://x.example" })).toThrow(/allowlist not found/);
  });

  it("does not allow fictional guides in production by default", () => {
    const c = loadConfig({ NODE_ENV: "production", ALLOWLIST_PATH: __filename, APP_ORIGIN: "https://x.example/" });
    expect(c).toMatchObject({ allowFictional: false, appOrigin: "https://x.example" });
  });
});
