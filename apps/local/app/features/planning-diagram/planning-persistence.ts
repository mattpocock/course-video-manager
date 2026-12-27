import { Either, Schema } from "effect";
import { withBranch } from "@/features/branch-bar/branch-param";
import {
  getSnapshot,
  loadSnapshot,
  type Editor,
  type TLStoreSnapshot,
} from "tldraw";
import { httpRequest } from "@/packages/http";
import { readStored, removeStoredByPrefix } from "@/hooks/use-local-storage";
import {
  isPlanningDocument,
  type DocumentDatabase,
  type DocumentSaveAnswer,
  type PlanningDocument,
  type PlanningDocumentStore,
} from "@/packages/planning-diagram/document-store";
import type {
  PlacementDatabase,
  PlacementStore,
} from "@/packages/planning-diagram/placement-store";
import type { PlanningState } from "@/packages/planning-diagram/store";
import { withoutStaleGoalArrows } from "./stored-goal-arrows";
import {
  flattenGoalBoxes,
  markGoalBoxesOnPage,
  placeBoxes,
  rekeyBoxes,
  savedSpotOf,
} from "./box-placements";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import type {
  LegacyData,
  LegacyImport,
  LegacyImportAnswer,
  LegacyStorage,
} from "./legacy-import";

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

export function loadCanvasDocument(
  editor: Editor,
  document: PlanningDocument,
  state: PlanningState
) {
  const kept = flattenGoalBoxes(
    withoutStaleGoalArrows(document, state.dependencies)
  ).document;
  if (!isStoreSnapshot(kept)) return;
  loadSnapshot(editor.store, { document: kept });
  editor.run(() => markGoalBoxesOnPage(editor), { history: "ignore" });
}

export function loadPlacedCanvas(
  editor: Editor,
  document: PlanningDocument | null,
  state: PlanningState,
  placements: PlacementStore
) {
  let placedOnPage: ReadonlySet<string> = new Set();
  if (document) {
    const flattened = flattenGoalBoxes(
      rekeyBoxes(withoutStaleGoalArrows(document, state.dependencies), state)
    );
    placedOnPage = flattened.placedOnPage;
    if (isStoreSnapshot(flattened.document))
      loadSnapshot(editor.store, { document: flattened.document });
  }
  editor.run(() => markGoalBoxesOnPage(editor), { history: "ignore" });
  placeBoxes(editor, state, placements, { adoptUnplaced: true, placedOnPage });
  resaveGoalsPlacedOnPage(editor, state, placements, placedOnPage);
}

function resaveGoalsPlacedOnPage(
  editor: Editor,
  state: PlanningState,
  placements: PlacementStore,
  placedOnPage: ReadonlySet<string>
) {
  for (const shape of editor.getCurrentPageShapes()) {
    if (!isLearningGoalShape(shape) || !placedOnPage.has(shape.props.goalId))
      continue;
    const goal = state.goals.find((g) => g.id === shape.props.goalId);
    if (!goal) continue;
    placements.place(
      { kind: "goal", lineageId: goal.lineageId ?? goal.id, id: goal.id },
      savedSpotOf(editor, state, shape)
    );
  }
}

export function planningPlacementDatabase(courseId: string): PlacementDatabase {
  const url = `/api/courses/${encodeURIComponent(courseId)}/planning-placements`;
  return {
    async write(write) {
      const response = await httpRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(write),
      });
      if (response.ok || response.status === 404) return;
      throw new Error(`Saving a box's position failed (${response.status})`);
    },
  };
}

export function autosaveCanvas(
  editor: Editor,
  documents: PlanningDocumentStore,
  placements?: PlacementStore
): () => void {
  const flush = () => {
    documents.flush();
    placements?.flush();
  };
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

const legacyKeys = (courseId: string) => ({
  store: `planning-diagram:${courseId}:store`,
  canvas: `planning-diagram:${courseId}:canvas`,
});

export function readLegacyStorage(courseId: string): LegacyStorage {
  const keys = legacyKeys(courseId);
  return { store: readStored(keys.store), canvas: readStored(keys.canvas) };
}

export function forgetReadLegacyStorage(courseId: string, read: LegacyData) {
  const keys = legacyKeys(courseId);
  removeStoredByPrefix([
    ...(read.dependencies === null ? [] : [keys.store]),
    ...(read.document === null ? [] : [keys.canvas]),
  ]);
}

const Dependency = Schema.Struct({
  prerequisiteId: Schema.String,
  dependentId: Schema.String,
});

const ImportAnswer = Schema.Union(
  Schema.Struct({
    ok: Schema.Literal(true),
    rev: Schema.NullOr(Schema.Number),
    refusedLoops: Schema.mutable(
      Schema.Array(Schema.mutable(Schema.Array(Schema.String)))
    ),
    notImported: Schema.mutable(Schema.Array(Dependency)),
  }),
  Schema.Struct({ ok: Schema.Literal(false), refused: Schema.String })
);

export async function importLegacy(
  courseId: string,
  request: LegacyImport,
  branchParam: string | null = null
): Promise<LegacyImportAnswer> {
  const url = withBranch(
    `/api/courses/${encodeURIComponent(courseId)}/planning-import`,
    branchParam
  );
  const response = await httpRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  const body: unknown = await response.json().catch(() => null);
  const answer = Schema.decodeUnknownEither(ImportAnswer)(body);
  if (Either.isRight(answer) && (response.ok || response.status === 409)) {
    return answer.right;
  }
  throw new Error(`Saving this browser's diagram failed (${response.status})`);
}
