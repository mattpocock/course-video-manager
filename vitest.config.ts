import { defineConfig } from "vitest/config";

/**
 * The workspace root's own suite: the monorepo layout and guard tests in
 * `tests/`, and the local Oxlint plugin's rule tests in `lint/`. Everything
 * else lives in a workspace package and is run by `turbo run test`.
 *
 * Isolated by default (vitest's default): see ADR 0014
 * (mattpocock/personal-wiki#992) for why that matters.
 */
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "lint/**/*.test.ts"],
    exclude: ["**/node_modules/**"],
    pool: "forks",
  },
});
