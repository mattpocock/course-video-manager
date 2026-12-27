import { describe, expect, it } from "vitest";
import { streamText, type ModelMessage } from "ai";
import {
  createFakeWriterModel,
  fakeProducerSuggestion,
} from "@/services/fake-writer-model";
import {
  estimateProducerTokens,
  producerContextWindow,
  producerPrompt,
  producerReplyStream,
  readProducerReply,
  readLastSuggestion,
  type ProducerEntry,
} from "./producer";

const brief: ProducerEntry = {
  kind: "brief",
  animatic: 'Mockup 1: "ANIMATIC_MARKER"',
  targetClipMockup: 'Mockup 1: "TARGET_MARKER"',
  clips: ["EARLIER_CLIP_MARKER"],
};

const transcribed = (transcript: string): ProducerEntry => ({
  kind: "clip-transcribed",
  transcript,
  recentClips: ["EARLIER_CLIP_MARKER", transcript],
  targetClipMockup: 'Mockup 2: "NEXT_TARGET_MARKER"',
});

const reply = (text: string): ProducerEntry => ({ kind: "reply", text });

const textOf = (message: ModelMessage | undefined) =>
  typeof message?.content === "string" ? message.content : "";

describe("producerPrompt", () => {
  it("opens with the brief: the Animatic, the target Clip Mockup and the transcripts so far", () => {
    const { messages } = producerPrompt([brief]);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.role).toBe("user");
    expect(textOf(messages[0])).toContain("ANIMATIC_MARKER");
    expect(textOf(messages[0])).toContain("TARGET_MARKER");
    expect(textOf(messages[0])).toContain("EARLIER_CLIP_MARKER");
  });

  it("tells the Producer of a Clip transcribed, with the Clips before the Insertion Point and the new target", () => {
    const { messages } = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      transcribed("NEW_CLIP_MARKER"),
    ]);
    const last = textOf(messages.at(-1));
    expect(last).toContain("NEW_CLIP_MARKER");
    expect(last).toContain("NEXT_TARGET_MARKER");
  });

  it("tells the Producer of an Insertion Point move as a move, with the Clips before it and the new target", () => {
    const { messages } = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      {
        kind: "insertion-point-moved",
        recentClips: ["BEFORE_MOVE_MARKER"],
        targetClipMockup: 'Mockup 3: "MOVED_TARGET_MARKER"',
      },
    ]);
    const last = textOf(messages.at(-1));
    expect(last).toContain("moved the Insertion Point");
    expect(last).toContain("BEFORE_MOVE_MARKER");
    expect(last).toContain("MOVED_TARGET_MARKER");
  });

  it("tells the Producer of a Clip deleted, with the take it threw away", () => {
    const { messages } = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      { kind: "clip-deleted", transcript: "DELETED_TAKE_MARKER" },
    ]);
    const last = textOf(messages.at(-1));
    expect(last).toContain("deleted");
    expect(last).toContain("DELETED_TAKE_MARKER");
  });

  it("tells the Producer it is now on another Video, by name, with that Video's brief", () => {
    const { messages } = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      {
        kind: "now-on-video",
        video: "VIDEO_TITLE_MARKER",
        animatic: 'Mockup 1: "NEW_ANIMATIC_MARKER"',
        targetClipMockup: 'Mockup 1: "NEW_TARGET_MARKER"',
        clips: ["NEW_VIDEO_CLIP_MARKER"],
      },
    ]);
    const last = textOf(messages.at(-1));
    expect(last).toContain("now on");
    expect(last).toContain("VIDEO_TITLE_MARKER");
    expect(last).toContain("NEW_ANIMATIC_MARKER");
    expect(last).toContain("NEW_TARGET_MARKER");
    expect(last).toContain("NEW_VIDEO_CLIP_MARKER");
    expect(last).not.toContain("EARLIER_CLIP_MARKER");
  });

  it("explains every event to the Producer in its system prompt", () => {
    const { system } = producerPrompt([brief]);
    expect(system.content).toContain("Insertion Point moved");
    expect(system.content).toContain("clip deleted");
    expect(system.content).toContain("now on another video");
  });

  it("sends replies as the Producer's own turns, and everything since the last reply as one user turn", () => {
    const { messages } = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      transcribed("FIRST_MARKER"),
      transcribed("SECOND_MARKER"),
    ]);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(textOf(messages[1])).toBe("<suggestion>One.</suggestion>");
    expect(textOf(messages[2])).toContain("FIRST_MARKER");
    expect(textOf(messages[2])).toContain("SECOND_MARKER");
  });

  it("never changes a turn already sent, so the cached prefix stays the same", () => {
    const before = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      transcribed("FIRST_MARKER"),
    ]).messages;
    const after = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      transcribed("FIRST_MARKER"),
      reply("<suggestion>Two.</suggestion>"),
      transcribed("SECOND_MARKER"),
    ]).messages;
    expect(after.slice(0, 3).map(textOf)).toEqual(before.map(textOf));
  });

  it("puts a cache breakpoint on the newest turn and the reply before it, and none further back", () => {
    const { messages } = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      transcribed("FIRST_MARKER"),
      reply("<suggestion>Two.</suggestion>"),
      transcribed("SECOND_MARKER"),
    ]);
    expect(messages.map((m) => m.providerOptions !== undefined)).toEqual([
      false,
      false,
      false,
      true,
      true,
    ]);
  });

  it("sends what the author says in the same user turn as the events since the last reply", () => {
    const { system, messages } = producerPrompt([
      brief,
      reply("<suggestion>One.</suggestion>"),
      transcribed("FIRST_MARKER"),
      { kind: "author-message", text: "AUTHOR_SAYS_MARKER" },
    ]);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const last = textOf(messages.at(-1));
    expect(last).toContain("FIRST_MARKER");
    expect(last).toContain("AUTHOR_SAYS_MARKER");
    expect(last.indexOf("FIRST_MARKER")).toBeLessThan(
      last.indexOf("AUTHOR_SAYS_MARKER")
    );
    expect(system.content).toContain("<author-message>");
  });

  it("asks for each Suggestion in a suggestion tag, and no talk of retakes", () => {
    const { system } = producerPrompt([brief]);
    expect(system.content).toContain("<suggestion>");
    expect(system.content).toMatch(/never .*retake/i);
  });
});

