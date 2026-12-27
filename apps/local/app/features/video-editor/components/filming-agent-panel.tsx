import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { closeOpenBold } from "@/lib/close-open-bold";
import {
  AlertCircleIcon,
  RefreshCwIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import type { StickToBottomContext } from "use-stick-to-bottom";
import {
  AIConversation,
  AIConversationContent,
  AIConversationScrollButton,
} from "components/ui/kibo-ui/ai/conversation";
import ReactMarkdown from "react-markdown";
import { readLastSuggestion } from "@/prompts/filming-agent";
import {
  getFilmingAgentLengthWarning,
  type filmingAgentReducer,
} from "../filming-agent-reducer";
import { FilmingAgentContextStrip } from "./filming-agent-context-strip";

const BOLD_ONLY = ["p", "strong"];

const commentaryOf = (text: string) =>
  text
    .replace(/<suggestion>[\s\S]*?(<\/suggestion>|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function FilmingAgentPanel(props: {
  state: filmingAgentReducer.State;
  onRefresh: () => void;
  onClear: () => void;
  onRetry: () => void;
  onSendMessage: (text: string) => void;
  onToggleSource: (source: filmingAgentReducer.ToggleableSource) => void;
  onContextClick: () => void;
  onContextDismiss: () => void;
  onFilesPicked: (paths: string[]) => void;
}) {
  const { state } = props;
  const turn = state.turn;
  const busy = turn?.status === "streaming";
  const lengthWarning = getFilmingAgentLengthWarning(state);
  const stickToBottom = useRef<StickToBottomContext>(null);
  const sendMessage = (text: string) => {
    props.onSendMessage(text);
    void stickToBottom.current?.scrollToBottom();
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex flex-none items-center justify-between border-b bg-muted/30 px-3 py-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Filming Agent
        </p>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-1.5 text-xs"
            onClick={props.onClear}
            disabled={state.entries.length === 0 && turn === null}
            aria-label="Clear the conversation"
          >
            <Trash2Icon className="size-3.5" />
            Clear
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="size-6 p-0"
            onClick={props.onRefresh}
            aria-label="Suggest again"
          >
            <RefreshCwIcon className={cn("size-3.5", busy && "animate-spin")} />
          </Button>
        </div>
      </div>
      <FilmingAgentContextStrip
        state={state}
        onToggleSource={props.onToggleSource}
        onContextClick={props.onContextClick}
        onContextDismiss={props.onContextDismiss}
        onFilesPicked={props.onFilesPicked}
      />
      <AIConversation
        className="min-h-0"
        initial="instant"
        contextRef={stickToBottom}
        aria-label="Filming Agent conversation"
      >
        <AIConversationContent className="p-0">
          <ol className="space-y-3 px-3 py-3">
            {state.entries.map((entry, i) => (
              <li key={i}>
                <EntryView entry={entry} />
              </li>
            ))}
            {turn?.status === "streaming" ? (
              <li>
                {turn.text ? (
                  <ReplyView text={turn.text} />
                ) : (
                  <div className="h-4 w-1/2 animate-pulse rounded bg-muted/50" />
                )}
              </li>
            ) : turn?.status === "failed" ? (
              <li className="flex items-center gap-2 text-sm text-red-400">
                <AlertCircleIcon className="size-4 shrink-0" />
                The reply failed.
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-auto h-6 px-2 text-xs"
                  onClick={props.onRetry}
                >
                  Retry
                </Button>
              </li>
            ) : null}
          </ol>
        </AIConversationContent>
        <AIConversationScrollButton />
      </AIConversation>
      {lengthWarning ? (
        <p
          role="status"
          className="flex flex-none items-start gap-2 border-t bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400"
        >
          <AlertCircleIcon className="mt-px size-3.5 shrink-0" />
          The conversation is at {lengthWarning.percent}% of the model's context
          window. Clear it to start fresh before it runs out.
        </p>
      ) : null}
      <SayToTheFilmingAgent onSend={sendMessage} />
    </div>
  );
}

function EntryView(props: { entry: filmingAgentReducer.Entry }) {
  const { entry } = props;
  switch (entry.kind) {
    case "brief":
      return (
        <EventLine label="Brief">
          {entry.clips.length} clip{entry.clips.length === 1 ? "" : "s"} so far
          {entry.targetClipMockup
            ? `; aiming at ${entry.targetClipMockup}`
            : ""}
        </EventLine>
      );
    case "now-on-video":
      return (
        <EventLine label={`Now on ${entry.video}`}>
          {entry.clips.length} clip{entry.clips.length === 1 ? "" : "s"} so far
          {entry.targetClipMockup
            ? `; aiming at ${entry.targetClipMockup}`
            : ""}
        </EventLine>
      );
    case "clip-transcribed":
      return (
        <EventLine label="Clip transcribed">
          {entry.transcript || "(no words)"}
        </EventLine>
      );
    case "insertion-point-moved":
      return (
        <EventLine label="Insertion Point moved">
          {entry.targetClipMockup
            ? `aiming at ${entry.targetClipMockup}`
            : "nothing left to aim at"}
        </EventLine>
      );
    case "clip-deleted":
      return (
        <EventLine label="Clip deleted">
          {entry.transcript || "(no words)"}
        </EventLine>
      );
    case "author-message":
      return (
        <p className="ml-6 whitespace-pre-wrap rounded-md bg-muted/50 px-2 py-1.5 text-sm">
          {entry.text}
        </p>
      );
    case "context":
      return (
        <EventLine label="Context added">
          {CONTEXT_LABELS[entry.source]}
        </EventLine>
      );
    case "repo-files":
      return (
        <EventLine label="Context added">
          {entry.paths.join(", ")}
          {entry.files === null ? "" : " (read)"}
        </EventLine>
      );
    case "reply":
      return <ReplyView text={entry.text} />;
  }
}

const CONTEXT_LABELS = {
  animatic: "Animatic (changed)",
  diagram: "Diagram",
  "previous-video": "Previous video",
} as const;

function SayToTheFilmingAgent(props: { onSend: (text: string) => void }) {
  const [draft, setDraft] = useState("");
  const send = () => {
    if (draft.trim() === "") return;
    props.onSend(draft);
    setDraft("");
  };
  return (
    <form
      className="flex flex-none items-end gap-1 border-t px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <textarea
        aria-label="Say to the Filming Agent"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
        placeholder="Say to the Filming Agent…"
        className="field-sizing-content max-h-32 min-h-8 flex-1 resize-none rounded-md border bg-background px-2 py-1.5 text-sm placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-ring"
      />
      <Button
        type="submit"
        size="sm"
        className="size-8 p-0"
        aria-label="Send to the Filming Agent"
        disabled={draft.trim() === ""}
      >
        <SendIcon className="size-3.5" />
      </Button>
    </form>
  );
}

function EventLine(props: { label: string; children: React.ReactNode }) {
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-semibold uppercase tracking-wider">
        {props.label}
      </span>{" "}
      {props.children}
    </p>
  );
}

function ReplyView(props: { text: string }) {
  const suggestion = readLastSuggestion(props.text);
  const commentary = commentaryOf(props.text);
  return (
    <div className="rounded-md border bg-background px-2 py-1.5">
      {commentary ? (
        <p className="text-xs text-muted-foreground">{commentary}</p>
      ) : null}
      {suggestion ? (
        <div className="whitespace-pre-wrap text-base leading-relaxed text-foreground [&_strong]:font-semibold">
          <ReactMarkdown allowedElements={BOLD_ONLY} unwrapDisallowed>
            {closeOpenBold(suggestion)}
          </ReactMarkdown>
        </div>
      ) : null}
    </div>
  );
}
