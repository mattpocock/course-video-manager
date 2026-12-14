import { describe, expect, it } from "vitest";
import { renderInRouter } from "@/test-utils/render-in-router";
import { EditorCompactHeader } from "./editor-compact-header";

const props = {
  backButtonUrl: "/courses/c1",
  breadcrumb: "Section/Lesson/Video",
  nextVideoId: null,
  previousVideoId: null,
  showTabSwitcher: true,
  videoId: "v1",
  lessonId: "l1",
};

describe("EditorCompactHeader", () => {
  it("links to no Animatic page: the Animatic is watched here", () => {
    const html = renderInRouter(<EditorCompactHeader {...props} />);

    expect(html).not.toContain("/animatic");
  });

  it("goes back to the Video a Short was created from, surviving a reload", () => {
    const html = renderInRouter(
      <EditorCompactHeader {...props} />,
      "/?returnTo=video-1"
    );

    expect(html).toContain('href="/videos/video-1/edit"');
    expect(html).not.toContain('href="/courses/c1"');
  });

  it("goes to its usual back target without one", () => {
    const html = renderInRouter(<EditorCompactHeader {...props} />);

    expect(html).toContain('href="/courses/c1"');
  });
});