describe("readLastSuggestion", () => {
  it("reads the Suggestion out of a reply", () => {
    expect(
      readLastSuggestion("<suggestion>Now we run the **tests**.</suggestion>")
    ).toBe("Now we run the **tests**.");
  });

  it("is null for a reply with no Suggestion", () => {
    expect(readLastSuggestion("I'll wait for the next clip.")).toBeNull();
  });

  it("takes the last Suggestion when a reply has several", () => {
    expect(
      readLastSuggestion(
        "<suggestion>First try.</suggestion> Or: <suggestion>Second try.</suggestion>"
      )
    ).toBe("Second try.");
  });

  it("reads a Suggestion still streaming, before its tag closes", () => {
    expect(readLastSuggestion("Sure. <suggestion>Now we run")).toBe(
      "Now we run"
    );
  });

  it("leaves out a closing tag that has only half arrived", () => {
    expect(readLastSuggestion("<suggestion>Now we run the tests.</sugg")).toBe(
      "Now we run the tests."
    );
  });

  it("is empty while a tag has opened but no words have come", () => {
    expect(readLastSuggestion("Sure. <suggestion>")).toBe("");
  });

  it("is null while the opening tag itself is still arriving", () => {
    expect(readLastSuggestion("Sure. <sugges")).toBeNull();
  });

  it("leaves out whatever the reply says outside the tags", () => {
    expect(
      readLastSuggestion(
        "You covered the setup. <suggestion>Now the **test**.</suggestion> Then the demo."
      )
    ).toBe("Now the **test**.");
  });
});

describe("producerReplyStream", () => {
  it("streams the fake writer model's answer to a Producer turn: a reply with a Suggestion tag, then the turn's input tokens and the model's context window", async () => {
    const result = streamText({
      model: createFakeWriterModel(),
      ...producerPrompt([brief]),
    });

    let received = "";
    const suggestions: (string | null)[] = [];
    for await (const chunk of producerReplyStream(result, {
      modelId: "claude-sonnet-5-5",
    })) {
      received += chunk;
      suggestions.push(readLastSuggestion(readProducerReply(received).text));
    }

    const reply = readProducerReply(received);
    expect(readLastSuggestion(reply.text)).toBe(fakeProducerSuggestion(1));
    expect(
      suggestions.some(
        (s) => s !== null && s.length < fakeProducerSuggestion(1).length
      )
    ).toBe(true);
    expect(reply.usage).toEqual({ inputTokens: 10, contextWindow: 200_000 });
  });

  it("lets a verify run fill the conversation: the fake reports a turn near the context window", async () => {
    const result = streamText({
      model: createFakeWriterModel(),
      ...producerPrompt([
        brief,
        reply("<suggestion>One.</suggestion>"),
        { kind: "author-message", text: "[fake:long-conversation] Go on." },
      ]),
    });

    let received = "";
    for await (const chunk of producerReplyStream(result, {
      modelId: "claude-sonnet-5-5",
    })) {
      received += chunk;
    }

    expect(readProducerReply(received).usage).toEqual({
      inputTokens: 170_000,
      contextWindow: 200_000,
    });
  });

  it("keeps the fake conversation long on later turns, until a Clear drops the directive", async () => {
    const result = streamText({
      model: createFakeWriterModel(),
      ...producerPrompt([
        brief,
        reply("<suggestion>One.</suggestion>"),
        { kind: "author-message", text: "[fake:long-conversation] Go on." },
        reply("<suggestion>Two.</suggestion>"),
        transcribed("And this is a union."),
      ]),
    });

    let received = "";
    for await (const chunk of producerReplyStream(result, {
      modelId: "claude-sonnet-5-5",
    })) {
      received += chunk;
    }

    expect(readProducerReply(received).usage?.inputTokens).toBe(170_000);
  });

  it("reads nothing before the first line, and skips a torn one", () => {
    expect(readProducerReply("")).toEqual({ text: "", usage: null });
    expect(
      readProducerReply('{"type":"text","text":"One"}\n{"type":"text","te')
    ).toEqual({ text: "One", usage: null });
  });
});

describe("producerContextWindow", () => {
  it("knows the context window of each model the Producer can run on", () => {
    expect(producerContextWindow("claude-sonnet-5-5")).toBe(200_000);
    expect(producerContextWindow("claude-haiku-5-5")).toBe(200_000);
  });

  it("assumes the smallest window for a model it does not know, so the warning comes early rather than late", () => {
    expect(producerContextWindow("claude-unknown-9")).toBe(200_000);
  });
});

describe("estimateProducerTokens", () => {
  it("estimates about four characters a token over the entries as the model reads them", () => {
    const tokens = estimateProducerTokens([
      { kind: "author-message", text: "x".repeat(4_000) },
    ]);

    expect(tokens).toBeGreaterThanOrEqual(1_000);
    expect(tokens).toBeLessThan(1_050);
  });

  it("is nothing for no entries", () => {
    expect(estimateProducerTokens([])).toBe(0);
  });
});
