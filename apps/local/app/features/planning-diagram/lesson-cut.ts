import { useEffect, type RefObject } from "react";
import type {
  Editor,
  TLShapeId,
  TLUiActionsContextType,
  TLUiEventSource,
} from "tldraw";
import { isLessonShape } from "./lesson-shape-type";

interface Deleter {
  requestDeletion(shapeIds: readonly TLShapeId[]): void;
}

type Copy = RefObject<((source: TLUiEventSource) => void) | null>;

const cutsALessonBox = (editor: Editor, shapeIds: readonly TLShapeId[]) =>
  shapeIds.some((id) => isLessonShape(editor.getShape(id)));

const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement);

export function askBeforeCuttingLessonBoxes(
  editor: Editor,
  actions: TLUiActionsContextType,
  deleter: () => Deleter | null,
  copySelection: Copy
) {
  const cut = actions.cut;
  const copy = actions.copy;
  if (!cut || !copy) return;
  copySelection.current = (source) => void copy.onSelect(source);
  actions.cut = {
    ...cut,
    onSelect: (source) => {
      const current = deleter();
      const selected = editor.getSelectedShapeIds();
      if (!current || !cutsALessonBox(editor, selected))
        return cut.onSelect(source);
      void copy.onSelect(source);
      current.requestDeletion(selected);
    },
  };
}

export function useLessonBoxCutAsks(
  editorRef: RefObject<Editor | null>,
  deleterRef: RefObject<Deleter | null>,
  copySelection: Copy
) {
  useEffect(() => {
    const askBeforeTldrawsNativeCut = (event: ClipboardEvent) => {
      const current = deleterRef.current;
      const live = editorRef.current;
      if (!live || !current || live.getEditingShapeId() !== null) return;
      if (isTextField(event.target)) return;
      const selected = live.getSelectedShapeIds();
      if (!cutsALessonBox(live, selected)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      copySelection.current?.("kbd");
      current.requestDeletion(selected);
    };
    window.addEventListener("cut", askBeforeTldrawsNativeCut, true);
    return () =>
      window.removeEventListener("cut", askBeforeTldrawsNativeCut, true);
  }, [editorRef, deleterRef, copySelection]);
}
