import { describe, expect, it } from "vitest";
import { teleprompterSession, EDITOR_ALIVE_MS } from "./teleprompter-session";

const { reducer, initialState, EMPTY_CONTENT } = teleprompterSession;

const connected = (
  overrides: Partial<teleprompterSession.State> = {}
): teleprompterSession.State => ({
  ...initialState,
  editorConnected: true,
  videoId: "v1",
  lastPongAt: 1000,
  ...overrides,
});

const content = (
  overrides: Partial<teleprompterSession.Content> = {}
): teleprompterSession.Content => ({ ...EMPTY_CONTENT, ...overrides });

describe("editor-state", () => {
  it("connects and adopts the editor's video", () => {
    const next = reducer(initialState, {
      type: "editor-state",
      videoId: "v1",
      capture: "not-recording",
      at: 500,
    });
    expect(next.editorConnected).toBe(true);
    expect(next.videoId).toBe("v1");
    expect(next.lastPongAt).toBe(500);
  });

  it("drops content when the editor moves to another video", () => {
    const next = reducer(
      connected({
        content: content({
          title: "One",
          setupInstructions: "- [ ] Open the repo",
        }),
      }),
      {
        type: "editor-state",
        videoId: "v2",
        capture: "not-recording",
        at: 2000,
      }
    );
    expect(next.content).toEqual(EMPTY_CONTENT);
  });
});

describe("suggestion", () => {
  it("is held while pushed, and dropped when withdrawn, leaving the content alone", () => {
    const state = connected({
      content: content({ setupInstructions: "- [ ] Open the repo" }),
    });
    const push = (suggestion: string | null) => ({
      type: "editor-state" as const,
      videoId: "v1",
      capture: "not-recording" as const,
      suggestion,
      suggestionId: 4,
      suggestionPreviousClips: ["before"],
      at: 2000,
    });

    const showing = reducer(state, push("say this next"));
    expect(showing.suggestion).toEqual({
      id: 4,
      text: "say this next",
      previousClips: ["before"],
    });

    const withdrawn = reducer(showing, push(null));
    expect(withdrawn.suggestion).toBeNull();
    expect(withdrawn.content.setupInstructions).toBe("- [ ] Open the repo");
  });
});

describe("editor-alive", () => {
  it("keeps the editor connected without touching what's on the glass", () => {
    const state = connected({
      content: content({ setupInstructions: "hello" }),
      capture: "speaking-detected",
    });
    const next = reducer(state, { type: "editor-alive", at: 3000 });
    expect(next.lastPongAt).toBe(3000);
    expect(next.editorConnected).toBe(true);
    expect(next.videoId).toBe("v1");
    expect(next.capture).toBe("speaking-detected");
    expect(next.content).toBe(state.content);
  });

  it("reconnects an editor that went quiet and came back", () => {
    const next = reducer(connected({ editorConnected: false }), {
      type: "editor-alive",
      at: 9000,
    });
    expect(next.editorConnected).toBe(true);
  });
});

describe("liveness-checked", () => {
  it("disconnects once the editor goes quiet, keeping the text on the glass", () => {
    const state = connected({
      content: content({ setupInstructions: "hello" }),
      capture: "speaking-detected",
    });
    const next = reducer(state, {
      type: "liveness-checked",
      at: 1000 + EDITOR_ALIVE_MS + 1,
    });
    expect(next.editorConnected).toBe(false);
    expect(next.capture).toBe("not-recording");
    expect(next.content.setupInstructions).toBe("hello");
  });

  it("is a no-op while pongs are arriving", () => {
    const state = connected();
    expect(reducer(state, { type: "liveness-checked", at: 1000 })).toBe(state);
  });

  it("clears the session marks, which nobody is refreshing any more", () => {
    // A frozen row of dots reads as a live claim about clips. Worse than none.
    const state = connected({ marks: ["landed", "pending"] });
    const next = reducer(state, {
      type: "liveness-checked",
      at: 1000 + EDITOR_ALIVE_MS + 1,
    });
    expect(next.marks).toEqual([]);
  });
});

