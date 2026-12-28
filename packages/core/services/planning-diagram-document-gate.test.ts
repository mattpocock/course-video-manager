import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../../..");
const ROOTS = ["packages/core", "apps/local/app", "apps/local/sidecar"];
const THE_GATE = [
  "packages/core/db/schema.ts",
  "packages/core/services/db-planning-diagram-operations.server.ts",
];
const READS_ROW_KEYS_ONLY = ["packages/core/services/edit-log.server.ts"];

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) return [];
    return [path];
  });

describe("the stored Planning Diagram document", () => {
  it("is read and written only by the service that keeps it to its notes and drawings, so no code can read a goal or Lesson box from it", () => {
    const readers = ROOTS.flatMap((root) => sourceFiles(join(REPO, root)))
      .filter((path) => {
        const text = readFileSync(path, "utf-8");
        return (
          /\bplanningDiagrams\b/.test(text) ||
          /course-video-manager_planning_diagram\b/.test(text)
        );
      })
      .map((path) => relative(REPO, path));

    expect(readers.sort()).toEqual(
      [...THE_GATE, ...READS_ROW_KEYS_ONLY].sort()
    );
  });

  it("is never read by the Edit Log, which reads only a row's id and Course", () => {
    for (const path of READS_ROW_KEYS_ONLY) {
      const text = readFileSync(join(REPO, path), "utf-8");
      expect(text).not.toMatch(/planningDiagrams\.document\b/);
      expect(text).not.toMatch(/select\(\)\s*\.from\(planningDiagrams\)/);
    }
  });
});
