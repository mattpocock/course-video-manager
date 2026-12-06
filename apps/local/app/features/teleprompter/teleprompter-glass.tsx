import { AnimaticGlass } from "./animatic-glass";
import { parseScriptBlocks, type ScriptBlock } from "./script-blocks";
import { ScriptCodeBlock } from "./script-code-block";
import { ScriptMarkdown } from "./script-markdown";
import { SuggestionGlass } from "./suggestion-glass";
import type { teleprompterSession } from "./teleprompter-session";
import { TYPE, textStyle } from "./teleprompter-settings";

export function TeleprompterGlass(props: { glass: teleprompterSession.Glass }) {
  const { setupInstructions, body } = props.glass;
  return (
    <div className="flex h-full w-full flex-col bg-black">
      {setupInstructions !== null && (
        <SetupInstructions markdown={setupInstructions} />
      )}
      <div className="relative min-h-0 flex-1">
        {body.kind === "suggestion" ? (
          <SuggestionGlass suggestion={body.suggestion} />
        ) : body.kind === "animatic" ? (
          <AnimaticGlass lines={body.lines} />
        ) : (
          <div className="flex h-full items-center justify-center px-12 text-center">
            <p className="max-w-md text-white/35">{body.message}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function SetupInstructions(props: { markdown: string }) {
  return (
    <div
      data-setup-instructions
      className="mx-auto mt-4 max-h-[45vh] shrink-0 overflow-y-auto rounded-lg border border-white/10 px-6 py-4 [scrollbar-width:none] [&_li:has(>input)]:list-none"
      style={{
        ...textStyle(),
        width: `${TYPE.measure}ch`,
        maxWidth: "92vw",
        fontSize: `${TYPE.fontSize * TYPE.instructionsScale}px`,
        lineHeight: 1.5,
        color: TYPE.instructionsColor,
      }}
    >
      {parseScriptBlocks(props.markdown).map((block) => (
        <SetupBlock key={block.id} block={block} />
      ))}
    </div>
  );
}

function SetupBlock(props: { block: ScriptBlock }) {
  const { block } = props;
  if (block.kind === "code") {
    return (
      <div className="mb-3 last:mb-0">
        <ScriptCodeBlock code={block.text} nested />
      </div>
    );
  }
  if (block.kind === "instructions") {
    return parseScriptBlocks(block.text).map((inner) => (
      <SetupBlock key={inner.id} block={inner} />
    ));
  }
  return (
    <div
      className={
        block.kind === "heading"
          ? "mb-2 font-semibold uppercase tracking-widest text-neutral-400"
          : "mb-3 last:mb-0"
      }
    >
      <ScriptMarkdown>{block.text}</ScriptMarkdown>
    </div>
  );
}
