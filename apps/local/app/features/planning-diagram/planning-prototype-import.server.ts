import { Effect } from "effect";
import type { LearningGoalDependency } from "@/packages/planning-diagram/store";
import { writePlanningDependency } from "./planning-dependency-writes.server";
import { savePlanningDiagramDocument } from "./planning-diagram-writes.server";
import type {
  PrototypeImport,
  PrototypeImportAnswer,
} from "./prototype-import";

export const importPlanningPrototype = Effect.fn("importPlanningPrototype")(
  function* (courseId: string, request: PrototypeImport) {
    let rev: number | null = null;
    if (request.document) {
      const saved = yield* savePlanningDiagramDocument(courseId, {
        document: request.document,
        rev: request.rev,
      });
      if (!saved.ok) return saved satisfies PrototypeImportAnswer;
      rev = saved.rev;
    }

    const refusedLoops: string[][] = [];
    const notImported: LearningGoalDependency[] = [];
    const writes = [
      ...request.remove.map((dependency) => ({
        type: "remove-dependency" as const,
        dependency,
      })),
      ...request.add.map((dependency) => ({
        type: "add-dependency" as const,
        dependency,
      })),
    ];
    for (const write of writes) {
      const answer = yield* writePlanningDependency(courseId, write);
      if (answer.ok) continue;
      if ("loop" in answer) refusedLoops.push([...answer.loop]);
      else notImported.push(write.dependency);
    }
    const imported: PrototypeImportAnswer = {
      ok: true,
      rev,
      refusedLoops,
      notImported,
    };
    return imported;
  }
);
