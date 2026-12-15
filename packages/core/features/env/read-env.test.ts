import { afterEach, describe, expect, it, vi } from "vitest";
import { currentEnv, readEnv } from "./read-env.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readEnv", () => {
  it("reads a variable that is set", () => {
    vi.stubEnv("CVM_LOG_SQL", "1");
    expect(readEnv("CVM_LOG_SQL")).toBe("1");
  });

  it("is undefined for a variable that is not set", () => {
    vi.stubEnv("CVM_LOG_SQL", undefined);
    expect(readEnv("CVM_LOG_SQL")).toBeUndefined();
  });
});

describe("currentEnv", () => {
  it("is a copy of the whole environment, for handing to a child process", () => {
    vi.stubEnv("CVM_TEST_DATABASE_URL", "postgres://localhost/one");
    const env = currentEnv();
    vi.stubEnv("CVM_TEST_DATABASE_URL", "postgres://localhost/two");
    expect(env.CVM_TEST_DATABASE_URL).toBe("postgres://localhost/one");
  });
});
