"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/toast";
import { postRowSave, StaleWriteRefused } from "@/lib/post-row-save";
import { toastStaleWrite } from "@/lib/stale-write-toast";
import { setupInstructionsPreview } from "./section-setup-instructions-utils";
import { after } from "@/packages/clock";

const SAVE_DEBOUNCE_MS = 700;

/**
 * One Video's Setup Instructions as a block in the Section Workbench's Setup
 * Instructions document ({@link SectionSetupInstructionsView}): a title, then
 * an auto-growing textarea with no inner scrollbar. There is no writer mode.
 *
 * Reads are seeded from the section loader (`initialSetupInstructions`), so
 * opening the tab makes no per-field fetch. Writes go per-video through
 * `/api/videos/:videoId/setup-instructions` (silent autosave, debounced and
 * on blur, under the Video's Rev); the loader re-seeds the field on
 * revalidation when it isn't focused.
 *
 * Folding is controlled from {@link SectionSetupInstructionsView} (which
 * remembers it per browser): it swaps the textarea for the first line (see
 * {@link setupInstructionsPreview}), but the field itself stays mounted, so
 * `draft` and any debounced save still in flight survive the fold.
 */
export function SectionSetupInstructionsField({
  videoId,
  title,
  initialSetupInstructions,
  initialRev,
  readOnly,
  collapsed,
  onToggleCollapsed,
}: {
  videoId: string;
  title: string;
  initialSetupInstructions: string;
  initialRev: number;
  readOnly: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  // Local draft so typing stays smooth; re-seed from the loader value only when
  // the user isn't editing this field (mirrors WritableField's approach), so a
  // revalidation can't clobber in-progress edits.
  const [draft, setDraft] = useState(initialSetupInstructions);
  const draftRev = useRef(initialRev);
  const focusedRef = useRef(false);
  const saveTimer = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(initialSetupInstructions);
      draftRev.current = initialRev;
    }
  }, [initialSetupInstructions, initialRev]);

  const persist = useCallback(
    (value: string) => {
      postRowSave({
        key: `video:${videoId}`,
        baseRev: draftRev.current,
        action: `/api/videos/${videoId}/setup-instructions`,
        fields: { intent: "updateSetupInstructions", setupInstructions: value },
      }).catch((error: unknown) => {
        if (error instanceof StaleWriteRefused) toastStaleWrite(error.message);
        else toast.error("Failed to save the Setup Instructions");
      });
    },
    [videoId]
  );

  const scheduleSave = useCallback(
    (value: string) => {
      if (saveTimer.current) saveTimer.current();
      saveTimer.current = after(SAVE_DEBOUNCE_MS, () => persist(value));
    },
    [persist]
  );

  useEffect(
    () => () => {
      if (saveTimer.current) saveTimer.current();
    },
    []
  );

  // Auto-grow: keep the textarea tall enough to show all its text. Re-runs on
  // unfold too, when the textarea mounts back in with no height of its own.
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft, collapsed]);

  const preview = setupInstructionsPreview(draft);

  return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        {/* The heading wraps the button, not the other way round: `button`
            only takes phrasing content, so an `h3` inside it is invalid. */}
        <h3 className="text-sm font-semibold">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            title={collapsed ? "Expand" : "Collapse"}
            className="flex items-center gap-1.5 text-left text-muted-foreground/60 hover:text-foreground transition-colors"
          >
            <ChevronRight
              className={cn(
                "w-3.5 h-3.5 transition-transform",
                !collapsed && "rotate-90"
              )}
            />
            <span className="text-foreground">{title}</span>
          </button>
        </h3>
      </div>
      {collapsed ? (
        <button
          type="button"
          onClick={onToggleCollapsed}
          title="Expand"
          className="block w-full text-left text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          {preview ?? "No Setup Instructions yet"}
        </button>
      ) : (
        <textarea
          ref={textareaRef}
          value={draft}
          readOnly={readOnly}
          placeholder="What to do before filming this video"
          onFocus={() => {
            focusedRef.current = true;
          }}
          onBlur={() => {
            focusedRef.current = false;
            if (saveTimer.current) saveTimer.current();
            if (draft !== initialSetupInstructions) persist(draft);
          }}
          onChange={(e) => {
            const value = e.target.value;
            setDraft(value);
            if (!readOnly) scheduleSave(value);
          }}
          className={cn(
            "w-full resize-none bg-transparent text-sm leading-relaxed text-foreground",
            "placeholder:text-muted-foreground focus:outline-none",
            "border-l-2 border-transparent focus:border-primary/50 pl-3 -ml-3",
            readOnly && "cursor-default"
          )}
          rows={2}
        />
      )}
    </div>
  );
}
