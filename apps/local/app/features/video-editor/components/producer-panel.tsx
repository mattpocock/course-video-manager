import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { closeOpenBold } from "@/lib/close-open-bold";
import { AlertCircleIcon, RefreshCwIcon } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { readLastSuggestion } from "@/prompts/producer";
import type { producerReducer } from "../producer-reducer";

const BOLD_ONLY = ["p", "strong"];

const commentaryOf = (text: string) =>
  text
    .replace(/<suggestion>[\s\S]*?(<\/suggestion>|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function ProducerPanel(props: {
  state: producerReducer.State;
  onRefresh: () => void;
}) {
  const { state } = props;
  const turn = state.turn;
  const busy = turn?.status === "streaming";

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex flex-none items-center justify-between border-b bg-muted/30 px-3 py-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Producer
        </p>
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
      <ol className="flex-1 min-h-0 space-y-3 overflow-y-auto px-3 py-3">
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
          <li className="flex items-start gap-2 text-sm text-red-400">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            The reply failed. Refresh to try again.
          </li>
        ) : null}
      </ol>
    </div>
  );
}

function EntryView(props: { entry: producerReducer.Entry }) {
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
    case "reply":
      return <ReplyView text={entry.text} />;
  }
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
