import { and, desc, eq, or, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { Database } from "./drizzle-service.server.js";
import { recordEdit } from "./edit-log.server.js";
import {
  commits,
  learningGoals,
  lessons,
  diagramLayoutRows,
  sections,
} from "../db/schema.js";
import { NotFoundError, UnknownDBServiceError } from "./db-service-errors.js";
import {
  DEFAULT_BOX_SIZE,
  isSectionColourName,
  STRAIGHT_ARROW,
  isStraightArrow,
  type ArrowLook,
  type BoxGeometry,
  type BoxKind,
  type LineageKind,
  type LayoutRow,
  type SectionColourName,
} from "../lib/diagram-layout.js";

const makeDbCall = <T>(fn: () => Promise<T>) =>
  Effect.tryPromise({
    try: fn,
    catch: (cause) => new UnknownDBServiceError({ cause }),
  });

type LayoutTableRow = typeof diagramLayoutRows.$inferSelect;

const toLayoutRow = (row: LayoutTableRow): LayoutRow => {
  if (row.kind === "bend") {
    return {
      kind: "bend",
      lineageId: row.lineageId,
      dependentLineageId: row.dependentLineageId,
      look: row.look ?? STRAIGHT_ARROW,
      updatedAt: row.updatedAt,
    };
  }
  if (row.kind === "section") {
    return {
      kind: "section",
      lineageId: row.lineageId,
      colour: isSectionColourName(row.colour) ? row.colour : null,
      updatedAt: row.updatedAt,
    };
  }
  return {
    kind: row.kind,
    lineageId: row.lineageId,
    x: row.x ?? 0,
    y: row.y ?? 0,
    w: row.w ?? DEFAULT_BOX_SIZE[row.kind].w,
    h: row.h ?? DEFAULT_BOX_SIZE[row.kind].h,
    updatedAt: row.updatedAt,
  };
};

const NOUN: Record<LineageKind, string> = {
  goal: "learningGoal",
  lesson: "lesson",
  section: "section",
};

export const createDiagramLayoutOperations = (db: Database) => {
  const layoutLineage = Effect.fn("layoutLineage")(function* (
    courseId: string,
    kind: LineageKind,
    ref: string
  ) {
    const byIdFirst = <T extends { id: unknown }>(table: T) =>
      desc(sql`${table.id} = ${ref}`);
    const rows = yield* makeDbCall(() => {
      switch (kind) {
        case "goal":
          return db
            .select({ lineageId: learningGoals.lineageId })
            .from(learningGoals)
            .innerJoin(commits, eq(commits.id, learningGoals.commitId))
            .where(
              and(
                eq(commits.repoId, courseId),
                or(eq(learningGoals.id, ref), eq(learningGoals.lineageId, ref))
              )
            )
            .orderBy(byIdFirst(learningGoals))
            .limit(1);
        case "lesson":
          return db
            .select({ lineageId: lessons.lineageId })
            .from(lessons)
            .innerJoin(sections, eq(sections.id, lessons.sectionId))
            .innerJoin(commits, eq(commits.id, sections.commitId))
            .where(
              and(
                eq(commits.repoId, courseId),
                or(eq(lessons.id, ref), eq(lessons.lineageId, ref))
              )
            )
            .orderBy(byIdFirst(lessons))
            .limit(1);
        case "section":
          return db
            .select({ lineageId: sections.lineageId })
            .from(sections)
            .innerJoin(commits, eq(commits.id, sections.commitId))
            .where(
              and(
                eq(commits.repoId, courseId),
                or(eq(sections.id, ref), eq(sections.lineageId, ref))
              )
            )
            .orderBy(byIdFirst(sections))
            .limit(1);
      }
    });
    const [row] = rows;
    if (!row) {
      return yield* new NotFoundError({
        type: NOUN[kind],
        params: { id: ref, courseId },
        message: `No ${kind === "goal" ? "learning goal" : kind} ${ref} in Course ${courseId}`,
      });
    }
    return row.lineageId;
  });

  const readLayoutRow = (
    courseId: string,
    kind: LineageKind,
    lineageId: string
  ) =>
    makeDbCall(() =>
      db
        .select()
        .from(diagramLayoutRows)
        .where(
          and(
            eq(diagramLayoutRows.courseId, courseId),
            eq(diagramLayoutRows.kind, kind),
            eq(diagramLayoutRows.lineageId, lineageId),
            eq(diagramLayoutRows.dependentLineageId, "")
          )
        )
    ).pipe(Effect.map(([row]) => row));

  const listDiagramLayout = Effect.fn("listDiagramLayout")(function* (
    courseId: string
  ) {
    const rows = yield* makeDbCall(() =>
      db
        .select()
        .from(diagramLayoutRows)
        .where(eq(diagramLayoutRows.courseId, courseId))
        .orderBy(
          diagramLayoutRows.kind,
          diagramLayoutRows.lineageId,
          diagramLayoutRows.dependentLineageId
        )
    );
    return rows.map(toLayoutRow);
  });

  const getLayoutRow = Effect.fn("getLayoutRow")(function* (
    courseId: string,
    kind: LineageKind,
    ref: string
  ) {
    const lineageId = yield* layoutLineage(courseId, kind, ref);
    const row = yield* readLayoutRow(courseId, kind, lineageId);
    if (!row) {
      return yield* new NotFoundError({
        type: "diagram-layout",
        params: { courseId, kind, lineageId },
        message: `The ${kind} ${ref} has no box on the Planning Diagram`,
      });
    }
    return toLayoutRow(row);
  });

  const setBox = Effect.fn("setBox")(function* (
    courseId: string,
    kind: BoxKind,
    ref: string,
    box: { x: number; y: number; w?: number; h?: number }
  ) {
    const lineageId = yield* layoutLineage(courseId, kind, ref);
    const current = yield* readLayoutRow(courseId, kind, lineageId);
    const geometry: BoxGeometry = {
      x: box.x,
      y: box.y,
      w: box.w ?? current?.w ?? DEFAULT_BOX_SIZE[kind].w,
      h: box.h ?? current?.h ?? DEFAULT_BOX_SIZE[kind].h,
    };
    const [row] = yield* makeDbCall(() =>
      db
        .insert(diagramLayoutRows)
        .values({ courseId, kind, lineageId, ...geometry })
        .onConflictDoUpdate({
          target: [
            diagramLayoutRows.courseId,
            diagramLayoutRows.kind,
            diagramLayoutRows.lineageId,
            diagramLayoutRows.dependentLineageId,
          ],
          set: { ...geometry, updatedAt: sql`CURRENT_TIMESTAMP` },
        })
        .returning()
    );
    if (!row) {
      return yield* new UnknownDBServiceError({
        cause: "No Diagram Layout row was returned from the database",
      });
    }
    yield* recordEdit(db, {
      kind: "diagram-layout",
      lineage: lineageId,
      courseId,
      action: "update",
    });
    return toLayoutRow(row);
  });

  const removeBox = Effect.fn("removeBox")(function* (
    courseId: string,
    kind: BoxKind,
    ref: string
  ) {
    const lineageId = yield* layoutLineage(courseId, kind, ref);
    yield* makeDbCall(() =>
      db
        .delete(diagramLayoutRows)
        .where(
          and(
            eq(diagramLayoutRows.courseId, courseId),
            eq(diagramLayoutRows.kind, kind),
            eq(diagramLayoutRows.lineageId, lineageId)
          )
        )
    );
    yield* recordEdit(db, {
      kind: "diagram-layout",
      lineage: lineageId,
      courseId,
      action: "delete",
    });
    return { courseId, kind, lineageId };
  });

  const setSectionColour = Effect.fn("setSectionColour")(function* (
    courseId: string,
    ref: string,
    colour: SectionColourName
  ) {
    const lineageId = yield* layoutLineage(courseId, "section", ref);
    const [row] = yield* makeDbCall(() =>
      db
        .insert(diagramLayoutRows)
        .values({ courseId, kind: "section", lineageId, colour })
        .onConflictDoUpdate({
          target: [
            diagramLayoutRows.courseId,
            diagramLayoutRows.kind,
            diagramLayoutRows.lineageId,
            diagramLayoutRows.dependentLineageId,
          ],
          set: { colour, updatedAt: sql`CURRENT_TIMESTAMP` },
        })
        .returning()
    );
    if (!row) {
      return yield* new UnknownDBServiceError({
        cause: "No Diagram Layout row was returned from the database",
      });
    }
    yield* recordEdit(db, {
      kind: "diagram-layout",
      lineage: lineageId,
      courseId,
      action: "update",
    });
    return toLayoutRow(row);
  });

  const setArrowBend = Effect.fn("setArrowBend")(function* (
    courseId: string,
    prerequisiteRef: string,
    dependentRef: string,
    look: ArrowLook | null
  ) {
    const lineageId = yield* layoutLineage(courseId, "goal", prerequisiteRef);
    const dependentLineageId = yield* layoutLineage(
      courseId,
      "goal",
      dependentRef
    );
    const key = and(
      eq(diagramLayoutRows.courseId, courseId),
      eq(diagramLayoutRows.kind, "bend"),
      eq(diagramLayoutRows.lineageId, lineageId),
      eq(diagramLayoutRows.dependentLineageId, dependentLineageId)
    );
    if (look === null || isStraightArrow(look)) {
      yield* makeDbCall(() => db.delete(diagramLayoutRows).where(key));
      yield* recordEdit(db, {
        kind: "diagram-layout",
        lineage: lineageId,
        courseId,
        action: "delete",
      });
      return null;
    }
    const kept: ArrowLook = {
      kind: look.kind,
      bend: look.bend,
      elbowMidPoint: look.elbowMidPoint,
    };
    const [row] = yield* makeDbCall(() =>
      db
        .insert(diagramLayoutRows)
        .values({
          courseId,
          kind: "bend",
          lineageId,
          dependentLineageId,
          look: kept,
        })
        .onConflictDoUpdate({
          target: [
            diagramLayoutRows.courseId,
            diagramLayoutRows.kind,
            diagramLayoutRows.lineageId,
            diagramLayoutRows.dependentLineageId,
          ],
          set: { look: kept, updatedAt: sql`CURRENT_TIMESTAMP` },
        })
        .returning()
    );
    if (!row) {
      return yield* new UnknownDBServiceError({
        cause: "No bend was returned from the database",
      });
    }
    yield* recordEdit(db, {
      kind: "diagram-layout",
      lineage: lineageId,
      courseId,
      action: "update",
    });
    return toLayoutRow(row);
  });

  const goalLineages = Effect.fn("goalLineages")(function* (versionId: string) {
    const rows = yield* makeDbCall(() =>
      db
        .select({ id: learningGoals.id, lineageId: learningGoals.lineageId })
        .from(learningGoals)
        .where(eq(learningGoals.commitId, versionId))
    );
    return Object.fromEntries(rows.map((row) => [row.id, row.lineageId]));
  });

  return {
    goalLineages,
    layoutLineage,
    listDiagramLayout,
    getLayoutRow,
    setBox,
    removeBox,
    setSectionColour,
    setArrowBend,
  };
};
