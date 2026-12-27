import type { ModelMessage, SystemModelMessage } from "ai";
import { Option, Schema } from "effect";
import { CACHE_BREAKPOINT_5M } from "@/services/prompt-cache";
import {
  capDiagramText,
  capPreviousVideoText,
  flattenDiagramText,
  formatRepoFiles,
} from "./generate-suggest-next-clip";

export type FilmingAgentRepoFile = { path: string; content: string };

export type FilmingAgentContextSource =
  "animatic" | "diagram" | "previous-video";

export type FilmingAgentEntry =
  | {
      kind: "brief";
      animatic: string;
      targetClipMockup: string | null;
      clips: readonly string[];
    }
  | {
      kind: "clip-transcribed";
      transcript: string;
      recentClips: readonly string[];
      targetClipMockup: string | null;
    }
  | {
      kind: "insertion-point-moved";
      recentClips: readonly string[];
      targetClipMockup: string | null;
    }
  | { kind: "clip-deleted"; transcript: string }
  | {
      kind: "now-on-video";
      video: string;
      animatic: string;
      targetClipMockup: string | null;
      clips: readonly string[];
    }
  | { kind: "author-message"; text: string }
  | { kind: "context"; source: FilmingAgentContextSource; text: string }
  | {
      kind: "repo-files";
      paths: readonly string[];
      files: readonly FilmingAgentRepoFile[] | null;
    }
  | { kind: "reply"; text: string };

export const filmingAgentEntrySchema: Schema.Schema<FilmingAgentEntry> =
  Schema.Union(
    Schema.Struct({
      kind: Schema.Literal("brief"),
      animatic: Schema.String,
      targetClipMockup: Schema.NullOr(Schema.String),
      clips: Schema.Array(Schema.String),
    }),
    Schema.Struct({
      kind: Schema.Literal("clip-transcribed"),
      transcript: Schema.String,
      recentClips: Schema.Array(Schema.String),
      targetClipMockup: Schema.NullOr(Schema.String),
    }),
    Schema.Struct({
      kind: Schema.Literal("insertion-point-moved"),
      recentClips: Schema.Array(Schema.String),
      targetClipMockup: Schema.NullOr(Schema.String),
    }),
    Schema.Struct({
      kind: Schema.Literal("clip-deleted"),
      transcript: Schema.String,
    }),
    Schema.Struct({
      kind: Schema.Literal("now-on-video"),
      video: Schema.String,
      animatic: Schema.String,
      targetClipMockup: Schema.NullOr(Schema.String),
      clips: Schema.Array(Schema.String),
    }),
    Schema.Struct({
      kind: Schema.Literal("author-message"),
      text: Schema.String,
    }),
    Schema.Struct({
      kind: Schema.Literal("context"),
      source: Schema.Literal("animatic", "diagram", "previous-video"),
      text: Schema.String,
    }),
    Schema.Struct({
      kind: Schema.Literal("repo-files"),
      paths: Schema.Array(Schema.String),
      files: Schema.NullOr(
        Schema.Array(
          Schema.Struct({ path: Schema.String, content: Schema.String })
        )
      ),
    }),
    Schema.Struct({ kind: Schema.Literal("reply"), text: Schema.String })
  );

export const FILMING_AGENT_SYSTEM_PROMPT = `
<filming-agent-role>
You are the producer sitting beside a course creator while they record a video, one short clip at a time. You have been in the room the whole time: you remember what was planned, what they have recorded, and what you suggested before.
</filming-agent-role>

<how-it-works>
The conversation opens with a brief of the video: its Animatic (the planned moments, one spoken line per Mockup, grouped under chapters), the target Mockup (the line planned for the next clip) and the clips recorded so far. After that you are told what happens, as events:
- a clip transcribed, with the clips just before where the creator is and the new target Mockup;
- the Insertion Point moved: the creator went somewhere else in the video, with the clips just before the new spot and its target Mockup. It is a move, not a fresh start: everything you were told still holds;
- a clip deleted, with the take the creator threw away: a rejected attempt at the current spot. It is not part of the video, but use it: it shows what the creator was reaching for and what didn't work. Never suggest the same line again.
- now on another video: the creator opened the next video they are recording, with its name and its own brief. Aim at that video from then on. What came before is about earlier videos: keep it as background, and never repeat a line from them.

The creator can also talk to you directly, in an <author-message></author-message> tag. Treat it like a note from the creator sitting beside you: it keeps applying until they say otherwise.

Context the creator adds later (a source they ticked, repo files they picked, the diagram on screen or the Animatic changing) arrives in a <context></context> tag. It asks for nothing by itself: take it in, and use it from then on. A newer <context> of the same kind replaces the older one.

After every turn, offer the one thing the creator should say next.
</how-it-works>

<the-suggestion>
- Put the line to say next inside a <suggestion></suggestion> tag. Only the last tag in your reply reaches the teleprompter, so give one.
- Aim at the target Mockup: say what its line says. If the clips already cover part of it, carry on from there. Use the rest of the Animatic as the guide for what comes around it.
- Do not repeat anything the creator has already recorded, in any clip.
- Keep it short: one clip's worth, one or two sentences at most.
- Write it in the creator's own voice, as heard in the clips: conversational, natural when read aloud.
- Bold the one to three words that matter most, the ones to stress, with Markdown: **like this**. No other markdown, no quotes around it, no stage directions.
</the-suggestion>

<keep-quiet>
Say as little as possible outside the tag: the creator is filming and reads only the Suggestion. Never talk about retakes, and never offer anything they did not ask for.
</keep-quiet>
`.trim();

