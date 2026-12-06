import { useEffect, useRef } from "react";
import { stopEventPropagation } from "tldraw";
import { cn } from "@/lib/utils";
import { after } from "@/packages/clock";

const isSaveKey = (e: KeyboardEvent) =>
  e.key === "Enter" && (e.metaKey || e.ctrlKey);

export function GoalDescriptionInput({
  description,
  onSave,
  onDone,
  className,
}: {
  description: string;
  onSave: (value: string) => void;
  onDone: () => void;
  className?: string;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const draft = useRef(description);
  const save = useRef(onSave);
  save.current = onSave;
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const cancelFocus = after(50, () => {
      const element = input.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    });
    const finish = (saving: boolean) => {
      if (finished.current) return;
      finished.current = true;
      if (saving) save.current(draft.current);
      done.current();
    };
    const takeKeysBeforeTheCanvas = (e: KeyboardEvent) => {
      if (e.target !== input.current) return;
      if (e.key !== "Escape" && !isSaveKey(e)) return;
      e.stopPropagation();
      e.preventDefault();
      finish(e.key !== "Escape");
    };
    window.addEventListener("keydown", takeKeysBeforeTheCanvas, {
      capture: true,
    });
    return () => {
      cancelFocus();
      window.removeEventListener("keydown", takeKeysBeforeTheCanvas, {
        capture: true,
      });
      if (!finished.current) save.current(draft.current);
    };
  }, []);

  return (
    <textarea
      ref={input}
      aria-label="Learning goal description"
      defaultValue={description}
      rows={3}
      onPointerDown={stopEventPropagation}
      onChange={(e) => {
        draft.current = e.currentTarget.value;
      }}
      onBlur={() => {
        if (finished.current) return;
        finished.current = true;
        save.current(draft.current);
        done.current();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className={cn(
        "w-full resize-none rounded-md bg-zinc-800 px-1.5 py-1 text-[12.5px] leading-snug text-zinc-100 outline-none ring-1 ring-zinc-500",
        className
      )}
    />
  );
}
