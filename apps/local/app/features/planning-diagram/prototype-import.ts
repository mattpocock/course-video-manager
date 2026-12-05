import { Either, Schema } from "effect";
import {
  isPlanningDocument,
  type PlanningDocument,
} from "@/packages/planning-diagram/document-store";
import type { LearningGoalDependency } from "@/packages/planning-diagram/store";

export interface PrototypeStorage {
  store: string | null;
  canvas: string | null;
}

export interface PrototypeData {
  dependencies: readonly LearningGoalDependency[] | null;
  titles: ReadonlyMap<string, string>;
  document: PlanningDocument | null;
}

export interface PrototypeDatabase {
  goals: readonly { id: string; title: string }[];
  dependencies: readonly LearningGoalDependency[];
  layoutSaved: boolean;
}

export interface NamedDependency {
  prerequisite: string;
  dependent: string;
}

export interface PrototypeImportDiff {
  added: NamedDependency[];
  removed: NamedDependency[];
  skipped: NamedDependency[];
  layout: "none" | "new" | "replaces";
  request: PrototypeImportRequest;
}

export interface PrototypeImportRequest {
  add: LearningGoalDependency[];
  remove: LearningGoalDependency[];
  document: PlanningDocument | null;
}

const Goal = Schema.Struct({ id: Schema.String, title: Schema.String });

const Dependency = Schema.Struct({
  prerequisiteId: Schema.String,
  dependentId: Schema.String,
});

const State = Schema.Struct({
  goals: Schema.Array(Goal),
  dependencies: Schema.Array(Dependency),
});

const BareOrTabSharedStore = Schema.parseJson(
  Schema.Union(
    Schema.Struct({
      snapshot: Schema.Struct({
        state: State,
        deleted: Schema.Array(
          Schema.Struct({ goal: Goal, dependencies: Schema.Array(Dependency) })
        ),
      }),
    }),
    State
  )
);

const readStore = (raw: string | null) => {
  if (raw === null) return null;
  const decoded = Schema.decodeUnknownEither(BareOrTabSharedStore)(raw);
  if (Either.isLeft(decoded)) return null;
  const stored = decoded.right;
  if (!("snapshot" in stored)) {
    return { goals: stored.goals, dependencies: stored.dependencies };
  }
  const { state, deleted } = stored.snapshot;
  return {
    goals: [...state.goals, ...deleted.map((record) => record.goal)],
    dependencies: [
      ...state.dependencies,
      ...deleted.flatMap((record) => record.dependencies),
    ],
  };
};

const readCanvas = (raw: string | null): PlanningDocument | null => {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPlanningDocument(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export function readPrototypeData(raw: PrototypeStorage): PrototypeData | null {
  const store = readStore(raw.store);
  const document = readCanvas(raw.canvas);
  if (!store && !document) return null;
  return {
    dependencies: store?.dependencies ?? null,
    titles: new Map(store?.goals.map((goal) => [goal.id, goal.title])),
    document,
  };
}

const key = (d: LearningGoalDependency) =>
  `${d.prerequisiteId}→${d.dependentId}`;

const UNKNOWN_GOAL = "A goal this browser no longer names";

export function diffPrototypeImport(
  browser: PrototypeData,
  database: PrototypeDatabase
): PrototypeImportDiff {
  const live = new Map(database.goals.map((goal) => [goal.id, goal.title]));
  const titleOf = (goalId: string) =>
    live.get(goalId) ?? browser.titles.get(goalId) ?? UNKNOWN_GOAL;
  const named = (d: LearningGoalDependency): NamedDependency => ({
    prerequisite: titleOf(d.prerequisiteId),
    dependent: titleOf(d.dependentId),
  });

  const inDatabase = new Set(database.dependencies.map(key));
  const add: LearningGoalDependency[] = [];
  const skipped: LearningGoalDependency[] = [];
  const seen = new Set<string>();
  for (const dependency of browser.dependencies ?? []) {
    if (seen.has(key(dependency))) continue;
    seen.add(key(dependency));
    if (
      !live.has(dependency.prerequisiteId) ||
      !live.has(dependency.dependentId)
    ) {
      skipped.push(dependency);
    } else if (!inDatabase.has(key(dependency))) {
      add.push({ ...dependency });
    }
  }
  const remove =
    browser.dependencies === null
      ? []
      : database.dependencies
          .filter((dependency) => !seen.has(key(dependency)))
          .map((dependency) => ({ ...dependency }));

  return {
    added: add.map(named),
    removed: remove.map(named),
    skipped: skipped.map(named),
    layout:
      browser.document === null
        ? "none"
        : database.layoutSaved
          ? "replaces"
          : "new",
    request: { add, remove, document: browser.document },
  };
}

export interface PrototypeImport extends PrototypeImportRequest {
  rev: number;
}

export type PrototypeImportAnswer =
  | {
      ok: true;
      rev: number | null;
      refusedLoops: string[][];
      notImported: LearningGoalDependency[];
    }
  | { ok: false; refused: string };
