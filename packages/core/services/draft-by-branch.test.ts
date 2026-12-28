import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { isDraftOfBranch, isTreeOfBranch } from "./draft-row.js";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const SCANNED = ["packages/core/services", "apps/local/app", "apps/remote"];
const SKIPPED = new Set(["node_modules", "dist", "build", ".react-router"]);

const sourcesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (SKIPPED.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    const isSource = /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name);
    return isSource ? [path] : [];
  });

const COURSE_ONLY_DRAFT =
  /eq\(\s*commits\.repoId[^;]{0,200}?(?<!not\()(?:isDraftRow\b|eq\(\s*commits\.commitState,\s*"draft"\s*\))/;

const offenders = () =>
  SCANNED.flatMap((dir) => sourcesUnder(join(ROOT, dir)))
    .filter((path) => {
      const text = readFileSync(path, "utf8");
      return COURSE_ONLY_DRAFT.test(text) || /\bisMainDraftRow\b/.test(text);
    })
    .map((path) => relative(ROOT, path));

const sqlOf = (fragment: Parameters<PgDialect["sqlToQuery"]>[0]) =>
  new PgDialect().sqlToQuery(fragment).sql;

describe("a Draft is found by its Branch, never by its Course alone", () => {
  it("main has no Draft to find", () => {
    expect(sqlOf(isDraftOfBranch("main"))).toBe("false");
  });

  it("a Branch's Draft is the draft row on that open Branch", () => {
    const sql = sqlOf(isDraftOfBranch("rework"));
    expect(sql).toContain(`"course-video-manager_commit"."state" = $1`);
    expect(sql).toContain(`b."name" = $2`);
    expect(sql).toContain(`b."state" = 'open'`);
  });

  it("main's tree is its head Commit", () => {
    expect(sqlOf(isTreeOfBranch("main"))).toContain(`b."head_commit_id"`);
  });

  it("no source file looks a Draft up by Course alone", () => {
    expect(offenders()).toEqual([]);
  });

  it("the scan catches a Course-only Draft lookup", () => {
    expect(
      COURSE_ONLY_DRAFT.test(
        `and(eq(commits.repoId, id), eq(commits.commitState, "draft"))`
      )
    ).toBe(true);
    expect(
      COURSE_ONLY_DRAFT.test(`and(eq(commits.repoId, id), not(isDraftRow))`)
    ).toBe(false);
  });
});
