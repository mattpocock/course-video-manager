import { describe, expect, it } from "vitest";
import { renderInRouter } from "@/test-utils/render-in-router";
import { SectionSetupInstructionsField } from "./section-setup-instructions-field";

const render = (props: {
  setupInstructions: string;
  collapsed: boolean;
  readOnly?: boolean;
}) =>
  renderInRouter(
    <SectionSetupInstructionsField
      videoId="v1"
      title="Introducing the problem"
      initialSetupInstructions={props.setupInstructions}
      initialRev={0}
      readOnly={props.readOnly ?? false}
      collapsed={props.collapsed}
      onToggleCollapsed={() => {}}
    />
  );

describe("SectionSetupInstructionsField folding", () => {
  it("shows the editable Setup Instructions when expanded", () => {
    const html = render({
      setupInstructions: "- [ ] Open the router repo\n- [ ] Start from scratch",
      collapsed: false,
    });

    expect(html).toContain("<textarea");
    expect(html).toContain("- [ ] Start from scratch");
    expect(html).toContain('aria-expanded="true"');
  });

  it("replaces the editor with a one-line preview when folded", () => {
    const html = render({
      setupInstructions: "- [ ] Open the router repo\n- [ ] Start from scratch",
      collapsed: true,
    });

    expect(html).not.toContain("<textarea");
    expect(html).toContain("- [ ] Open the router repo");
    expect(html).not.toContain("- [ ] Start from scratch");
    expect(html).toContain('aria-expanded="false"');
  });

  it("keeps the video title visible when folded", () => {
    expect(
      render({ setupInstructions: "anything", collapsed: true })
    ).toContain("Introducing the problem");
  });

  it("says so when folded Setup Instructions have not been written yet", () => {
    expect(render({ setupInstructions: "", collapsed: true })).toContain(
      "No Setup Instructions yet"
    );
  });

  it("still folds on a read-only Commit", () => {
    const html = render({
      setupInstructions: "- [ ] Open the router repo",
      collapsed: true,
      readOnly: true,
    });

    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("- [ ] Open the router repo");
  });

  it("offers no writer: Setup Instructions are written by hand", () => {
    expect(
      render({ setupInstructions: "- [ ] Mic on", collapsed: false })
    ).not.toContain("Open in writer");
  });

  it("keeps the heading out of the button, which only takes phrasing content", () => {
    expect(
      render({ setupInstructions: "anything", collapsed: false })
    ).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*<h3/);
  });
});