describe("session marks", () => {
  it("adopts what the editor pushed", () => {
    const next = reducer(connected(), {
      type: "editor-state",
      videoId: "v1",
      capture: "long-enough-speaking-for-clip-detected",
      marks: ["landed", "pending"],
      at: 2000,
    });
    expect(next.marks).toEqual(["landed", "pending"]);
  });

  it("drops another video's marks when the editor moves on", () => {
    const next = reducer(connected({ marks: ["landed"] }), {
      type: "editor-state",
      videoId: "v2",
      capture: "not-recording",
      marks: ["pending"],
      at: 2000,
    });
    expect(next.marks).toEqual([]);
  });

  it("reads an editor that says nothing about marks as no session", () => {
    const next = reducer(connected({ marks: ["landed"] }), {
      type: "editor-state",
      videoId: "v1",
      capture: "not-recording",
      at: 2000,
    });
    expect(next.marks).toEqual([]);
  });
});

describe("latest transcript", () => {
  it("adopts what the editor pushed, and drops it when the editor moves on", () => {
    const adopted = reducer(connected(), {
      type: "editor-state",
      videoId: "v1",
      capture: "silence",
      latestTranscript: "So what is a type?",
      at: 2000,
    });
    expect(adopted.latestTranscript).toBe("So what is a type?");

    const next = reducer(adopted, {
      type: "editor-state",
      videoId: "v2",
      capture: "not-recording",
      latestTranscript: "So what is a type?",
      at: 2000,
    });
    expect(next.latestTranscript).toBe(null);
  });

  it("clears once the editor goes quiet", () => {
    const next = reducer(connected({ latestTranscript: "Stale" }), {
      type: "liveness-checked",
      at: 1000 + EDITOR_ALIVE_MS + 1,
    });
    expect(next.latestTranscript).toBe(null);
  });
});

describe("video length", () => {
  it("follows the editor as clips land, and across a move to another video", () => {
    const push = (videoId: string, videoLengthSeconds: number) => ({
      type: "editor-state" as const,
      videoId,
      capture: "silence" as const,
      videoLengthSeconds,
      at: 2000,
    });
    const afterFirstClip = reducer(connected(), push("v1", 42));
    const afterSecondClip = reducer(afterFirstClip, push("v1", 97));
    const onNextVideo = reducer(afterSecondClip, push("v2", 610));
    expect(afterSecondClip.videoLengthSeconds).toBe(97);
    expect(onNextVideo.videoLengthSeconds).toBe(610);
  });

  it("clears once the editor goes quiet", () => {
    const next = reducer(connected({ videoLengthSeconds: 97 }), {
      type: "liveness-checked",
      at: 1000 + EDITOR_ALIVE_MS + 1,
    });
    expect(next.videoLengthSeconds).toBe(null);
  });
});

const LINES: teleprompterSession.Content["animatic"] = [
  { type: "chapter", id: "ch1", name: "Intro", comments: ["Keep it short"] },
  {
    type: "clip-mockup",
    id: "m1",
    line: "So what is a type?",
    comments: [],
    position: 1,
  },
];

describe("content-fetched", () => {
  it("takes the server's Setup Instructions, Animatic lines and title", () => {
    const next = reducer(connected(), {
      type: "content-fetched",
      videoId: "v1",
      content: content({
        title: "One",
        setupInstructions: "- [ ] Open the repo",
        animatic: LINES,
      }),
      at: 10_000,
    });
    expect(next.content).toEqual({
      title: "One",
      setupInstructions: "- [ ] Open the repo",
      animatic: LINES,
    });
  });

  it("preserves identity when nothing changed, so a poll mid-take can't jog the reading position", () => {
    const state = connected({
      content: content({ setupInstructions: "same", animatic: LINES }),
    });
    expect(
      reducer(state, {
        type: "content-fetched",
        videoId: "v1",
        // A fresh copy, as every poll's JSON is.
        content: content({
          setupInstructions: "same",
          animatic: structuredClone(LINES),
        }),
        at: 10_000,
      })
    ).toBe(state);
  });

  it("lands an edit mid-take without touching the view or the Suggestion", () => {
    const state = connected({
      view: "animatic",
      suggestion: { id: 3, text: "Say this", previousClips: [] },
      content: content({ setupInstructions: "- [ ] One", animatic: LINES }),
    });
    const next = reducer(state, {
      type: "content-fetched",
      videoId: "v1",
      content: content({
        setupInstructions: "- [ ] One\n- [ ] Two",
        animatic: LINES,
      }),
      at: 10_000,
    });
    expect(next.content.setupInstructions).toBe("- [ ] One\n- [ ] Two");
    expect(next.view).toBe("animatic");
    expect(next.suggestion).toBe(state.suggestion);
  });

  it("ignores a poll that resolved for the previous video", () => {
    const state = connected();
    expect(
      reducer(state, {
        type: "content-fetched",
        videoId: "stale",
        content: content({ setupInstructions: "wrong video" }),
        at: 10_000,
      })
    ).toBe(state);
  });
});

