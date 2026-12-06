import { useEffect, useRef } from "react";
import { stopEventPropagation, useEditor } from "tldraw";

export function TitleInput({
  label,
  title,
  onSave,
  onDone,
}: {
  label: string;
  title: string;
  onSave: (value: string) => void;
  onDone: () => void;
}) {
  const editor = useEditor();
  const input = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const draft = useRef(title);
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => {
    editor.timers.requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    const cancelOnEscapeBeforeTldraw = (e: KeyboardEvent) => {
      if (e.key === "Escape") finished.current = true;
    };
    window.addEventListener("keydown", cancelOnEscapeBeforeTldraw, {
      capture: true,
    });
    const saveWhenEditEndsWithoutBlur = () => {
      if (!finished.current) save.current(draft.current);
    };
    return () => {
      window.removeEventListener("keydown", cancelOnEscapeBeforeTldraw, {
        capture: true,
      });
      saveWhenEditEndsWithoutBlur();
    };
  }, [editor]);
  return (
    <textarea
      ref={input}
      aria-label={label}
      defaultValue={title}
      onPointerDown={stopEventPropagation}
      onChange={(e) => {
        draft.current = e.currentTarget.value;
      }}
      onBlur={(e) => {
        if (!finished.current) onSave(e.currentTarget.value);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          onSave(e.currentTarget.value);
          finished.current = true;
          onDone();
        }
        if (e.key === "Escape") {
          finished.current = true;
          onDone();
        }
      }}
      rows={2}
      className="w-full resize-none rounded-md bg-zinc-800 px-1.5 py-1 text-[15px] leading-snug text-zinc-50 outline-none ring-1 ring-zinc-500"
    />
  );
}
