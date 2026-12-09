// 試験専用のヘルパー。
import { createFixtureCompiler, type Compiler } from "@silver-guide/compiler";
import { DEV_GUIDES } from "@silver-guide/fixtures";
import { openDatabase } from "./db/database.ts";
import { Store } from "./db/store.ts";
import { ConversionService } from "./services/conversions.ts";
import { createAllowlist } from "./sources/allowlist.ts";

export const MOVING_URL = "https://sakura-city.invalid/procedures/moving-in";
export const CERTIFICATE_URL = "https://sakura-city.invalid/procedures/residence-certificate";

export function testDeps(
  options: { compiler?: Compiler; allow?: string[]; autoPublish?: { allowFictional: boolean; newCode?: () => string } } = {},
) {
  let clock = Date.UTC(2026, 11, 2, 1, 0, 0);
  let seq = 0;
  const store = new Store(openDatabase(":memory:"));
  const deps = {
    store,
    compiler: options.compiler ?? createFixtureCompiler(DEV_GUIDES),
    allowlist: createAllowlist(options.allow ?? [MOVING_URL, CERTIFICATE_URL]),
    now: () => (clock += 1000),
    newId: () => `id-${String((seq += 1)).padStart(4, "0")}`,
    ...(options.autoPublish ? { autoPublish: options.autoPublish } : {}),
  };
  return { ...deps, conversions: new ConversionService(deps), advance: (ms: number) => (clock += ms) };
}
