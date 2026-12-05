import { Effect } from "effect";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import type {
  DocumentSaveAnswer,
  PlanningDocument,
} from "@/packages/planning-diagram/document-store";

export interface PlanningDocumentSave {
  document: PlanningDocument;
  rev: number;
}

export const savePlanningDiagramDocument = Effect.fn(
  "savePlanningDiagramDocument"
)(function* (courseId: string, save: PlanningDocumentSave) {
  const diagrams = yield* PlanningDiagramOperationsService;
  return yield* diagrams
    .savePlanningDiagram(courseId, save.document, save.rev)
    .pipe(
      Effect.map((saved): DocumentSaveAnswer => ({ ok: true, rev: saved.rev })),
      Effect.catchTag("StaleWriteError", (error) =>
        Effect.succeed<DocumentSaveAnswer>({
          ok: false,
          refused: error.message,
        })
      )
    );
});