const section = (tag: string, intro: string, body: string) =>
  `${intro}\n<${tag}>\n${body.trim()}\n</${tag}>`;

const numbered = (clips: readonly string[]) =>
  clips.map((text, i) => `Clip ${i + 1}: ${text}`).join("\n");

const target = (clip: string | null) =>
  clip
    ? section(
        "target-mockup",
        "The target Mockup, the line planned for the next clip:",
        clip
      )
    : "There is no target Mockup: nothing in the Animatic is left after where the creator is.";

const recent = (clips: readonly string[]) =>
  clips.length > 0
    ? section(
        "recent-clips",
        "The clips just before where the creator is now, oldest first: the next clip follows straight on from the last one.",
        clips.join("\n")
      )
    : "No clips are before where the creator is now.";

const briefOf = (entry: {
  animatic: string;
  targetClipMockup: string | null;
  clips: readonly string[];
}) => [
  entry.animatic.trim()
    ? section("animatic", "The Animatic:", entry.animatic)
    : "This video has no Animatic: carry on naturally from the clips.",
  target(entry.targetClipMockup),
  entry.clips.length > 0
    ? section(
        "clips-so-far",
        "What the creator has recorded so far, oldest first:",
        numbered(entry.clips)
      )
    : "The creator has not recorded anything yet: suggest the opening line of the video.",
];

const renderEntry = (entry: FilmingAgentEntry): string => {
  switch (entry.kind) {
    case "brief":
      return ["<brief>", ...briefOf(entry), "</brief>"].join("\n\n");
    case "now-on-video":
      return [
        "<now-on-video>",
        `The creator is now on another video, "${entry.video}". Everything from here on is about this video. Its brief:`,
        ...briefOf(entry),
        "</now-on-video>",
      ].join("\n\n");
    case "clip-transcribed":
      return [
        "<event>",
        section(
          "clip-transcribed",
          "A clip was transcribed:",
          entry.transcript
        ),
        recent(entry.recentClips),
        target(entry.targetClipMockup),
        "</event>",
      ].join("\n\n");
    case "insertion-point-moved":
      return [
        "<event>",
        "The creator moved the Insertion Point: they are now recording somewhere else in the video. Everything you know still holds; aim at the new spot.",
        recent(entry.recentClips),
        target(entry.targetClipMockup),
        "</event>",
      ].join("\n\n");
    case "clip-deleted":
      return [
        "<event>",
        section(
          "clip-deleted",
          "A clip was deleted: the creator threw this take away, a rejected attempt at the current spot. It is not part of the video.",
          entry.transcript
        ),
        "</event>",
      ].join("\n\n");
    case "author-message":
      return section("author-message", "The creator says:", entry.text);
    case "context":
      return contextTag(renderContext(entry.source, entry.text));
    case "repo-files":
      return contextTag(
        section(
          "repo-files",
          "Files from the video's repo, for context:",
          entry.files
            ? (formatRepoFiles(entry.files) ?? "(the files are empty)")
            : entry.paths.join("\n")
        )
      );
    case "reply":
      return entry.text;
  }
};

const contextTag = (body: string) => `<context>\n${body}\n</context>`;

const renderContext = (source: FilmingAgentContextSource, text: string) => {
  switch (source) {
    case "animatic":
      return text.trim()
        ? section("animatic", "The Animatic has changed. It now reads:", text)
        : "The Animatic is now empty: carry on naturally from the clips.";
    case "diagram":
      return section(
        "diagram-on-screen",
        "The words on the diagram on screen now, flattened into one line: what the viewer is looking at as the creator speaks. It shows where they are; it is not something they have said.",
        capDiagramText(flattenDiagramText(text)) ?? ""
      );
    case "previous-video":
      return section(
        "previous-video",
        "What the creator said in the previous video, oldest first: this video picks up from where it ended.",
        capPreviousVideoText(text)
      );
  }
};

export type ResolvedRepoFiles = {
  index: number;
  paths: readonly string[];
  files: readonly FilmingAgentRepoFile[];
};

export const unreadRepoFiles = (
  entries: readonly FilmingAgentEntry[]
): { index: number; paths: readonly string[] }[] =>
  entries.flatMap((entry, index) =>
    entry.kind === "repo-files" && entry.files === null
      ? [{ index, paths: entry.paths }]
      : []
  );

export const withRepoFiles = (
  entries: readonly FilmingAgentEntry[],
  resolved: readonly ResolvedRepoFiles[]
): FilmingAgentEntry[] =>
  entries.map((entry, index) => {
    const read = resolved.find((r) => r.index === index);
    return read && entry.kind === "repo-files"
      ? { ...entry, files: read.files }
      : entry;
  });

