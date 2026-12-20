import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { registerStatic } from "./static.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function dist() {
  const dir = mkdtempSync(join(tmpdir(), "sg-dist-"));
  dirs.push(dir);
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>Silver Guide</title>");
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "assets", "app.js"), "console.log(1)");
  return dir;
}

describe("registerStatic", () => {
  it("serves the requester screen and assets", async () => {
    const app = new Hono();
    registerStatic(app, dist(), { devPreview: false });
    expect(await (await app.request("/")).text()).toContain("Silver Guide");
    expect((await app.request("/assets/app.js")).status).toBe(200);
  });

  it("does not serve the development preview screen when the preview is disabled", async () => {
    const app = new Hono();
    registerStatic(app, dist(), { devPreview: false });
    expect((await app.request("/dev/preview")).status).toBe(404);
  });

  it("serves the development preview screen only when enabled", async () => {
    const app = new Hono();
    registerStatic(app, dist(), { devPreview: true });
    expect((await app.request("/dev/preview")).status).toBe(200);
  });

  it("refuses a directory without index.html", () => {
    const empty = mkdtempSync(join(tmpdir(), "sg-empty-"));
    dirs.push(empty);
    expect(() => registerStatic(new Hono(), empty, { devPreview: false })).toThrow(/index\.html/);
  });
});
