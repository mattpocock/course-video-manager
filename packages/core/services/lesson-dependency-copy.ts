import { inArray } from "drizzle-orm";
import { lessons } from "../db/schema.js";
import type { Database } from "./drizzle-service.server.js";

export type LessonDependencyCopy = {
  readonly lineageOfLessonId: ReadonlyMap<string, string>;
  readonly copiedLessonIdByLineage: ReadonlyMap<string, string>;
};

const lessonLineagesNamedBy = async (
  db: Database,
  lists: ReadonlyArray<ReadonlyArray<string> | null>
): Promise<Map<string, string>> => {
  const ids = [...new Set(lists.flatMap((list) => list ?? []))];
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: lessons.id, lineageId: lessons.lineageId })
    .from(lessons)
    .where(inArray(lessons.id, ids));
  return new Map(rows.map((row) => [row.id, row.lineageId]));
};

export const lessonDependencyCopyFor = async (
  db: Database,
  sourceLessons: ReadonlyArray<{
    readonly id: string;
    readonly lineageId: string;
    readonly dependencies: ReadonlyArray<string> | null;
  }>,
  copiedLessonIdBySourceId: ReadonlyMap<string, string>
): Promise<LessonDependencyCopy> => ({
  lineageOfLessonId: await lessonLineagesNamedBy(
    db,
    sourceLessons.map((lesson) => lesson.dependencies)
  ),
  copiedLessonIdByLineage: new Map(
    sourceLessons.flatMap((lesson) => {
      const id = copiedLessonIdBySourceId.get(lesson.id);
      return id === undefined ? [] : [[lesson.lineageId, id] as const];
    })
  ),
});

export const copiedLessonDependencies = (
  dependencies: ReadonlyArray<string> | null,
  copy: LessonDependencyCopy
): string[] | null => {
  if (dependencies === null) return null;
  const copied = dependencies.flatMap((id) => {
    const lineage = copy.lineageOfLessonId.get(id);
    const copiedId =
      lineage === undefined
        ? undefined
        : copy.copiedLessonIdByLineage.get(lineage);
    return copiedId === undefined ? [] : [copiedId];
  });
  return [...new Set(copied)];
};
