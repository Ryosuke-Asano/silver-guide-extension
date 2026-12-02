import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Compiler/Runtime の核は HTTP・LINE・DB に直接依存させない（AGENTS.md）。
const FORBIDDEN = [/^hono$/, /^@hono\//, /line/i, /sqlite/i, /^pg$/, /^drizzle/, /^kysely/, /^express$/];

describe("architecture boundary", () => {
  it("does not depend on HTTP, LINE or DB packages", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    const deps = Object.keys(pkg.dependencies ?? {});
    const violations = deps.filter((d) => FORBIDDEN.some((re) => re.test(d)));
    expect(violations).toEqual([]);
  });
});
