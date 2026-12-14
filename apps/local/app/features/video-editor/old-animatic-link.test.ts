import { describe, expect, it } from "vitest";
import { editorUrlOfOldAnimaticLink } from "./old-animatic-link";

describe("an old Animatic link", () => {
  it("lands in the Video's editor", () => {
    expect(
      editorUrlOfOldAnimaticLink("v1", "http://cvm.test/videos/v1/animatic")
    ).toBe("/videos/v1/edit");
  });

  it("keeps the Clip Mockup it selected, and the place it named", () => {
    expect(
      editorUrlOfOldAnimaticLink(
        "v1",
        "http://cvm.test/videos/v1/animatic?course=c1&section=s1&lesson=l1&clip-mockup=m1"
      )
    ).toBe("/videos/v1/edit?course=c1&section=s1&lesson=l1&clip-mockup=m1");
  });

  it("keeps the Comment it selected", () => {
    expect(
      editorUrlOfOldAnimaticLink(
        "v1",
        "http://cvm.test/videos/v1/animatic?clip-mockup-comment=cm1"
      )
    ).toBe("/videos/v1/edit?clip-mockup-comment=cm1");
  });

  it("encodes the Video id", () => {
    expect(
      editorUrlOfOldAnimaticLink("a/b", "http://cvm.test/videos/a%2Fb/animatic")
    ).toBe("/videos/a%2Fb/edit");
  });
});
