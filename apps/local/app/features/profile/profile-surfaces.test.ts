import { describe, expect, it } from "vitest";
import { routeAllowed, surfaceShown } from "./profile-surfaces";

describe("routeAllowed on the planning profile", () => {
  const allowed = (pathname: string) => routeAllowed("planning", pathname);

  it("serves the planning pages", () => {
    expect(allowed("/")).toBe(true);
    expect(allowed("/courses/c1")).toBe(true);
    expect(allowed("/courses/c1/")).toBe(true);
    expect(allowed("/courses/c1/sections/s1")).toBe(true);
    expect(allowed("/courses/c1/planning")).toBe(true);
    expect(allowed("/archived-courses")).toBe(true);
    expect(allowed("/api-tokens")).toBe(true);
  });

  it("serves sign-in, sign-out and the account page", () => {
    expect(allowed("/sign-in")).toBe(true);
    expect(allowed("/sign-in.data")).toBe(true);
    expect(allowed("/sign-out")).toBe(true);
    expect(allowed("/login-links/cvmlink_abc_def")).toBe(true);
    expect(allowed("/login-requests/BCDF-GHJK")).toBe(true);
    expect(allowed("/account")).toBe(true);
  });

  it("serves the actions those pages post to", () => {
    expect(allowed("/api/course-editor")).toBe(true);
    expect(allowed("/api/courses/c1/rename-course")).toBe(true);
    expect(allowed("/api/global-search")).toBe(true);
    expect(allowed("/api/active-time")).toBe(true);
    expect(allowed("/api/videos/delete")).toBe(true);
    expect(allowed("/api/videos/v1/script")).toBe(true);
    expect(allowed("/api/courses/c1/planning-goals")).toBe(true);
    expect(allowed("/api/courses/c1/planning-dependencies")).toBe(true);
    expect(allowed("/api/courses/c1/planning-diagram")).toBe(true);
    expect(allowed("/api/courses/c1/planning-import")).toBe(true);
  });

  it("refuses filming, Footage, exports and posting, pages and APIs alike", () => {
    expect(allowed("/videos/v1/edit")).toBe(false);
    expect(allowed("/api/videos/v1/recorder/record")).toBe(false);
    expect(allowed("/av-calibration")).toBe(false);
    expect(allowed("/teleprompter")).toBe(false);
    expect(allowed("/storage")).toBe(false);
    expect(allowed("/imported-footage")).toBe(false);
    expect(allowed("/clips/k1/frame")).toBe(false);
    expect(allowed("/view-video")).toBe(false);
    expect(allowed("/courses/c1/publish")).toBe(false);
    expect(allowed("/api/courses/c1/purge-exports")).toBe(false);
    expect(allowed("/api/auth/dropbox/initiate")).toBe(false);
    expect(allowed("/api/jobs/events")).toBe(false);
    expect(allowed("/api/videos/v1/reveal")).toBe(false);
  });

  it("judges a data request by the page it loads", () => {
    expect(allowed("/courses/c1/planning.data")).toBe(true);
    expect(allowed("/_root.data")).toBe(true);
    expect(allowed("/videos/v1/edit.data")).toBe(false);
  });

  it("serves no Deliverable or Pitch page APIs: those pages are gone", () => {
    expect(allowed("/api/deliverables/create")).toBe(false);
    expect(allowed("/api/deliverables/d1/update")).toBe(false);
    expect(allowed("/pitches")).toBe(false);
  });

  it("does not match a longer path by its prefix", () => {
    expect(allowed("/courses/c1/planning/extra")).toBe(false);
    expect(allowed("/api-tokens-old")).toBe(false);
  });
});

describe("routeAllowed on the full profile", () => {
  it("serves everything", () => {
    expect(routeAllowed("full", "/videos/v1/edit")).toBe(true);
    expect(routeAllowed("full", "/api/videos/v1/recorder/record")).toBe(true);
  });
});

describe("surfaceShown", () => {
  it("shows only the planning entries on the planning profile", () => {
    expect(surfaceShown("planning", "courses")).toBe(true);
    expect(surfaceShown("planning", "api-tokens")).toBe(true);
    expect(surfaceShown("planning", "storage")).toBe(false);
    expect(surfaceShown("planning", "av-calibration")).toBe(false);
  });

  it("shows every entry on the full profile", () => {
    expect(surfaceShown("full", "storage")).toBe(true);
  });
});
