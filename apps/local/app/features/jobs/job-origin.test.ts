import { describe, expect, it } from "vitest";
import { JOB_KIND_SPECS } from "../../../sidecar/job-specs";
import { JOB_KIND_ORIGIN, isAutomaticJobKind } from "./job-origin";

describe("JOB_KIND_ORIGIN", () => {
  it("classes every kind the sidecar runs, and no other", () => {
    expect(Object.keys(JOB_KIND_ORIGIN).sort()).toEqual(
      Object.keys(JOB_KIND_SPECS).sort()
    );
  });

  it("the loader's preview loudness is automatic; a post is the author's", () => {
    expect(isAutomaticJobKind("measure-preview-loudness")).toBe(true);
    expect(isAutomaticJobKind("youtube")).toBe(false);
  });

  it("a kind it does not know is the author's", () => {
    expect(isAutomaticJobKind("something-new")).toBe(false);
    expect(isAutomaticJobKind("toString")).toBe(false);
  });
});
