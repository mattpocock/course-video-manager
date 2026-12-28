import { Effect } from "effect";
import { PlanningDiagramOperationsService } from "@/services/db-planning-diagram-operations.server";
import type {
  DocumentSaveAnswer,
  PlanningDocument,
} from "@/packages/planning-diagram/document-store";
import type { LayoutWrite } from "@/packages/planning-diagram/diagram-layout-store";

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

export const writeDiagramLayout = Effect.fn("writeDiagramLayout")(function* (
  courseId: string,
  write: LayoutWrite
) {
  const diagrams = yield* PlanningDiagramOperationsService;
  switch (write.type) {
    case "place":
      yield* diagrams.setBox(courseId, write.kind, write.id, write.spot);
      return;
    case "remove":
      yield* diagrams.removeBox(courseId, write.kind, write.id);
      return;
    case "colour":
      yield* diagrams.setSectionColour(courseId, write.sectionId, write.colour);
      return;
    case "bend":
      yield* diagrams.setArrowBend(
        courseId,
        write.prerequisiteId,
        write.dependentId,
        write.look
      );
      return;
  }
});
