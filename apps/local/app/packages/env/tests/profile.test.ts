import { afterEach, describe, expect, it, vi } from "vitest";
import { parseProfile, readProfile } from "@/packages/env/profile";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseProfile", () => {
  it("is the full profile when CVM_PROFILE is unset or blank", () => {
    expect(parseProfile(undefined)).toBe("full");
    expect(parseProfile("")).toBe("full");
    expect(parseProfile("  ")).toBe("full");
  });

  it("reads the two profiles by name", () => {
    expect(parseProfile("full")).toBe("full");
    expect(parseProfile("planning")).toBe("planning");
    expect(parseProfile(" planning ")).toBe("planning");
  });

  it("refuses any other value, naming it and the ones it accepts", () => {
    expect(() => parseProfile("planing")).toThrow(
      /CVM_PROFILE="planing" is not a profile.*full.*planning/
    );
  });
});

describe("readProfile", () => {
  it("reads CVM_PROFILE from the environment", () => {
    vi.stubEnv("CVM_PROFILE", "planning");
    expect(readProfile()).toBe("planning");
  });
});
