import { describe, it, expect } from "vitest";
import { isValidPublishVersionName, PUBLISH_HELP } from "./course-publish";
import { COURSE_HELP } from "./course";
import { VERSION_HELP } from "./version";
import { ROOT_HELP } from "../index";

describe("isValidPublishVersionName", () => {
  it.each([
    "v0.0.0",
    "v1.0.0",
    "v1.2.3",
    "v10.20.30",
    "v1.0.0-beta",
    "v1.0.0-beta.1",
    "v2.0.0-rc.2",
    "v1.0.0-alpha.1+build.5",
    "v1.0.0+20260714",
  ])("accepts the lowercase-'v' semver %s", (name) => {
    expect(isValidPublishVersionName(name)).toBe(true);
  });

  it.each([
    "1.0.0", // missing the v prefix
    "V1.0.0", // uppercase V
    "v1.0", // not a full major.minor.patch
    "v1", // not a full semver
    "v1.2.3.4", // too many segments
    "version-1", // not semver
    "v01.0.0", // leading zero in a numeric identifier
    "", // empty
    " v1.0.0", // surrounding whitespace
    "v1.0.0 ", // trailing whitespace
    "vabc", // not numeric
  ])("rejects %s", (name) => {
    expect(isValidPublishVersionName(name)).toBe(false);
  });
});

const callsTheDropboxStepACommit = (help: string) =>
  help.replaceAll("PublishCommitFailedError", "").match(/commit(?!State)/gi);

describe("course publish help", () => {
  it("describes the Dropbox step as landing the release", () => {
    expect(PUBLISH_HELP).toMatch(/lands? /);
    expect(PUBLISH_HELP).toContain("PublishCommitFailedError");
    expect(callsTheDropboxStepACommit(PUBLISH_HELP)).toBeNull();
  });

  it("the root help's one-line summary of publish says landing too", () => {
    const line = ROOT_HELP.slice(ROOT_HELP.indexOf("course  publish"));
    expect(line.slice(0, 200)).toMatch(/land/);
    expect(callsTheDropboxStepACommit(ROOT_HELP)).toBeNull();
  });

  it("the course and version help describe a Pending Version as waiting to land", () => {
    expect(callsTheDropboxStepACommit(COURSE_HELP)).toBeNull();
    expect(callsTheDropboxStepACommit(VERSION_HELP)).toBeNull();
  });
});
