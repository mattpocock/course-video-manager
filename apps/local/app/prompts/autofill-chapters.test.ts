import { describe, it, expect } from "vitest";
import { buildChaptersUserMessage } from "./autofill-chapters";

describe("buildChaptersUserMessage", () => {
  it("lists Clips and existing Chapters in timeline order", () => {
    const message = buildChaptersUserMessage({
      clips: [
        { id: "c2", order: "a2", text: "second" },
        { id: "c1", order: "Zz", text: "first" },
      ],
      existingSections: [{ order: "a1", name: "Middle" }],
    });

    expect(message).toContain(
      ["clip c1: first", "[[SECTION: Middle]]", "clip c2: second"].join("\n")
    );
    expect(message).toContain("The first clip is c1");
  });
});
