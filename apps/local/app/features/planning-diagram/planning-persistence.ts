import { Either, Schema } from "effect";
import {
  getSnapshot,
  loadSnapshot,
  type Editor,
  type TLStoreSnapshot,
} from "tldraw";
import { httpRequest } from "@/packages/http";
import {
  isPlanningDocument,
  type DocumentDatabase,
  type DocumentSaveAnswer,
  type PlanningDocument,
  type PlanningDocumentStore,
} from "@/packages/planning-diagram/document-store";

const SaveAnswer = Schema.Union(
  Schema.Struct({ ok: Schema.Literal(true), rev: Schema.Number }),
  Schema.Struct({ ok: Schema.Literal(false), refused: Schema.String })
);

export function planningDocumentDatabase(courseId: string): DocumentDatabase {
  const url = `/api/courses/${encodeURIComponent(courseId)}/planning-diagram`;
  return {
    async save(document, rev): Promise<DocumentSaveAnswer> {
      const response = await httpRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document, rev }),
      });
      const body: unknown = await response.json().catch(() => null);
      const answer = Schema.decodeUnknownEither(SaveAnswer)(body);
      if (Either.isRight(answer) && (response.ok || response.status === 409)) {
        return answer.right;
      }
      throw new Error(
        `Saving the Planning Diagram failed (${response.status})`
      );
    },
  };
}

export const readCanvasDocument = (editor: Editor): PlanningDocument =>
  getSnapshot(editor.store).document;

const isStoreSnapshot = (value: unknown): value is TLStoreSnapshot =>
  isPlanningDocument(value);

export function loadCanvasDocument(editor: Editor, document: PlanningDocument) {
  if (!isStoreSnapshot(document)) return;
  loadSnapshot(editor.store, { document });
}

export function autosaveCanvas(
  editor: Editor,
  documents: PlanningDocumentStore
): () => void {
  const flush = () => documents.flush();
  const stopListening = editor.store.listen(() => documents.changed(), {
    scope: "document",
  });
  window.addEventListener("pagehide", flush);
  return () => {
    flush();
    stopListening();
    window.removeEventListener("pagehide", flush);
  };
}
