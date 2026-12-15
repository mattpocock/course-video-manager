import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ROOT } from "./lint-probe.ts";

const COPIED = [
  "scripts/check-env-example.sh",
  ".env.example",
  ".sandcastle/.env.example",
  "apps/local/app/packages/env/lib/env-names.ts",
  "packages/core/features/env/read-env.ts",
  ".sandcastle/env.ts",
];

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const checkout = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "env-example-guard-"));
  dirs.push(dir);
  for (const file of COPIED) {
    cpSync(path.join(ROOT, file), path.join(dir, file), { recursive: true });
  }
  return dir;
};

const edit = (dir: string, file: string, change: (text: string) => string) =>
  writeFileSync(
    path.join(dir, file),
    change(readFileSync(path.join(dir, file), "utf8"))
  );

const check = (dir: string) => {
  spawnSync("git", ["init", "-q"], { cwd: dir });
  spawnSync("git", ["add", "-A"], { cwd: dir });
  const run = spawnSync("bash", ["scripts/check-env-example.sh", "--all"], {
    cwd: dir,
    encoding: "utf8",
  });
  return { status: run.status, out: run.stdout + run.stderr };
};

describe("check-env-example, over each readEnv owner's name list", () => {
  it("passes the repo as it is", () => {
    expect(check(checkout()).status).toBe(0);
  });

  it.each([
    ["apps/local/app/packages/env/lib/env-names.ts", "ENV_NAMES = ["],
    ["packages/core/features/env/read-env.ts", "CORE_ENV_NAMES = ["],
    [".sandcastle/env.ts", "SandcastleEnvName ="],
  ])(
    "fails a name added to %s but absent from its .env.example",
    (file, list) => {
      const dir = checkout();
      edit(dir, file, (text) =>
        text.replace(
          list,
          list.endsWith("=")
            ? `${list}\n  | "CVM_UNDOCUMENTED_PROBE"`
            : `${list}\n  "CVM_UNDOCUMENTED_PROBE",`
        )
      );
      const result = check(dir);
      expect(result.status).toBe(1);
      expect(result.out).toContain(`CVM_UNDOCUMENTED_PROBE (named in ${file}`);
    }
  );

  it("fails when a documented name's line leaves .env.example", () => {
    const dir = checkout();
    edit(dir, ".env.example", (text) => text.replace(/^# PGHOST=.*$/m, ""));
    const result = check(dir);
    expect(result.status).toBe(1);
    expect(result.out).toContain("PGHOST (named in packages/core");
  });
});
