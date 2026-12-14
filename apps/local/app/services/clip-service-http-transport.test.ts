import { afterEach, describe, expect, it, vi } from "vitest";
import { ClipServiceRefusal, createHttpClipService } from "./clip-service";

const answer = (status: number, message: string) =>
  vi.fn(async () => new Response(JSON.stringify(message), { status }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the editor's HTTP clip service", () => {
  it("rejects a write a domain rule refused (422) as a ClipServiceRefusal, with the reason", async () => {
    vi.stubGlobal(
      "fetch",
      answer(422, "would put a Code moment before this Short's Camera moment")
    );

    const write = createHttpClipService().reorderClipMockup("m1", "up");

    await expect(write).rejects.toBeInstanceOf(ClipServiceRefusal);
    await expect(write).rejects.toThrow(
      "would put a Code moment before this Short's Camera moment"
    );
  });

  it("rejects a Commit's 409 as an ordinary failure, not a refusal", async () => {
    vi.stubGlobal(
      "fetch",
      answer(409, "This version was published while you were editing")
    );

    const write = createHttpClipService().archiveClipMockups(["m1"]);

    await expect(write).rejects.toThrow(
      "This version was published while you were editing"
    );
    await expect(write).rejects.not.toBeInstanceOf(ClipServiceRefusal);
  });

  it("rejects a server error as an ordinary failure, not a refusal", async () => {
    vi.stubGlobal("fetch", answer(500, "Internal server error"));

    const write = createHttpClipService().archiveClipMockups(["m1"]);

    await expect(write).rejects.not.toBeInstanceOf(ClipServiceRefusal);
  });
});
