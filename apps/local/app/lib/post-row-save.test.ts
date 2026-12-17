import { beforeEach, describe, expect, it, vi } from "vitest";
import { httpRequest } from "@/packages/http";
import { announceBranchWrite } from "@/features/branch-bar/branch-writes";
import { postRowSave, StaleWriteRefused } from "./post-row-save";

vi.mock("@/packages/http", () => ({ httpRequest: vi.fn() }));
vi.mock("@/features/branch-bar/branch-writes", () => ({
  announceBranchWrite: vi.fn(),
}));

const answer = (body: unknown, status: number) => {
  vi.mocked(httpRequest).mockResolvedValue(
    new Response(JSON.stringify(body), { status })
  );
};

const sentInit = () => vi.mocked(httpRequest).mock.calls[0]?.[1];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("postRowSave", () => {
  it("POSTs the fields with the Rev the surface loaded, and answers the new Rev", async () => {
    answer({ ok: true, rev: 5 }, 200);

    const saved = await postRowSave({
      key: "video:form",
      baseRev: 4,
      action: "/api/videos/1/setup-instructions",
      fields: { setupInstructions: "Hello" },
    });

    expect(saved).toEqual({ ok: true, rev: 5 });
    const body = sentInit()?.body;
    expect(body instanceof FormData && body.get("expectedRev")).toBe("4");
    expect(body instanceof FormData && body.get("setupInstructions")).toBe(
      "Hello"
    );
  });

  it("repeats a field given several values, as a form's checkboxes do", async () => {
    answer({ id: "d1", rev: 3 }, 200);

    await postRowSave({
      key: "pitch:p1",
      baseRev: 2,
      action: "/api/pitches/p1/update",
      fields: { title: "T", courseIds: ["c1", "c2"] },
    });

    const body = sentInit()?.body;
    expect(body instanceof FormData && body.getAll("courseIds")).toEqual([
      "c1",
      "c2",
    ]);
  });

  it("sends JSON when asked, the Rev as a number", async () => {
    answer({ ok: true, rev: 1 }, 200);

    await postRowSave({
      key: "video:json",
      baseRev: 0,
      action: "/api/videos/1/youtube-draft",
      json: { title: "T", description: "D" },
    });

    expect(JSON.parse(String(sentInit()?.body))).toEqual({
      title: "T",
      description: "D",
      expectedRev: 0,
    });
  });

  it("a Stale Write rejects as a StaleWriteRefused carrying the toast's text", async () => {
    answer("This Video changed elsewhere. Reload to see the latest.", 409);

    const saved = postRowSave({
      key: "video:stale",
      baseRev: 2,
      action: "/api/videos/1/setup-instructions",
      fields: { setupInstructions: "Mine" },
    });

    await expect(saved).rejects.toBeInstanceOf(StaleWriteRefused);
    await expect(saved).rejects.toThrow(
      "This Video changed elsewhere. Reload to see the latest."
    );
  });

  it("any other refusal rejects with the action's own message", async () => {
    answer("That name is already taken in this lesson.", 409);

    const saved = postRowSave({
      key: "video:taken",
      baseRev: 2,
      action: "/api/videos/1/rename",
      fields: { name: "Taken" },
    });

    await expect(saved).rejects.not.toBeInstanceOf(StaleWriteRefused);
    await expect(saved).rejects.toMatchObject({
      message: "That name is already taken in this lesson.",
      status: 409,
    });
  });

  it("announces a saved write to the Branch Bar, and not a refused one", async () => {
    answer({ ok: true, rev: 2 }, 200);
    await postRowSave({
      key: "video:announce",
      baseRev: 1,
      action: "/api/videos/1/setup-instructions",
      fields: { setupInstructions: "Saved" },
    });
    expect(announceBranchWrite).toHaveBeenCalledTimes(1);

    answer("main is read-only", 409);
    await expect(
      postRowSave({
        key: "video:refused",
        baseRev: 1,
        action: "/api/videos/1/setup-instructions",
        fields: { setupInstructions: "Refused" },
      })
    ).rejects.toThrow();
    expect(announceBranchWrite).toHaveBeenCalledTimes(1);
  });
});
