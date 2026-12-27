import { describe, expect, it } from "vitest";
import { streamText, type ModelMessage } from "ai";
import { createFakeWriterModel } from "@/services/fake-writer-model";
import {
  FILMING_AGENT_SYSTEM_PROMPT,
  filmingAgentPrompt,
  filmingAgentReplyStream,
  readFilmingAgentReply,
  readResolvedContext,
  unreadRepoFiles,
  withRepoFiles,
  type FilmingAgentEntry,
} from "./filming-agent";

const brief: FilmingAgentEntry = {
  kind: "brief",
  animatic: 'Mockup 1: "ANIMATIC_MARKER"',
  targetClipMockup: null,
  clips: [],
};

const reply: FilmingAgentEntry = {
  kind: "reply",
  text: "<suggestion>Hi.</suggestion>",
};

const textOf = (message: ModelMessage | undefined) =>
  typeof message?.content === "string" ? message.content : "";

describe("filmingAgentPrompt's context entries", () => {
  it("sends context added since the last reply in the same user turn as what comes after it", () => {
    const { messages } = filmingAgentPrompt([
      brief,
      reply,
      { kind: "context", source: "diagram", text: "DIAGRAM_MARKER\nBOX_TWO" },
      { kind: "author-message", text: "AUTHOR_MARKER" },
    ]);

    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const turn = textOf(messages[2]);
    expect(turn).toContain("DIAGRAM_MARKER BOX_TWO");
    expect(turn.indexOf("DIAGRAM_MARKER")).toBeLessThan(
      turn.indexOf("AUTHOR_MARKER")
    );
  });

  it("renders each source: a changed Animatic, the previous Video and the repo files' contents", () => {
    const { messages } = filmingAgentPrompt([
      brief,
      { kind: "context", source: "animatic", text: "NEW_ANIMATIC_MARKER" },
      { kind: "context", source: "previous-video", text: "PREVIOUS_MARKER" },
      {
        kind: "repo-files",
        paths: ["src/a.ts"],
        files: [{ path: "src/a.ts", content: "FILE_CONTENT_MARKER" }],
      },
    ]);

    const turn = textOf(messages[0]);
    expect(turn).toContain("NEW_ANIMATIC_MARKER");
    expect(turn).toContain("PREVIOUS_MARKER");
    expect(turn).toContain('<file path="src/a.ts">');
    expect(turn).toContain("FILE_CONTENT_MARKER");
  });

  it("tells the Filming Agent that added context asks for nothing by itself", () => {
    expect(FILMING_AGENT_SYSTEM_PROMPT).toContain("<context>");
  });
});

describe("resolving repo files", () => {
  it("reads only the repo files not yet read, and keeps the text it read in the entries", () => {
    const entries: FilmingAgentEntry[] = [
      brief,
      {
        kind: "repo-files",
        paths: ["src/a.ts"],
        files: [{ path: "src/a.ts", content: "ALREADY_READ" }],
      },
      reply,
      { kind: "repo-files", paths: ["src/b.ts"], files: null },
    ];

    const unread = unreadRepoFiles(entries);
    expect(unread).toEqual([{ index: 3, paths: ["src/b.ts"] }]);

    const resolved = unread.map((u) => ({
      ...u,
      files: u.paths.map((path) => ({ path, content: `READ:${path}` })),
    }));
    const next = withRepoFiles(entries, resolved);
    expect(next.slice(0, 3)).toEqual(entries.slice(0, 3));
    expect(next[3]).toEqual({
      kind: "repo-files",
      paths: ["src/b.ts"],
      files: [{ path: "src/b.ts", content: "READ:src/b.ts" }],
    });
  });

  it("streams what it read ahead of the reply, so the editor can keep it", async () => {
    const resolved = [
      {
        index: 1,
        paths: ["src/a.ts"],
        files: [{ path: "src/a.ts", content: "A" }],
      },
    ];
    const result = streamText({
      model: createFakeWriterModel(),
      ...filmingAgentPrompt([brief]),
    });

    let received = "";
    let firstResolvedAt: number | null = null;
    for await (const chunk of filmingAgentReplyStream(result, {
      modelId: "claude-sonnet-5-5",
      resolved,
    })) {
      received += chunk;
      if (firstResolvedAt === null && readResolvedContext(received).length > 0)
        firstResolvedAt = readFilmingAgentReply(received).text.length;
    }

    expect(firstResolvedAt).toBe(0);
    expect(readResolvedContext(received)).toEqual(resolved);
    expect(readFilmingAgentReply(received).text).toContain("<suggestion>");
  });
});