describe("view", () => {
  it("starts a fresh teleprompter on the Suggestion view", () => {
    expect(initialState.view).toBe("suggestion");
  });

  it("switches to the Animatic view when it is chosen", () => {
    const next = reducer(connected(), {
      type: "view-chosen",
      view: "animatic",
    });
    expect(next.view).toBe("animatic");
  });

  it("keeps the chosen view when the editor moves on, goes quiet or closes", () => {
    const animatic = reducer(connected(), {
      type: "view-chosen",
      view: "animatic",
    });
    const moved = reducer(animatic, {
      type: "editor-state",
      videoId: "v2",
      capture: "not-recording",
      at: 2000,
    });
    const quiet = reducer(moved, {
      type: "liveness-checked",
      at: 2000 + EDITOR_ALIVE_MS + 1,
    });
    const closed = reducer(quiet, { type: "editor-disconnected" });
    expect([moved.view, quiet.view, closed.view]).toEqual([
      "animatic",
      "animatic",
      "animatic",
    ]);
  });

  it("is a no-op when the view already showing is chosen again", () => {
    const state = connected();
    expect(reducer(state, { type: "view-chosen", view: "suggestion" })).toBe(
      state
    );
  });
});

describe("glass", () => {
  const { glass } = teleprompterSession;
  const suggestion = { id: 1, text: "Say this next", previousClips: [] };

  it("pins the Setup Instructions above the Suggestion view", () => {
    const view = glass(
      connected({
        suggestion,
        content: content({ setupInstructions: "- [ ] Open the repo" }),
      })
    );
    expect(view).toEqual({
      setupInstructions: "- [ ] Open the repo",
      body: { kind: "suggestion", suggestion },
    });
  });

  it("pins the Setup Instructions above the Animatic view", () => {
    const view = glass(
      connected({
        view: "animatic",
        suggestion,
        content: content({
          setupInstructions: "- [ ] Open the repo",
          animatic: LINES,
        }),
      })
    );
    expect(view).toEqual({
      setupInstructions: "- [ ] Open the repo",
      body: { kind: "animatic", lines: LINES },
    });
  });

  it("pins nothing when the Setup Instructions are empty or blank", () => {
    const view = glass(
      connected({ suggestion, content: content({ setupInstructions: "  \n" }) })
    );
    expect(view.setupInstructions).toBeNull();
  });

  it("says the Suggestion is missing, and the Setup Instructions too when they are", () => {
    expect(glass(connected()).body).toEqual({
      kind: "empty",
      message: "No Setup Instructions, and no Suggestion yet.",
    });
    expect(
      glass(connected({ content: content({ setupInstructions: "- [ ] x" }) }))
        .body
    ).toEqual({ kind: "empty", message: "No Suggestion yet." });
  });

  it("says the Animatic is missing, and the Setup Instructions too when they are", () => {
    expect(glass(connected({ view: "animatic" })).body).toEqual({
      kind: "empty",
      message: "This Video has no Setup Instructions and no Animatic.",
    });
    expect(
      glass(
        connected({
          view: "animatic",
          content: content({ setupInstructions: "- [ ] x" }),
        })
      ).body
    ).toEqual({ kind: "empty", message: "This Video has no Animatic." });
  });

  it("waits for an editor, and for a video, before anything else", () => {
    expect(glass(initialState)).toEqual({
      setupInstructions: null,
      body: { kind: "empty", message: "Waiting for a Video Editor window." },
    });
    expect(glass(connected({ videoId: null })).body).toEqual({
      kind: "empty",
      message: "No video open in the editor.",
    });
  });
});
