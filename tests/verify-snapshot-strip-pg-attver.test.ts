import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `pnpm db:verify-snapshot` restores production's dump into a vanilla
 * Postgres 17, which rejects PlanetScale's `pg_attver` column option. The
 * restore pipes pg_restore's SQL through this filter. It must drop exactly
 * that option and pass everything else through, so every other restore error
 * still fails loudly.
 */
const FILTER = join(import.meta.dirname, "..", "scripts/strip-pg-attver.sh");

const strip = (sql: string) => {
  const result = spawnSync(FILTER, [], {
    input: sql,
    encoding: "utf8",
    timeout: 10_000,
  });
  expect(result.status).toBe(0);
  return result.stdout;
};

const TABLE = `CREATE TABLE public."course-video-manager_beat" (
    id text NOT NULL,
    rev integer DEFAULT 0 NOT NULL
);
`;

describe("verify-snapshot: strip-pg-attver", () => {
  it("drops a statement that sets only pg_attver", () => {
    const sql = `${TABLE}ALTER TABLE ONLY public."course-video-manager_beat" ALTER COLUMN rev SET (pg_attver=562858882104);
ALTER TABLE ONLY public."course-video-manager_beat" ALTER COLUMN id SET (pg_attver=1);
`;
    expect(strip(sql)).toBe(TABLE);
  });

  it("keeps the other options when pg_attver sits among them", () => {
    expect(
      strip(
        `ALTER TABLE ONLY public.t ALTER COLUMN c SET (n_distinct=-1, pg_attver=42);\n` +
          `ALTER TABLE ONLY public.t ALTER COLUMN c SET (pg_attver=42, n_distinct=-1);\n`
      )
    ).toBe(
      `ALTER TABLE ONLY public.t ALTER COLUMN c SET (n_distinct=-1);\n` +
        `ALTER TABLE ONLY public.t ALTER COLUMN c SET (n_distinct=-1);\n`
    );
  });

  it("passes every other statement through untouched", () => {
    const sql = `${TABLE}ALTER TABLE ONLY public.t ALTER COLUMN c SET (n_distinct=-1);
ALTER TABLE ONLY public.t ALTER COLUMN c SET STATISTICS 100;
ALTER TABLE ONLY public.t ADD CONSTRAINT t_pkey PRIMARY KEY (id);
`;
    expect(strip(sql)).toBe(sql);
  });

  it("never rewrites COPY data, even data that looks like the option", () => {
    const sql = `COPY public.t (id, body) FROM stdin;
1\tALTER TABLE ONLY public.t ALTER COLUMN c SET (pg_attver=7);
\\.
ALTER TABLE ONLY public.t ALTER COLUMN c SET (pg_attver=7);
`;
    expect(strip(sql)).toBe(`COPY public.t (id, body) FROM stdin;
1\tALTER TABLE ONLY public.t ALTER COLUMN c SET (pg_attver=7);
\\.
`);
  });
});
