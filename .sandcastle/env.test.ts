import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ENTRY = path.resolve(import.meta.dirname, "env.ts");
const TSX_CLI = path.resolve(
  import.meta.dirname,
  "../node_modules/tsx/dist/cli.mjs"
);

const run = (script: string, env: Record<string, string>) => {
  const result = spawnSync(
    process.execPath,
    [
      TSX_CLI,
      "--eval",
      `import { readEnv, requiredEnv } from ${JSON.stringify(ENTRY)};\n${script}`,
    ],
    { encoding: "utf8", env }
  );
  return {
    stdout: result.stdout,
    stderr: result.stderr,
    status: result.status,
  };
};

describe("readEnv", () => {
  it("reads a variable, or undefined when it is not set", () => {
    expect(
      run(
        `process.stdout.write(String(readEnv("BRANCH")) + " " + String(readEnv("PR_NUMBER")));`,
        {
          BRANCH: "t1",
        }
      )
    ).toEqual({ stdout: "t1 undefined", stderr: "", status: 0 });
  });
});

describe("requiredEnv", () => {
  it("returns a variable that is set", () => {
    expect(
      run(`process.stdout.write(requiredEnv("BRANCH"));`, { BRANCH: "t1" })
    ).toEqual({ stdout: "t1", stderr: "", status: 0 });
  });

  it("names a missing variable and exits 1", () => {
    expect(run(`requiredEnv("GH_REPO");`, {})).toEqual({
      stdout: "",
      stderr: "Missing required env var: GH_REPO\n",
      status: 1,
    });
  });
});
