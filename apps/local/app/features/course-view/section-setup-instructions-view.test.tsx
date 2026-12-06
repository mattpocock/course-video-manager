import { describe, expect, it } from "vitest";
import { renderInRouter } from "@/test-utils/render-in-router";
import { SectionSetupInstructionsView } from "./section-setup-instructions-view";
import type { SectionForSetupInstructions } from "./section-setup-instructions-utils";

const section: SectionForSetupInstructions = {
  lessons: [
    {
      id: "l1",
      title: "Routing",
      path: "routing",
      videos: [
        { id: "v1", title: "Intro", rev: 0, setupInstructions: "- [ ] Mic on" },
        { id: "v2", title: "Deep dive", rev: 0, setupInstructions: "" },
      ],
    },
  ],
};

describe("SectionSetupInstructionsView", () => {
  it("offers a control to fold every Video at once", () => {
    const html = renderInRouter(
      <SectionSetupInstructionsView section={section} readOnly={false} />
    );

    // Nothing is folded on a first visit, so the control folds rather than unfolds.
    expect(html).toContain("Collapse all");
    expect(html).not.toContain("Expand all");
  });

  it("starts every Video unfolded", () => {
    const html = renderInRouter(
      <SectionSetupInstructionsView section={section} readOnly={false} />
    );

    expect([...html.matchAll(/<textarea/g)]).toHaveLength(2);
    expect([...html.matchAll(/aria-expanded="true"/g)]).toHaveLength(2);
  });

  it("has nothing to fold in a section with no videos", () => {
    const html = renderInRouter(
      <SectionSetupInstructionsView
        section={{
          lessons: [{ id: "l1", title: "Empty", path: "empty", videos: [] }],
        }}
        readOnly={false}
      />
    );

    expect(html).toContain("This section has no videos yet.");
    expect(html).not.toContain("Collapse all");
  });
});
