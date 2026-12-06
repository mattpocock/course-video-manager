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

const draft = {
  id: "draft-1",
  maxSectionOrder: 4,
  sectionRevs: { s1: 3 },
  lessonRevs: { l1: 7 },
};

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

  it("adds a Lesson at the end of its Section through the course editor, answering its saved id", async () => {
    answer({ success: true, lessonId: "saved-lesson" }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "add-lesson",
      lesson: { id: "local-1", sectionId: "s1", title: "Generics" },
    });

    expect(result).toEqual({ ok: true, lessonId: "saved-lesson" });
    expect(sent()).toEqual({
      url: "/api/course-editor",
      body: { type: "add-lesson", sectionId: "s1", title: "Generics" },
    });
  });

  it("deletes a Draft Lesson through the course editor, refused while it has Videos", async () => {
    answer({ success: true }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "delete-lesson",
      lessonId: "l1",
    });

    expect(result).toEqual({ ok: true });
    expect(sent()).toEqual({
      url: "/api/course-editor",
      body: { type: "delete-lesson", lessonId: "l1", refuseIfHasVideos: true },
    });
  });

  it("calls a deleted Lesson that's already gone a change made elsewhere", async () => {
    answer({ error: "Not found" }, 404);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "delete-lesson",
      lessonId: "gone",
    });

    expect(result).toEqual({
      ok: false,
      refused: "This Lesson changed elsewhere. Reload to see the latest.",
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

  it("reorders a Draft Section's Lessons through the course editor", async () => {
    answer({ success: true }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: ["l2", "l1"],
    });

    expect(result).toEqual({ ok: true });
    expect(sent().body).toEqual({
      type: "reorder-lessons",
      sectionId: "s1",
      lessonIds: ["l2", "l1"],
    });
  });

  it("moves a Draft Lesson to the end of another Section through the course editor", async () => {
    answer({ success: true }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "move-lesson-to-section",
      lessonId: "l1",
      targetSectionId: "s2",
    });

    expect(result).toEqual({ ok: true });
    expect(sent().body).toEqual({
      type: "move-lesson-to-section",
      lessonId: "l1",
      targetSectionId: "s2",
      beforeLessonId: null,
    });
  });

  it("calls a moved Lesson that's gone a change made elsewhere", async () => {
    answer({ error: "Not found" }, 404);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "move-lesson-to-section",
      lessonId: "gone",
      targetSectionId: "s2",
    });

    expect(result).toEqual({
      ok: false,
      refused: "This Lesson changed elsewhere. Reload to see the latest.",
    });
  });

  it("renames a Draft Section through the course editor, at the rev it was read", async () => {
    answer({ success: true, title: "Renamed", rev: 4 }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "rename-section",
      sectionId: "s1",
      title: "Renamed",
    });

    expect(result).toEqual({ ok: true });
    expect(sent()).toEqual({
      url: "/api/course-editor",
      body: {
        type: "update-section-name",
        sectionId: "s1",
        title: "Renamed",
        expectedRev: 3,
      },
    });
  });

  it("renames the same Section again at the rev its last rename answered", async () => {
    answer({ success: true, title: "Once", rev: 4 }, 200);
    const database = planningGoalDatabase("course-1", () => draft);
    await database.writeSection({
      type: "rename-section",
      sectionId: "s1",
      title: "Once",
    });
    answer({ success: true, title: "Twice", rev: 5 }, 200);

    await database.writeSection({
      type: "rename-section",
      sectionId: "s1",
      title: "Twice",
    });

    const [, init] = vi.mocked(httpRequest).mock.calls[1] ?? [];
    expect(JSON.parse(String(init?.body))).toMatchObject({ expectedRev: 4 });
  });

  it("renames a Draft Lesson through the course editor, at the rev it was read", async () => {
    answer({ success: true, rev: 8 }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "rename-lesson",
      lessonId: "l1",
      title: "Renamed",
    });

    expect(result).toEqual({ ok: true });
    expect(sent()).toEqual({
      url: "/api/course-editor",
      body: {
        type: "update-lesson-title",
        lessonId: "l1",
        title: "Renamed",
        expectedRev: 7,
      },
    });
  });

  it("renames the same Lesson again at the rev its last rename answered", async () => {
    answer({ success: true, rev: 8 }, 200);
    const database = planningGoalDatabase("course-1", () => draft);
    await database.writeSection({
      type: "rename-lesson",
      lessonId: "l1",
      title: "Once",
    });
    answer({ success: true, rev: 9 }, 200);

    await database.writeSection({
      type: "rename-lesson",
      lessonId: "l1",
      title: "Twice",
    });

    const [, init] = vi.mocked(httpRequest).mock.calls[1] ?? [];
    expect(JSON.parse(String(init?.body))).toMatchObject({ expectedRev: 8 });
  });

  it("sets a Draft Lesson's Lesson Dependencies through the course editor, at the rev it was read", async () => {
    answer({ success: true, rev: 8 }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "set-lesson-dependencies",
      lessonId: "l1",
      dependencies: ["l0"],
    });

    expect(result).toEqual({ ok: true });
    expect(sent()).toEqual({
      url: "/api/course-editor",
      body: {
        type: "update-lesson-dependencies",
        lessonId: "l1",
        dependencies: ["l0"],
        expectedRev: 7,
      },
    });
  });

  it("sets a Draft Lesson's priority through the course editor, at the rev it was read", async () => {
    answer({ success: true, rev: 8 }, 200);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "set-lesson-priority",
      lessonId: "l1",
      priority: 1,
    });

    expect(result).toEqual({ ok: true });
    expect(sent()).toEqual({
      url: "/api/course-editor",
      body: {
        type: "update-lesson-priority",
        lessonId: "l1",
        priority: 1,
        expectedRev: 7,
      },
    });
  });

  it("sets a Lesson's priority again at the rev its last write answered", async () => {
    answer({ success: true, rev: 8 }, 200);
    const database = planningGoalDatabase("course-1", () => draft);
    await database.writeSection({
      type: "set-lesson-priority",
      lessonId: "l1",
      priority: 1,
    });
    answer({ success: true, rev: 9 }, 200);

    await database.writeSection({
      type: "rename-lesson",
      lessonId: "l1",
      title: "Renamed",
    });

    const [, init] = vi.mocked(httpRequest).mock.calls[1] ?? [];
    expect(JSON.parse(String(init?.body))).toMatchObject({ expectedRev: 8 });
  });

  it("writes a Lesson again at the rev its last write answered, rename or Lesson Dependencies", async () => {
    answer({ success: true, rev: 8 }, 200);
    const database = planningGoalDatabase("course-1", () => draft);
    await database.writeSection({
      type: "set-lesson-dependencies",
      lessonId: "l1",
      dependencies: ["l0"],
    });
    answer({ success: true, rev: 9 }, 200);
    await database.writeSection({
      type: "rename-lesson",
      lessonId: "l1",
      title: "Renamed",
    });
    answer({ success: true, rev: 10 }, 200);

    await database.writeSection({
      type: "set-lesson-dependencies",
      lessonId: "l1",
      dependencies: [],
    });

    const bodies: unknown[] = vi
      .mocked(httpRequest)
      .mock.calls.map(([, init]): unknown => JSON.parse(String(init?.body)));
    expect(bodies).toMatchObject([
      { expectedRev: 7 },
      { expectedRev: 8 },
      { expectedRev: 9 },
    ]);
  });

  it("calls a Lesson that's gone a change made elsewhere", async () => {
    answer({ error: "Not found" }, 404);
    const database = planningGoalDatabase("course-1", () => draft);

    const result = await database.writeSection({
      type: "rename-lesson",
      lessonId: "gone",
      title: "Renamed",
    });

    expect(result).toEqual({
      ok: false,
      refused: "This Lesson changed elsewhere. Reload to see the latest.",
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