export const filmingAgentPrompt = (
  entries: readonly FilmingAgentEntry[]
): { system: SystemModelMessage; messages: ModelMessage[] } => {
  const messages: ModelMessage[] = [];
  let pending: string[] = [];
  const flush = () => {
    if (pending.length === 0) return;
    messages.push({ role: "user", content: pending.join("\n\n") });
    pending = [];
  };
  for (const entry of entries) {
    if (entry.kind === "reply") {
      flush();
      messages.push({ role: "assistant", content: renderEntry(entry) });
    } else {
      pending.push(renderEntry(entry));
    }
  }
  flush();
  for (const message of messages.slice(-2)) {
    message.providerOptions = CACHE_BREAKPOINT_5M;
  }
  return {
    system: { role: "system", content: FILMING_AGENT_SYSTEM_PROMPT },
    messages,
  };
};

const OPEN = "<suggestion>";
const CLOSE = "</suggestion>";

export const readLastSuggestion = (reply: string): string | null => {
  const at = reply.lastIndexOf(OPEN);
  if (at === -1) return null;
  const body = reply.slice(at + OPEN.length);
  const end = body.indexOf(CLOSE);
  return (end === -1 ? withoutTornClose(body) : body.slice(0, end)).trim();
};

const withoutTornClose = (body: string) => {
  for (let length = CLOSE.length - 1; length > 0; length--) {
    if (body.endsWith(CLOSE.slice(0, length))) {
      return body.slice(0, -length);
    }
  }
  return body;
};

const CHARACTERS_PER_TOKEN = 4;

export const estimateFilmingAgentTokens = (
  entries: readonly FilmingAgentEntry[]
): number =>
  Math.ceil(
    entries.reduce((sum, entry) => sum + renderEntry(entry).length, 0) /
      CHARACTERS_PER_TOKEN
  );

const FILMING_AGENT_CONTEXT_WINDOWS: Record<string, number> = {
  "claude-sonnet-5-5": 200_000,
  "claude-haiku-5-5": 200_000,
};

export const filmingAgentContextWindow = (modelId: string): number =>
  FILMING_AGENT_CONTEXT_WINDOWS[modelId] ??
  Math.min(...Object.values(FILMING_AGENT_CONTEXT_WINDOWS));

export type FilmingAgentUsage = { inputTokens: number; contextWindow: number };

export const filmingAgentUsageSchema = Schema.Struct({
  inputTokens: Schema.Number,
  contextWindow: Schema.Number,
});

const replyLineSchema = Schema.Union(
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("usage"),
    inputTokens: Schema.Number,
    contextWindow: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("resolved"),
    index: Schema.Number,
    paths: Schema.Array(Schema.String),
    files: Schema.Array(
      Schema.Struct({ path: Schema.String, content: Schema.String })
    ),
  })
);

const parseReplyLine = (raw: string) => {
  try {
    return Option.getOrNull(
      Schema.decodeUnknownOption(replyLineSchema)(JSON.parse(raw))
    );
  } catch {
    return null;
  }
};

type ReplyLine =
  | { type: "text"; text: string }
  | ({ type: "usage" } & FilmingAgentUsage)
  | ({ type: "resolved" } & ResolvedRepoFiles);

export const filmingAgentReplyStream = (
  result: {
    textStream: AsyncIterable<string>;
    totalUsage: PromiseLike<{ inputTokens: number | undefined }>;
  },
  turn: { modelId: string; resolved?: readonly ResolvedRepoFiles[] }
): ReadableStream<string> => {
  const line = (value: ReplyLine) => `${JSON.stringify(value)}\n`;
  return new ReadableStream<string>({
    async start(controller) {
      for (const entry of turn.resolved ?? []) {
        controller.enqueue(line({ type: "resolved", ...entry }));
      }
      let text = "";
      for await (const delta of result.textStream) {
        if (delta === "") continue;
        text += delta;
        controller.enqueue(line({ type: "text", text }));
      }
      const usage = await result.totalUsage;
      controller.enqueue(
        line({
          type: "usage",
          inputTokens: usage.inputTokens ?? 0,
          contextWindow: filmingAgentContextWindow(turn.modelId),
        })
      );
      controller.close();
    },
  });
};

export const readFilmingAgentReply = (
  received: string
): { text: string; usage: FilmingAgentUsage | null } => {
  let text = "";
  let usage: FilmingAgentUsage | null = null;
  for (const raw of received.split("\n").slice(0, -1)) {
    const line = parseReplyLine(raw);
    if (line?.type === "text") text = line.text;
    if (line?.type === "usage") {
      usage = {
        inputTokens: line.inputTokens,
        contextWindow: line.contextWindow,
      };
    }
  }
  return { text, usage };
};

export const readResolvedContext = (received: string): ResolvedRepoFiles[] =>
  received
    .split("\n")
    .slice(0, -1)
    .flatMap((raw) => {
      const line = parseReplyLine(raw);
      return line?.type === "resolved"
        ? [{ index: line.index, paths: line.paths, files: line.files }]
        : [];
    });
