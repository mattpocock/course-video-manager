import { Either, Schema } from "effect";
import { withBranch } from "@/features/branch-bar/branch-param";
import {
  getArrowBindings,
  getArrowTerminalsInArrowSpace,
  getSnapshot,
  isShapeId,
  loadSnapshot,
  type Editor,
  type TLArrowShape,
  type TLBinding,
  type TLShape,
  type TLStoreSnapshot,
} from "tldraw";
import { notesAndDrawingsOf } from "@cvm/core/lib/planning-notes-and-drawings";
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
  LayoutDatabase,
  DiagramLayoutStore,
} from "@/packages/planning-diagram/diagram-layout-store";
import type { PlanningState } from "@/packages/planning-diagram/store";
import { placeBoxes } from "./box-layout";
import { isLearningGoalShape } from "./learning-goal-shape-type";
import { isLessonShape } from "./lesson-shape-type";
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

const parkedBindings = new WeakMap<Editor, TLBinding[]>();

const isArrowShape = (shape: TLShape | undefined): shape is TLArrowShape =>
  shape?.type === "arrow";

function withArrowEndsWhereTheyAre(
  editor: Editor,
  document: PlanningDocument
): PlanningDocument {
  const boundToBox = new Set(
    Object.values(document.store).flatMap((record) => {
      if (!isRecord(record) || record["typeName"] !== "binding") return [];
      const toId = record["toId"];
      const fromId = record["fromId"];
      if (typeof toId !== "string" || typeof fromId !== "string") return [];
      const target = isShapeId(toId) ? editor.getShape(toId) : undefined;
      return target && (isLearningGoalShape(target) || isLessonShape(target))
        ? [fromId]
        : [];
    })
  );
  if (boundToBox.size === 0) return document;
  const store = { ...document.store };
  for (const arrowId of boundToBox) {
    const arrow = isShapeId(arrowId) ? editor.getShape(arrowId) : undefined;
    const record = store[arrowId];
    if (!isArrowShape(arrow) || !isRecord(record)) continue;
    const ends = getArrowTerminalsInArrowSpace(
      editor,
      arrow,
      getArrowBindings(editor, arrow)
    );
    const props = isRecord(record["props"]) ? record["props"] : {};
    store[arrowId] = {
      ...record,
      props: {
        ...props,
        start: { x: ends.start.x, y: ends.start.y },
        end: { x: ends.end.x, y: ends.end.y },
      },
    };
  }
  return { ...document, store };
}

function withParkedBindings(
  editor: Editor,
  document: PlanningDocument
): PlanningDocument {
  const parked = parkedBindings.get(editor) ?? [];
  if (parked.length === 0) return document;
  const boundEnds = new Set(
    Object.values(document.store).flatMap((record) =>
      isRecord(record) && record["typeName"] === "binding"
        ? [`${String(record["fromId"])}:${terminalOf(record)}`]
        : []
    )
  );
  const back = parked.filter(
    (binding) =>
      binding.fromId in document.store &&
      !boundEnds.has(`${binding.fromId}:${terminalOf(binding)}`)
  );
  if (back.length === 0) return document;
  return {
    ...document,
    store: {
      ...document.store,
      ...Object.fromEntries(back.map((binding) => [binding.id, binding])),
    },
  };
}

const terminalOf = (record: unknown) => {
  const props = isRecord(record) ? record["props"] : undefined;
  return isRecord(props) ? String(props["terminal"]) : "";
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readCanvasDocument = (editor: Editor): PlanningDocument =>
  withParkedBindings(
    editor,
    notesAndDrawingsOf(
      withArrowEndsWhereTheyAre(editor, getSnapshot(editor.store).document)
    )
  );

const isStoreSnapshot = (value: unknown): value is TLStoreSnapshot =>
  isPlanningDocument(value);

const isBindingRecord = (record: unknown): record is TLBinding =>
  isRecord(record) &&
  record["typeName"] === "binding" &&
  typeof record["fromId"] === "string" &&
  typeof record["toId"] === "string";

export function loadPlacedCanvas(
  editor: Editor,
  document: PlanningDocument | null,
  state: PlanningState,
  diagramLayout: DiagramLayoutStore
) {
  let toBoxes: TLBinding[] = [];
  if (document) {
    const notesAndDrawings = notesAndDrawingsOf(document);
    toBoxes = Object.values(notesAndDrawings.store).flatMap((record) =>
      isBindingRecord(record) && !(record.toId in notesAndDrawings.store)
        ? [record]
        : []
    );
    const toBoxIds = new Set<string>(toBoxes.map((binding) => binding.id));
    const loadable = {
      ...notesAndDrawings,
      store: Object.fromEntries(
        Object.entries(notesAndDrawings.store).filter(
          ([id]) => !toBoxIds.has(id)
        )
      ),
    };
    if (isStoreSnapshot(loadable))
      loadSnapshot(editor.store, { document: loadable });
  }
  placeBoxes(editor, state, diagramLayout);
  const drawn = toBoxes.filter(
    (binding) =>
      editor.getShape(binding.toId) && editor.getShape(binding.fromId)
  );
  if (drawn.length > 0)
    editor.run(() => editor.store.put(drawn), { history: "ignore" });
  parkedBindings.set(
    editor,
    toBoxes.filter((binding) => !drawn.includes(binding))
  );
}

export function diagramLayoutDatabase(courseId: string): LayoutDatabase {
  const url = `/api/courses/${encodeURIComponent(courseId)}/diagram-layout`;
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
  diagramLayout?: DiagramLayoutStore
): () => void {
  const flush = () => {
    documents.flush();
    diagramLayout?.flush();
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
