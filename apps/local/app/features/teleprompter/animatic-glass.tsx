import { useRef } from "react";
import type { AnimaticLine } from "@/features/animatic/animatic-lines";
import { ScriptMarkdown } from "./script-markdown";
import { TYPE, textStyle } from "./teleprompter-settings";
import { useTeleprompterActions } from "./use-teleprompter-actions";

export function AnimaticGlass(props: { lines: readonly AnimaticLine[] }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const nudge = TYPE.fontSize * TYPE.lineHeight * 3;

  useTeleprompterActions({
    advance: () =>
      scrollerRef.current?.scrollBy({ top: nudge, behavior: "smooth" }),
    back: () =>
      scrollerRef.current?.scrollBy({ top: -nudge, behavior: "smooth" }),
    reset: () => scrollerRef.current?.scrollTo({ top: 0 }),
  });

  return (
    <div
      ref={scrollerRef}
      data-animatic-scroller
      className="absolute inset-0 overflow-y-auto [scrollbar-width:none]"
    >
      <div
        className="mx-auto pt-8"
        style={{ ...textStyle(), width: `${TYPE.measure}ch`, maxWidth: "92vw" }}
      >
        {props.lines.map((line) =>
          line.type === "chapter" ? (
            <div
              key={line.id}
              data-animatic-chapter
              className="mb-6 mt-10 first:mt-0"
              style={{
                fontSize: `${TYPE.fontSize * 0.55}px`,
                lineHeight: 1.35,
                fontWeight: 600,
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "var(--color-neutral-400)",
              }}
            >
              {line.name}
              <Comments comments={line.comments} />
            </div>
          ) : (
            <div key={line.id} data-animatic-line className="mb-8">
              <ScriptMarkdown>{line.line}</ScriptMarkdown>
              <Comments comments={line.comments} />
            </div>
          )
        )}
        <div style={{ height: "60vh" }} />
      </div>
    </div>
  );
}

function Comments(props: { comments: readonly string[] }) {
  if (props.comments.length === 0) return null;
  return (
    <div
      className="mt-2 flex flex-col gap-1 border-l-2 border-amber-400/60 pl-3"
      style={{
        fontSize: `${TYPE.fontSize * TYPE.cueScale}px`,
        fontWeight: 400,
        lineHeight: 1.4,
        letterSpacing: 0,
        textTransform: "none",
        color: "var(--color-amber-300)",
      }}
    >
      {props.comments.map((body, i) => (
        <p key={i} data-animatic-comment className="whitespace-pre-wrap">
          {body}
        </p>
      ))}
    </div>
  );
}
