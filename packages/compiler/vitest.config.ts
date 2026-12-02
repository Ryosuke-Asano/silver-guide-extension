import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { name: "compiler", environment: "node" },
});
