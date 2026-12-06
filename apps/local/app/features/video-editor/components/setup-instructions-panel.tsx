"use client";

import { useEffect, useState } from "react";
import { ChevronRight, EyeIcon, PencilIcon } from "lucide-react";
import { AIResponse } from "components/ui/kibo-ui/ai/response";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { MarkdownMonacoEditor } from "@/components/markdown-monaco-editor";
import { cn } from "@/lib/utils";
import { useSetupInstructions } from "../hooks/use-setup-instructions";

export function SetupInstructionsPanel({ videoId }: { videoId: string }) {
  const { loaded, setupInstructions, oldScript, persistSetupInstructions } =
    useSetupInstructions(videoId);

  if (!loaded) {
    return (
      <div className="flex-1 p-4 text-sm text-muted-foreground">Loading</div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <SetupInstructionsField
        value={setupInstructions}
        onChange={persistSetupInstructions}
      />
      {oldScript !== "" && <OldScript text={oldScript} />}
    </div>
  );
}

function SetupInstructionsField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(value === "");

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  return (
    <div className="relative flex-1 min-h-0 flex flex-col bg-background">
      <div className="absolute right-2 top-2 z-10">
        <Button
          variant="secondary"
          size="sm"
          className="h-7 shadow-sm"
          onClick={() => setEditing((e) => !e)}
        >
          {editing ? (
            <>
              <EyeIcon className="mr-1 size-3.5" /> Preview
            </>
          ) : (
            <>
              <PencilIcon className="mr-1 size-3.5" /> Edit
            </>
          )}
        </Button>
      </div>
      <div className="flex-1 min-h-0">
        {editing ? (
          <MarkdownMonacoEditor
            value={draft}
            onChange={(next) => {
              setDraft(next);
              onChange(next);
            }}
            options={{ padding: { top: 12, bottom: 12 } }}
            fallback={
              <div className="p-4 text-sm text-muted-foreground">Loading</div>
            }
          />
        ) : (
          <div className="scrollbar scrollbar-track-transparent scrollbar-thumb-muted h-full overflow-y-auto p-4">
            <div className="max-w-[75ch]">
              {draft ? (
                <AIResponse imageBasePath="">{draft}</AIResponse>
              ) : (
                <p className="text-sm text-muted-foreground italic">
                  No Setup Instructions yet
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function OldScript({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={cn(
        "border-t border-border flex flex-col",
        open && "max-h-[50%] min-h-0"
      )}
    >
      <CollapsibleTrigger className="flex items-center gap-1.5 px-4 py-2 text-left text-sm text-muted-foreground hover:text-foreground transition-colors">
        <ChevronRight
          className={cn("size-3.5 transition-transform", open && "rotate-90")}
        />
        Old script (read-only)
      </CollapsibleTrigger>
      <CollapsibleContent className="min-h-0 overflow-y-auto px-4 pb-4 scrollbar scrollbar-track-transparent scrollbar-thumb-muted">
        <div className="max-w-[75ch] whitespace-pre-wrap text-sm text-muted-foreground">
          {text}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
