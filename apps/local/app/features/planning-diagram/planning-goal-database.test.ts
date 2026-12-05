import { beforeEach, describe, expect, it, vi } from "vitest";
import { httpRequest } from "@/packages/http";
import { planningGoalDatabase } from "./planning-goal-database";

vi.mock("@/packages/http", () => ({ httpRequest: vi.fn() }));

const answer = (body: unknown, status: number) => {
  vi.mocked(httpRequest).mockResolvedValue(
    new Response(JSON.stringify(body), { status })
  );
};

const sent = () => {
  const [url, init] = vi.mocked(httpRequest).mock.calls[0] ?? [];
  const body: unknown = JSON.parse(String(init?.body));
  return { url, body };
};

const draft = { id: "draft-1", maxSectionOrder: 4 };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("saving a Planning Diagram's Section edits", () => {
  it("adds a Section to the Draft through the course editor, answering its saved id", async () => {
    answer({ success: true, sectionId: "saved-1" }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "add-section",
      section: { id: "local-1", title: "Middle" },
      adjacentSectionId: "s1",
      position: "after",
    });

    expect(result).toEqual({ ok: true, sectionId: "saved-1" });
    expect(sent()).toEqual({
      url: "/api/course-editor",
      body: {
        type: "create-section",
        repoVersionId: "draft-1",
        title: "Middle",
        maxOrder: 4,
        adjacentSectionId: "s1",
        position: "after",
      },
    });
  });

  it("reorders the Draft's Sections through the course editor", async () => {
    answer({ success: true }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "reorder-sections",
      sectionIds: ["s2", "s1"],
    });

    expect(result).toEqual({ ok: true });
    expect(sent().body).toEqual({
      type: "reorder-sections",
      sectionIds: ["s2", "s1"],
    });
  });

  it("passes on the course editor's refusal", async () => {
    answer({ refused: "Nope, not a Draft." }, 409);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "reorder-sections",
      sectionIds: ["s2", "s1"],
    });

    expect(result).toEqual({ ok: false, refused: "Nope, not a Draft." });
  });

  it("calls a Section that's gone a change made elsewhere", async () => {
    answer({ error: "Not found" }, 404);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "reorder-sections",
      sectionIds: ["gone"],
    });

    expect(result).toEqual({
      ok: false,
      refused: "This Section changed elsewhere. Reload to see the latest.",
    });
  });

  it("refuses without asking when the Course has no Draft", async () => {
    const database = planningGoalDatabase("course-1", () => null);

    const result = await database.writeSection({
      type: "reorder-sections",
      sectionIds: ["s2", "s1"],
    });

    expect(result.ok).toBe(false);
    expect(httpRequest).not.toHaveBeenCalled();
  });

  it("throws when the save fails for another reason", async () => {
    answer({ error: "boom" }, 500);
    const database = planningGoalDatabase("course-1", () => draft);

    await expect(
      database.writeSection({ type: "reorder-sections", sectionIds: ["s1"] })
    ).rejects.toThrow();
  });
});
